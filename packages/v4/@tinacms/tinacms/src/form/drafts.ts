import type { UserId } from '../core/auth/contract';
import type { TinaDocument } from '../core/schema/types';
import { isRecord } from '../utils/is-record';
import { type FormId, toFormId } from './form-id';

const DRAFT_KEY_PREFIX = 'tina-drafts:';
const USER_DRAFT_KEY_PREFIX = 'tina-drafts@';
const DRAFT_VERSION = 3;

// `undefined` scopes drafts to a project with no auth plugin; `null` marks a
// signed-out or loading session under an auth plugin, where drafts stay off.
export type DraftUserScope = UserId | null | undefined;

export interface StoredDraft {
  readonly values: TinaDocument;
  readonly baseline: TinaDocument;
  /** Holds only values that lost to another copy when Resume ran. */
  readonly leftover?: boolean;
  /** Marks a document that has no file yet. A draft stored before this marker reads as not new. */
  readonly new?: true;
  /** Marks a copy set aside because someone else saved the document first. */
  readonly cause?: 'conflict';
}

// A draft belongs to the branch it was typed on. The default branch has no
// branch part, so its key never changes.
export const draftKey = (formId: FormId, userId?: UserId, branch?: string) => {
  const suffix = branch ? `@@${encodeURIComponent(branch)}` : '';
  return userId === undefined
    ? `${DRAFT_KEY_PREFIX}${formId}${suffix}`
    : `${USER_DRAFT_KEY_PREFIX}${encodeURIComponent(userId)}:${formId}${suffix}`;
};

// The live copy holds what the form holds now. Waiting copies sit in a second
// key, oldest first, until the editor picks Resume or a confirmed Discard.
const WAITING_SUFFIX = '#waiting';
const waitingKey = (formId: FormId, userId?: DraftUserScope, branch?: string) =>
  `${draftKey(formId, userId ?? undefined, branch)}${WAITING_SUFFIX}`;

const hasBlankName = (fields: Record<string, unknown>) =>
  Object.keys(fields).some((name) => name.length === 0);

// A browser that blocks site data throws when code reads localStorage. Drafts
// then stay off, and forms open as if no draft exists.
const storage = (): Storage | undefined => {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

/** `off` means the browser has no storage, so nothing is stored and nothing warns. */
export type StoreResult = 'ok' | 'failed' | 'off';

const asDraft = (entry: unknown): StoredDraft | undefined => {
  if (!isRecord(entry)) return undefined;
  if (!isRecord(entry.values) || !isRecord(entry.baseline)) return undefined;
  if (hasBlankName(entry.values) || hasBlankName(entry.baseline)) {
    return undefined;
  }
  return {
    values: entry.values,
    baseline: entry.baseline,
    ...(entry.leftover === true ? { leftover: true } : {}),
    ...(entry.new === true ? { new: true } : {}),
    ...(entry.cause === 'conflict' ? { cause: 'conflict' } : {}),
  };
};

// Storage is untrusted: an entry from another version or in an unknown shape is
// treated as no draft. Version 3 carries the absent-object sentinel, so a
// version-2 draft is discarded on purpose, not migrated (ADR-026: the stored
// shape changed, a stale draft must never write sentinel-less values back).
const readJson = (key: string): Record<string, unknown> | undefined => {
  const raw = storage()?.getItem(key);
  if (raw == null) return undefined;
  let entry: unknown;
  try {
    entry = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(entry) || entry.version !== DRAFT_VERSION) return undefined;
  return entry;
};

export const readDraft = (
  formId: FormId,
  userId?: DraftUserScope,
  branch?: string
): StoredDraft | undefined => {
  if (userId === null) return undefined;
  const entry = readJson(draftKey(formId, userId, branch));
  return entry ? asDraft(entry) : undefined;
};

/** The copies that wait for Resume or Discard, oldest first. */
export const readWaitingDrafts = (
  formId: FormId,
  userId?: DraftUserScope,
  branch?: string
): StoredDraft[] => {
  if (userId === null) return [];
  const entry = readJson(waitingKey(formId, userId, branch));
  if (!entry || !Array.isArray(entry.copies)) return [];
  return entry.copies.flatMap((copy) => asDraft(copy) ?? []);
};

// A failed write (quota, private mode) must never break editing. The caller
// decides what a failure means, so this only reports it.
const writeJson = (key: string, body: Record<string, unknown>): StoreResult => {
  const store = storage();
  if (!store) return 'off';
  try {
    store.setItem(key, JSON.stringify({ version: DRAFT_VERSION, ...body }));
    return 'ok';
  } catch (cause) {
    console.warn('[tinacms] could not store the draft:', cause);
    return 'failed';
  }
};

export const writeDraft = (
  formId: FormId,
  draft: StoredDraft,
  userId?: DraftUserScope,
  branch?: string
): StoreResult =>
  userId === null
    ? 'off'
    : writeJson(draftKey(formId, userId, branch), { ...draft, path: formId });

export const removeDraft = (
  formId: FormId,
  userId?: DraftUserScope,
  branch?: string
) => {
  if (userId === null) return;
  storage()?.removeItem(draftKey(formId, userId, branch));
};

/** Replaces the whole waiting list. An empty list removes the key. */
export const writeWaitingDrafts = (
  formId: FormId,
  copies: readonly StoredDraft[],
  userId?: DraftUserScope,
  branch?: string
): StoreResult => {
  if (userId === null) return 'off';
  if (copies.length === 0) {
    storage()?.removeItem(waitingKey(formId, userId, branch));
    return storage() ? 'ok' : 'off';
  }
  return writeJson(waitingKey(formId, userId, branch), {
    copies,
    path: formId,
  });
};

/**
 * Appends the live copy to the waiting list, then frees the live slot. The live
 * copy stays where it is until the waiting write is confirmed.
 */
export const setDraftAside = (
  formId: FormId,
  draft: StoredDraft,
  userId?: DraftUserScope,
  branch?: string
): StoreResult => {
  const result = writeWaitingDrafts(
    formId,
    [...readWaitingDrafts(formId, userId, branch), draft],
    userId,
    branch
  );
  if (result === 'ok') removeDraft(formId, userId, branch);
  return result;
};

/** Removes the live copy and every waiting copy. Only a confirmed Discard calls this. */
export const removeAllDrafts = (
  formId: FormId,
  userId?: DraftUserScope,
  branch?: string
) => {
  removeDraft(formId, userId, branch);
  writeWaitingDrafts(formId, [], userId, branch);
};

// A file name and a branch suffix can both hold `@@`.
// So a key alone does not show where its branch part starts.
// A stored draft can hold the path of its document.
// Older drafts hold no path.
// The path decides only when it fits the key.
// Without such a path, a named branch accepts each key that has its suffix.
// Without such a path, the default branch accepts only a key with no `@@`.
const belongsTo = (
  id: FormId,
  name: string,
  key: string,
  branch: string | undefined
) => {
  const path = readJson(key)?.path ?? readJson(`${key}${WAITING_SUFFIX}`)?.path;
  if (
    typeof path === 'string' &&
    (name === path || name.startsWith(`${path}@@`))
  ) {
    return path === id;
  }
  return Boolean(branch) || !id.includes('@@');
};

/** The forms with a valid stored copy, live or waiting, for this editor on this branch. */
export const listStoredDraftIds = (
  userId?: DraftUserScope,
  branch?: string
): FormId[] => {
  if (userId === null) return [];
  const store = storage();
  if (!store) return [];
  const suffix = branch ? `@@${encodeURIComponent(branch)}` : '';
  const prefix =
    userId === undefined
      ? DRAFT_KEY_PREFIX
      : `${USER_DRAFT_KEY_PREFIX}${encodeURIComponent(userId)}:`;
  const ids = new Set<FormId>();
  for (let at = 0; at < store.length; at++) {
    const stored = store.key(at);
    const key = stored?.endsWith(WAITING_SUFFIX)
      ? stored.slice(0, -WAITING_SUFFIX.length)
      : stored;
    if (!key?.startsWith(prefix) || !key.endsWith(suffix)) continue;
    const name = key.slice(prefix.length);
    const path = name.slice(0, name.length - suffix.length);
    if (path === '') continue;
    const formId = toFormId(path);
    if (!belongsTo(formId, name, key, branch)) continue;
    if (
      readDraft(formId, userId, branch) ||
      readWaitingDrafts(formId, userId, branch).length > 0
    ) {
      ids.add(formId);
    }
  }
  return [...ids];
};

const removeQuietly = (remove: () => void): StoreResult => {
  try {
    remove();
    return 'ok';
  } catch (cause) {
    console.warn('[tinacms] could not remove the draft:', cause);
    return 'failed';
  }
};

// Puts a key back to the text it held before a move. A restore that throws
// leaves the key as it is, and never throws on.
const restoreQuietly = (key: string, raw: string | null | undefined) => {
  try {
    if (raw == null) storage()?.removeItem(key);
    else storage()?.setItem(key, raw);
  } catch (cause) {
    console.warn('[tinacms] could not put the draft back:', cause);
  }
};

const snapshotDrafts = (
  formId: FormId,
  userId?: DraftUserScope,
  branch?: string
) => {
  const before = [
    waitingKey(formId, userId, branch),
    draftKey(formId, userId ?? undefined, branch),
  ].map((key) => [key, storage()?.getItem(key)] as const);
  return () => {
    for (const [key, raw] of before) restoreQuietly(key, raw);
  };
};

/**
 * Moves a form's live and waiting copies from one branch's keys to another's.
 * Copies already under the new keys stay: a moved live copy takes the live
 * slot, and the live copy it replaces waits behind the older waiting copies. The
 * old keys keep the copies until every write under the new keys is confirmed.
 * A failed write puts back only the keys this move wrote, each to the text it
 * held. A remove that throws leaves a copy under the old keys, and never throws
 * on.
 */
export const moveDraftsToBranch = (
  formId: FormId,
  userId: DraftUserScope,
  from: string | undefined,
  to: string | undefined
): StoreResult => {
  if (userId === null || from === to) return 'off';
  const live = readDraft(formId, userId, from);
  const waiting = readWaitingDrafts(formId, userId, from);
  const older = readDraft(formId, userId, to);
  if (!live && waiting.length === 0 && !older) return 'ok';
  const putBack = snapshotDrafts(formId, userId, to);
  // An older live copy never stays under a form that carries none: the next
  // keystroke would overwrite it.
  const copies = [
    ...readWaitingDrafts(formId, userId, to),
    ...(older ? [older] : []),
    ...waiting,
  ];
  // The waiting list goes first: a failure before the live write leaves the
  // older live copy where it was.
  const results = [
    copies.length > 0 ? writeWaitingDrafts(formId, copies, userId, to) : 'ok',
  ];
  if (!results.includes('failed')) {
    if (live) results.push(writeDraft(formId, live, userId, to));
    else if (older) removeQuietly(() => removeDraft(formId, userId, to));
  }
  if (results.includes('failed')) {
    putBack();
    return 'failed';
  }
  removeQuietly(() => removeAllDrafts(formId, userId, from));
  return results.includes('off') ? 'off' : 'ok';
};

/**
 * Moves every stored copy of a form, live and waiting, to a new form id.
 * The copies of `to` stay.
 * A moved live copy waits behind a live copy of `to`.
 * A failed write puts the keys of `to` back.
 * A failed write does not change `from`.
 */
export const moveDrafts = (
  from: FormId,
  to: FormId,
  userId?: DraftUserScope,
  branch?: string
): StoreResult => {
  if (userId === null || from === to) return 'off';
  const live = readDraft(from, userId, branch);
  const waiting = readWaitingDrafts(from, userId, branch);
  if (!live && waiting.length === 0) return 'ok';
  const movedLive = live && !readDraft(to, userId, branch) ? live : undefined;
  const joining = live && !movedLive ? [...waiting, live] : waiting;
  const putBack = snapshotDrafts(to, userId, branch);
  // A failed waiting-list write leaves the live slot untouched.
  let result: StoreResult = 'ok';
  if (joining.length > 0) {
    const copies = [...readWaitingDrafts(to, userId, branch), ...joining];
    result = writeWaitingDrafts(to, copies, userId, branch);
  }
  if (result !== 'failed' && movedLive) {
    result = writeDraft(to, movedLive, userId, branch);
  }
  if (result === 'failed') {
    putBack();
    return 'failed';
  }
  removeQuietly(() => removeAllDrafts(from, userId, branch));
  return result;
};
