import { QueryClient } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from '@tinacms/ui/components/sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import type { ContentProvider, DocumentEntry } from '../core/content/contract';
import {
  defineHook,
  defineHooksPlugin,
  defineServerHook,
} from '../core/form/hooks';
import { definePlugin } from '../core/plugin';
import type { CollectionSchema } from '../core/schema/types';
import { contentKeys, useDocument } from '../editor/content-queries';
import { TinaProvider } from '../editor/index';
import { readDraft, readWaitingDrafts, writeDraft } from '../form/drafts';
import { toFormId, useFormStatus } from '../form/form-store';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import { DocumentForm } from './document-form';
import { DocumentScope } from './document-scope';
import { connectionOf } from '../test/connection';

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

describe('DocumentScope on a cached document with a draft marked new', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('ends the mark of a stored copy when a file holds the path', async () => {
    const id = toFormId(path);
    writeDraft(id, { values: { title: 'Mine' }, baseline: {}, new: true });
    render(host(makeQueryClient()));
    await screen.findByLabelText(/^Title\b/);

    await waitFor(() =>
      expect(readWaitingDrafts(id)).toEqual([
        { values: { title: 'Mine' }, baseline: {} },
      ])
    );
    expect(readDraft(id)).toBeUndefined();
  });

  it('ends the mark of a held draft once a read confirms the file', async () => {
    const id = toFormId(path);
    const queryClient = makeQueryClient();
    queryClient.setQueryData(
      contentKeys.document(collection.name, path),
      ON_LOAD
    );
    await queryClient.invalidateQueries();
    writeDraft(id, { values: { title: 'Mine' }, baseline: {}, new: true });
    const real = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key.endsWith('#waiting')) throw new Error('quota');
      real(key, value);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let answer = (_entry: DocumentEntry) => {};
    const read = new Promise<DocumentEntry>((resolve) => {
      answer = resolve;
    });
    render(
      host(
        queryClient,
        configReading(() => read)
      )
    );
    await screen.findByLabelText(/^Title\b/);
    expect(readDraft(id)?.new).toBe(true);

    await act(async () => answer(ON_LOAD));

    await waitFor(() => expect(readDraft(id)?.new).toBeUndefined());
    expect(readDraft(id)?.values).toEqual({ title: 'Mine' });
  });
});

describe('DocumentScope on a cached document whose file is gone', () => {
  afterEach(() => localStorage.clear());

  it('keeps the new mark of a new-document draft at that path', async () => {
    const id = toFormId(path);
    const queryClient = makeQueryClient();
    queryClient.setQueryData(
      contentKeys.document(collection.name, path),
      ON_LOAD
    );
    await queryClient.invalidateQueries();
    writeDraft(id, { values: { title: 'Mine' }, baseline: {}, new: true });
    render(
      host(
        queryClient,
        configReading(async () => null)
      )
    );
    await waitFor(() =>
      expect(screen.getByTestId('cached')).toHaveTextContent(/^$/)
    );

    const copies = [readDraft(id), ...readWaitingDrafts(id)].filter(Boolean);
    expect(copies.map((copy) => copy?.new)).toEqual([true]);
  });
});
