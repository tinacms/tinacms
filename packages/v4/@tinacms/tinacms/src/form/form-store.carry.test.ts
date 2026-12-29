import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { toFieldAddress } from '../core/field/address';
import {
  draftKey,
  listStoredDraftIds,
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

describe('moveForm', () => {
  const olderLive = {
    values: { title: 'Older live' },
    baseline: { title: 'Hello' },
  };
  const olderWaiting = {
    values: { title: 'Older waiting' },
    baseline: { title: 'Hello' },
  };
  const liveA = draftKey(postA);
  const liveB = draftKey(postB);
  const raw = (key: string) => [
    localStorage.getItem(key),
    localStorage.getItem(`${key}#waiting`),
  ];

  const editA = () => {
    const stop = syncDrafts();
    store.getState().registerForm(postA, { [title]: 'Hello' });
    store.getState().setFieldValue(postA, title, 'Typed');
    writeWaitingDrafts(postA, [olderWaiting]);
    return stop;
  };

  it.each([`${liveB}#waiting`, liveB])(
    'keeps every old copy when the write of %s fails',
    (refused) => {
      const stop = editA();
      writeWaitingDrafts(postB, [olderLive]);
      const before = [raw(liveA), raw(liveB)];
      failWrites((key) => key === refused);
      store.getState().moveForm(postA, postB);

      expect(raw(liveA)).toEqual(before[0]);
      // The open form can still write to the free live slot.
      expect(raw(liveB)[1]).toEqual(before[1][1]);
      expect(store.getState().unstored[postB] ?? false).toBe(refused === liveB);
      expect(store.getState().failures[postB]).toBeGreaterThan(0);
      expect(store.getState().waiting[postB]).toEqual([olderLive]);
      stop();
    }
  );

  it('does not overwrite a live copy under the new path, and offers only the copies there', () => {
    const stop = editA();
    writeDraft(postB, olderLive);
    writeWaitingDrafts(postB, [olderWaiting]);
    const before = raw(liveB);
    failWrites((key) => key === `${liveB}#waiting`);
    store.getState().moveForm(postA, postB);

    expect(raw(liveB)).toEqual(before);
    expect(store.getState().held[postB]).toBe(true);
    expect(store.getState().waiting[postB]).toEqual([olderWaiting, olderLive]);
    store.getState().setFieldValue(postB, title, 'More');
    stop();
    expect(raw(liveB)).toEqual(before);
    expect(readDraft(postA)?.values.title).toBe('Typed');
  });

  it('stores typing under the new path once there is room, for a form that was held', () => {
    const stop = editA();
    useFormStore.setState({ held: { [postA]: true } });
    let full = true;
    failWrites(() => full);
    store.getState().moveForm(postA, postB);
    expect(store.getState().held[postB]).toBeUndefined();

    full = false;
    store.getState().setFieldValue(postB, title, 'More');
    stop();
    expect(readDraft(postB)?.values.title).toBe('More');
    expect(store.getState().unstored[postB]).toBeUndefined();
    expect(readDraft(postA)?.values.title).toBe('Typed');
  });

  it('moves the copies behind a live copy already there', () => {
    writeDraft(postA, olderWaiting);
    writeDraft(postB, olderLive);
    store.getState().moveForm(postA, postB);

    expect(readDraft(postB)).toEqual(olderLive);
    expect(readWaitingDrafts(postB)).toEqual([olderWaiting]);
    expect(raw(liveA)).toEqual([null, null]);
    expect(store.getState().failures[postB]).toBeUndefined();
  });

  it('finishes with no warning when removing the old copy throws', () => {
    writeDraft(postA, olderLive);
    failRemoves((key) => key === liveA);
    store.getState().moveForm(postA, postB);

    expect(readDraft(postB)).toEqual(olderLive);
    expect(readDraft(postA)).toEqual(olderLive);
    expect(store.getState().failures[postB]).toBeUndefined();
  });
});

describe('moveForm after a failed move', () => {
  const postC = toFormId('posts/c.mdx');
  const kept = { values: { title: 'Kept' }, baseline: { title: 'Hello' } };

  it.each([
    ['no open form', false],
    ['an edited open form', true],
  ])('carries no warning to a later move that works, with %s', (_, open) => {
    const stop = syncDrafts();
    if (open) {
      store.getState().registerForm(postA, { [title]: 'Hello' });
      store.getState().setFieldValue(postA, title, 'Kept');
    } else {
      writeDraft(postA, kept);
    }
    let full = true;
    failWrites(() => full);
    store.getState().moveForm(postA, postB);
    expect(store.getState().failures[postB]).toBeGreaterThan(0);

    full = false;
    if (open) store.getState().setFieldValue(postB, title, 'More');
    else writeDraft(postB, kept);
    store.getState().moveForm(postB, postC);
    stop();

    expect(store.getState().failures[postC]).toBeUndefined();
    expect(store.getState().unstored[postC]).toBeUndefined();
    expect(readDraft(postC)?.values.title).toBe(open ? 'More' : 'Kept');
  });

  it('moves an open form that is no longer new, though its kept draft says so', () => {
    store.getState().registerForm(postA, { [title]: 'Hello' });
    store.getState().setFieldValue(postA, title, 'Newer');
    writeDraft(postA, { values: { title: 'Kept' }, baseline: {}, new: true });
    failWrites(() => true);
    store.getState().moveForm(postA, postB);

    expect(store.getState().forms[postA]).toBeUndefined();
    expect(store.getState().forms[postB]?.values[title]).toBe('Newer');
    expect(store.getState().failures[postB]).toBeGreaterThan(0);
  });

  it('still warns when the later move cannot store the edits', () => {
    const stop = syncDrafts();
    store.getState().registerForm(postA, { [title]: 'Hello' });
    store.getState().setFieldValue(postA, title, 'Typed');
    failWrites(() => true);
    store.getState().moveForm(postA, postB);
    store.getState().moveForm(postB, postC);
    stop();

    expect(store.getState().failures[postC]).toBeGreaterThan(0);
    expect(store.getState().unstored[postC]).toBe(true);
  });

  it('keeps the warning of a held form on a later move that works', () => {
    store.getState().registerForm(postA, { [title]: 'Hello' });
    useFormStore.setState({
      held: { [postA]: true },
      unstored: { [postA]: true },
      failures: { [postA]: 1 },
    });
    store.getState().moveForm(postA, postC);

    expect(store.getState().failures[postC]).toBe(1);
    expect(store.getState().unstored[postC]).toBe(true);
  });
});

describe('drafts listed after a move or a carry', () => {
  const from = toFormId('posts/post.yml');
  const to = toFormId('posts/post@@2025.yml');
  const copy = { values: { title: 'Kept' }, baseline: { title: 'Hello' } };

  const storeBoth = () => {
    writeDraft(from, copy);
    writeWaitingDrafts(from, [copy]);
  };

  it('lists a moved draft under its new path only', () => {
    storeBoth();
    store.getState().moveForm(from, to);

    expect(listStoredDraftIds()).toEqual([to]);
    expect(listStoredDraftIds(undefined, '2025.yml')).toEqual([]);
  });

  it('lists a draft under its old path only after a failed move', () => {
    storeBoth();
    failWrites((key) => key === draftKey(to));
    store.getState().moveForm(from, to);

    expect(listStoredDraftIds()).toEqual([from]);
    expect(listStoredDraftIds(undefined, '2025.yml')).toEqual([]);
  });

  it('lists a carried draft on its new branch only', () => {
    const release = 'docs/release.md';
    store.getState().setBranch(undefined);
    store.getState().registerForm(from, { [title]: 'Hello' });
    store.getState().setFieldValue(from, title, 'Kept');
    storeBoth();
    store.getState().setBranch(release, [from]);

    expect(listStoredDraftIds(undefined, release)).toEqual([from]);
    expect(listStoredDraftIds()).toEqual([]);
  });
});
