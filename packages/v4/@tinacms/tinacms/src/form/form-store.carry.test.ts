import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { toUserId } from '../core/auth/contract';
import { toFieldAddress } from '../core/field/address';
import {
  draftKey,
  readDraft,
  readWaitingDrafts,
  writeDraft,
  writeWaitingDrafts,
} from './drafts';
import { act, renderHook } from '@testing-library/react';
import {
  formStatus,
  syncDrafts,
  toFormId,
  useFormSaveState,
  useFormStore,
} from './form-store';

const title = toFieldAddress('title');
const body = toFieldAddress('body');
const postA = toFormId('posts/a.mdx');
const postB = toFormId('posts/b.mdx');
const store = useFormStore;

const editOnMain = () => {
  const stop = syncDrafts();
  store.getState().setBranch('main');
  store.getState().registerForm(postA, { [title]: 'Hello' });
  store.getState().registerForm(postB, { [title]: 'Other' });
  store.getState().setFieldValue(postA, title, 'Typed');
  store.getState().setFieldValue(postB, title, 'Other edit');
  store.getState().setSavePhase(postA, { phase: 'saving', toNewBranch: true });
  store.getState().setSavePending(postA, true);
  return stop;
};

// Storage refuses writes, or removes, of the keys that match, for one test.
const quietly = () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  onTestFinished(() => warn.mockRestore());
};
const failWrites = (match: (key: string) => boolean) => {
  const real = localStorage.setItem.bind(localStorage);
  const spy = vi
    .spyOn(localStorage, 'setItem')
    .mockImplementation((key, value) => {
      if (match(key)) throw new Error('quota');
      real(key, value);
    });
  onTestFinished(() => spy.mockRestore());
  quietly();
};
const failRemoves = (match: (key: string) => boolean) => {
  const real = localStorage.removeItem.bind(localStorage);
  const spy = vi.spyOn(localStorage, 'removeItem').mockImplementation((key) => {
    if (match(key)) throw new Error('blocked');
    real(key);
  });
  onTestFinished(() => spy.mockRestore());
  quietly();
};

describe('setBranch carry', () => {
  it('moves a carried form, its running save and its draft to the new branch', () => {
    const stop = editOnMain();
    store.getState().setBranch('docs/a-edits', [postA]);
    stop();

    const state = store.getState();
    expect(state.branch).toBe('docs/a-edits');
    expect(formStatus(state.forms[postA])).toBe('dirty');
    expect(state.forms[postA]?.values[title]).toBe('Typed');
    expect(state.saves[postA]).toMatchObject({
      phase: 'saving',
      toNewBranch: true,
    });
    expect(state.savePending[postA]).toBe(true);
    expect(state.forms[postB]).toBeUndefined();
    expect(readDraft(postA, undefined, 'docs/a-edits')?.values.title).toBe(
      'Typed'
    );
    expect(readDraft(postA, undefined, 'main')).toBeUndefined();
    // A document that was not carried keeps its draft on the old branch.
    expect(readDraft(postB, undefined, 'main')?.values.title).toBe(
      'Other edit'
    );
  });

  it('keeps the draft under the old branch and marks the form unstored when the new write fails', () => {
    const stop = editOnMain();
    const newKey = draftKey(postA, undefined, 'docs/a-edits');
    failWrites((key) => key.startsWith(newKey));
    store.getState().setBranch('docs/a-edits', [postA]);
    stop();

    const state = store.getState();
    expect(state.forms[postA]?.values[title]).toBe('Typed');
    expect(state.unstored[postA]).toBe(true);
    expect(state.failures[postA]).toBe(1);
    expect(readDraft(postA, undefined, 'main')?.values.title).toBe('Typed');
    expect(readDraft(postA, undefined, 'docs/a-edits')).toBeUndefined();
  });

  it('switches branch, with a copy left under the old key, when the old remove throws', () => {
    const stop = editOnMain();
    const oldKey = draftKey(postA, undefined, 'main');
    failRemoves((key) => key === oldKey);
    expect(() =>
      store.getState().setBranch('docs/a-edits', [postA])
    ).not.toThrow();
    stop();

    expect(store.getState().branch).toBe('docs/a-edits');
    expect(store.getState().unstored[postA]).toBeUndefined();
    expect(readDraft(postA, undefined, 'docs/a-edits')?.values.title).toBe(
      'Typed'
    );
    expect(readDraft(postA, undefined, 'main')?.values.title).toBe('Typed');
  });

  describe('when the new branch key already holds older copies', () => {
    const NEW = 'docs/a-edits';
    const olderLive = {
      values: { title: 'Older live' },
      baseline: { title: 'Hello' },
    };
    const olderWaiting = {
      values: { title: 'Older waiting' },
      baseline: { title: 'Hello' },
    };
    const seedOlder = () => {
      writeDraft(postA, olderLive, undefined, NEW);
      writeWaitingDrafts(postA, [olderWaiting], undefined, NEW);
    };
    const raw = () => [
      localStorage.getItem(draftKey(postA, undefined, NEW)),
      localStorage.getItem(`${draftKey(postA, undefined, NEW)}#waiting`),
    ];

    it('keeps them as waiting copies behind the carried live copy, and through typing again', () => {
      seedOlder();
      const stop = editOnMain();
      store.getState().setBranch(NEW, [postA]);

      expect(readDraft(postA, undefined, NEW)?.values.title).toBe('Typed');
      const kept = readWaitingDrafts(postA, undefined, NEW);
      expect(kept).toEqual([olderWaiting, olderLive]);
      expect(store.getState().waiting[postA]).toEqual([
        olderWaiting,
        olderLive,
      ]);

      store.getState().setFieldValue(postA, title, 'Typed again');
      stop();
      expect(readDraft(postA, undefined, NEW)?.values.title).toBe(
        'Typed again'
      );
      expect(readWaitingDrafts(postA, undefined, NEW)).toEqual([
        olderWaiting,
        olderLive,
      ]);
    });

    it('sets an older live copy aside as a waiting copy when the carried form is clean', () => {
      seedOlder();
      const stop = syncDrafts();
      store.getState().setBranch('main');
      store.getState().registerForm(postA, { [title]: 'Hello' });
      store
        .getState()
        .setSavePhase(postA, { phase: 'saving', toNewBranch: true });
      store.getState().setBranch(NEW, [postA]);

      expect(readDraft(postA, undefined, NEW)).toBeUndefined();
      expect(readWaitingDrafts(postA, undefined, NEW)).toEqual([
        olderWaiting,
        olderLive,
      ]);
      expect(store.getState().waiting[postA]).toEqual([
        olderWaiting,
        olderLive,
      ]);
      store.getState().setFieldValue(postA, title, 'Typed');
      stop();
      expect(readWaitingDrafts(postA, undefined, NEW)).toEqual([
        olderWaiting,
        olderLive,
      ]);
    });

    it('puts the older copies back byte for byte when the live write is refused', () => {
      seedOlder();
      const stop = editOnMain();
      const before = raw();
      failWrites((key) => key === draftKey(postA, undefined, NEW));
      store.getState().setBranch(NEW, [postA]);
      stop();

      expect(raw()).toEqual(before);
      expect(store.getState().unstored[postA]).toBe(true);
      expect(readDraft(postA, undefined, 'main')?.values.title).toBe('Typed');
    });

    it('keeps an older live copy through typing when the move is refused', () => {
      seedOlder();
      const stop = syncDrafts();
      store.getState().setBranch('main');
      store.getState().registerForm(postA, { [title]: 'Hello' });
      store
        .getState()
        .setSavePhase(postA, { phase: 'saving', toNewBranch: true });
      failWrites((key) => key === `${draftKey(postA, undefined, NEW)}#waiting`);
      store.getState().setBranch(NEW, [postA]);
      store.getState().setFieldValue(postA, title, 'Typed');
      stop();

      expect(readDraft(postA, undefined, NEW)).toEqual(olderLive);
    });

    it('puts the older copies back byte for byte when the waiting write is refused', () => {
      seedOlder();
      const stop = editOnMain();
      const before = raw();
      failWrites((key) => key === `${draftKey(postA, undefined, NEW)}#waiting`);
      store.getState().setBranch(NEW, [postA]);
      stop();

      expect(raw()).toEqual(before);
      expect(store.getState().unstored[postA]).toBe(true);
    });

    it('still holds the older copies when putting them back also fails', () => {
      seedOlder();
      const stop = editOnMain();
      const live = draftKey(postA, undefined, NEW);
      const waitingKey = `${live}#waiting`;
      const real = localStorage.setItem.bind(localStorage);
      let waitingWrites = 0;
      const spy = vi
        .spyOn(localStorage, 'setItem')
        .mockImplementation((key, value) => {
          if (key === live) throw new Error('quota');
          if (key === waitingKey && (waitingWrites += 1) > 1) {
            throw new Error('quota');
          }
          real(key, value);
        });
      onTestFinished(() => spy.mockRestore());
      quietly();
      store.getState().setBranch(NEW, [postA]);
      stop();

      expect(readDraft(postA, undefined, NEW)).toEqual(olderLive);
      expect(readWaitingDrafts(postA, undefined, NEW)).toContainEqual(
        olderWaiting
      );
    });
  });

  it('offers a held live copy in the waiting list after the carry', () => {
    const stop = editOnMain();
    const live = readDraft(postA, undefined, 'main');
    store.setState((state) => ({ held: { ...state.held, [postA]: true } }));
    store.getState().setBranch('docs/a-edits', [postA]);
    stop();
    expect(store.getState().waiting[postA]).toContainEqual(live);
  });

  it('resets every form when nothing is carried', () => {
    const stop = editOnMain();
    store.getState().setBranch('other');
    stop();
    expect(store.getState().forms).toEqual({});
    expect(store.getState().saves).toEqual({});
  });
});

describe('setAsideForConflict', () => {
  const editWithConflict = () => {
    store.getState().registerForm(postA, { [title]: 'Hello', [body]: 'B' });
    store.getState().setFieldValue(postA, title, 'Mine');
  };

  it('stores the edits as a conflict copy and shows their version', () => {
    editWithConflict();
    const taken = store
      .getState()
      .setAsideForConflict(postA, { [title]: 'Hello', [body]: 'Theirs' });

    expect(taken).toBe(true);
    const state = store.getState();
    expect(formStatus(state.forms[postA])).toBe('pristine');
    expect(state.forms[postA]?.values[body]).toBe('Theirs');
    const [copy] = readWaitingDrafts(postA);
    expect(copy).toEqual({
      values: { title: 'Mine', body: 'B' },
      baseline: { title: 'Hello', body: 'B' },
      cause: 'conflict',
    });
  });

  it('puts the changed fields on top of their version on Resume', () => {
    editWithConflict();
    store
      .getState()
      .setAsideForConflict(postA, { [title]: 'Theirs', [body]: 'Theirs' });
    store.getState().setSavePhase(postA, {
      phase: 'failed',
      message: 'x',
      reason: 'conflict',
    });
    const values = store.getState().resumeWaiting(postA);
    expect(values).toEqual({ title: 'Mine', body: 'Theirs' });
    expect(formStatus(store.getState().forms[postA])).toBe('dirty');
    expect(store.getState().saves[postA]).toBeUndefined();
  });

  it('changes nothing when the copy cannot be stored', () => {
    editWithConflict();
    failWrites(() => true);
    const taken = store
      .getState()
      .setAsideForConflict(postA, { [title]: 'Theirs' });
    expect(taken).toBe(false);
    expect(store.getState().forms[postA]?.values[title]).toBe('Mine');
    expect(store.getState().waiting[postA]).toBeUndefined();
  });
});

describe('useFormSaveState', () => {
  it('blocks other forms only while a save makes a new branch', () => {
    store.getState().registerForm(postA, { [title]: 'A' });
    store.getState().registerForm(postB, { [title]: 'B' });
    const { result } = renderHook(() => useFormSaveState(postB));
    act(() => store.getState().setSavePhase(postA, { phase: 'saving' }));
    expect(result.current).toMatchObject({ blocked: false, busy: false });
    act(() =>
      store
        .getState()
        .setSavePhase(postA, { phase: 'saving', toNewBranch: true })
    );
    expect(result.current.blocked).toBe(true);
    act(() => store.getState().setSavePhase(postA, { phase: 'saved' }));
    expect(result.current.blocked).toBe(false);
  });

  it('stays busy from a store save, so a remounted button still reads it', () => {
    store.getState().registerForm(postA, { [title]: 'A' });
    act(() => store.getState().setSavePhase(postA, { phase: 'saving' }));
    const { result } = renderHook(() => useFormSaveState(postA));
    expect(result.current).toMatchObject({ saving: true, busy: true });
  });
});

describe('setBranch parked forms', () => {
  const nested = { seo: { tags: ['a', 'typed'] } };
  const editNested = () => {
    const stop = syncDrafts();
    store.getState().setBranch('main');
    store.getState().registerForm(postB, { [body]: { seo: { tags: ['a'] } } });
    store.getState().setFieldValue(postB, body, nested);
    return stop;
  };

  it('parks a dropped form that storage does not hold, and puts it back on its branch', () => {
    failWrites(() => true);
    const stop = editNested();
    store.getState().setBranch('other');
    expect(store.getState().forms[postB]).toBeUndefined();
    expect(store.getState().parked.main?.forms[postB]).toBeDefined();

    store.getState().setBranch('main');
    stop();
    expect(store.getState().forms[postB]?.values[body]).toEqual(nested);
    expect(formStatus(store.getState().forms[postB])).toBe('dirty');
    expect(store.getState().parked).toEqual({});
  });

  it('parks nothing when storage holds the edits', () => {
    const stop = editNested();
    store.getState().setBranch('other');
    stop();
    expect(store.getState().parked).toEqual({});
  });

  it('discards parked forms when the user changes', () => {
    failWrites(() => true);
    const stop = editNested();
    store.getState().setBranch('other');
    store.getState().setUserId(null);
    stop();
    expect(store.getState().parked).toEqual({});
  });

  it('keeps a parked form when a carried form of the same id arrives', () => {
    failWrites(() => true);
    const stop = editNested();
    store.getState().setBranch('other');
    store.getState().registerForm(postB, { [body]: 'x' });
    store.getState().setFieldValue(postB, body, 'typed on other');
    store.getState().setBranch('main', [postB]);
    stop();
    expect(store.getState().forms[postB]?.values[body]).toBe('typed on other');
    expect(store.getState().parked.main?.forms[postB]?.values[body]).toEqual(
      nested
    );
  });
});

describe('forms a switch the editor did not choose', () => {
  const carry = () => {
    const stop = editOnMain();
    onTestFinished(stop);
    store.getState().setBranch(undefined, [postA, postB], [postB]);
  };

  it('marks them to have their base checked, through a rename and until a save', () => {
    carry();
    expect(store.getState().carriedBase).toEqual({ [postB]: true });
    const renamed = toFormId('posts/c.mdx');
    store.getState().moveForm(postB, renamed);
    expect(store.getState().carriedBase).toEqual({ [renamed]: true });
    store.getState().markSaved(renamed);
    expect(store.getState().carriedBase).toEqual({});
  });

  it('forgets the marks with the user', () => {
    carry();
    store.getState().setUserId(toUserId('someone'));
    expect(store.getState().carriedBase).toEqual({});
  });

  it('keeps a save-pending flag only for a save to a new branch', () => {
    carry();
    expect(store.getState().savePending).toEqual({ [postA]: true });
    store.getState().setSavePhase(postA, { phase: 'failed', message: 'no' });
    store.getState().setBranch('other', [postA]);
    expect(store.getState().savePending).toEqual({});
  });
});

describe('a document that becomes new because its file is gone', () => {
  const opened = () => {
    const stop = syncDrafts();
    onTestFinished(stop);
    store.getState().registerForm(postA, { [title]: 'Hello', [body]: 'Old' });
    store.getState().setFieldValue(postA, title, 'Typed');
    store
      .getState()
      .seedNewDocument(postA, store.getState().forms[postA]?.values ?? {});
  };

  it('stores what its edits started from', () => {
    opened();
    store.getState().setFieldValue(postA, title, 'Typed more');
    expect(readDraft(postA)).toMatchObject({
      new: true,
      baseline: { title: 'Hello', body: 'Old' },
    });
  });

  it('puts back only the changed fields on a file that appeared, after a conflict', () => {
    opened();
    store
      .getState()
      .setAsideForConflict(postA, { [title]: 'Theirs', [body]: 'Newer' });
    expect(store.getState().resumeWaiting(postA)).toEqual({
      title: 'Typed',
      body: 'Newer',
    });
  });

  it('stays new through Resume', () => {
    writeWaitingDrafts(postA, [
      { values: { title: 'Waiting' }, baseline: { title: 'Hello' } },
    ]);
    opened();
    store.getState().resumeWaiting(postA);
    expect(store.getState().forms[postA]).toMatchObject({ isNew: true });
    expect(readDraft(postA)?.new).toBe(true);
  });
});
