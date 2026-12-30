import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import type { UserId } from '../core/auth/contract';
import { toFieldAddress } from '../core/field/address';
import { limitStorage, usedStorage } from '../test/storage-budget';
import {
  draftKey,
  readDraft,
  readWaitingDrafts,
  undoCopy,
  writeDraft,
} from './drafts';
import {
  copyDraftsForRename,
  type FormId,
  syncDrafts,
  toFormId,
  useFormStore,
} from './form-store';

const title = toFieldAddress('title');
const from = toFormId('posts/a.mdx');
const to = toFormId('posts/b.mdx');
const store = () => useFormStore.getState();

beforeEach(() => {
  localStorage.clear();
  useFormStore.setState({ userId: undefined, branch: undefined });
  const stop = syncDrafts();
  onTestFinished(() => {
    stop();
    store().removeForm(from);
    store().removeForm(to);
  });
});

const draft = (text: string) => ({
  values: { title: text },
  baseline: { title: 'Saved' },
});
// Writes past the draft functions, which would count the text as this tab's own.
const otherTab = (formId: FormId, text: string) =>
  localStorage.setItem(
    draftKey(formId),
    JSON.stringify({ version: 3, ...draft(text) })
  );
const open = () => store().registerForm(from, { [title]: 'Saved' });
const type = (text: string, formId = from) =>
  store().setFieldValue(formId, title, text);
const copy = (target = to) => copyDraftsForRename([{ from, to: target }])?.[0];
const finish = (move = copy(), target = to) =>
  store().moveForm(from, target, move);
const live = (formId: FormId) => readDraft(formId)?.values.title;
const waiting = (formId: FormId) =>
  readWaitingDrafts(formId).map(({ values }) => values.title);
const snapshot = () => JSON.stringify({ ...localStorage });
const long = (length: number) => 'x'.repeat(length);

describe('the drafts of a rename', () => {
  it('refuses a copy that does not fit and leaves every key as it was', () => {
    const storage = limitStorage();
    open();
    type(long(300));
    otherTab(to, 'Already there');
    const before = snapshot();
    storage.fill(10);
    expect(copy()).toBeUndefined();
    expect(snapshot()).toBe(before);
  });

  it('refuses a write that does not persist and puts the key back', () => {
    const storage = limitStorage();
    writeDraft(from, draft('Mine'));
    writeDraft(to, draft('Theirs'));
    const before = snapshot();
    storage.write.mockImplementationOnce(() => {});
    expect(copy()).toBeUndefined();
    expect(snapshot()).toBe(before);
  });

  it('puts back what it replaced on undo', () => {
    open();
    type('Mine');
    otherTab(to, 'Theirs');
    const before = snapshot();
    const move = copy();
    if (move) undoCopy(move);
    expect(snapshot()).toBe(before);
  });

  it('keeps a draft already under the new name', () => {
    open();
    type('Mine');
    otherTab(to, 'Theirs');
    finish();
    expect(live(to)).toBe('Mine');
    expect(waiting(to)).toEqual(['Theirs']);
  });

  it('counts text that only the form holds, and keeps later typing', () => {
    const storage = limitStorage();
    open();
    type('Old');
    storage.fill();
    type(long(300));
    expect(copy()).toBeUndefined();
    expect(store().forms[from]?.values[title]).toBe(long(300));
    storage.free();
    finish();
    expect(live(to)).toBe(long(300));
    expect(waiting(to)).toEqual([]);
    type('Later', to);
    expect(live(to)).toBe('Later');
  });

  it('needs no room for an older version of the form’s own text', () => {
    const storage = limitStorage();
    open();
    type(long(300));
    storage.fill();
    type(long(310));
    storage.fill(480);
    finish();
    expect(live(to)).toBe(long(310));
    expect(waiting(to)).toEqual([]);
  });

  it.each([
    ['with edits', 'Typed'],
    ['with no edits', undefined],
  ])('keeps the older draft of a held form %s', (_case, typed) => {
    const storage = limitStorage();
    // This tab writes the draft, closes the form, then cannot set it aside.
    open();
    type('Older');
    store().removeForm(from);
    storage.fill();
    open();
    expect(store().held[from]).toBe(true);
    storage.free();
    if (typed) type(typed);
    finish();
    expect(waiting(to)).toContain('Older');
    type('Later', to);
    expect(live(to)).toBe('Later');
  });

  it.each([
    ['one change', [long(301)]],
    ['many changes', Array.from({ length: 19 }, (_, at) => long(301 + at))],
  ])('moves the newest text typed during the rename: %s', (_case, changes) => {
    const storage = limitStorage();
    open();
    type(long(300));
    const move = copy();
    storage.fill(5);
    changes.forEach((text) => type(text));
    finish(move);
    expect(live(to)).toBe(changes.at(-1));
    expect(waiting(to)).toEqual([]);
    expect(live(from)).toBeUndefined();
    expect(store().unstored[to]).toBeUndefined();
  });

  it('keeps the last stored text when an edit during the rename fits nowhere', () => {
    const storage = limitStorage();
    open();
    type(long(300));
    const move = copy();
    storage.fill(5);
    type(long(301));
    type(long(5000));
    finish(move);
    expect(live(to)).toBe(long(301));
    expect(waiting(to)).toEqual([]);
    expect(live(from)).toBeUndefined();
    expect(store().unstored[to]).toBe(true);
  });

  it.each([500, 100_000])(
    'leaves the room main leaves for %i characters, under a longer name too',
    (length) => {
      const storage = limitStorage();
      const longer = toFormId('posts/a-much-longer-name.mdx');
      open();
      type(long(length));
      const used = usedStorage();
      finish(copy(longer), longer);
      expect(usedStorage()).toBe(used + longer.length - from.length);
      storage.fill(3);
      type(long(length + 3), longer);
      expect(live(longer)).toBe(long(length + 3));
      store().removeForm(longer);
    }
  );

  it('keeps the text another tab stores during the rename', () => {
    open();
    type('Mine');
    const move = copy();
    otherTab(from, 'Theirs');
    finish(move);
    expect(live(to)).toBe('Mine');
    expect(waiting(to)).toEqual(['Theirs']);
    expect(live(from)).toBeUndefined();
  });

  it('keeps both texts when two tabs differed before the rename', () => {
    open();
    type('Mine');
    otherTab(from, 'Theirs');
    finish();
    expect(live(to)).toBe('Mine');
    expect(waiting(to)).toEqual(['Theirs']);
  });

  it('keeps a draft another tab stores under the new name before the finish', () => {
    open();
    type('Mine');
    const move = copy();
    otherTab(to, 'Theirs');
    finish(move);
    expect(live(to)).toBe('Mine');
    expect(waiting(to)).toEqual(['Theirs']);
  });

  it('moves the drafts of the user the rename started with', () => {
    const [first, second] = ['u1', 'u2'] as UserId[];
    useFormStore.setState({ userId: first });
    writeDraft(from, draft('First'), first);
    writeDraft(from, draft('Second'), second);
    const move = copy();
    useFormStore.setState({ userId: second });
    finish(move);
    expect(
      readWaitingDrafts(to, first).map(({ values }) => values.title)
    ).toEqual(['First']);
    expect(readDraft(from, second)?.values.title).toBe('Second');
    expect(readDraft(to, second)).toBeUndefined();
  });

  it('keeps both copies when another tab opens the new name and resumes', () => {
    otherTab(from, 'One');
    const move = copy();
    store().registerForm(to, { [title]: 'Saved' });
    finish(move);
    store().resumeWaiting(to);
    expect(store().forms[to]?.values[title]).toBe('One');
  });

  it('does not bring back a draft another tab discarded during the rename', () => {
    otherTab(from, 'One');
    const move = copy();
    localStorage.removeItem(draftKey(from));
    finish(move);
    expect(live(to)).toBeUndefined();
    expect(waiting(to)).toEqual([]);
  });

  it('moves a draft when storage filled after the copy', () => {
    const storage = limitStorage();
    otherTab(from, long(100_000));
    const move = copy();
    storage.fill();
    finish(move);
    expect(waiting(to)).toEqual([long(100_000)]);
    expect(live(from)).toBeUndefined();
  });

  it('moves a draft that appeared after the copy, in the space it frees', () => {
    const storage = limitStorage();
    otherTab(from, 'Late');
    storage.fill();
    // No copy was made, as for a draft that did not exist yet.
    store().moveForm(from, to);
    expect(live(to)).toBe('Late');
    expect(live(from)).toBeUndefined();
  });

  it('puts the newest text back under the old name when the last write fails', () => {
    const storage = limitStorage();
    otherTab(from, 'Copied');
    const move = copy();
    otherTab(from, 'Newer');
    const refuse = () => {
      throw new Error('quota');
    };
    // The waiting list under the new name, then the live copy there.
    storage.write.mockImplementationOnce(refuse).mockImplementationOnce(refuse);
    finish(move);
    expect(live(from)).toBe('Newer');
    expect(waiting(to)).toEqual([]);
  });

  it('renames again after a tab closed between the copy and the finish', () => {
    otherTab(from, 'One');
    copy();
    expect(live(from)).toBe('One');
    expect(live(to)).toBeUndefined();
    otherTab(from, 'Two');
    finish();
    expect(waiting(to)).toEqual(['One', 'Two']);
    expect(live(from)).toBeUndefined();
  });

  it('keeps a new document new, under its live copy', () => {
    store().storeNewDocumentDraft(from, { title: 'New' });
    const move = copy();
    expect(live(to)).toBeUndefined();
    finish(move);
    expect(readDraft(to)?.new).toBe(true);
    expect(waiting(to)).toEqual([]);
  });

  it('moves the drafts of the branch the rename started on', () => {
    store().setBranch('one');
    writeDraft(from, draft('On one'), undefined, 'one');
    const move = copy();
    store().setBranch('two');
    open();
    type('On two');
    finish(move);
    expect(
      readWaitingDrafts(to, undefined, 'one').map(({ values }) => values.title)
    ).toEqual(['On one']);
    expect(readDraft(from, undefined, 'two')?.values.title).toBe('On two');
    expect(store().forms[from]).toBeDefined();
  });
});
