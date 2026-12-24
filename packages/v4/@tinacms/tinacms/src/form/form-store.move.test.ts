import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { toFieldAddress } from '../core/field/address';
import { simulateReload } from '../test/simulate-reload';
import {
  draftKey,
  readDraft,
  readWaitingDrafts,
  type StoredDraft,
  writeDraft,
  writeWaitingDrafts,
} from './drafts';
import {
  type FormId,
  formStatus,
  offeredCopies,
  syncDrafts,
  toFormId,
  useFormStore,
} from './form-store';

const title = toFieldAddress('title');
const a = toFormId('posts/a.mdx');
const b = toFormId('posts/b.mdx');
const store = useFormStore;

const copy = (text: string): StoredDraft => ({
  values: { title: text },
  baseline: { title: 'File' },
});
const open = (id: FormId) =>
  store.getState().registerForm(id, { [title]: 'File' });
const type = (id: FormId, text: string) =>
  store.getState().setFieldValue(id, title, text);
const move = (from: FormId, to: FormId) => store.getState().moveForm(from, to);
const titles = (copies: readonly StoredDraft[] | undefined) =>
  (copies ?? []).map((stored) => stored.values.title);
const stored = (id: FormId) => ({
  live: readDraft(id)?.values.title,
  waiting: titles(readWaitingDrafts(id)),
});
const offered = (id: FormId) => titles(offeredCopies(store.getState(), id));

// Storage refuses writes, or removes, of the keys that match, until restored.
const fail = (
  method: 'setItem' | 'removeItem',
  match: (key: string) => boolean
) => {
  const real = localStorage[method].bind(localStorage) as (
    ...args: string[]
  ) => void;
  const spy = vi
    .spyOn(localStorage, method)
    .mockImplementation((...args: string[]) => {
      if (match(args[0] as string)) throw new Error('quota');
      real(...args);
    });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const restore = () => {
    spy.mockRestore();
    warn.mockRestore();
  };
  onTestFinished(restore);
  return restore;
};
const under = (id: FormId) => (key: string) => key.includes(id);

beforeEach(() => {
  onTestFinished(syncDrafts());
});

describe('moveForm with working storage', () => {
  it('moves the live and waiting copies and raises no warning', () => {
    writeWaitingDrafts(a, [copy('older')]);
    writeDraft(a, copy('live'));
    move(a, b);
    expect(stored(b)).toEqual({ live: 'live', waiting: ['older'] });
    expect(stored(a)).toEqual({ live: undefined, waiting: [] });
    expect(store.getState().failures[b]).toBeUndefined();
  });

  it.each(['left', 'hidden'])(
    'keeps both live copies and offers the target’s, after its prompt was %s',
    (how) => {
      writeDraft(a, copy('moved'));
      writeDraft(b, copy('target'));
      store.setState(
        how === 'left'
          ? { promptDown: { [b]: true } }
          : { hidden: { [b]: true } }
      );
      open(a);
      type(a, 'typed');
      move(a, b);
      expect(stored(b).live).toBe('typed');
      expect(stored(b).waiting).toEqual(['target', 'moved']);
      expect(offered(b)).toEqual(['target', 'moved']);
    }
  );

  it('keeps the moved copy under a dirty form of an unopened document', () => {
    open(b);
    type(b, 'memory');
    writeDraft(a, copy('moved'));
    move(a, b);
    type(b, 'more');
    expect(stored(b)).toEqual({ live: 'more', waiting: ['moved'] });
    expect(offered(b)).toEqual(['moved']);
  });
});

describe('moveForm when storage refuses the new path', () => {
  const seed = () => {
    writeWaitingDrafts(a, [copy('older'), copy('newer')]);
    writeDraft(a, copy('live'));
  };
  const kept = { live: 'live', waiting: ['older', 'newer'] };
  const raw = (id: FormId) =>
    [draftKey(id), `${draftKey(id)}#waiting`].map((key) =>
      localStorage.getItem(key)
    );

  it('keeps every copy under the old path and offers nothing at the new one', () => {
    // Opening first: opening would set a stored live copy aside.
    open(a);
    seed();
    fail('setItem', under(b));
    move(a, b);
    expect(stored(a)).toEqual(kept);
    expect(stored(b)).toEqual({ live: undefined, waiting: [] });
    expect(store.getState().waiting[b]).toBeUndefined();
    expect(store.getState().held[b]).toBeUndefined();
    expect(store.getState().moveFailures[b]).toBeDefined();
  });

  it.each([
    ['waiting list', (key: string) => key === `${draftKey(b)}#waiting`],
    ['live copy', (key: string) => key === draftKey(b)],
  ])('puts both new keys back when only the %s write fails', (_, match) => {
    seed();
    writeDraft(b, copy('target'));
    const before = raw(b);
    fail('setItem', match);
    move(a, b);
    expect(raw(b)).toEqual(before);
    expect(stored(a)).toEqual(kept);
  });

  it('leaves the new path’s copies alone under an open dirty form', () => {
    seed();
    writeDraft(b, copy('target'));
    writeWaitingDrafts(b, [copy('target-older')]);
    open(a);
    type(a, 'typed');
    const restore = fail('setItem', under(b));
    const before = raw(b);
    move(a, b);
    expect(raw(b)).toEqual(before);
    restore();
    type(b, 'again');
    expect(stored(b)).toEqual({
      live: 'again',
      waiting: ['target-older', 'target'],
    });
    expect(offered(b)).toEqual(['target-older', 'target']);
  });

  it('does not hold a document that was not open', () => {
    seed();
    const restore = fail('setItem', under(b));
    move(a, b);
    restore();
    expect(store.getState().held[b]).toBeUndefined();
    expect(store.getState().waiting[b]).toBeUndefined();
    expect(store.getState().failures[b]).toBe(1);
    open(b);
    type(b, 'later');
    expect(stored(b).live).toBe('later');
  });

  it('keeps both paths when a remove under the old path throws', () => {
    writeDraft(a, copy('live'));
    fail('removeItem', under(a));
    move(a, b);
    expect(stored(a).live).toBe('live');
    expect(stored(b).live).toBe('live');
  });
});

describe('renaming back after a failed rename', () => {
  const failedRename = () => {
    open(a);
    type(a, 'kept');
    const restore = fail('setItem', under(b));
    move(a, b);
    restore();
    // The reload the warning asks for, so the form at B holds no edits of A.
    simulateReload();
  };
  const assertKept = () => {
    move(b, a);
    expect(store.getState().failures[a]).toBeUndefined();
    expect(store.getState().moveFailures[a]).toBeUndefined();
    open(a);
    type(a, 'after');
    expect([stored(a).live, ...stored(a).waiting]).toContain('kept');
    expect(offered(a)).toContain('kept');
  };

  it('keeps the copy when the new path was not opened', () => {
    failedRename();
    assertKept();
  });

  it.each([
    ['open and clean', () => {}],
    [
      'edited and saved',
      () => {
        type(b, 'saved');
        store.getState().markSaved(b);
      },
    ],
    [
      'edited and edited back',
      () => {
        type(b, 'x');
        type(b, 'File');
      },
    ],
    ['dirty', () => type(b, 'dirty')],
  ])('keeps the copy when the new path was %s', (_, edit) => {
    failedRename();
    open(b);
    edit();
    assertKept();
  });
});

describe('moveForm with nothing stored at the source', () => {
  it('leaves storage alone for a document that is not in memory', () => {
    writeDraft(b, copy('target'));
    fail('setItem', () => true);
    move(a, b);
    expect(stored(b)).toEqual({ live: 'target', waiting: [] });
    expect(store.getState().failures[b]).toBeUndefined();
  });

  it.each(['clean', 'dirty'])(
    'sets the target copy aside under a %s form',
    (s) => {
      writeDraft(b, copy('target'));
      open(a);
      if (s === 'dirty') {
        type(a, 'typed');
        localStorage.removeItem(draftKey(a));
      }
      move(a, b);
      expect(stored(b).waiting).toEqual(['target']);
      expect(offered(b)).toEqual(['target']);
      expect(formStatus(store.getState().forms[b])).toBe(
        s === 'dirty' ? 'dirty' : 'pristine'
      );
    }
  );

  it('holds the form when the target copy cannot be set aside', () => {
    writeDraft(b, copy('target'));
    open(a);
    fail('setItem', () => true);
    move(a, b);
    type(b, 'typed');
    expect(stored(b)).toEqual({ live: 'target', waiting: [] });
    expect(store.getState().held[b]).toBe(true);
    expect(store.getState().moveFailures[b]).toBeDefined();
  });
});

describe('moveForm without drafts', () => {
  it('re-keys a signed-out session without a warning', () => {
    store.getState().setUserId(null);
    open(a);
    type(a, 'typed');
    move(a, b);
    expect(store.getState().forms[b]).toBeDefined();
    expect(store.getState().failures[b]).toBeUndefined();
  });

  it('re-keys when reading localStorage throws', () => {
    open(a);
    const spy = vi
      .spyOn(globalThis, 'localStorage', 'get')
      .mockImplementation(() => {
        throw new Error('blocked');
      });
    onTestFinished(() => spy.mockRestore());
    move(a, b);
    expect(store.getState().forms[b]).toBeDefined();
    expect(store.getState().failures[b]).toBeUndefined();
  });
});

describe('renaming a held form with working storage', () => {
  it('stores new edits again and drops the old warning', () => {
    writeDraft(b, copy('target'));
    open(a);
    type(a, 'typed');
    const restore = fail('setItem', under(b));
    move(a, b);
    restore();
    move(b, a);
    type(a, 'after');
    expect(store.getState().held[a]).toBeUndefined();
    expect(store.getState().failures[a]).toBeUndefined();
    expect(stored(a).live).toBe('after');
    expect(offered(a)).toContain('target');
  });
});

describe('a lowered Resume prompt across a rename', () => {
  const lowered = (id: FormId) => store.getState().promptDown[id];

  it('comes back over a dirty form of an unopened document', () => {
    writeDraft(a, copy('moved'));
    open(b);
    type(b, 'typed');
    localStorage.removeItem(draftKey(b));
    store.setState({ promptDown: { [b]: true } });
    move(a, b);
    expect(offered(b)).toEqual(['moved']);
  });

  it('stays down when nothing new joins', () => {
    writeWaitingDrafts(a, [copy('older')]);
    store.setState({ promptDown: { [a]: true } });
    move(a, b);
    expect(lowered(b)).toBe(true);
    expect(lowered(a)).toBeUndefined();
  });

  it('comes back when a copy joins at the new path', () => {
    writeDraft(a, copy('moved'));
    writeDraft(b, copy('target'));
    store.setState({ promptDown: { [a]: true, [b]: true } });
    move(a, b);
    expect(lowered(b)).toBeUndefined();
  });

  it('does not follow copies that stayed at the old path', () => {
    writeWaitingDrafts(a, [copy('older')]);
    store.setState({ promptDown: { [a]: true } });
    fail('setItem', under(b));
    move(a, b);
    expect(lowered(b)).toBeUndefined();
  });

  it('drops an entry left on the new path', () => {
    writeWaitingDrafts(a, [copy('older')]);
    store.setState({ promptDown: { [b]: true } });
    move(a, b);
    expect(lowered(b)).toBeUndefined();
  });

  it('is dropped when the stored drafts are discarded', () => {
    store.setState({ promptDown: { [a]: true } });
    store.getState().discardStoredDraft(a);
    expect(lowered(a)).toBeUndefined();
  });

  it('stays down when a held copy is released', () => {
    writeDraft(a, copy('held'));
    const restore = fail('setItem', under(a));
    open(a);
    restore();
    expect(store.getState().held[a]).toBe(true);
    store.getState().lowerPrompt(a);
    move(a, b);
    expect(store.getState().held[b]).toBeUndefined();
    expect(titles(store.getState().waiting[b])).toEqual(['held']);
    expect(lowered(b)).toBe(true);
  });
});

describe('a Resume prompt hidden by a failed Resume, across a rename', () => {
  const hide = (id: FormId) => store.setState({ hidden: { [id]: true } });

  it.each(['clean', 'dirty'])(
    'comes back when a failed rename exposes copies at the new path (%s form)',
    (state) => {
      writeWaitingDrafts(b, [copy('target')]);
      writeWaitingDrafts(a, [copy('own')]);
      open(a);
      if (state === 'dirty') type(a, 'typed');
      hide(a);
      fail('setItem', under(b));
      move(a, b);
      expect(offered(b)).toEqual(['target']);
    }
  );

  it('comes back when the moved copy is held over a dirty form', () => {
    writeDraft(a, copy('moved'));
    open(b);
    type(b, 'memory');
    localStorage.removeItem(draftKey(b));
    hide(b);
    move(a, b);
    expect(offered(b)).toEqual(['moved']);
  });

  it('stays hidden when nothing new joins', () => {
    open(a);
    hide(a);
    move(a, b);
    expect(store.getState().hidden[b]).toBe(true);
  });
});

describe('a held form whose set-aside fails after a good rename', () => {
  it.each(['promptDown', 'hidden'] as const)(
    'offers the copy already at the new path, with the prompt in %s',
    (mark) => {
      writeWaitingDrafts(b, [copy('target')]);
      writeDraft(a, copy('held'));
      const restore = fail('setItem', under(a));
      open(a);
      restore();
      store.setState({ [mark]: { [a]: true } });
      // The move itself writes the waiting list once; the set-aside is next.
      let writes = 0;
      fail(
        'setItem',
        (key) => key === `${draftKey(b)}#waiting` && ++writes > 1
      );
      move(a, b);
      expect(store.getState().held[b]).toBe(true);
      expect(offered(b)).toEqual(['target', 'held']);
    }
  );
});

describe('storing a copy at a path that failed a rename', () => {
  const marks = () => {
    const { failures, unstored, moveFailures } = store.getState();
    return [failures[b], unstored[b], moveFailures[b]];
  };
  const failRename = () => {
    writeDraft(a, copy('stuck'));
    const restore = fail('setItem', under(b));
    move(a, b);
    restore();
  };

  it('drops the old failure marks', () => {
    failRename();
    store.getState().storeNewDocumentDraft(b, { title: 'Copy' });
    expect(marks()).toEqual([undefined, undefined, undefined]);
  });

  it('keeps them when the copy is not stored', () => {
    failRename();
    fail('setItem', under(b));
    store.getState().storeNewDocumentDraft(b, { title: 'Copy' });
    expect(marks()).not.toContain(undefined);
  });
});

describe('moving a new document onto a copy it cannot keep beside its own', () => {
  it('leaves that copy and marks the form unstored', () => {
    store.getState().seedNewDocument(a, { [title]: 'Mine' });
    // Another tab typed last at the old path, so its copy is the one that moves.
    writeDraft(a, { values: { title: 'Theirs' }, baseline: {}, new: true });
    fail('setItem', (key) => key.includes('#waiting'));
    move(a, b);
    expect(readDraft(b)?.values.title).toBe('Theirs');
    expect(store.getState().unstored[b]).toBe(true);
  });
});

describe('the live copy a renamed form may write over', () => {
  const waitingWrites = (key: string) => key.endsWith('#waiting');
  // Another tab typed last at the old path, and both texts do not fit at the new.
  const heldByRename = () => {
    open(a);
    type(a, 'mine');
    writeDraft(a, copy('theirs'));
    const restore = fail('setItem', waitingWrites);
    move(a, b);
    return restore;
  };

  it('keeps another tab’s copy waiting under a clean form', () => {
    open(a);
    writeDraft(a, copy('theirs'));
    move(a, b);
    expect(stored(b)).toEqual({ live: undefined, waiting: ['theirs'] });
    type(b, 'typed');
    expect(stored(b)).toEqual({ live: 'typed', waiting: ['theirs'] });
  });

  it('holds the form until both texts fit', () => {
    const restore = heldByRename();
    const { held, unstored, moveFailures } = store.getState();
    expect([held[b], unstored[b]]).toEqual([true, true]);
    expect(moveFailures[b]).toBeDefined();
    type(b, 'more');
    expect(stored(b)).toEqual({ live: 'theirs', waiting: [] });
    restore();
    type(b, 'room');
    expect(stored(b)).toEqual({ live: 'room', waiting: ['theirs'] });
    expect(offered(b)).toEqual(['theirs']);
    expect(store.getState().held[b]).toBeUndefined();
    expect(store.getState().unstored[b]).toBeUndefined();
  });

  it('offers the copy again once a retry stores both after a failed Resume', () => {
    const restore = heldByRename();
    store.getState().resumeWaiting(b);
    restore();
    type(b, 'room');
    expect(offered(b)).toContain('theirs');
  });

  it('keeps the moved copy under a clean form that replaces a dirty one', () => {
    open(b);
    type(b, 'memory');
    localStorage.removeItem(draftKey(b));
    open(a);
    writeDraft(a, copy('moved'));
    move(a, b);
    type(b, 'typed');
    expect(stored(b)).toEqual({ live: 'typed', waiting: ['moved'] });
  });

  it('does not try again for a form held on open', () => {
    writeDraft(a, copy('held'));
    const restore = fail('setItem', under(a));
    open(a);
    restore();
    type(a, 'typed');
    expect(stored(a)).toEqual({ live: 'held', waiting: [] });
    expect(store.getState().held[a]).toBe(true);
  });

  it('keeps a moved copy under the clean form of a removed document', () => {
    writeDraft(a, copy('moved'));
    open(b);
    const restore = fail('setItem', waitingWrites);
    move(a, b);
    expect(store.getState().held[b]).toBe(true);
    restore();
    type(b, 'room');
    expect(stored(b)).toEqual({ live: 'room', waiting: ['moved'] });
    expect(offered(b)).toEqual(['moved']);
  });

  it('frees a form held at the new path when only waiting copies move', () => {
    writeDraft(b, copy('held'));
    const restore = fail('setItem', under(b));
    open(b);
    restore();
    writeWaitingDrafts(a, [copy('older')]);
    move(a, b);
    expect(store.getState().held[b]).toBeUndefined();
    type(b, 'typed');
    expect(stored(b)).toEqual({ live: 'typed', waiting: ['held', 'older'] });
  });

  it('leaves a held form alone when nothing moves onto its path', () => {
    const restore = heldByRename();
    move(toFormId('posts/c.mdx'), b);
    expect(store.getState().held[b]).toBe(true);
    expect(store.getState().moveFailures[b]).toBeDefined();
    restore();
    type(b, 'room');
    expect(stored(b)).toEqual({ live: 'room', waiting: ['theirs'] });
  });

  it.each(['clean', 'dirty'])(
    'offers nothing new after a rename of a %s form in one tab',
    (state) => {
      open(a);
      if (state === 'dirty') type(a, 'typed');
      move(a, b);
      expect(offered(b)).toEqual([]);
    }
  );
});
