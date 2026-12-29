import { QueryClient } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from '@tinacms/ui/components/sonner';
import { use } from 'react';
import { useFormContext } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import {
  ContentError,
  type ContentProvider,
  type DocumentEntry,
} from '../core/content/contract';
import {
  defineHook,
  defineHooksPlugin,
  defineServerHook,
} from '../core/form/hooks';
import { definePlugin } from '../core/plugin';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { type FieldAddress, toFieldAddress } from '../core/field/address';
import { contentKeys, useDocument } from '../editor/content-queries';
import { FormScopeContext } from '../editor/context';
import { TinaProvider } from '../editor/index';
import { writeDraft, readDraft } from '../form/drafts';
import {
  readFormStore,
  toFormId,
  useFormStatus,
  useFormStore,
} from '../form/form-store';
import { required } from '../plugins/fields';
import arrayFieldPlugin from '../plugins/fields/array/array-field.plugin';
import booleanFieldPlugin from '../plugins/fields/boolean/boolean-field.plugin';
import objectFieldPlugin from '../plugins/fields/object/object-field.plugin';
import richTextFieldPlugin from '../plugins/fields/rich-text/rich-text-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { toUserId } from '../core/auth/contract';
import {
  SyncProbes,
  deferred,
  fill,
  press,
  saveTag,
  seedKey,
  settle,
  slowHook,
  syncCollection,
  tagInput,
  titleInput,
} from '../test/sync-form';
import { DocumentForm } from './document-form';
import { DocumentScope } from './document-scope';
import { t } from '../index';
import { connectionOf } from '../test/connection';
import { simulateReload } from '../test/simulate-reload';

const path = 'content/posts/hello.mdx';

const collection: CollectionSchema = {
  name: 'post',
  label: 'Posts',
  path: 'content/posts',
  format: 'mdx',
  fields: [{ name: 'title', label: 'Title', type: 'string' }],
};

const ON_LOAD: DocumentEntry = { path, document: { title: 'Hello' } };
const ON_DISK: DocumentEntry = { path, document: { title: 'Changed on disk' } };

const providerReading = (read: ContentProvider['get']): ContentProvider => ({
  list: async () => connectionOf([{ path }]),
  get: read,
  update: async (_collection, target, value) => ({
    path: target,
    document: { ...value },
  }),
});

const contentPlugin = (provider: ContentProvider) =>
  definePlugin({
    name: 'test:content',
    provides: ['content'],
    client: async () => ({
      default: {
        slice: () => ({
          list: provider.list,
          get: provider.get,
          update: provider.update,
        }),
      },
    }),
  });

const configReading = (read: ContentProvider['get']) =>
  asResolvedConfig({
    plugins: [contentPlugin(providerReading(read)), stringFieldPlugin],
    schema: { collections: [collection] },
  });

const config = configReading(async () => ON_LOAD);

function CachedTitle() {
  const { entry } = useDocument(collection.name, path);
  return (
    <span data-testid='cached'>{String(entry?.document.title ?? '')}</span>
  );
}

function StatusProbe() {
  return <span data-testid='status'>{useFormStatus(toFormId(path))}</span>;
}

const host = (
  queryClient: QueryClient,
  hostConfig: ReturnType<typeof configReading> = config
) => (
  <TinaProvider config={hostConfig} queryClient={queryClient}>
    <DocumentScope collection={collection} path={path}>
      <DocumentForm />
    </DocumentScope>
    <StatusProbe />
    <CachedTitle />
  </TinaProvider>
);

const makeQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

const writeDiskChange = (queryClient: QueryClient) =>
  act(() => {
    queryClient.setQueryData<DocumentEntry>(
      contentKeys.document(collection.name, path),
      ON_DISK
    );
  });

describe('DocumentScope on a document that changed after it opened', () => {
  it('takes the newer content into a form with no edits', async () => {
    const queryClient = makeQueryClient();
    render(host(queryClient));
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Hello');

    writeDiskChange(queryClient);
    await waitFor(() =>
      expect(screen.getByTestId('cached')).toHaveTextContent('Changed on disk')
    );

    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Changed on disk');
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
  });

  it('keeps the unsaved edits of a dirty form', async () => {
    const queryClient = makeQueryClient();
    render(host(queryClient));
    await userEvent.type(await screen.findByLabelText(/^Title\b/), '!');
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');

    writeDiskChange(queryClient);
    await waitFor(() =>
      expect(screen.getByTestId('cached')).toHaveTextContent('Changed on disk')
    );

    // The label of a dirty field also carries its unsaved marker.
    expect(screen.getByLabelText(/^Title/)).toHaveValue('Hello!');
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
  });
});

describe('DocumentScope on a document the data layer cannot give', () => {
  it('opens no form for a path that does not exist', async () => {
    const queryClient = makeQueryClient();
    render(
      host(
        queryClient,
        configReading(async () => null)
      )
    );

    await waitFor(() =>
      expect(screen.getByTestId('cached')).toBeEmptyDOMElement()
    );
    expect(screen.queryByLabelText(/^Title\b/)).not.toBeInTheDocument();
  });

  it('opens no form when the read fails', async () => {
    const queryClient = makeQueryClient();
    render(
      host(
        queryClient,
        configReading(async () => {
          throw new Error('cannot parse the file');
        })
      )
    );

    await waitFor(() =>
      expect(screen.getByTestId('cached')).toBeEmptyDOMElement()
    );
    expect(screen.queryByLabelText(/^Title\b/)).not.toBeInTheDocument();
  });
});

describe('DocumentScope on a collection with a server hook', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const saveAgainstServerError = async (
    status: number,
    code: string,
    message: string
  ) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ error: { code, message } }, { status }))
    );
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const guard = defineHook('guard', {
      server: async () => ({ default: defineServerHook(() => ({})) }),
    });
    const guarded: CollectionSchema = { ...collection, hooks: [guard()] };
    const provider = providerReading(async () => ON_LOAD);
    const update = vi.spyOn(provider, 'update');
    const guardedConfig = asResolvedConfig({
      plugins: [
        contentPlugin(provider),
        stringFieldPlugin,
        defineHooksPlugin('test:hooks', [guard]),
      ],
      schema: { collections: [guarded] },
    });
    render(
      <TinaProvider config={guardedConfig} queryClient={makeQueryClient()}>
        <DocumentScope collection={guarded} path={path}>
          <DocumentForm />
        </DocumentScope>
        <StatusProbe />
        <Toaster />
      </TinaProvider>
    );
    await userEvent.type(await screen.findByLabelText(/^Title\b/), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    return { alert, logged, update };
  };

  it("shows the hook's reject message, with no Retry, and keeps the form dirty (ADR-028 §5)", async () => {
    const { alert, update } = await saveAgainstServerError(
      422,
      'hook-rejected',
      'Only admins can publish.'
    );
    expect(alert).toHaveTextContent("Couldn't save. Only admins can publish.");
    expect(alert).toHaveTextContent('Your edits are kept.');
    expect(alert).not.toHaveTextContent('Try again');
    expect(
      within(alert).queryByRole('button', { name: 'Retry' })
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
    expect(update).not.toHaveBeenCalled();
  });

  it('falls back to fixed words when a hook rejects with an empty message', async () => {
    const { alert } = await saveAgainstServerError(422, 'hook-rejected', '');
    expect(alert).toHaveTextContent(
      "Couldn't save. A save hook rejected this save."
    );
    expect(
      within(alert).queryByRole('button', { name: 'Retry' })
    ).not.toBeInTheDocument();
  });

  it('shows fixed words, not the text the Data Layer refuses a write with, and keeps the form dirty', async () => {
    const message = 'Repair the file, then save again.';
    const { alert, logged, update } = await saveAgainstServerError(
      400,
      'write-refused',
      message
    );
    expect(alert).toHaveTextContent(
      "Couldn't save. The file couldn't be written to disk."
    );
    expect(alert).not.toHaveTextContent(message);
    expect(
      JSON.stringify(logged.mock.calls, (_, v) => {
        if (v instanceof Error) return v.message;
        return v;
      })
    ).toContain(message);
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
    expect(update).not.toHaveBeenCalled();
  });
});

describe('DocumentScope keeps the fields and the document together', () => {
  const PAGE = 'content/posts/a.mdx';
  const NEW = 'content/posts/n.mdx';
  let files: Record<string, TinaDocument>;
  let writing: Promise<void> | undefined;
  let reading: Promise<void> | undefined;
  let replying: Promise<void> | undefined;
  let refusal: TinaDocument | undefined;
  let queryClient: QueryClient;

  const write = async (_: string, target: string, value: TinaDocument) => {
    await writing;
    if (refusal) {
      files[target] = refusal;
      refusal = undefined;
      throw new ContentError('conflict');
    }
    files[target] = structuredClone(value);
    await replying;
    return { path: target, document: structuredClone(value) };
  };
  const inMemory = definePlugin({
    name: 'test:content',
    provides: ['content'],
    client: async () => ({
      default: {
        slice: () => ({
          list: async () => connectionOf([]),
          get: async (_: string, target: string) => {
            const found = files[target]
              ? { path: target, document: structuredClone(files[target]) }
              : null;
            await reading;
            return found;
          },
          update: write,
          create: write,
          templateSaves: true,
        }),
      },
    }),
  });
  const slow = slowHook();
  const configFor = (shape: CollectionSchema) =>
    asResolvedConfig({
      plugins: [
        inMemory,
        slow.plugin,
        stringFieldPlugin,
        objectFieldPlugin,
        arrayFieldPlugin,
        booleanFieldPlugin,
        richTextFieldPlugin,
        coreValidatorsPlugin,
      ],
      schema: { collections: [shape] },
    });

  const Gate = () => (use(FormScopeContext) ? <SyncProbes /> : null);
  const admin = (
    target: string | undefined = PAGE,
    shape: CollectionSchema = syncCollection,
    children = <Gate />
  ) => (
    <TinaProvider config={configFor(shape)} queryClient={queryClient}>
      <DocumentScope collection={shape} path={target || undefined}>
        {target ? children : null}
      </DocumentScope>
    </TinaProvider>
  );

  const refetch = async () => {
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: contentKeys.all() });
    });
    await settle();
  };
  const teammateSaves = async (document: TinaDocument, target = PAGE) => {
    files[target] = document;
    await refetch();
  };
  const leaveAndReturn = async (view: ReturnType<typeof render>) => {
    view.rerender(admin(''));
    await settle();
    view.rerender(admin());
    await settle();
  };
  const slowSave = async () => {
    const write = deferred();
    writing = write.promise;
    await press('save');
    return {
      finish: async () => {
        writing = undefined;
        write.release();
        await settle();
      },
      fail: async () => {
        writing = undefined;
        write.fail(new Error('the disk is full'));
        await settle();
      },
    };
  };

  beforeEach(() => {
    queryClient = makeQueryClient();
    writing = undefined;
    reading = undefined;
    replying = undefined;
    refusal = undefined;
    slow.gate.after = undefined;
    files = { [PAGE]: { title: 'A', tag: 't' } };
  });

  it('shows a teammate save that equals the text that the editor undoes', async () => {
    const view = render(admin());
    await fill(await titleInput(), 'B');
    await leaveAndReturn(view);
    await fill(await titleInput(), 'A');
    await teammateSaves({ title: 'B', tag: 't' });

    expect(await titleInput()).toHaveValue('B');
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'B', tag: 't2' });
  });

  it('takes that save when the edits are undone after it arrived', async () => {
    const view = render(admin());
    await fill(await titleInput(), 'B');
    await leaveAndReturn(view);
    await teammateSaves({ title: 'B', tag: 'x' });
    expect(await titleInput()).toHaveValue('B');
    await fill(await titleInput(), 'A');

    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'B', tag: 't2' });
  });

  describe.each(['undo', 'discard'])('typing during a save, then %s', (how) => {
    it.each(['before', 'after'])('a revert that arrives %s', async (when) => {
      render(admin());
      await fill(await titleInput(), 'X');
      const save = await slowSave();
      await fill(await titleInput(), 'XY');
      await save.finish();
      const revert = () => teammateSaves({ title: 'A', tag: 't' });
      const giveUp = async () =>
        how === 'undo' ? fill(await titleInput(), 'X') : press('discard');

      if (when === 'before') {
        await revert();
        expect(await titleInput()).toHaveValue('XY');
        await giveUp();
      } else {
        await giveUp();
        expect(await titleInput()).toHaveValue('X');
        await revert();
      }

      expect(await titleInput()).toHaveValue('A');
      await saveTag();
      expect(files[PAGE]).toEqual({ title: 'A', tag: 't2' });
    });
  });

  it.each(['before', 'after'])(
    'shows a teammate save of the discarded text, saved %s Discard',
    async (when) => {
      const view = render(admin());
      await fill(await titleInput(), 'M');
      await leaveAndReturn(view);
      const teammate = () => teammateSaves({ title: 'M', tag: 't' });

      if (when === 'before') {
        await teammate();
        await press('discard');
      } else {
        await press('discard');
        expect(await titleInput()).toHaveValue('A');
        await teammate();
      }

      expect(await titleInput()).toHaveValue('M');
      await saveTag();
      expect(files[PAGE]).toEqual({ title: 'M', tag: 't2' });
    }
  );

  it('shows a revert of edits saved after leaving and returning', async () => {
    const view = render(admin());
    await fill(await titleInput(), 'M');
    await leaveAndReturn(view);
    await press('save');
    expect(await titleInput()).toHaveValue('M');
    await teammateSaves({ title: 'A', tag: 't' });

    expect(await titleInput()).toHaveValue('A');
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'A', tag: 't2' });
  });

  it('discards to a document that changed while the editor was away', async () => {
    const view = render(admin());
    await fill(await titleInput(), 'M');
    view.rerender(admin(''));
    await settle();
    files[PAGE] = { title: 'T', tag: 't' };
    await act(async () => queryClient.clear());
    view.rerender(admin());
    await settle();
    expect(await titleInput()).toHaveValue('M');
    await press('discard');

    expect(await titleInput()).toHaveValue('T');
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'T', tag: 't2' });
  });

  it('keeps text typed, then deleted, during the first save of a new document', async () => {
    writeDraft(toFormId(NEW), {
      values: { title: 'N1', tag: null },
      baseline: {},
      new: true,
    });
    render(admin(NEW));
    expect(await titleInput()).toHaveValue('N1');
    const save = await slowSave();
    await fill(await titleInput(), 'N12');
    await save.finish();
    expect(await titleInput()).toHaveValue('N12');
    await fill(await titleInput(), 'N1');
    await teammateSaves({ tag: null, title: 'N1' }, NEW);

    expect(await titleInput()).toHaveValue('N1');
    await saveTag();
    expect(files[NEW]).toEqual({ title: 'N1', tag: 't2' });
  });

  it('writes the text typed during the first save of a new document', async () => {
    writeDraft(toFormId(NEW), {
      values: { title: 'N1', tag: null },
      baseline: {},
      new: true,
    });
    render(admin(NEW));
    await titleInput();
    const save = await slowSave();
    await fill(await titleInput(), 'N12');
    await save.finish();
    await refetch();

    await saveTag();
    expect(files[NEW]).toEqual({ title: 'N12', tag: 't2' });
  });

  it('keeps the input mounted through a rewrite with the same values', async () => {
    render(admin());
    const input = await titleInput();
    const first = seedKey();
    input.focus();
    await teammateSaves({ tag: 't', title: 'A' });
    await fill(input, 'M');

    expect(seedKey()).toBe(first);
    expect(input).toHaveFocus();
    await press('save');
    const afterSave = seedKey();
    await teammateSaves({ tag: 't', title: 'M' });
    expect(seedKey()).toBe(afterSave);
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'M', tag: 't2' });
  });

  it('keeps the input mounted when text typed during a save is undone', async () => {
    render(admin());
    await fill(await titleInput(), 'X');
    const save = await slowSave();
    await fill(await titleInput(), 'XY');
    await save.finish();
    const mounted = seedKey();
    await fill(await titleInput(), 'X');

    expect(seedKey()).toBe(mounted);
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'X', tag: 't2' });
  });

  it('waits for the write before it takes a newer document', async () => {
    render(admin());
    await fill(await titleInput(), 'X');
    const save = await slowSave();
    await teammateSaves({ title: 'T', tag: 't' });
    await fill(await titleInput(), 'A');
    expect(await titleInput()).toHaveValue('A');
    await save.finish();

    expect(await titleInput()).toHaveValue('A');
    await press('discard');
    expect(await titleInput()).toHaveValue('X');
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'X', tag: 't2' });
  });

  it.each([true, false])(
    'keeps the newer document when the save fails, typing undone: %s',
    async (undone) => {
      render(admin());
      await fill(await titleInput(), 'X');
      const save = await slowSave();
      await teammateSaves({ title: 'T', tag: 't' });
      if (undone) await fill(await titleInput(), 'A');
      await save.fail();
      if (!undone) {
        expect(await titleInput()).toHaveValue('X');
        await press('discard');
      }

      expect(await titleInput()).toHaveValue('T');
      await press('save');
      await saveTag();
      expect(files[PAGE]).toEqual({ title: 'T', tag: 't2' });
    }
  );

  const slowRead = async () => {
    const read = deferred();
    reading = read.promise;
    void queryClient.invalidateQueries({ queryKey: contentKeys.all() });
    await settle();
    reading = undefined;
    return async () => {
      read.release();
      await settle();
    };
  };

  // 0 is the same turn, and the other counts put one answer shortly before the other.
  it.each([-2, -1, 0, 1, 2, 3])(
    'never shows the old text again when the read answers %s ticks after the write',
    async (ticks) => {
      const view = render(admin());
      await fill(await titleInput(), 'X');
      const save = deferred();
      writing = save.promise;
      await press('save');
      const read = deferred();
      reading = read.promise;
      void queryClient.invalidateQueries({ queryKey: contentKeys.all() });
      await settle();
      reading = undefined;
      writing = undefined;
      const seen: unknown[] = [];
      const stop = queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'success') return;
        const entry = event.query.state.data as DocumentEntry;
        if (entry.path === PAGE) seen.push(entry.document.title);
      });
      const after = async (count: number, release: () => void) => {
        for (let i = 0; i < count; i++) await null;
        release();
      };
      await act(async () => {
        await Promise.all([
          after(-ticks, save.release),
          after(ticks, read.release),
        ]);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      stop();
      await settle();

      expect(seen.slice(seen.indexOf('X'))).not.toContain('A');
      await leaveAndReturn(view);
      expect(await titleInput()).toHaveValue('X');
      await saveTag();
      expect(files[PAGE]).toEqual({ title: 'X', tag: 't2' });
    }
  );

  // 'A' is a revert, and the read that replaces the slow one answers at once.
  it.each(['T', 'A'])(
    'keeps the later text %s that a read still brings when the slow save answers',
    async (title) => {
      render(admin());
      await fill(await titleInput(), 'X');
      const reply = deferred();
      replying = reply.promise;
      await press('save');
      files[PAGE] = { title, tag: 't' };
      const endRead = await slowRead();
      replying = undefined;
      reply.release();
      await settle();
      await endRead();

      expect(await titleInput()).toHaveValue(title);
      await saveTag();
      expect(files[PAGE]).toEqual({ title, tag: 't2' });
    }
  );

  it('shows a later text, read before the slow save answers, on the next read', async () => {
    render(admin());
    await fill(await titleInput(), 'X');
    const reply = deferred();
    replying = reply.promise;
    await press('save');
    await teammateSaves({ title: 'T', tag: 't' });
    replying = undefined;
    reply.release();
    await settle();
    expect(await titleInput()).toHaveValue('X');
    await refetch();

    expect(await titleInput()).toHaveValue('T');
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'T', tag: 't2' });
  });

  it('reads again only after an overlap, also for a closed document', async () => {
    const view = render(admin());
    await fill(await titleInput(), 'X');
    let reads = 0;
    const stop = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'fetch') return;
      if (event.query.queryHash.includes(PAGE)) reads += 1;
    });
    await press('save');
    expect(reads).toBe(0);
    await fill(await titleInput(), 'Y');
    const endRead = await slowRead();
    const save = await slowSave();
    view.rerender(admin(''));
    await settle();
    await save.finish();
    await endRead();
    stop();
    view.rerender(admin());
    await settle();

    expect(await titleInput()).toHaveValue('Y');
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'Y', tag: 't2' });
  });

  it('gives a preview read that a save cancels no chance to bring old text back', async () => {
    render(admin());
    await fill(await titleInput(), 'X');
    const read = deferred();
    reading = read.promise;
    const preview = queryClient.fetchQuery({
      queryKey: contentKeys.document('post', PAGE),
      queryFn: async () => {
        const document = structuredClone(files[PAGE]);
        await reading;
        return { path: PAGE, document };
      },
      staleTime: 0,
    });
    await press('save');
    reading = undefined;
    read.release();
    await preview;
    await settle();

    expect(
      queryClient.getQueryData<DocumentEntry>(
        contentKeys.document('post', PAGE)
      )?.document
    ).toEqual({ title: 'X', tag: 't' });
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'X', tag: 't2' });
  });

  it('ignores an older read that ends after a save', async () => {
    render(admin());
    await fill(await titleInput(), 'X');
    const endRead = await slowRead();
    await press('save');
    await endRead();

    expect(await titleInput()).toHaveValue('X');
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'X', tag: 't2' });
  });

  it('ignores an older read that ends after a save with typing during it', async () => {
    render(admin());
    await fill(await titleInput(), 'X');
    const endRead = await slowRead();
    const save = await slowSave();
    await fill(await titleInput(), 'XY');
    await save.finish();
    await endRead();
    await press('discard');

    expect(await titleInput()).toHaveValue('X');
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'X', tag: 't2' });
  });

  it('records the document that a refused save read, and the resumed edits', async () => {
    render(
      admin(
        PAGE,
        syncCollection,
        <>
          <DocumentForm />
          <Toaster />
        </>
      )
    );
    const save = () =>
      userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await fill(await titleInput(), 'M');
    refusal = { title: 'A', tag: 'theirs' };
    await save();
    await settle();
    expect(await titleInput()).toHaveValue('A');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Resume' })
    );
    await settle();
    expect(await titleInput()).toHaveValue('M');
    await save();
    await settle();
    expect(files[PAGE]).toEqual({ title: 'M', tag: 'theirs' });
    await fill(await titleInput(), 'M2');
    await save();
    await settle();
    expect(files[PAGE]).toEqual({ title: 'M2', tag: 'theirs' });
    await teammateSaves({ title: 'M', tag: 'theirs' });
    expect(await titleInput()).toHaveValue('M');
    await fill(await tagInput(), 't2');
    await save();
    await settle();

    expect(files[PAGE]).toEqual({ title: 'M', tag: 't2' });
  });

  it('keeps the Resume prompt words while a newer document waits', async () => {
    writeDraft(toFormId(PAGE), {
      values: { title: 'Kept', tag: 't' },
      baseline: { title: 'A', tag: 't' },
    });
    render(admin());
    await titleInput();
    await settle();
    expect(screen.getByTestId('cause')).toHaveTextContent('kept');
    await fill(await titleInput(), 'M');
    await teammateSaves({ title: 'T', tag: 't' });

    expect(screen.getByTestId('cause')).toHaveTextContent('kept');
  });

  it('keeps the edits through a rename and discards to the later document', async () => {
    const TO = 'content/posts/b.mdx';
    const view = render(admin());
    await fill(await titleInput(), 'M');
    files[TO] = files[PAGE];
    delete files[PAGE];
    await act(async () => {
      readFormStore().moveForm(toFormId(PAGE), toFormId(TO));
    });
    view.rerender(admin(TO));
    await settle();
    expect(await titleInput()).toHaveValue('M');
    await teammateSaves({ title: 'T', tag: 't' }, TO);
    expect(await titleInput()).toHaveValue('M');
    await press('discard');

    expect(await titleInput()).toHaveValue('T');
    await saveTag();
    expect(files[TO]).toEqual({ title: 'T', tag: 't2' });
  });

  it('shows the document, not the other user text, when the user changes', async () => {
    render(admin());
    await fill(await titleInput(), 'M');
    await act(async () => readFormStore().setUserId(toUserId('u2')));
    await settle();

    expect(await titleInput()).toHaveValue('A');
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'A', tag: 't2' });
  });

  it('keeps the edits on their template and discards to the new one', async () => {
    const templated: CollectionSchema = {
      name: 'post',
      path: 'content/posts',
      format: 'mdx',
      templates: [
        { name: 'one', fields: syncCollection.fields },
        { name: 'two', fields: syncCollection.fields },
      ],
    };
    files[PAGE] = { _template: 'one', title: 'A', tag: 't' };
    render(admin(PAGE, templated));
    await fill(await titleInput(), 'M');
    await teammateSaves({ _template: 'two', title: 'T', tag: 't' });
    expect(await titleInput()).toHaveValue('M');
    await press('discard');

    expect(await titleInput()).toHaveValue('T');
    await saveTag();
    expect(files[PAGE]).toEqual({ _template: 'two', title: 'T', tag: 't2' });
  });

  it('never registers the old branch document on a new branch', async () => {
    render(admin());
    await fill(await titleInput(), 'M');
    await act(async () => readFormStore().setBranch('b2'));
    await settle();
    expect(useFormStore.getState().forms[toFormId(PAGE)]).toBeUndefined();
    await act(async () => {
      queryClient.setQueryData(contentKeys.document('post', PAGE), {
        path: PAGE,
        document: { title: 'Z', tag: 't' },
      });
    });
    await settle();

    expect(await titleInput()).toHaveValue('Z');
    expect(useFormStore.getState().forms[toFormId(PAGE)]?.values).toEqual({
      title: 'Z',
      tag: 't',
    });
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'Z', tag: 't2' });
  });

  const requiredTitle: CollectionSchema = {
    ...syncCollection,
    fields: [
      {
        name: 'title',
        type: 'string',
        label: 'Title',
        validators: [required()],
      },
      { name: 'tag', type: 'string', label: 'Tag' },
    ],
  };
  const emptyTheTitle = async () => {
    await fill(await titleInput(), '');
    fireEvent.blur(await titleInput());
    await settle();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  };

  it('keeps a live error until the form takes the newer document', async () => {
    render(admin(PAGE, requiredTitle));
    await emptyTheTitle();
    await teammateSaves({ title: 'T', tag: 't' });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(await titleInput()).toHaveValue('');
    await press('discard');

    expect(await titleInput()).toHaveValue('T');
    expect(screen.queryByRole('alert')).toBeNull();
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'T', tag: 't2' });
  });

  it('drops an old error when the branch goes', async () => {
    render(admin(PAGE, requiredTitle));
    await emptyTheTitle();
    await act(async () => readFormStore().setBranch('b2'));
    await act(async () => {
      queryClient.setQueryData(contentKeys.document('post', PAGE), {
        path: PAGE,
        document: { title: 'Z', tag: 't' },
      });
    });
    await settle();

    expect(await titleInput()).toHaveValue('Z');
    expect(screen.queryByRole('alert')).toBeNull();
    await saveTag();
    expect(files[PAGE]).toEqual({ title: 'Z', tag: 't2' });
  });

  describe('values inside other values', () => {
    const paragraph = (text: string) => ({
      type: 'root',
      children: [{ type: 'p', children: [{ type: 'text', text }] }],
    });
    const nested: CollectionSchema = {
      ...syncCollection,
      fields: [
        ...syncCollection.fields,
        t.object({
          name: 'seo',
          label: 'Seo',
          fields: [t.string({ name: 'desc', label: 'Desc' })],
        }),
        t.array({
          name: 'links',
          label: 'Links',
          fields: [t.string({ name: 'desc', label: 'Desc' })],
        }),
        { name: 'on', type: 'boolean', label: 'On' },
        { name: 'body', type: 'rich-text', label: 'Body' },
      ],
    };
    const cases = [
      {
        address: toFieldAddress('seo.desc'),
        before: 'a',
        after: 'b',
        typedOver: 'c',
      },
      {
        address: toFieldAddress('links.0.desc'),
        before: 'a',
        after: 'b',
        typedOver: 'c',
      },
      {
        address: toFieldAddress('on'),
        before: false,
        after: true,
        typedOver: false,
      },
      {
        address: toFieldAddress('body'),
        before: 'a',
        after: 'b',
        typedOver: 'c',
      },
    ];

    type Case = (typeof cases)[number];

    const typed = (address: FieldAddress, value: unknown) =>
      address === 'body' ? paragraph(String(value)) : value;

    const holding = (address: FieldAddress, value: unknown, tag = 't') => {
      const [name] = address.split('.');
      if (name === 'seo') return { title: 'A', tag, seo: { desc: value } };
      if (name === 'links') {
        return { title: 'A', tag, links: [{ desc: value }] };
      }
      return { title: 'A', tag, [name]: value };
    };

    const probeFor = ({ address, before, after, typedOver }: Case) => {
      function ValueProbe() {
        const methods = useFormContext();
        const set = (value: unknown) =>
          methods.setValue(address, typed(address, value), {
            shouldDirty: true,
          });
        return (
          <>
            <SyncProbes />
            <button type='button' onClick={() => set(after)}>
              change
            </button>
            <button type='button' onClick={() => set(before)}>
              undo
            </button>
            <button type='button' onClick={() => set(typedOver)}>
              type over
            </button>
            <span data-testid='value'>
              {JSON.stringify(methods.watch(address))}
            </span>
          </>
        );
      }
      return () => (use(FormScopeContext) ? <ValueProbe /> : null);
    };

    const expectSaved = async (address: FieldAddress, value: unknown) => {
      expect(screen.getByTestId('value')).toHaveTextContent(
        address === 'body' ? `"${value}"` : JSON.stringify(value)
      );
      await saveTag();
      const stored =
        address === 'body' ? expect.stringContaining(String(value)) : value;
      // The save writes the empty value of each unset field with a default.
      expect(files[PAGE]).toEqual({
        on: false,
        body: '',
        ...holding(address, stored, 't2'),
      });
    };

    it.each(cases)(
      'shows a teammate save of $address that equals the undone value',
      async (entry) => {
        const { address, before, after } = entry;
        const Probe = probeFor(entry);
        files[PAGE] = holding(address, before);
        const view = render(admin(PAGE, nested, <Probe />));
        await titleInput();
        await press('change');
        view.rerender(admin('', nested, <Probe />));
        await settle();
        view.rerender(admin(PAGE, nested, <Probe />));
        await settle();
        await press('undo');
        await teammateSaves(holding(address, after));

        await expectSaved(address, after);
      }
    );

    it.each(cases)(
      'shows a revert of $address after typing during a save',
      async (entry) => {
        const { address, before } = entry;
        const Probe = probeFor(entry);
        files[PAGE] = holding(address, before);
        render(admin(PAGE, nested, <Probe />));
        await titleInput();
        await press('change');
        const save = await slowSave();
        await press('type over');
        await save.finish();
        await teammateSaves(holding(address, before));
        await press('discard');

        await expectSaved(address, before);
      }
    );
  });

  describe('while a slow afterSave runs', () => {
    const hooked = () => admin(PAGE, slow.collection);
    const phase = () => useFormStore.getState().saves[toFormId(PAGE)]?.phase;

    it('mounts the fields again at the write, not when the hook ends', async () => {
      const hook = deferred();
      slow.gate.after = hook.promise;
      render(hooked());
      await fill(await titleInput(), 'X');
      const first = seedKey();
      await press('save');
      expect(phase()).toBe('saving');
      const atWrite = seedKey();
      expect(atWrite).not.toBe(first);
      hook.release();
      await settle();

      expect(seedKey()).toBe(atWrite);
      await saveTag();
      expect(files[PAGE]).toEqual({ title: 'X', tag: 't2' });
    });

    it.each([true, false])(
      'shows each newer document at once, typing after it: %s',
      async (typed) => {
        const hook = deferred();
        slow.gate.after = hook.promise;
        render(hooked());
        await fill(await titleInput(), 'X');
        await press('save');
        expect(phase()).toBe('saving');
        for (const title of ['T1', 'T']) {
          await teammateSaves({ title, tag: 't' });
          expect(await titleInput()).toHaveValue(title);
        }
        if (typed) await fill(await tagInput(), 't2');
        hook.release();
        await settle();

        await saveTag(typed ? 't3' : 't2');
        expect(files[PAGE]).toEqual({
          title: 'T',
          tag: typed ? 't3' : 't2',
        });
      }
    );
  });

  describe('two tabs with unsaved edits', () => {
    const otherTabStores = () =>
      writeDraft(toFormId(PAGE), {
        values: { title: 'M2', tag: 't' },
        baseline: { title: 'A', tag: 't' },
      });
    const stored = () => readDraft(toFormId(PAGE))?.values.title;

    it('leaves the other tab draft alone on leave and return', async () => {
      const view = render(admin());
      await fill(await titleInput(), 'M1');
      expect(stored()).toBe('M1');
      otherTabStores();
      await leaveAndReturn(view);

      expect(await titleInput()).toHaveValue('M1');
      expect(stored()).toBe('M2');
      await fill(await titleInput(), 'M3');
      expect(stored()).toBe('M3');
      await saveTag();
      expect(files[PAGE]).toEqual({ title: 'M3', tag: 't2' });
    });

    it('brings the other tab text back after a teammate save and a reload', async () => {
      const view = render(admin());
      await fill(await titleInput(), 'M1');
      otherTabStores();
      await teammateSaves({ title: 'T', tag: 't' });
      expect(await titleInput()).toHaveValue('M1');
      expect(stored()).toBe('M2');
      view.unmount();
      await act(async () => simulateReload());
      queryClient = makeQueryClient();
      expect(stored()).toBe('M2');
      render(admin());
      await settle();
      expect(await titleInput()).toHaveValue('T');
      await press('resume');

      expect(await titleInput()).toHaveValue('M2');
      await press('save');
      expect(files[PAGE]).toEqual({ title: 'M2', tag: 't' });
    });
  });
});
