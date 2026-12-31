import { describe, expect, it, onTestFinished, vi } from 'vitest';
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

describe('forms a save to a new branch takes along', () => {
  const NEW = 'docs/a-edits';

  it('moves them as unsaved, without their old save result', () => {
    const stop = editOnMain();
    store.getState().setSavePhase(postB, { phase: 'saved' });
    store.getState().setBranch(NEW, [postA], [postB]);
    stop();

    const state = store.getState();
    expect(formStatus(state.forms[postB])).toBe('dirty');
    expect(state.moved).toEqual({ [postB]: 'unread' });
    expect(state.saves[postA]).toBeDefined();
    expect(state.saves[postB]).toBeUndefined();
    expect(readDraft(postB, undefined, NEW)?.values.title).toBe('Other edit');
    expect(readDraft(postB, undefined, 'main')).toBeUndefined();
  });

  it('drops old Saved and save results when the branch name stays', () => {
    store.getState().setBranch('main');
    store.getState().registerForm(postB, { [title]: 'Other' });
    store.getState().setFieldValue(postB, title, 'Saved there');
    store.getState().markSaved(postB, { [title]: 'Saved there' });
    store.getState().setSavePhase(postB, { phase: 'saved' });
    store.getState().startSaveAll(1);
    store.getState().recordSaveAllResult(postB, { status: 'saved' });
    store.getState().endSaveAll();
    store.getState().setBranch('main', [], [postB]);

    const state = store.getState();
    expect(formStatus(state.forms[postB])).toBe('pristine');
    expect(state.saves[postB]).toBeUndefined();
    expect(state.saveAll.results).toEqual({});
    expect(state.moved).toEqual({ [postB]: 'unread' });
    store.getState().setFieldValue(postB, title, 'Typed');
    expect(formStatus(store.getState().forms[postB])).toBe('dirty');
  });

  it('keeps the draft under the old branch when the new write fails', () => {
    const stop = editOnMain();
    const newKey = draftKey(postB, undefined, NEW);
    failWrites((key) => key.startsWith(newKey));
    store.getState().setBranch(NEW, [postA], [postB]);
    stop();

    const state = store.getState();
    expect(state.forms[postB]?.values[title]).toBe('Other edit');
    expect(state.unstored[postB]).toBe(true);
    expect(state.failures[postB]).toBe(1);
    expect(readDraft(postB, undefined, 'main')?.values.title).toBe(
      'Other edit'
    );
  });

  it('keeps the mark through a second move, and drops it on a good save', () => {
    const stop = editOnMain();
    store.getState().setBranch(NEW, [postA], [postB]);
    store.getState().setBranch('docs/again', [postB]);
    expect(store.getState().moved[postB]).toBeTruthy();
    store.getState().markSaved(postB, { [title]: 'Other edit' });
    stop();

    expect(store.getState().moved[postB]).toBeUndefined();
  });

  it('keeps the mark through Discard, Resume and a conflict', () => {
    const stop = editOnMain();
    store.getState().setBranch(NEW, [], [postB]);
    store.getState().setAsideForConflict(postB, { [title]: 'Theirs' });
    expect(store.getState().moved[postB]).toBeTruthy();
    store.getState().resumeWaiting(postB);
    expect(store.getState().moved[postB]).toBeTruthy();
    store.getState().discardEdits(postB);
    stop();

    expect(store.getState().moved[postB]).toBeTruthy();
  });

  it.each([
    ['a new branch name', NEW],
    ['the same branch name', 'main'],
  ])('ends a pending Save press of a moved form on %s', (_, branch) => {
    const stop = editOnMain();
    store.getState().setSavePending(postB, true);
    store.getState().setBranch(branch, [postA], [postB]);
    stop();

    expect(store.getState().savePending).toEqual({ [postA]: true });
  });

  it('does not index the edit record with a form id', () => {
    // @ts-expect-error the record takes an EditKey, not a FormId
    expect(store.getState().edited.has(postA)).toBe(false);
  });

  it('keeps a new document new through the move', () => {
    const fresh = toFormId('posts/new.mdx');
    store.getState().setBranch('main');
    store.getState().seedNewDocument(fresh, { [title]: 'Fresh' });
    store.getState().setBranch(NEW, [], [fresh]);

    expect(store.getState().forms[fresh]).toMatchObject({ isNew: true });
    expect(store.getState().moved[fresh]).toBeTruthy();
  });

  it('leaves the stored drafts of an untouched form on the old branch', () => {
    const waiting = {
      values: { title: 'Earlier' },
      baseline: { title: 'Other' },
    };
    const theirs = {
      values: { title: 'Theirs' },
      baseline: { title: 'Other' },
    };
    store.getState().setBranch('main');
    writeWaitingDrafts(postB, [waiting], undefined, 'main');
    store.getState().registerForm(postB, { [title]: 'Other' });
    writeDraft(postB, theirs, undefined, 'main');
    store.getState().setBranch(NEW, [], [postB]);

    expect(store.getState().forms[postB]).toBeDefined();
    expect(store.getState().waiting[postB]).toBeUndefined();
    expect(readWaitingDrafts(postB, undefined, NEW)).toEqual([]);
    expect(readDraft(postB, undefined, NEW)).toBeUndefined();
    expect(readWaitingDrafts(postB, undefined, 'main')).toMatchObject([
      waiting,
    ]);
    expect(readDraft(postB, undefined, 'main')).toMatchObject(theirs);
  });

  it.each([
    ['right away', () => {}],
    [
      'after Resume',
      () => {
        store.getState().setFieldValue(postB, title, 'Newer typed');
        store.getState().resumeWaiting(postB);
        store.getState().markSaved(postB);
      },
    ],
    [
      'after a visit to another branch',
      () => {
        store.getState().setBranch('elsewhere');
        store.getState().setBranch('main');
        store.getState().registerForm(postB, { [title]: 'Newer' });
      },
    ],
  ])(
    'takes the waiting copies of a document this tab edited, %s, and leaves a live draft',
    (_, then) => {
      const theirs = {
        values: { title: 'Second tab' },
        baseline: { title: 'Other' },
      };
      store.getState().setBranch('main');
      store.getState().registerForm(postB, { [title]: 'Other' });
      store.getState().setFieldValue(postB, title, 'Mine');
      store.getState().setAsideForConflict(postB, { [title]: 'Newer' });
      then();
      const own = readWaitingDrafts(postB, undefined, 'main');
      writeDraft(postB, theirs, undefined, 'main');
      store.getState().setBranch(NEW, [], [postB]);

      expect(own).not.toEqual([]);
      expect(readWaitingDrafts(postB, undefined, NEW)).toEqual(own);
      expect(readWaitingDrafts(postB, undefined, 'main')).toEqual([]);
      expect(readDraft(postB, undefined, 'main')).toMatchObject(theirs);
      expect(readDraft(postB, undefined, NEW)).toBeUndefined();
    }
  );
});
