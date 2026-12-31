import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { toUserId } from '../core/auth/contract';
import { toFieldAddress } from '../core/field/address';
import { simulateReload } from '../test/simulate-reload';
import { limitStorage, usedStorage } from '../test/storage-budget';
import {
  draftKey,
  readDraft,
  readWaitingDrafts,
  releaseReserve,
  writeDraft,
  writeWaitingDrafts,
} from './drafts';
import {
  type FormId,
  reserveRename,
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
const reserve = (target = to) => reserveRename([{ from, to: target }]);
// What the action does once the server answers.
const finish = (target = to, scope = store()) => {
  releaseReserve();
  return store().moveForm(from, target, scope);
};
const rename = (target = to) => {
  expect(reserve(target)).toBe(true);
  return finish(target);
};
const live = (formId: FormId) => readDraft(formId)?.values.title;
const waiting = (formId: FormId) =>
  readWaitingDrafts(formId).map(({ values }) => values.title);
const snapshot = () => JSON.stringify({ ...localStorage });
const long = (length: number) => 'x'.repeat(length);

describe('the drafts of a rename', () => {
  it('refuses drafts that do not fit and leaves every key as it was', () => {
    const storage = limitStorage();
    open();
    type(long(300));
    otherTab(to, 'Already there');
    const before = snapshot();
    storage.fill(10);
    expect(reserve()).toBe(false);
    expect(snapshot()).toBe(before);
  });

  it('refuses a write that does not persist', () => {
    const storage = limitStorage();
    writeDraft(from, draft('Mine'));
    writeDraft(to, draft('Theirs'));
    const before = snapshot();
    storage.write.mockImplementationOnce(() => {});
    expect(reserve()).toBe(false);
    expect(snapshot()).toBe(before);
  });

  it('leaves every key as it was once released', () => {
    open();
    type('Mine');
    otherTab(to, 'Theirs');
    const before = snapshot();
    expect(reserve()).toBe(true);
    releaseReserve();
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

  it('counts text that only the form holds, and stores later typing', () => {
    const storage = limitStorage();
    open();
    type('Old');
    storage.fill();
    type(long(300));
    expect(reserve()).toBe(false);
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
    expect(reserve()).toBe(true);
    storage.fill(5);
    changes.forEach((text) => type(text));
    finish();
    expect(live(to)).toBe(changes.at(-1));
    expect(waiting(to)).toEqual([]);
    expect(live(from)).toBeUndefined();
    expect(store().unstored[to]).toBeUndefined();
  });

  it('keeps the last stored text when an edit during the rename fits nowhere', () => {
    const storage = limitStorage();
    open();
    type(long(300));
    expect(reserve()).toBe(true);
    storage.fill(5);
    type(long(301));
    type(long(5000));
    finish();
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
      rename(longer);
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
    expect(reserve()).toBe(true);
    otherTab(from, 'Theirs');
    finish();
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
    expect(reserve()).toBe(true);
    otherTab(to, 'Theirs');
    finish();
    expect(live(to)).toBe('Mine');
    expect(waiting(to)).toEqual(['Theirs']);
  });

  it('moves the drafts of the user the rename started with', () => {
    const first = toUserId('u1');
    const second = toUserId('u2');
    useFormStore.setState({ userId: first });
    writeDraft(from, draft('First'), first);
    writeDraft(from, draft('Second'), second);
    const scope = store();
    expect(reserve()).toBe(true);
    useFormStore.setState({ userId: second });
    finish(to, scope);
    expect(
      readWaitingDrafts(to, first).map(({ values }) => values.title)
    ).toEqual(['First']);
    expect(readDraft(from, second)?.values.title).toBe('Second');
    expect(readDraft(to, second)).toBeUndefined();
  });

  it('resumes a moved draft in a form another tab opened before the finish', () => {
    otherTab(from, 'One');
    expect(reserve()).toBe(true);
    store().registerForm(to, { [title]: 'Saved' });
    finish();
    store().resumeWaiting(to);
    expect(store().forms[to]?.values[title]).toBe('One');
  });

  it('does not bring back a draft another tab discarded during the rename', () => {
    otherTab(from, 'One');
    expect(reserve()).toBe(true);
    localStorage.removeItem(draftKey(from));
    finish();
    expect(live(to)).toBeUndefined();
    expect(waiting(to)).toEqual([]);
  });

  it('moves a draft when storage filled after the reserve', () => {
    const storage = limitStorage();
    otherTab(from, long(100_000));
    expect(reserve()).toBe(true);
    storage.fill();
    finish();
    expect(waiting(to)).toEqual([long(100_000)]);
    expect(live(from)).toBeUndefined();
  });

  it('keeps a draft that appeared during the rename when it does not fit, and says so', () => {
    const storage = limitStorage();
    otherTab(from, 'Late');
    storage.fill();
    expect(finish()).toBe(false);
    expect(live(from)).toBe('Late');
    storage.free();
    expect(finish()).toBe(true);
    expect(waiting(to)).toEqual(['Late']);
  });

  it('keeps a new document under the old name when its live write fails', () => {
    const storage = limitStorage();
    store().storeNewDocumentDraft(from, { title: 'New' });
    expect(reserve()).toBe(true);
    storage.write.mockImplementationOnce(() => {
      throw new Error('quota');
    });
    expect(finish()).toBe(false);
    expect(live(from)).toBe('New');
  });

  it('counts both keys a waiting draft and the edits need', () => {
    const storage = limitStorage();
    const longer = toFormId(`posts/${long(240)}.mdx`);
    writeWaitingDrafts(from, [draft('Earlier')]);
    open();
    type('Mine');
    const before = snapshot();
    storage.fill(450);
    expect(reserve(longer)).toBe(false);
    expect(snapshot()).toBe(before);
  });

  it('puts the old text back when the new name cannot be written', () => {
    const storage = limitStorage();
    open();
    type('Mine');
    expect(reserve()).toBe(true);
    const set = storage.write.getMockImplementation();
    storage.write.mockImplementation((key, value) => {
      if (key === draftKey(to)) throw new Error('quota');
      set?.(key, value);
    });
    expect(finish()).toBe(false);
    simulateReload();
    expect(live(from)).toBe('Mine');
  });

  it('frees the new name’s list so the old text fits back', () => {
    const storage = limitStorage();
    writeWaitingDrafts(from, [draft(long(3000))]);
    open();
    type(long(2000));
    expect(reserve()).toBe(true);
    // Another tab loads, which frees the reserve, and fills storage.
    syncDrafts()();
    storage.fill(1500);
    expect(finish()).toBe(false);
    expect(live(from)).toBe(long(2000));
  });

  it('renames again after a tab closed between the reserve and the finish', () => {
    otherTab(from, 'One');
    reserve();
    expect(live(from)).toBe('One');
    expect(live(to)).toBeUndefined();
    expect(waiting(to)).toEqual([]);
    otherTab(from, 'Two');
    rename();
    expect(waiting(to)).toEqual(['Two']);
    expect(live(from)).toBeUndefined();
  });

  it('keeps a new document new, under its live copy', () => {
    store().storeNewDocumentDraft(from, { title: 'New' });
    expect(reserve()).toBe(true);
    expect(live(to)).toBeUndefined();
    finish();
    expect(readDraft(to)?.new).toBe(true);
    expect(waiting(to)).toEqual([]);
  });

  it('moves the drafts of the branch the rename started on', () => {
    store().setBranch('one');
    writeDraft(from, draft('On one'), undefined, 'one');
    const scope = store();
    expect(reserve()).toBe(true);
    store().setBranch('two');
    open();
    type('On two');
    finish(to, scope);
    expect(
      readWaitingDrafts(to, undefined, 'one').map(({ values }) => values.title)
    ).toEqual(['On one']);
    expect(readDraft(from, undefined, 'two')?.values.title).toBe('On two');
    expect(store().forms[from]).toBeDefined();
  });

  it('shows no draft under the new name before the server answers', () => {
    open();
    type('Unsaved A');
    reserve();
    expect(live(to)).toBeUndefined();
    expect(waiting(to)).toEqual([]);
    store().registerForm(to, { [title]: 'Saved B' });
    store().resumeWaiting(to);
    expect(store().forms[to]?.values[title]).toBe('Saved B');
    finish();
    expect(live(to)).toBe('Unsaved A');
  });

  it.each([
    ['is ignored', () => {}],
    [
      'throws',
      () => {
        throw new Error('quota');
      },
    ],
  ])('keeps a closed draft when every later write %s', (_case, broken) => {
    const storage = limitStorage();
    otherTab(from, 'Only copy');
    reserve();
    storage.write.mockImplementation(broken);
    expect(finish()).toBe(false);
    expect(live(from)).toBe('Only copy');
  });

  it('drops the reserve of a closed tab on the next load', () => {
    otherTab(from, 'One');
    const before = snapshot();
    reserve();
    expect(snapshot()).not.toBe(before);
    syncDrafts()();
    expect(snapshot()).toBe(before);
  });

  it('refuses nothing when the document has no draft', () => {
    const storage = limitStorage();
    open();
    storage.fill();
    expect(reserve()).toBe(true);
    expect(finish()).toBe(true);
  });

  it('keeps the older text when the newest never reached storage', () => {
    const storage = limitStorage();
    open();
    type('old');
    storage.fill();
    type(long(500));
    storage.fill(1200);
    expect(reserve()).toBe(true);
    type(long(100_000));
    finish();
    expect(live(to)).toBe('old');
    expect(store().unstored[to]).toBe(true);
  });

  it('never deletes the moved draft on a resume from an earlier prompt', () => {
    otherTab(from, 'Moved');
    expect(reserve()).toBe(true);
    writeWaitingDrafts(to, [draft('Already waiting')]);
    store().registerForm(to, { [title]: 'Saved' });
    finish();
    store().resumeWaiting(to);
    expect([store().forms[to]?.values[title], ...waiting(to)]).toContain(
      'Moved'
    );
  });

  it('never applies a leftover reserve to another file', () => {
    const elsewhere = toFormId('posts/c.mdx');
    otherTab(from, 'One');
    reserve();
    simulateReload();
    store().registerForm(to, { [title]: 'Saved B' });
    store().resumeWaiting(to);
    expect(store().forms[to]?.values[title]).toBe('Saved B');
    rename(elsewhere);
    expect(waiting(elsewhere)).toEqual(['One']);
    expect(live(to)).toBeUndefined();
    expect(waiting(to)).toEqual([]);
  });

  it('keeps the drafts of a rename to the same name', () => {
    otherTab(from, 'One');
    store().moveForm(from, from);
    expect(live(from)).toBe('One');
  });
});
