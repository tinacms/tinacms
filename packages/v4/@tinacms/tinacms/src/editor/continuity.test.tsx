import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useReducer, useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import { toFieldAddress } from '../core/field/address';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { toUserId } from '../core/auth/contract';
import { readDraft, readWaitingDrafts, writeDraft } from '../form/drafts';
import {
  type FormId,
  type FormStore,
  formStatus,
  isEdited,
  readFormStore,
  toFormId,
  useFormErrors,
  useFormStore,
  useFormValues,
} from '../form/form-store';
import { t } from '../index';
import { max, min, required } from '../plugins/fields';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import arrayFieldPlugin from '../plugins/fields/array/array-field.plugin';
import objectFieldPlugin from '../plugins/fields/object/object-field.plugin';
import { LabelledFields } from '../test/labelled-fields';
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
import { simulateReload } from '../test/simulate-reload';

const errorsOf = (forms: FormStore['forms'], formId: FormId) => {
  const scope = forms[formId];
  return isEdited(scope) ? scope.errors : undefined;
};
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import {
  Field,
  FormProvider,
  type SaveHandler,
  TinaProvider,
  useDiscardEdits,
  useFormId,
  useFormSave,
  useFormSeedKey,
  useFormStatus,
  useStaleDraft,
} from './index';
import { currentToastScope, retryAfterSave } from './save-pipeline';

const NO_COLLECTIONS = { collections: [] };

const collection: CollectionSchema = {
  name: 'post',
  format: 'mdx',
  fields: [
    t.string({
      name: 'title',
      label: 'Title',
      validators: [required(), min(3), max(20)],
    }),
  ],
};

const pathA = 'content/posts/a.mdx';
const pathB = 'content/posts/b.mdx';
const title = toFieldAddress('title');

function StatusProbe() {
  return <span data-testid='status'>{useFormStatus(useFormId())}</span>;
}

function SaveProbe() {
  const save = useFormSave();
  return (
    <button type='button' onClick={() => void save()}>
      save
    </button>
  );
}

function DiscardProbe() {
  const discard = useDiscardEdits();
  return (
    <button type='button' onClick={discard}>
      discard
    </button>
  );
}

function StaleDraftProbe() {
  const stale = useStaleDraft();
  if (!stale) return null;
  return (
    <>
      <button type='button' onClick={stale.resume}>
        resume
      </button>
      <button type='button' onClick={() => stale.discard(stale.copies)}>
        dismiss
      </button>
    </>
  );
}

function SeedKeyProbe() {
  return <span data-testid='seed'>{useFormSeedKey()}</span>;
}

const providerFor = (
  path: string,
  document: TinaDocument,
  onSave?: SaveHandler
) => (
  <TinaProvider
    config={asResolvedConfig({
      plugins: [stringFieldPlugin, coreValidatorsPlugin],
      schema: NO_COLLECTIONS,
    })}
  >
    <FormProvider
      key={path}
      collection={collection}
      path={path}
      document={document}
      onSave={onSave}
    >
      <LabelledFields />
      <StatusProbe />
      <SaveProbe />
      <DiscardProbe />
      <SeedKeyProbe />
      <StaleDraftProbe />
    </FormProvider>
  </TinaProvider>
);

describe('form continuity across mounts', () => {
  it('re-adopts kept edits into a fresh RHF instance, still dirty', async () => {
    const { unmount } = render(providerFor(pathA, { title: 'Hello' }));
    const input = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(input, '!');
    unmount();

    render(providerFor(pathA, { title: 'Hello' }));
    const revisited = await screen.findByLabelText(/^Title\b/);
    expect(revisited).toHaveValue('Hello!');
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
  });

  it('a saved form re-mounts clean on its saved values', async () => {
    let stored: TinaDocument = { title: 'Hello' };
    const onSave: SaveHandler = (document) => {
      stored = document;
    };
    const { unmount } = render(providerFor(pathA, stored, onSave));
    const input = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(input, '!');
    await userEvent.click(screen.getByText('save'));
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('clean')
    );
    unmount();

    render(providerFor(pathA, stored, onSave));
    const revisited = await screen.findByLabelText(/^Title\b/);
    expect(revisited).toHaveValue('Hello!');
    expect(screen.getByTestId('status')).toHaveTextContent('clean');
  });

  it('switching A → B → A keeps A’s edits while B stays pristine', async () => {
    const { rerender } = render(providerFor(pathA, { title: 'Doc A' }));
    const inputA = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(inputA, ' edited');

    rerender(providerFor(pathB, { title: 'Doc B' }));
    const inputB = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(inputB).toHaveValue('Doc B'));
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');

    rerender(providerFor(pathA, { title: 'Doc A' }));
    const backOnA = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(backOnA).toHaveValue('Doc A edited'));
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
  });

  it('saving B is never blocked by A’s invalid kept edits — and A re-derives its error', async () => {
    const onSave = vi.fn();
    const { rerender } = render(providerFor(pathA, { title: 'Doc A' }, onSave));
    const inputA = await screen.findByLabelText(/^Title\b/);
    await userEvent.clear(inputA);
    await userEvent.type(inputA, 'x');
    await userEvent.tab();
    await screen.findByText('Title must be at least 3 characters');

    rerender(providerFor(pathB, { title: 'Doc B' }, onSave));
    const inputB = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(inputB).toHaveValue('Doc B'));
    await userEvent.type(inputB, ' two');
    await userEvent.click(screen.getByText('save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith({ title: 'Doc B two' });

    rerender(providerFor(pathA, { title: 'Doc A' }, onSave));
    const backOnA = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(backOnA).toHaveValue('x'));
    await waitFor(() =>
      expect(
        errorsOf(useFormStore.getState().forms, toFormId(pathA))?.[title]
      ).toEqual(['Title must be at least 3 characters'])
    );
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
  });

  it('a pristine kept scope never shadows changed document content', async () => {
    const { unmount } = render(providerFor(pathA, { title: 'Old content' }));
    const input = await screen.findByLabelText(/^Title\b/);
    expect(input).toHaveValue('Old content');
    unmount();

    render(providerFor(pathA, { title: 'New content' }));
    const revisited = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(revisited).toHaveValue('New content'));
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
  });

  it('a clean kept scope never shadows changed document content', async () => {
    const { unmount } = render(
      providerFor(pathA, { title: 'Old content' }, () => {})
    );
    const input = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(input, '!');
    await userEvent.click(screen.getByText('save'));
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('clean')
    );
    unmount();

    render(providerFor(pathA, { title: 'New content' }, () => {}));
    const revisited = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(revisited).toHaveValue('New content'));
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
  });

  it('a clean re-mount takes content that changes after the re-mount', async () => {
    const { unmount } = render(
      providerFor(pathA, { title: 'Hello' }, () => {})
    );
    await userEvent.type(await screen.findByLabelText(/^Title\b/), '!');
    await userEvent.click(screen.getByText('save'));
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('clean')
    );
    unmount();

    const { rerender } = render(
      providerFor(pathA, { title: 'Hello!' }, () => {})
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!')
    );
    expect(screen.getByTestId('status')).toHaveTextContent('clean');

    rerender(providerFor(pathA, { title: 'Changed on disk' }, () => {}));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Changed on disk')
    );
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
  });

  it('a document swap under kept edits keeps the edits', async () => {
    const { unmount } = render(providerFor(pathA, { title: 'Doc A' }));
    await userEvent.type(await screen.findByLabelText(/^Title\b/), ' edited');
    unmount();

    const { rerender } = render(providerFor(pathA, { title: 'Doc A' }));
    const revisited = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(revisited).toHaveValue('Doc A edited'));
    rerender(providerFor(pathA, { title: 'Reloaded from disk' }));
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Doc A edited');
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
  });

  it('re-adoption never clobbers kept errors, not even pre-derivation', async () => {
    const formIdA = toFormId(pathA);
    const { unmount } = render(providerFor(pathA, { title: 'Doc A' }));
    const inputA = await screen.findByLabelText(/^Title\b/);
    await userEvent.clear(inputA);
    await userEvent.type(inputA, 'x');
    await waitFor(() =>
      expect(errorsOf(useFormStore.getState().forms, formIdA)?.[title]).toEqual(
        ['Title must be at least 3 characters']
      )
    );
    unmount();

    const seen: unknown[] = [];
    const unsubscribe = useFormStore.subscribe((state, previous) => {
      const errors = errorsOf(state.forms, formIdA);
      if (errors !== errorsOf(previous.forms, formIdA)) seen.push(errors);
    });
    render(providerFor(pathA, { title: 'Doc A' }));
    await waitFor(() =>
      expect(errorsOf(useFormStore.getState().forms, formIdA)?.[title]).toEqual(
        ['Title must be at least 3 characters']
      )
    );
    unsubscribe();
    expect(
      seen.every((errors) => errors != null && Object.keys(errors).length > 0)
    ).toBe(true);
    expect(errorsOf(useFormStore.getState().forms, formIdA)?.[title]).toEqual([
      'Title must be at least 3 characters',
    ]);
  });

  it('mirrored errors survive the unmount and report from anywhere', async () => {
    const formIdA = toFormId(pathA);
    const { rerender } = render(providerFor(pathA, { title: 'Doc A' }));
    const inputA = await screen.findByLabelText(/^Title\b/);
    await userEvent.clear(inputA);
    await userEvent.type(inputA, 'x');
    await waitFor(() =>
      expect(errorsOf(useFormStore.getState().forms, formIdA)?.[title]).toEqual(
        ['Title must be at least 3 characters']
      )
    );

    await userEvent.type(inputA, 'yz');
    await waitFor(() =>
      expect(
        errorsOf(useFormStore.getState().forms, formIdA)?.[title]
      ).toBeUndefined()
    );
    await userEvent.clear(inputA);
    await userEvent.type(inputA, 'x');
    await waitFor(() =>
      expect(errorsOf(useFormStore.getState().forms, formIdA)?.[title]).toEqual(
        ['Title must be at least 3 characters']
      )
    );

    rerender(providerFor(pathB, { title: 'Doc B' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Doc B')
    );
    expect(errorsOf(useFormStore.getState().forms, formIdA)?.[title]).toEqual([
      'Title must be at least 3 characters',
    ]);
  });
});

const unkeyedHost = (
  path: string,
  document: TinaDocument,
  onSave?: SaveHandler
) => (
  <TinaProvider
    config={asResolvedConfig({
      plugins: [stringFieldPlugin, coreValidatorsPlugin],
      schema: NO_COLLECTIONS,
    })}
  >
    <FormProvider
      collection={collection}
      path={path}
      document={document}
      onSave={onSave}
    >
      <LabelledFields />
      <StatusProbe />
      <SaveProbe />
    </FormProvider>
  </TinaProvider>
);

describe('unkeyed document switches (same FormProvider instance)', () => {
  it('identical-content documents still reset — edits never save under the other path', async () => {
    const onSave = vi.fn();
    const { rerender } = render(unkeyedHost(pathA, { title: 'Same' }, onSave));
    const input = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(input, ' edited');

    rerender(unkeyedHost(pathB, { title: 'Same' }, onSave));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Same')
    );
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');

    await userEvent.click(screen.getByText('save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith({ title: 'Same' });
  });

  it('a switch never bleeds the outgoing form’s errors into the incoming scope', async () => {
    const formIdB = toFormId(pathB);
    useFormStore.getState().registerForm(formIdB, { [title]: 'Doc B' });
    useFormStore.getState().setFieldValue(formIdB, title, 'xy');
    useFormStore.getState().setFieldErrors(formIdB, {
      [title]: ['Title must be at least 3 characters'],
    });

    const { rerender } = render(unkeyedHost(pathA, { title: 'Doc A' }));
    const inputA = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(inputA, ' with far too long a title');
    await waitFor(() =>
      expect(
        errorsOf(useFormStore.getState().forms, toFormId(pathA))?.[title]
      ).toContain('Title must be at most 20 characters')
    );

    const seen: unknown[] = [];
    const unsubscribe = useFormStore.subscribe((state, previous) => {
      const errors = errorsOf(state.forms, formIdB);
      if (errors !== errorsOf(previous.forms, formIdB)) seen.push(errors);
    });
    rerender(unkeyedHost(pathB, { title: 'Doc B' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('xy')
    );
    await waitFor(() =>
      expect(errorsOf(useFormStore.getState().forms, formIdB)?.[title]).toEqual(
        ['Title must be at least 3 characters']
      )
    );
    unsubscribe();

    expect(
      seen.every(
        (errors) =>
          errors != null &&
          Object.keys(errors).length > 0 &&
          !JSON.stringify(errors).includes('at most')
      )
    ).toBe(true);
    expect(errorsOf(useFormStore.getState().forms, formIdB)?.[title]).toEqual([
      'Title must be at least 3 characters',
    ]);
    expect(
      errorsOf(useFormStore.getState().forms, toFormId(pathA))?.[title]
    ).toContain('Title must be at most 20 characters');

    const inputB = screen.getByLabelText(/^Title\b/);
    await userEvent.clear(inputB);
    await userEvent.type(inputB, 'now far too long for the max rule');
    await waitFor(() =>
      expect(
        errorsOf(useFormStore.getState().forms, formIdB)?.[title]
      ).toContain('Title must be at most 20 characters')
    );
  });
});

describe('useFormValues', () => {
  it('reports undefined for an unopened form, then live values', () => {
    const formId = toFormId(pathA);
    const { result } = renderHook(() => useFormValues(formId));
    expect(result.current).toBeUndefined();

    act(() => {
      useFormStore.getState().registerForm(formId, { [title]: 'Hello' });
    });
    expect(result.current).toEqual({ title: 'Hello' });

    act(() => {
      useFormStore.getState().setFieldValue(formId, title, 'Edited');
    });
    expect(result.current).toEqual({ title: 'Edited' });
  });
});

describe('discarding edits', () => {
  it('puts RHF and the store back on the loaded content, under a new seed', async () => {
    render(providerFor(pathA, { title: 'Hello' }));
    const input = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(input, '!');
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
    const seed = screen.getByTestId('seed').textContent;

    await userEvent.click(screen.getByText('discard'));

    await waitFor(() => expect(input).toHaveValue('Hello'));
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
    expect(screen.getByTestId('seed').textContent).not.toBe(seed);
  });

  it('returns a saved form to what was saved, and not to what was loaded', async () => {
    render(providerFor(pathA, { title: 'Hello' }, () => {}));
    const input = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(input, ' one');
    await userEvent.click(screen.getByText('save'));
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('clean')
    );

    await userEvent.type(input, ' two');
    await userEvent.click(screen.getByText('discard'));
    await waitFor(() => expect(input).toHaveValue('Hello one'));
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
  });

  it('takes the validation errors of the discarded edits with them', async () => {
    render(providerFor(pathA, { title: 'Hello' }));
    const input = await screen.findByLabelText(/^Title\b/);
    await userEvent.clear(input);
    await userEvent.type(input, 'x');
    await userEvent.tab();
    await screen.findByText('Title must be at least 3 characters');

    await userEvent.click(screen.getByText('discard'));
    await waitFor(() => expect(input).toHaveValue('Hello'));
    expect(
      screen.queryByText('Title must be at least 3 characters')
    ).toBeNull();
    expect(errorsOf(useFormStore.getState().forms, toFormId(pathA))).toBe(
      undefined
    );
  });

  it('does nothing to a form with no edits, and reseeds no editor', async () => {
    render(providerFor(pathA, { title: 'Hello' }));
    const input = await screen.findByLabelText(/^Title\b/);
    const seed = screen.getByTestId('seed').textContent;

    await userEvent.click(screen.getByText('discard'));

    expect(input).toHaveValue('Hello');
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
    expect(screen.getByTestId('seed').textContent).toBe(seed);
  });

  it('keeps the discarded form out of the way of another open form', async () => {
    const { rerender } = render(providerFor(pathA, { title: 'Doc A' }));
    await userEvent.type(await screen.findByLabelText(/^Title\b/), ' edited');

    rerender(providerFor(pathB, { title: 'Doc B' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Doc B')
    );
    await userEvent.type(screen.getByLabelText(/^Title\b/), ' edited');
    await userEvent.click(screen.getByText('discard'));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Doc B')
    );

    rerender(providerFor(pathA, { title: 'Doc A' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Doc A edited')
    );
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
  });
});

describe('useFormErrors', () => {
  it('reports {} for unregistered and pristine forms with a stable identity', () => {
    const formId = toFormId(pathA);
    const { result, rerender } = renderHook(() => useFormErrors(formId));
    expect(result.current).toEqual({});
    const unregistered = result.current;

    act(() => {
      useFormStore.getState().registerForm(formId, { [title]: 'Hello' });
    });
    rerender();
    expect(result.current).toBe(unregistered);
  });

  it('reports the mirrored map for an edited form and follows clears', () => {
    const formId = toFormId(pathA);
    const { result } = renderHook(() => useFormErrors(formId));
    act(() => {
      useFormStore.getState().registerForm(formId, { [title]: 'Hello' });
      useFormStore.getState().setFieldValue(formId, title, 'x');
      useFormStore
        .getState()
        .setFieldErrors(formId, { [title]: ['Too short'] });
    });
    expect(result.current).toEqual({ [title]: ['Too short'] });

    act(() => {
      useFormStore.getState().setFieldErrors(formId, {});
    });
    expect(result.current).toEqual({});
  });
});

describe('form drafts across a reload', () => {
  const typeAndReload = async () => {
    const { unmount } = render(providerFor(pathA, { title: 'Hello' }));
    await userEvent.type(await screen.findByLabelText(/^Title\b/), '!');
    unmount();
    act(simulateReload);
  };

  it('opens on the file after a reload and waits for Resume, never applying the draft', async () => {
    await typeAndReload();
    render(providerFor(pathA, { title: 'Hello' }));
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Hello');
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
    expect(screen.getByText('resume')).toBeVisible();
    expect(readDraft(toFormId(pathA))).toBeUndefined();
    expect(readWaitingDrafts(toFormId(pathA))).toHaveLength(1);
  });

  it('opens a draft of an older file on the file and offers to resume it', async () => {
    await typeAndReload();
    let stored: TinaDocument = { title: 'Changed' };
    const onSave: SaveHandler = (document) => {
      stored = document;
    };
    render(providerFor(pathA, stored, onSave));
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Changed');
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');

    await userEvent.click(screen.getByText('resume'));
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!');
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
    expect(screen.queryByText('resume')).toBeNull();

    await userEvent.click(screen.getByText('save'));
    await waitFor(() => expect(stored).toEqual({ title: 'Hello!' }));
  });

  it('removes every waiting copy when the editor discards, and keeps what was typed since', async () => {
    await typeAndReload();
    render(providerFor(pathA, { title: 'Changed' }));
    await userEvent.type(await screen.findByLabelText(/^Title\b/), '?');
    await userEvent.click(await screen.findByText('dismiss'));
    expect(screen.queryByText('resume')).toBeNull();
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Changed?');
    expect(readWaitingDrafts(toFormId(pathA))).toEqual([]);
    expect(readDraft(toFormId(pathA))?.values).toEqual({ title: 'Changed?' });
  });

  it('keeps the waiting copy and its prompt while the editor types', async () => {
    await typeAndReload();
    const waiting = readDraft(toFormId(pathA));
    render(providerFor(pathA, { title: 'Changed' }));
    await screen.findByText('resume');
    await userEvent.type(screen.getByLabelText(/^Title\b/), '?');
    expect(screen.getByText('resume')).toBeVisible();
    expect(readWaitingDrafts(toFormId(pathA))).toEqual([waiting]);
    expect(readDraft(toFormId(pathA))?.values).toEqual({ title: 'Changed?' });
    await userEvent.type(screen.getByLabelText(/^Title\b/), '{Backspace}');
    expect(screen.getByText('resume')).toBeVisible();
    expect(readWaitingDrafts(toFormId(pathA))).toEqual([waiting]);
  });

  it('keeps what was typed under the prompt and stores the draft value as a leftover copy', async () => {
    await typeAndReload();
    render(providerFor(pathA, { title: 'Changed' }));
    await screen.findByText('resume');
    await userEvent.type(screen.getByLabelText(/^Title\b/), '?');
    await userEvent.click(screen.getByText('resume'));
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Changed?');
    expect(readDraft(toFormId(pathA))?.values).toEqual({ title: 'Changed?' });
    expect(readWaitingDrafts(toFormId(pathA))).toEqual([
      {
        values: { title: 'Hello!' },
        baseline: { title: 'Changed' },
        leftover: true,
      },
    ]);
  });

  it('removes a copy that equals the file, with no prompt', async () => {
    await typeAndReload();
    render(providerFor(pathA, { title: 'Hello!' }));
    await screen.findByLabelText(/^Title\b/);
    expect(screen.queryByText('resume')).toBeNull();
    expect(readWaitingDrafts(toFormId(pathA))).toEqual([]);
    expect(readDraft(toFormId(pathA))).toBeUndefined();
  });
});

describe('a page around FormProvider', () => {
  const pagePath = 'content/posts/a.mdx';
  const start: TinaDocument = { title: 'A', tag: 't' };
  const theirs: TinaDocument = { title: 'T', tag: 't' };
  const config = asResolvedConfig({
    plugins: [stringFieldPlugin, coreValidatorsPlugin],
    schema: NO_COLLECTIONS,
  });

  type Passes = 'stable' | 'inline' | 'updates';
  type Returns = 'nothing' | 'the entry';

  const openPage = (passes: Passes, returns: Returns) => {
    const saved: TinaDocument[] = [];
    let writing: Promise<void> | undefined;
    let pass = (_: TinaDocument) => {};
    let rerender = () => {};
    let show = (_: boolean) => {};

    function Page() {
      const [document, setDocument] = useState(start);
      const [, bump] = useReducer((count: number) => count + 1, 0);
      const [shown, setShown] = useState(true);
      pass = setDocument;
      rerender = bump;
      show = setShown;
      const onSave: SaveHandler = async (value) => {
        await writing;
        saved.push(value);
        bump();
        if (passes === 'updates') setDocument(value);
        return returns === 'the entry' ? { document: value } : undefined;
      };
      if (!shown) return null;
      return (
        <FormProvider
          collection={syncCollection}
          path={pagePath}
          document={passes === 'inline' ? { ...document } : document}
          onSave={onSave}
        >
          <SyncProbes />
        </FormProvider>
      );
    }
    render(
      <TinaProvider config={config}>
        <Page />
      </TinaProvider>
    );

    const settled = async (run: () => void) => {
      await act(async () => run());
      await settle();
    };
    return {
      saved,
      rerender: () => settled(() => rerender()),
      passes: (document: TinaDocument) => settled(() => pass(document)),
      leaveAndReturn: async () => {
        await settled(() => show(false));
        await settled(() => show(true));
      },
      slowSave: async () => {
        const write = deferred();
        writing = write.promise;
        await press('save');
        return async () => {
          writing = undefined;
          write.release();
          await settle();
        };
      },
    };
  };

  const pages = (['stable', 'inline', 'updates'] as const).flatMap((passes) =>
    (['nothing', 'the entry'] as const).map((returns) => ({ passes, returns }))
  );

  describe.each(pages)(
    'document $passes, onSave returns $returns',
    ({ passes, returns }) => {
      it('discards to the saved text', async () => {
        const page = openPage(passes, returns);
        await fill(await titleInput(), 'X');
        await press('save');
        await page.rerender();
        expect(await titleInput()).toHaveValue('X');
        await fill(await titleInput(), 'XY');
        await page.rerender();
        await press('discard');
        await page.rerender();

        expect(await titleInput()).toHaveValue('X');
        await saveTag();
        expect(page.saved.at(-1)).toEqual({ title: 'X', tag: 't2' });
      });

      it('discards to the saved text after leaving before the save', async () => {
        const page = openPage(passes, returns);
        await fill(await titleInput(), 'X');
        await page.leaveAndReturn();
        await press('save');
        await page.rerender();
        await fill(await titleInput(), 'XY');
        await press('discard');
        await page.rerender();

        expect(await titleInput()).toHaveValue('X');
        await saveTag();
        expect(page.saved.at(-1)).toEqual({ title: 'X', tag: 't2' });
      });

      it('discards to the saved text after leaving before the Discard', async () => {
        const page = openPage(passes, returns);
        await fill(await titleInput(), 'X');
        await press('save');
        await fill(await titleInput(), 'XY');
        await page.leaveAndReturn();
        await press('discard');
        await page.rerender();

        expect(await titleInput()).toHaveValue('X');
        await saveTag();
        expect(page.saved.at(-1)).toEqual({ title: 'X', tag: 't2' });
      });

      it('shows a newer document that arrives later', async () => {
        const page = openPage(passes, returns);
        await fill(await titleInput(), 'X');
        await press('save');
        await page.passes(theirs);

        expect(await titleInput()).toHaveValue('T');
        await saveTag();
        expect(page.saved.at(-1)).toEqual({ title: 'T', tag: 't2' });
      });

      it.each(['undo', 'discard'])(
        'holds a newer document under edits until %s',
        async (how) => {
          const page = openPage(passes, returns);
          await fill(await titleInput(), 'X');
          await page.passes(theirs);
          expect(await titleInput()).toHaveValue('X');
          if (how === 'undo') await fill(await titleInput(), 'A');
          else await press('discard');

          expect(await titleInput()).toHaveValue('T');
          await saveTag();
          expect(page.saved.at(-1)).toEqual({ title: 'T', tag: 't2' });
        }
      );

      it('keeps the text typed during a save until it is undone', async () => {
        const page = openPage(passes, returns);
        await fill(await titleInput(), 'X');
        const finish = await page.slowSave();
        await fill(await titleInput(), 'XY');
        await finish();
        await page.rerender();
        expect(await titleInput()).toHaveValue('XY');
        await fill(await titleInput(), 'X');
        await page.rerender();

        expect(await titleInput()).toHaveValue('X');
        await saveTag();
        expect(page.saved.at(-1)).toEqual({ title: 'X', tag: 't2' });
      });
    }
  );

  it.each(
    (['nothing', 'the entry'] as const).flatMap((returns) =>
      ['A', 'T'].flatMap((title) =>
        [true, false].map((loading) => ({ returns, title, loading }))
      )
    )
  )(
    "shows a teammate's $title after a return (onSave returns $returns, page loading: $loading)",
    async ({ returns, title, loading }) => {
      const page = openCustomPage(start, (value) =>
        returns === 'the entry' ? { document: value } : undefined
      );
      await fill(await titleInput(), 'X');
      await press('save');
      await page.leave();
      const teammate = { title, tag: 't' };
      await page.passes(loading ? undefined : teammate);
      await page.comeBack();
      if (loading) await page.passes(teammate);

      expect(await titleInput()).toHaveValue(title);
      await saveTag();
      expect(page.saved.at(-1)).toEqual({ title, tag: 't2' });
    }
  );

  it('takes a revert that arrived while the editor typed', async () => {
    const page = openPage('updates', 'the entry');
    await fill(await titleInput(), 'X');
    const finish = await page.slowSave();
    await fill(await titleInput(), 'XY');
    await finish();
    await page.passes(start);
    await fill(await titleInput(), 'X');

    expect(await titleInput()).toHaveValue('A');
    await saveTag();
    expect(page.saved.at(-1)).toEqual({ title: 'A', tag: 't2' });
  });

  it('shows the document when the user changes', async () => {
    const page = openPage('stable', 'nothing');
    await fill(await titleInput(), 'X');
    await act(async () => readFormStore().setUserId(toUserId('u2')));
    await settle();

    expect(await titleInput()).toHaveValue('A');
    await saveTag();
    expect(page.saved.at(-1)).toEqual({ title: 'A', tag: 't2' });
  });

  /** A page with its own `onSave`, which can pass a document itself. */
  const openCustomPage = (
    first: TinaDocument | undefined,
    handler?: (
      value: TinaDocument,
      pass: (document: TinaDocument) => void
    ) => ReturnType<SaveHandler>
  ) => {
    const saved: TinaDocument[] = [];
    let pass = (_: TinaDocument | undefined) => {};
    let show = (_: boolean) => {};
    function Page() {
      const [document, setDocument] = useState(first);
      const [shown, setShown] = useState(true);
      pass = setDocument;
      show = setShown;
      if (!shown) return null;
      return (
        <FormProvider
          collection={syncCollection}
          path={pagePath}
          document={document}
          onSave={(value) => {
            saved.push(value);
            return handler?.(value, setDocument);
          }}
        >
          <SyncProbes />
        </FormProvider>
      );
    }
    render(
      <TinaProvider config={config}>
        <Page />
      </TinaProvider>
    );
    const settled = async (run: () => void) => {
      await act(async () => run());
      await settle();
    };
    return {
      saved,
      passes: (document: TinaDocument | undefined) =>
        settled(() => pass(document)),
      leave: () => settled(() => show(false)),
      comeBack: () => settled(() => show(true)),
    };
  };
  const statusOfPage = () =>
    formStatus(useFormStore.getState().forms[toFormId(pagePath)]);

  const fullStorage = () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
  };

  it('shows the first document over text typed before it, on screen', async () => {
    const page = openCustomPage(undefined);
    await fill(await titleInput(), 'M');
    await page.passes(start);

    expect(await titleInput()).toHaveValue('A');
    expect(await tagInput()).toHaveValue('t');
    // Does nothing when no copy is offered.
    await press('resume');
    await saveTag();
    expect(page.saved.at(-1)).toEqual({ title: 'A', tag: 't2' });
  });

  it.each(
    (['before', 'after'] as const).flatMap((arrives) =>
      (['discard', 'undo'] as const).flatMap((how) =>
        [false, true].map((full) => ({ arrives, how, full }))
      )
    )
  )(
    'keeps early text after a return $arrives the document, until $how (storage full: $full)',
    async ({ arrives, how, full }) => {
      if (full) fullStorage();
      const page = openCustomPage(undefined);
      await fill(await titleInput(), 'M');
      await page.leave();
      if (arrives === 'before') await page.passes(start);
      await page.comeBack();
      if (arrives === 'after') await page.passes(start);
      expect(await titleInput()).toHaveValue('M');
      expect(statusOfPage()).toBe('dirty');
      if (how === 'undo') await fill(await titleInput(), '');
      else await press('discard');

      expect(await titleInput()).toHaveValue('A');
      await saveTag();
      expect(page.saved.at(-1)).toEqual({ title: 'A', tag: 't2' });
      vi.restoreAllMocks();
    }
  );

  it.each(['stays', 'leaves'])(
    'takes the first document after a save that fails: the editor %s',
    async (how) => {
      const write = deferred();
      let fails = true;
      const page = openCustomPage(undefined, async () => {
        if (fails) await write.promise;
      });
      await fill(await titleInput(), 'M');
      await press('save');
      if (how === 'leaves') {
        await page.leave();
        await page.comeBack();
      }
      await page.passes(start);
      expect(await titleInput()).toHaveValue('M');
      fails = false;
      write.fail(new Error('the disk is full'));
      await settle();
      expect(
        useFormStore.getState().saves[toFormId(pagePath)]?.phase ?? 'failed'
      ).toBe('failed');
      if (how === 'leaves') await press('discard');
      expect(await titleInput()).toHaveValue('A');
      await saveTag();

      expect(page.saved.at(-1)).toEqual({ title: 'A', tag: 't2' });
    }
  );

  it('takes the first document over text typed again after a Discard', async () => {
    const page = openCustomPage(undefined);
    await fill(await titleInput(), 'M');
    await press('discard');
    await fill(await titleInput(), 'N');
    await page.passes(start);
    await saveTag();

    expect(page.saved.at(-1)).toEqual({ title: 'A', tag: 't2' });
  });

  it('keeps the typed text after a return while the page has no document', async () => {
    const page = openCustomPage(undefined);
    await fill(await titleInput(), 'M');
    await page.leave();
    await page.comeBack();
    expect(await titleInput()).toHaveValue('M');
    await saveTag();

    expect(page.saved.at(-1)).toEqual({ title: 'M', tag: 't2' });
  });

  /** An `onSave` that passes a document, then resolves with nothing. */
  const passingPage = (
    passed: (value: TinaDocument) => TinaDocument,
    write: Promise<void>
  ) => {
    let first = true;
    return openCustomPage(start, async (value, pass) => {
      if (!first) return;
      first = false;
      pass(passed(value));
      await write;
    });
  };

  const lowerTitle = (value: TinaDocument) => ({
    ...value,
    title: String(value.title).toLowerCase(),
  });

  it('shows and sends the stored document passed during the save', async () => {
    const write = deferred();
    const page = passingPage(lowerTitle, write.promise);
    await fill(await titleInput(), 'XYZ');
    await press('save');
    expect(await titleInput()).toHaveValue('XYZ');
    write.release();
    await settle();

    expect(await titleInput()).toHaveValue('xyz');
    await saveTag();
    expect(page.saved.at(-1)).toEqual({ title: 'xyz', tag: 't2' });
  });

  it('ends a save that a test awaits inside act', async () => {
    const saved: TinaDocument[] = [];
    let save = async () => {};
    function Grab() {
      save = useFormSave();
      return <SyncProbes />;
    }
    render(
      <TinaProvider config={config}>
        <FormProvider
          collection={syncCollection}
          path={pagePath}
          document={start}
          onSave={(value) => {
            saved.push(value);
          }}
        >
          <Grab />
        </FormProvider>
      </TinaProvider>
    );
    await settle();

    await act(async () => save());
    expect(statusOfPage()).toBe('clean');
    await saveTag();
    expect(saved.at(-1)).toEqual({ title: 'A', tag: 't2' });
  });

  // Outside `act`, React renders the page later, as it does in a browser.
  it('takes a stored document passed just before onSave resolves', async () => {
    const write = deferred();
    let first = true;
    const page = openCustomPage(start, async (value, pass) => {
      if (!first) return;
      first = false;
      await write.promise;
      pass(lowerTitle(value));
    });
    await fill(await titleInput(), 'XYZ');
    await press('save');
    await fill(await tagInput(), 'typed');
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
    write.release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    vi.unstubAllGlobals();

    expect(await titleInput()).toHaveValue('xyz');
    await press('save');
    expect(page.saved.at(-1)).toEqual({ title: 'xyz', tag: 'typed' });
  });

  it.each(['save', 'discard'])(
    'keeps text typed in another field during that save, then %s',
    async (then) => {
      const write = deferred();
      const page = passingPage(lowerTitle, write.promise);
      await fill(await titleInput(), 'XYZ');
      await press('save');
      await fill(await tagInput(), 'typed');
      write.release();
      await settle();
      expect(await titleInput()).toHaveValue('xyz');
      expect(await tagInput()).toHaveValue('typed');
      if (then === 'save') {
        await press('save');
        expect(page.saved.at(-1)).toEqual({ title: 'xyz', tag: 'typed' });
      } else {
        await press('discard');
        expect(await tagInput()).toHaveValue('t');
      }
      await saveTag();

      expect(page.saved.at(-1)).toEqual({ title: 'xyz', tag: 't2' });
    }
  );

  it('keeps text typed over the same field during that save', async () => {
    const write = deferred();
    const page = passingPage(lowerTitle, write.promise);
    await fill(await titleInput(), 'XYZ');
    await press('save');
    await fill(await titleInput(), 'XYZW');
    write.release();
    await settle();
    expect(await titleInput()).toHaveValue('XYZW');
    await press('discard');

    expect(await titleInput()).toHaveValue('xyz');
    await saveTag();
    expect(page.saved.at(-1)).toEqual({ title: 'xyz', tag: 't2' });
  });

  it.each(['sent', 'old'])(
    'keeps the sent text when the page passes the %s document during the save',
    async (which) => {
      const write = deferred();
      const page = passingPage(
        (value) => (which === 'sent' ? { ...value } : { ...start }),
        write.promise
      );
      await fill(await titleInput(), 'X');
      await press('save');
      write.release();
      await settle();
      expect(await titleInput()).toHaveValue('X');
      await saveTag();

      expect(page.saved.at(-1)).toEqual({ title: 'X', tag: 't2' });
    }
  );

  it('drops a document that waits from before the save', async () => {
    const page = openCustomPage(start);
    await fill(await titleInput(), 'X');
    await page.passes(theirs);
    await press('save');
    expect(await titleInput()).toHaveValue('X');
    expect(statusOfPage()).toBe('clean');
    await saveTag();

    expect(page.saved.at(-1)).toEqual({ title: 'X', tag: 't2' });
  });

  it.each(['undo', 'discard'])(
    'takes a document that waits on %s, while the page has none',
    async (how) => {
      const page = openCustomPage(start);
      await fill(await titleInput(), 'M');
      await page.passes(theirs);
      await page.passes(undefined);
      expect(await titleInput()).toHaveValue('M');
      if (how === 'undo') await fill(await titleInput(), 'A');
      else await press('discard');
      expect(await titleInput()).toHaveValue('T');
      await saveTag();

      expect(page.saved.at(-1)).toEqual({ title: 'T', tag: 't2' });
    }
  );

  it('keeps the saved text of a page that then has no document', async () => {
    const page = openCustomPage(start);
    await fill(await titleInput(), 'X');
    await press('save');
    await page.passes(undefined);
    await fill(await titleInput(), 'XY');
    await press('discard');
    expect(await titleInput()).toHaveValue('X');
    await saveTag();

    expect(page.saved.at(-1)).toEqual({ title: 'X', tag: 't2' });
  });

  it.each(
    (['lands', 'fails'] as const).flatMap((end) =>
      (['nothing', 'the entry'] as const).map((returns) => ({ end, returns }))
    )
  )(
    'does not switch on a Discard while the write runs, then the write $end and onSave returns $returns',
    async ({ end, returns }) => {
      const write = deferred();
      let first = true;
      const page = openCustomPage(start, async (value) => {
        if (!first) return;
        first = false;
        await write.promise;
        return returns === 'the entry' ? { document: value } : undefined;
      });
      await fill(await titleInput(), 'X');
      await press('save');
      await page.passes(theirs);
      await press('discard');
      expect(await titleInput()).toHaveValue('A');
      if (end === 'lands') write.release();
      else write.fail(new Error('the disk is full'));
      await settle();
      if (end === 'lands') {
        expect(await titleInput()).toHaveValue('A');
        expect(statusOfPage()).toBe('dirty');
        await press('discard');
      }
      const title = end === 'lands' && returns === 'the entry' ? 'X' : 'T';
      expect(await titleInput()).toHaveValue(title);
      await saveTag();

      expect(page.saved.at(-1)).toEqual({ title, tag: 't2' });
    }
  );

  describe('two providers on one path', () => {
    const saved: TinaDocument[] = [];
    const other: TinaDocument = { title: 'B', tag: 't' };
    const two = (first: TinaDocument, second: TinaDocument) => (
      <TinaProvider config={config}>
        <FormProvider
          collection={syncCollection}
          path={pagePath}
          document={first}
        >
          <p>read only</p>
        </FormProvider>
        <FormProvider
          collection={syncCollection}
          path={pagePath}
          document={second}
          onSave={(value) => {
            saved.push(value);
          }}
        >
          <SyncProbes />
        </FormProvider>
      </TinaProvider>
    );

    it('saves what the second one shows', async () => {
      render(two(start, other));
      await settle();
      expect(await titleInput()).toHaveValue('B');
      await fill(await titleInput(), 'X');
      await press('save');
      expect(saved.at(-1)).toEqual({ title: 'X', tag: 't' });
      await fill(await titleInput(), 'XY');
      await press('discard');
      expect(await titleInput()).toHaveValue('X');
      await saveTag();

      expect(saved.at(-1)).toEqual({ title: 'X', tag: 't2' });
    });

    it.each([
      { which: 'first', title: 'A' },
      { which: 'second', title: 'T' },
    ])(
      'does not loop when the $which one gets a newer document',
      async ({ which, title }) => {
        const view = render(two(start, start));
        await settle();
        view.rerender(
          which === 'first' ? two(theirs, start) : two(start, theirs)
        );
        await settle();
        await saveTag();

        expect(saved.at(-1)).toEqual({ title, tag: 't2' });
      }
    );
  });

  describe('with a slow afterSave', () => {
    const slow = slowHook();
    const hooked = asResolvedConfig({
      plugins: [slow.plugin, stringFieldPlugin, coreValidatorsPlugin],
      schema: NO_COLLECTIONS,
    });
    const saved: TinaDocument[] = [];
    const view = (
      document: TinaDocument | undefined,
      shown = true,
      written?: () => Promise<void>
    ) => (
      <TinaProvider config={hooked}>
        {shown ? (
          <FormProvider
            collection={slow.collection}
            path={pagePath}
            document={document}
            onSave={(value) => {
              saved.push(value);
              return written?.();
            }}
          >
            <SyncProbes />
          </FormProvider>
        ) : null}
      </TinaProvider>
    );
    const phase = () =>
      useFormStore.getState().saves[toFormId(pagePath)]?.phase;
    const stored = () =>
      useFormStore.getState().forms[toFormId(pagePath)]?.values[title];

    it.each(['lands', 'rejects'])(
      'keeps the sent text over a document that arrives in beforeSave, which %s',
      async (end) => {
        const hook = deferred();
        slow.gate.before = hook.promise;
        const provider = render(view(start));
        await fill(await titleInput(), 'XYZ');
        await press('save');
        provider.rerender(view(theirs));
        await settle();
        slow.gate.before = undefined;
        if (end === 'lands') hook.release();
        else hook.fail(new Error('the hook failed'));
        await settle();
        expect(await titleInput()).toHaveValue('XYZ');
        if (end === 'rejects') await press('discard');
        const title = end === 'lands' ? 'XYZ' : 'T';
        expect(await titleInput()).toHaveValue(title);
        await saveTag();

        expect(saved.at(-1)).toEqual({ title, tag: 't2' });
      }
    );

    it('gives afterSave the stored document that the page passed', async () => {
      const lowered = { title: 'xyz', tag: 't' };
      const write = deferred();
      const provider = render(view(start, true, () => write.promise));
      await fill(await titleInput(), 'XYZ');
      await press('save');
      provider.rerender(view(lowered, true, () => write.promise));
      await settle();
      write.release();
      await settle();

      expect(slow.gate.afterSaved.at(-1)).toEqual(lowered);
      await saveTag();
      expect(saved.at(-1)).toEqual({ title: 'xyz', tag: 't2' });
    });

    it('opens the fields and the store on the same document', async () => {
      const hook = deferred();
      slow.gate.after = hook.promise;
      const provider = render(view(start));
      await fill(await titleInput(), 'X');
      await press('save');
      provider.rerender(view(start, false));
      await settle();
      provider.rerender(view(start));
      await settle();
      expect(await titleInput()).toHaveValue(String(stored()));
      hook.release();
      await settle();

      expect(await titleInput()).toHaveValue(String(stored()));
      slow.gate.after = undefined;
      const title = stored();
      await saveTag();
      expect(saved.at(-1)).toEqual({ title, tag: 't2' });
    });

    it('mounts the fields again when the write lands', async () => {
      const hook = deferred();
      slow.gate.after = hook.promise;
      const provider = render(view(start));
      await fill(await titleInput(), 'X');
      const first = seedKey();
      await press('save');
      provider.rerender(view({ title: 'X', tag: 't' }));
      await settle();
      const atWrite = seedKey();
      expect(atWrite).not.toBe(first);
      expect(phase()).toBe('saving');
      hook.release();
      await settle();

      expect(phase()).toBe('saved');
      expect(seedKey()).toBe(atWrite);
      slow.gate.after = undefined;
      await saveTag();
      expect(saved.at(-1)).toEqual({ title: 'X', tag: 't2' });
    });

    it('shows a newer document that arrives during a Retry', async () => {
      const failing = deferred();
      slow.gate.after = failing.promise;
      const provider = render(view(start));
      await fill(await titleInput(), 'X');
      await press('save');
      provider.rerender(view({ title: 'X', tag: 't' }));
      failing.fail(new Error('the hook failed'));
      await settle();
      expect(phase()).toBe('failed');
      const retry = deferred();
      slow.gate.after = retry.promise;
      await act(async () => {
        void retryAfterSave(toFormId(pagePath), currentToastScope());
      });
      await settle();
      expect(phase()).toBe('saving');
      provider.rerender(view(theirs));
      await settle();
      expect(await titleInput()).toHaveValue('T');
      retry.release();
      await settle();

      expect(await titleInput()).toHaveValue('T');
      slow.gate.after = undefined;
      await saveTag();
      expect(saved.at(-1)).toEqual({ title: 'T', tag: 't2' });
    });

    it('keeps the text while the page has no document, and takes the next one', async () => {
      const provider = render(view(start));
      await fill(await titleInput(), 'X');
      provider.rerender(view(undefined));
      await settle();
      expect(await titleInput()).toHaveValue('X');
      await press('discard');
      expect(await titleInput()).toHaveValue('A');
      provider.rerender(view(theirs));
      await settle();

      expect(await titleInput()).toHaveValue('T');
      slow.gate.after = undefined;
      await saveTag();
      expect(saved.at(-1)).toEqual({ title: 'T', tag: 't2' });
    });
  });
});

describe('text typed before a page has its document', () => {
  const pagePath = 'content/posts/a.mdx';
  const nested = {
    name: 'post',
    path: 'content/posts',
    format: 'mdx',
    fields: [
      t.object({
        name: 'meta',
        label: 'Meta',
        fields: [
          t.string({ name: 'heading', label: 'Heading' }),
          t.string({ name: 'summary', label: 'Summary' }),
        ],
      }),
      t.array({
        name: 'links',
        label: 'Links',
        fields: [t.string({ name: 'desc', label: 'Desc' })],
      }),
      { name: 'title', type: 'string', label: 'Title' },
      { name: 'tag', type: 'string', label: 'Tag' },
    ],
  } satisfies CollectionSchema;
  const full: TinaDocument = {
    meta: { heading: 'H', summary: 'S', extra: 'E' },
    links: [{ desc: 'one' }, { desc: 'two' }],
    title: 'A',
    tag: 't',
  };
  const config = asResolvedConfig({
    plugins: [
      stringFieldPlugin,
      objectFieldPlugin,
      arrayFieldPlugin,
      coreValidatorsPlugin,
    ],
    schema: NO_COLLECTIONS,
  });

  function Typing() {
    const methods = useFormContext();
    const type = (address: string, value: unknown) =>
      methods.setValue(address, value, { shouldDirty: true });
    return (
      <>
        <Field address={toFieldAddress('meta')} />
        <Field address={toFieldAddress('links')} />
        <SyncProbes />
        <button type='button' onClick={() => type('meta.heading', 'M')}>
          heading
        </button>
        <button type='button' onClick={() => type('links', [{ desc: 'M' }])}>
          list
        </button>
        <button type='button' onClick={() => type('tag', '')}>
          empty tag
        </button>
      </>
    );
  }

  const open = async (first: TinaDocument | undefined) => {
    const saved: TinaDocument[] = [];
    let pass = (_: TinaDocument) => {};
    function Page() {
      const [document, setDocument] = useState(first);
      pass = setDocument;
      return (
        <FormProvider
          collection={nested}
          path={pagePath}
          document={document}
          onSave={(value) => {
            saved.push(value);
          }}
        >
          <Typing />
        </FormProvider>
      );
    }
    const view = render(
      <TinaProvider config={config}>
        <Page />
      </TinaProvider>
    );
    await settle();
    return {
      saved,
      view,
      loads: async () => {
        await act(async () => pass(full));
        await settle();
      },
    };
  };

  const reload = async (
    page: Awaited<ReturnType<typeof open>>,
    first: TinaDocument | undefined
  ) => {
    page.view.unmount();
    await act(async () => simulateReload());
    return open(first);
  };

  it.each(
    ['heading', 'list'].flatMap((what) =>
      [false, true].map((reloads) => ({ what, reloads }))
    )
  )(
    'takes the whole first document over a typed $what (reload: $reloads)',
    async ({ what, reloads }) => {
      let page = await open(undefined);
      await press(what);
      await page.loads();
      if (reloads) page = await reload(page, full);

      // Does nothing when no copy is offered.
      await press('resume');
      await saveTag();
      expect(page.saved.at(-1)).toEqual({ ...full, tag: 't2' });
    }
  );

  it("still offers another tab's copy", async () => {
    const page = await open(undefined);
    await press('heading');
    writeDraft(toFormId(pagePath), {
      values: { title: 'Other' },
      baseline: { title: 'A' },
    });
    await page.loads();

    await press('resume');
    await saveTag();
    expect(page.saved.at(-1)).toEqual({ ...full, title: 'Other', tag: 't2' });
  });

  it.each(
    ['heading', 'empty tag'].flatMap((what) =>
      [false, true].map((reloads) => ({ what, reloads }))
    )
  )(
    'offers a copy resumed before the document again: $what (reload: $reloads)',
    async ({ what, reloads }) => {
      let page = await open(full);
      await press(what);
      page = await reload(page, undefined);
      await press('resume');
      await page.loads();
      if (reloads) page = await reload(page, full);
      await press('resume');
      await fill(await titleInput(), 'Z');
      await press('save');

      expect(page.saved.at(-1)).toEqual(
        what === 'heading'
          ? {
              ...full,
              meta: { heading: 'M', summary: 'S', extra: 'E' },
              title: 'Z',
            }
          : { ...full, tag: '', title: 'Z' }
      );
    }
  );
});
