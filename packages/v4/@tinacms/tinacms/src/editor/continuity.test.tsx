import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import { toFieldAddress } from '../core/field/address';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { readDraft, readWaitingDrafts } from '../form/drafts';
import {
  type FormId,
  type FormStore,
  isEdited,
  toFormId,
  useFormErrors,
  useFormStore,
  useFormValues,
} from '../form/form-store';
import { t } from '../index';
import { max, min, required } from '../plugins/fields';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { LabelledFields } from '../test/labelled-fields';
import { simulateReload } from '../test/simulate-reload';

const errorsOf = (forms: FormStore['forms'], formId: FormId) => {
  const scope = forms[formId];
  return isEdited(scope) ? scope.errors : undefined;
};
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import {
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

const host = (path: string, document: TinaDocument, onSave?: SaveHandler) => (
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
    const { unmount } = render(host(pathA, { title: 'Hello' }));
    const input = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(input, '!');
    unmount();

    render(host(pathA, { title: 'Hello' }));
    const revisited = await screen.findByLabelText(/^Title\b/);
    expect(revisited).toHaveValue('Hello!');
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
  });

  it('a saved form re-mounts clean on its saved values', async () => {
    let stored: TinaDocument = { title: 'Hello' };
    const onSave: SaveHandler = (document) => {
      stored = document;
    };
    const { unmount } = render(host(pathA, stored, onSave));
    const input = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(input, '!');
    await userEvent.click(screen.getByText('save'));
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('clean')
    );
    unmount();

    render(host(pathA, stored, onSave));
    const revisited = await screen.findByLabelText(/^Title\b/);
    expect(revisited).toHaveValue('Hello!');
    expect(screen.getByTestId('status')).toHaveTextContent('clean');
  });

  it('switching A → B → A keeps A’s edits while B stays pristine', async () => {
    const { rerender } = render(host(pathA, { title: 'Doc A' }));
    const inputA = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(inputA, ' edited');

    rerender(host(pathB, { title: 'Doc B' }));
    const inputB = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(inputB).toHaveValue('Doc B'));
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');

    rerender(host(pathA, { title: 'Doc A' }));
    const backOnA = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(backOnA).toHaveValue('Doc A edited'));
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
  });

  it('saving B is never blocked by A’s invalid kept edits — and A re-derives its error', async () => {
    const onSave = vi.fn();
    const { rerender } = render(host(pathA, { title: 'Doc A' }, onSave));
    const inputA = await screen.findByLabelText(/^Title\b/);
    await userEvent.clear(inputA);
    await userEvent.type(inputA, 'x');
    await userEvent.tab();
    await screen.findByText('Title must be at least 3 characters');

    rerender(host(pathB, { title: 'Doc B' }, onSave));
    const inputB = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(inputB).toHaveValue('Doc B'));
    await userEvent.type(inputB, ' two');
    await userEvent.click(screen.getByText('save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith({ title: 'Doc B two' }, undefined);

    rerender(host(pathA, { title: 'Doc A' }, onSave));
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
    const { unmount } = render(host(pathA, { title: 'Old content' }));
    const input = await screen.findByLabelText(/^Title\b/);
    expect(input).toHaveValue('Old content');
    unmount();

    render(host(pathA, { title: 'New content' }));
    const revisited = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(revisited).toHaveValue('New content'));
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
  });

  it('a clean kept scope never shadows changed document content', async () => {
    const { unmount } = render(host(pathA, { title: 'Old content' }, () => {}));
    const input = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(input, '!');
    await userEvent.click(screen.getByText('save'));
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('clean')
    );
    unmount();

    render(host(pathA, { title: 'New content' }, () => {}));
    const revisited = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(revisited).toHaveValue('New content'));
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
  });

  it('a clean re-mount takes content that changes after the re-mount', async () => {
    const { unmount } = render(host(pathA, { title: 'Hello' }, () => {}));
    await userEvent.type(await screen.findByLabelText(/^Title\b/), '!');
    await userEvent.click(screen.getByText('save'));
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('clean')
    );
    unmount();

    const { rerender } = render(host(pathA, { title: 'Hello!' }, () => {}));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!')
    );
    expect(screen.getByTestId('status')).toHaveTextContent('clean');

    rerender(host(pathA, { title: 'Changed on disk' }, () => {}));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Changed on disk')
    );
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
  });

  it('a document swap under kept edits keeps the edits', async () => {
    const { unmount } = render(host(pathA, { title: 'Doc A' }));
    await userEvent.type(await screen.findByLabelText(/^Title\b/), ' edited');
    unmount();

    const { rerender } = render(host(pathA, { title: 'Doc A' }));
    const revisited = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(revisited).toHaveValue('Doc A edited'));
    rerender(host(pathA, { title: 'Reloaded from disk' }));
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Doc A edited');
    expect(screen.getByTestId('status')).toHaveTextContent('dirty');
  });

  it('re-adoption never clobbers kept errors, not even pre-derivation', async () => {
    const formIdA = toFormId(pathA);
    const { unmount } = render(host(pathA, { title: 'Doc A' }));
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
    render(host(pathA, { title: 'Doc A' }));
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
    const { rerender } = render(host(pathA, { title: 'Doc A' }));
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

    rerender(host(pathB, { title: 'Doc B' }));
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
    expect(onSave).toHaveBeenCalledWith({ title: 'Same' }, undefined);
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
    render(host(pathA, { title: 'Hello' }));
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
    render(host(pathA, { title: 'Hello' }, () => {}));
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
    render(host(pathA, { title: 'Hello' }));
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
    render(host(pathA, { title: 'Hello' }));
    const input = await screen.findByLabelText(/^Title\b/);
    const seed = screen.getByTestId('seed').textContent;

    await userEvent.click(screen.getByText('discard'));

    expect(input).toHaveValue('Hello');
    expect(screen.getByTestId('status')).toHaveTextContent('pristine');
    expect(screen.getByTestId('seed').textContent).toBe(seed);
  });

  it('keeps the discarded form out of the way of another open form', async () => {
    const { rerender } = render(host(pathA, { title: 'Doc A' }));
    await userEvent.type(await screen.findByLabelText(/^Title\b/), ' edited');

    rerender(host(pathB, { title: 'Doc B' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Doc B')
    );
    await userEvent.type(screen.getByLabelText(/^Title\b/), ' edited');
    await userEvent.click(screen.getByText('discard'));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Doc B')
    );

    rerender(host(pathA, { title: 'Doc A' }));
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
    const { unmount } = render(host(pathA, { title: 'Hello' }));
    await userEvent.type(await screen.findByLabelText(/^Title\b/), '!');
    unmount();
    act(simulateReload);
  };

  it('opens on the file after a reload and waits for Resume, never applying the draft', async () => {
    await typeAndReload();
    render(host(pathA, { title: 'Hello' }));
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
    render(host(pathA, stored, onSave));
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
    render(host(pathA, { title: 'Changed' }));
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
    render(host(pathA, { title: 'Changed' }));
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
    render(host(pathA, { title: 'Changed' }));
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
    render(host(pathA, { title: 'Hello!' }));
    await screen.findByLabelText(/^Title\b/);
    expect(screen.queryByText('resume')).toBeNull();
    expect(readWaitingDrafts(toFormId(pathA))).toEqual([]);
    expect(readDraft(toFormId(pathA))).toBeUndefined();
  });
});
