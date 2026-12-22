import { useMemo } from 'react';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { useShallow } from 'zustand/react/shallow';
import type { Brand } from '../core/brand';
import { type FieldAddress, toFieldAddress } from '../core/field/address';
import {
  type FieldEquality,
  STRUCTURAL_EQUALITY,
  sameValue,
} from '../core/form/compare';
import { invariant } from '../core/invariant';
import type { TinaDocument } from '../core/schema/types';
import {
  type DraftUserScope,
  listStoredDraftIds,
  moveDrafts,
  moveDraftsToBranch,
  readDraft,
  readWaitingDrafts,
  removeAllDrafts,
  removeDraft,
  type StoredDraft,
  type StoreResult,
  setDraftAside,
  writeDraft,
  writeWaitingDrafts,
} from './drafts';
import { resumeWaiting } from './resume';

export type FormId = Brand<string, 'FormId'>;

export const toFormId = (path: string): FormId => {
  invariant(
    path.length > 0,
    'form-id-empty',
    'A form id must be a non-empty path.'
  );
  return path as FormId;
};

export type FormValues = Record<FieldAddress, unknown>;

/** The ids of the open forms, typed. */
export const openFormIds = (forms: object): FormId[] =>
  Object.keys(forms).map(toFormId);

export const toFormValues = (document: TinaDocument): FormValues => {
  const values: FormValues = {};
  for (const [name, value] of Object.entries(document)) {
    values[toFieldAddress(name)] = value;
  }
  return values;
};

export const toDocument = (values: FormValues): TinaDocument => ({ ...values });

export type FormStatus = 'pristine' | 'dirty' | 'clean';

/** One form's last save, written by `useFormSave` and read by the shell. */
export type SaveFailureReason =
  | 'conflict'
  | 'branch-gone'
  | 'after-save'
  | 'refused';

export type SavePhase =
  | { readonly phase: 'saving'; readonly toNewBranch?: true }
  | {
      readonly phase: 'saved';
      /** The write landed without changes the editor typed while it ran. */
      readonly newer?: true;
    }
  | {
      readonly phase: 'failed';
      readonly message: string;
      readonly reason?: SaveFailureReason;
      /** Only after an afterSave failure: the write landed, as on `saved`. */
      readonly newer?: true;
    };

/** How one document ended in the latest Save All run. */
export type SaveAllResult =
  | { readonly status: 'saved' }
  | { readonly status: 'saved-with-warning' }
  | { readonly status: 'failed'; readonly words: string }
  | { readonly status: 'not-saved'; readonly words: string };

export interface SaveAllState {
  /** Set from the start of a run to its end, so nothing re-enables between documents. */
  readonly running: { readonly index: number; readonly total: number } | null;
  /** The documents of the latest run, in the order they were saved. */
  readonly results: Partial<Record<FormId, SaveAllResult>>;
  /** The save-phase counter when the run ended. A save phase stamped later is newer than the run. */
  readonly endedAt: number | null;
  /** Set once a single save starts after the run ended. The run's words then leave the Status bar. */
  readonly superseded: boolean;
  /** The documents the run tried, skipped ones excluded. Fixed when the run ends. */
  readonly attempted: number;
}

export const IDLE_SAVE_ALL: SaveAllState = {
  running: null,
  results: {},
  endedAt: null,
  superseded: false,
  attempted: 0,
};

export type FieldErrors = Partial<Record<FieldAddress, string[]>>;

type OpenForm =
  | {
      readonly status: 'pristine';
      readonly values: FormValues;
      readonly equal: FieldEquality;
    }
  | {
      readonly status: 'edited';
      readonly values: FormValues;
      readonly baseline: FormValues;
      readonly errors: FieldErrors;
      readonly equal: FieldEquality;
      /** The document has no file yet: its baseline is empty and Save creates it. */
      readonly isNew?: true;
      /**
       * On a new form, what its edits started from before the file went missing.
       * Resume over a file that appears then puts back only the changed fields.
       */
      readonly carriedFrom?: FormValues;
    };

export const isEdited = (
  scope: OpenForm | undefined
): scope is Extract<OpenForm, { status: 'edited' }> =>
  scope?.status === 'edited';

export interface FormStore {
  userId: DraftUserScope;
  forms: Partial<Record<FormId, OpenForm>>;
  /** The latest save of each form, with a counter so the newest wins. */
  saves: Partial<Record<FormId, SavePhase & { readonly at: number }>>;
  /** Saves still running, afterSave included. A branch switch does not reset it, as a save can move branch itself. */
  savesRunning: number;
  branch: string | undefined;
  /** Counts user changes, so an operation can tell the user changed while it ran (`takeScopeTicket`). */
  userEpoch: number;
  /** Counts branch changes, the same way. */
  branchEpoch: number;
  /** The instance number of each form that a branch change carried. See `formInstance`. */
  instances: Partial<Record<FormId, number>>;
  /**
   * Dirty forms that a branch change dropped and storage does not hold, by the
   * branch they were typed on. A failed write removes nothing (ADR-026 §3).
   * Memory only. `setBranch` back to that branch puts them in the forms again.
   */
  parked: Partial<Record<string, PerForm>>;
  /**
   * Forms a switch the editor did not choose moved here. Their baseline is the
   * other branch's document, so `checkCarriedBase` runs before any write.
   */
  carriedBase: Partial<Record<FormId, true>>;
  clearCarriedBase: (formId: FormId) => void;
  /** Counts changes to stored drafts, so lists of them refresh. */
  draftsVersion: number;
  /** The copies that wait for Resume or Discard, oldest first, per open form. */
  waiting: Partial<Record<FormId, readonly StoredDraft[]>>;
  /** Forms whose draft could not be moved aside: it still sits in the live slot. */
  held: Partial<Record<FormId, true>>;
  /** Forms whose newest edits are not confirmed written to storage. */
  unstored: Partial<Record<FormId, true>>;
  /** Counts failed writes per form, so the warning shows even when a later write succeeds. */
  failures: Partial<Record<FormId, number>>;
  /** Counts failed swaps per form. A swap that does nothing must say so every time. */
  swapFailures: Partial<Record<FormId, number>>;
  /** Forms whose Resume prompt is hidden after a failed Resume. Leaving the document keeps it down until reload (ADR-026 §2). */
  hidden: Partial<Record<FormId, true>>;
  /** Forms the editor left while copies waited. Their Resume prompt stays down until reload or until a new copy joins the waiting list (ADR-026 §2). */
  promptDown: Partial<Record<FormId, true>>;
  lowerPrompt: (formId: FormId) => void;
  /** The collection name of each open form, so Save All finds the schema of a form that is not on screen. */
  collections: Partial<Record<FormId, string>>;
  /** Forms that failed validation in a save without a mounted form. They show their errors once when they open. */
  revealOnOpen: Partial<Record<FormId, true>>;
  /** Forms whose Save Document button is between its click and the end of its save. */
  savePending: Partial<Record<FormId, true>>;
  saveAll: SaveAllState;
  registerCollection: (formId: FormId, collection: string) => void;
  setRevealOnOpen: (formId: FormId) => void;
  clearRevealOnOpen: (formId: FormId) => void;
  setSavePending: (formId: FormId, pending: boolean) => void;
  startSaveAll: (total: number) => void;
  setSaveAllIndex: (index: number) => void;
  recordSaveAllResult: (formId: FormId, result: SaveAllResult) => void;
  endSaveAll: () => void;
  clearFailedResult: (formId: FormId) => void;
  /** Removes the live copy, every waiting copy and the in-memory edits. */
  discardStoredDraft: (formId: FormId) => void;
  /**
   * Removes the waiting copies the editor saw when the confirm opened, and the live
   * copy only when it is held. A copy another tab added since stays.
   */
  discardWaiting: (formId: FormId, discarded?: readonly StoredDraft[]) => void;
  /**
   * Resets the per-branch state on a branch change. The `carry` forms move to
   * the new branch with their save state and their stored drafts. A dropped
   * form with edits that storage does not hold goes to `parked`. The carried
   * forms also in `unchosen` are marked in `carriedBase`.
   */
  setBranch: (
    branch: string | undefined,
    carry?: readonly FormId[],
    unchosen?: readonly FormId[]
  ) => void;
  beginSave: () => void;
  endSave: () => void;
  setSavePhase: (formId: FormId, phase: SavePhase) => void;
  clearSavePhase: (formId: FormId) => void;
  /** Ends the "changes made while saving" note of a form's last save. */
  clearNewer: (formId: FormId) => void;
  /**
   * Stores the form's edits as a waiting copy marked `conflict`, then resets the
   * form to `theirs`. Returns false, and changes nothing, when the copy cannot be stored.
   */
  setAsideForConflict: (formId: FormId, theirs: FormValues) => boolean;
  restoreSavePhase: (
    formId: FormId,
    previous: FormStore['saves'][FormId]
  ) => void;
  /** `source: 'page'` marks an activation that came from a click on the preview. */
  active: {
    formId: FormId;
    address: FieldAddress;
    source?: 'page';
  } | null;
  /** The field under the pointer. Transient: never written to a draft. */
  hovered: { formId: FormId; address: FieldAddress } | null;
  setUserId: (userId: DraftUserScope) => void;
  registerForm: (
    formId: FormId,
    values: FormValues,
    equal?: FieldEquality
  ) => void;
  setFieldValue: (
    formId: FormId,
    address: FieldAddress,
    value: unknown
  ) => void;
  setFieldErrors: (formId: FormId, errors: FieldErrors) => void;
  setActive: (
    formId: FormId,
    address: FieldAddress | null,
    options?: { source: 'page' }
  ) => void;
  setHovered: (formId: FormId, address: FieldAddress | null) => void;
  markSaved: (
    formId: FormId,
    savedValues?: FormValues,
    /** Values that replace the form's, though each reads as equal to it: an object the save stored is no longer absent. */
    stored?: FormValues
  ) => void;
  discardEdits: (formId: FormId) => void;
  /** Puts the waiting copies in the form. Returns the form's new values. */
  resumeWaiting: (formId: FormId) => FormValues | undefined;
  removeForm: (formId: FormId) => void;
  /** Re-keys a form, its save state and every stored copy to a new path. */
  moveForm: (from: FormId, to: FormId) => void;
  /** Opens a form on a document that has no file yet. Values are the form's own. */
  /** A new form for a document with no file, from its unsaved edits, if it holds any. */
  openAsNewDocument: (formId: FormId, equal?: FieldEquality) => void;
  seedNewDocument: (
    formId: FormId,
    values: FormValues,
    equal?: FieldEquality,
    from?: FormValues
  ) => void;
  /** Stores a copy for a document that has no file yet. */
  storeNewDocumentDraft: (formId: FormId, values: TinaDocument) => StoreResult;
}

export const valuesEqual = (
  current: FormValues,
  baseline: FormValues,
  equal: FieldEquality
): boolean => {
  const keys = new Set([
    ...Object.keys(current),
    ...Object.keys(baseline),
  ]) as Set<FieldAddress>;
  return [...keys].every((key) => equal(key, current[key], baseline[key]));
};

export const formStatus = (scope: OpenForm | undefined): FormStatus => {
  if (!isEdited(scope)) return 'pristine';
  return valuesEqual(scope.values, scope.baseline, scope.equal)
    ? 'clean'
    : 'dirty';
};

// The edited state also covers a clean form, so a clean form must not keep values that
// hide a changed document. A dirty form keeps its edits across mounts. A clean form
// keeps its values only while the document matches the baseline of the last save. A
// different document shows that another writer changed the file after the save.
export const keepsValues = (
  scope: OpenForm | undefined,
  incoming: FormValues
): scope is Extract<OpenForm, { status: 'edited' }> => {
  if (!isEdited(scope)) return false;
  if (formStatus(scope) === 'dirty') return true;
  return valuesEqual(scope.baseline, incoming, scope.equal);
};

type EditedForm = Extract<OpenForm, { status: 'edited' }>;

// A form opens on this tab's own edits when they still match the document. A stored
// draft never applies on open: it waits for Resume.
const openingScope = (
  scope: OpenForm | undefined,
  incoming: FormValues
): EditedForm | undefined => (keepsValues(scope, incoming) ? scope : undefined);

// The copies the Resume prompt offers, or undefined while the prompt is down. When
// every copy equals what the form holds, Resume has nothing to add. The copies stay
// in storage, because another tab can share the live slot (ADR-026 §2).
export const offeredCopies = (
  state: FormStore,
  formId: FormId
): readonly StoredDraft[] | undefined => {
  const copies = state.waiting[formId];
  if (!copies?.length || state.hidden[formId] || state.promptDown[formId]) {
    return undefined;
  }
  const scope = state.forms[formId];
  const held =
    isEdited(scope) &&
    copies.every((copy) =>
      valuesEqual(toFormValues(copy.values), scope.values, scope.equal)
    );
  return held ? undefined : copies;
};

const withoutNew = ({
  isNew: _created,
  carriedFrom: _from,
  ...rest
}: EditedForm): EditedForm => rest;

const draftOfScope = (scope: EditedForm): StoredDraft => ({
  values: toDocument(scope.values),
  baseline: toDocument(scope.carriedFrom ?? scope.baseline),
  ...(scope.isNew ? { new: true } : {}),
});

const toWaitingCopy = (copy: StoredDraft) => ({
  values: toFormValues(copy.values),
  baseline: toFormValues(copy.baseline),
  leftover: copy.leftover,
});

const toStoredDraft = (copy: {
  values: FormValues;
  baseline: FormValues;
  leftover?: boolean;
}): StoredDraft => ({
  values: toDocument(copy.values),
  baseline: toDocument(copy.baseline),
  ...(copy.leftover ? { leftover: true } : {}),
});

// The per-form entries of a branch's state. A carried form takes each one with it.
const PER_FORM_KEYS = [
  'forms',
  'saves',
  'savePending',
  'collections',
  'waiting',
  'held',
  'unstored',
  'failures',
  'swapFailures',
  'hidden',
  'promptDown',
  'revealOnOpen',
  'carriedBase',
] as const satisfies readonly (keyof FormStore)[];

type PerFormKey = (typeof PER_FORM_KEYS)[number];
type PerForm = Pick<FormStore, PerFormKey>;

/** The key of `parked` for a branch. The default branch has no name. */
export const parkedKey = (branch: string | undefined): string => branch ?? '';

/**
 * The instance number of a form. A branch change that does not carry the form changes
 * it, so the editor rebuilds the form from the document of the current branch.
 */
export const formInstance = (state: FormStore, formId: FormId): number =>
  state.instances[formId] ?? state.branchEpoch;

const pickForms = <T>(
  record: Partial<Record<FormId, T>>,
  formIds: readonly FormId[]
): Partial<Record<FormId, T>> => {
  const picked: Partial<Record<FormId, T>> = {};
  for (const formId of formIds) {
    if (record[formId] !== undefined) picked[formId] = record[formId];
  }
  return picked;
};

const carriedEntries = (state: PerForm, carry: readonly FormId[]): PerForm => ({
  forms: pickForms(state.forms, carry),
  saves: pickForms(state.saves, carry),
  // Only a save to a new branch moves branch and then releases its own flag.
  // Any other is stale after the change, and would lock Save.
  savePending: pickForms(
    state.savePending,
    carry.filter((formId) => {
      const save = state.saves[formId];
      return save?.phase === 'saving' && save.toNewBranch;
    })
  ),
  collections: pickForms(state.collections, carry),
  waiting: pickForms(state.waiting, carry),
  held: pickForms(state.held, carry),
  unstored: pickForms(state.unstored, carry),
  failures: pickForms(state.failures, carry),
  swapFailures: pickForms(state.swapFailures, carry),
  hidden: pickForms(state.hidden, carry),
  promptDown: pickForms(state.promptDown, carry),
  revealOnOpen: pickForms(state.revealOnOpen, carry),
  carriedBase: pickForms(state.carriedBase, carry),
});

const mergedEntries = (under: PerForm, over: PerForm): PerForm => ({
  forms: { ...under.forms, ...over.forms },
  saves: { ...under.saves, ...over.saves },
  savePending: { ...under.savePending, ...over.savePending },
  collections: { ...under.collections, ...over.collections },
  waiting: { ...under.waiting, ...over.waiting },
  held: { ...under.held, ...over.held },
  unstored: { ...under.unstored, ...over.unstored },
  failures: { ...under.failures, ...over.failures },
  swapFailures: { ...under.swapFailures, ...over.swapFailures },
  hidden: { ...under.hidden, ...over.hidden },
  promptDown: { ...under.promptDown, ...over.promptDown },
  revealOnOpen: { ...under.revealOnOpen, ...over.revealOnOpen },
  carriedBase: { ...under.carriedBase, ...over.carriedBase },
});

// Whether the form holds unsaved edits that the live copy of its branch does not.
const holdsUnstoredEdits = (state: FormStore, formId: FormId): boolean => {
  const scope = state.forms[formId];
  if (!isEdited(scope) || formStatus(scope) !== 'dirty') return false;
  const live = readDraft(formId, state.userId, state.branch);
  return (
    !live || !valuesEqual(toFormValues(live.values), scope.values, scope.equal)
  );
};

const sameDraft = (a: StoredDraft, b: StoredDraft) =>
  JSON.stringify(a) === JSON.stringify(b);

const withFailure = (
  failures: Partial<Record<FormId, number>>,
  formId: FormId
) => ({ ...failures, [formId]: (failures[formId] ?? 0) + 1 });

const withoutKey = <T>(record: Partial<Record<FormId, T>>, formId: FormId) => {
  const { [formId]: _gone, ...rest } = record;
  return rest;
};

// Resume and Discard of the waiting copies end a failure that set them aside.
const withoutConflict = (
  saves: FormStore['saves'],
  formId: FormId
): FormStore['saves'] => {
  const save = saves[formId];
  return save?.phase === 'failed' && save.reason === 'conflict'
    ? withoutKey(saves, formId)
    : saves;
};

const withoutFailedResult = (saveAll: SaveAllState, formId: FormId) => {
  const status = saveAll.results[formId]?.status;
  if (status !== 'failed' && status !== 'not-saved') return saveAll;
  return { ...saveAll, results: withoutKey(saveAll.results, formId) };
};

export const formEntries = <T>(
  record: Partial<Record<FormId, T>>
): [FormId, T][] =>
  (Object.entries(record) as [FormId, T | undefined][]).flatMap(
    ([formId, value]): [FormId, T][] =>
      value === undefined ? [] : [[formId, value]]
  );

const storeFailed = (...results: StoreResult[]) =>
  results.some((result) => result === 'failed');

// Moves a draft found on open out of the live slot, so new edits cannot overwrite
// it. A copy equal to the file holds nothing unsaved and goes. A copy that cannot
// be written aside stays where it is and the form holds its edits in memory.
const settleStoredDrafts = (
  formId: FormId,
  incoming: FormValues,
  equal: FieldEquality,
  userId: DraftUserScope,
  branch: string | undefined,
  alreadyHeld: boolean
): { held: boolean; failed: boolean } => {
  const saved = (copy: StoredDraft) =>
    valuesEqual(toFormValues(copy.values), incoming, equal);
  let held = alreadyHeld;
  let failed = false;
  const live = readDraft(formId, userId, branch);
  if (live && !alreadyHeld) {
    if (saved(live)) {
      removeDraft(formId, userId, branch);
    } else if (setDraftAside(formId, live, userId, branch) === 'failed') {
      held = true;
      failed = true;
    }
  }
  const waiting = readWaitingDrafts(formId, userId, branch);
  const remaining = waiting.filter((copy) => !saved(copy));
  if (remaining.length !== waiting.length) {
    const result = writeWaitingDrafts(formId, remaining, userId, branch);
    failed = failed || storeFailed(result);
  }
  return { held, failed };
};

// A waiting copy that holds what was just written has nothing left to offer.
const dropSavedCopies = (
  formId: FormId,
  saved: FormValues,
  equal: FieldEquality
): void => {
  const { userId, branch, waiting } = readFormStore();
  const copies = readWaitingDrafts(formId, userId, branch);
  const remaining = copies.filter(
    (copy) => !valuesEqual(toFormValues(copy.values), saved, equal)
  );
  if (remaining.length === copies.length) return;
  writeWaitingDrafts(formId, remaining, userId, branch);
  const { [formId]: _gone, ...rest } = waiting;
  useFormStore.setState(
    (state) => ({
      waiting: remaining.length > 0 ? { ...rest, [formId]: remaining } : rest,
      draftsVersion: state.draftsVersion + 1,
    }),
    false,
    DEVTOOLS_ACTION.markSaved
  );
};

const waitingOf = (
  formId: FormId,
  userId: DraftUserScope,
  branch: string | undefined,
  held: boolean
): readonly StoredDraft[] => {
  const live = held ? readDraft(formId, userId, branch) : undefined;
  const waiting = readWaitingDrafts(formId, userId, branch);
  return live ? [...waiting, live] : waiting;
};

export const fieldDirty = (
  scope: OpenForm | undefined,
  address: FieldAddress
): boolean =>
  isEdited(scope)
    ? !scope.equal(address, scope.values[address], scope.baseline[address])
    : false;

const errorsEqual = (current: FieldErrors, next: FieldErrors): boolean =>
  JSON.stringify(current) === JSON.stringify(next);

const DEVTOOLS_STORE_NAME = 'TinaFormStore';
const DEVTOOLS_ACTION = {
  setUserId: 'form/setUserId',
  setBranch: 'form/setBranch',
  beginSave: 'form/beginSave',
  endSave: 'form/endSave',
  discardStoredDraft: 'form/discardStoredDraft',
  discardWaiting: 'form/discardWaiting',
  storage: 'form/storage',
  clearCarriedBase: 'form/clearCarriedBase',
  setSavePhase: 'form/setSavePhase',
  clearSavePhase: 'form/clearSavePhase',
  clearNewer: 'form/clearNewer',
  setAsideForConflict: 'form/setAsideForConflict',
  restoreSavePhase: 'form/restoreSavePhase',
  register: 'form/register',
  setFieldValue: 'form/setFieldValue',
  setFieldErrors: 'form/setFieldErrors',
  setActive: 'form/setActive',
  setHovered: 'form/setHovered',
  markSaved: 'form/markSaved',
  discardEdits: 'form/discardEdits',
  resumeWaiting: 'form/resumeWaiting',
  removeForm: 'form/removeForm',
  lowerPrompt: 'form/lowerPrompt',
  registerCollection: 'form/registerCollection',
  revealOnOpen: 'form/revealOnOpen',
  savePending: 'form/savePending',
  saveAll: 'form/saveAll',
  moveForm: 'form/moveForm',
  seedNewDocument: 'form/seedNewDocument',
  storeNewDocumentDraft: 'form/storeNewDocumentDraft',
} as const;
type DevtoolsActionLabel =
  (typeof DEVTOOLS_ACTION)[keyof typeof DEVTOOLS_ACTION];

let savePhaseClock = 0;

export const useFormStore = create<FormStore>()(
  devtools(
    (set) => {
      const apply = (
        patch: (state: FormStore) => FormStore | Partial<FormStore>,
        action: DevtoolsActionLabel
      ) => set(patch, false, action);

      return {
        userId: undefined,
        forms: {},
        saves: {},
        savesRunning: 0,
        branch: undefined,
        userEpoch: 0,
        branchEpoch: 0,
        instances: {},
        parked: {},
        carriedBase: {},
        draftsVersion: 0,
        waiting: {},
        held: {},
        unstored: {},
        failures: {},
        swapFailures: {},
        hidden: {},
        promptDown: {},
        active: null,
        hovered: null,
        collections: {},
        revealOnOpen: {},
        savePending: {},
        saveAll: IDLE_SAVE_ALL,

        registerCollection: (formId, collection) =>
          apply((state) => {
            if (state.collections[formId] === collection) return state;
            return {
              collections: { ...state.collections, [formId]: collection },
            };
          }, DEVTOOLS_ACTION.registerCollection),

        setRevealOnOpen: (formId) =>
          apply(
            (state) => ({
              revealOnOpen: { ...state.revealOnOpen, [formId]: true },
            }),
            DEVTOOLS_ACTION.revealOnOpen
          ),

        clearRevealOnOpen: (formId) =>
          apply((state) => {
            if (!state.revealOnOpen[formId]) return state;
            return { revealOnOpen: withoutKey(state.revealOnOpen, formId) };
          }, DEVTOOLS_ACTION.revealOnOpen),

        setSavePending: (formId, pending) =>
          apply((state) => {
            if ((state.savePending[formId] === true) === pending) return state;
            return {
              savePending: pending
                ? { ...state.savePending, [formId]: true }
                : withoutKey(state.savePending, formId),
            };
          }, DEVTOOLS_ACTION.savePending),

        startSaveAll: (total) =>
          apply(
            () => ({
              saveAll: { ...IDLE_SAVE_ALL, running: { index: 0, total } },
            }),
            DEVTOOLS_ACTION.saveAll
          ),

        setSaveAllIndex: (index) =>
          apply((state) => {
            const { running } = state.saveAll;
            if (!running) return state;
            return {
              saveAll: { ...state.saveAll, running: { ...running, index } },
            };
          }, DEVTOOLS_ACTION.saveAll),

        recordSaveAllResult: (formId, result) =>
          apply(
            (state) => ({
              saveAll: {
                ...state.saveAll,
                results: { ...state.saveAll.results, [formId]: result },
              },
            }),
            DEVTOOLS_ACTION.saveAll
          ),

        endSaveAll: () =>
          apply(
            (state) => ({
              saveAll: {
                ...state.saveAll,
                running: null,
                endedAt: ++savePhaseClock,
                attempted: Object.keys(state.saveAll.results).length,
              },
            }),
            DEVTOOLS_ACTION.saveAll
          ),

        clearFailedResult: (formId) =>
          apply((state) => {
            const saveAll = withoutFailedResult(state.saveAll, formId);
            return saveAll === state.saveAll ? state : { saveAll };
          }, DEVTOOLS_ACTION.saveAll),

        lowerPrompt: (formId) =>
          apply((state) => {
            if (state.promptDown[formId] || !state.waiting[formId]?.length) {
              return state;
            }
            return {
              promptDown: { ...state.promptDown, [formId]: true },
            };
          }, DEVTOOLS_ACTION.lowerPrompt),

        discardStoredDraft: (formId) => {
          const { userId, branch } = readFormStore();
          removeAllDrafts(formId, userId, branch);
          apply((state) => {
            const { [formId]: _form, ...forms } = state.forms;
            const { [formId]: _waiting, ...waiting } = state.waiting;
            const { [formId]: _held, ...held } = state.held;
            const { [formId]: _unstored, ...unstored } = state.unstored;
            return {
              forms,
              waiting,
              held,
              unstored,
              revealOnOpen: withoutKey(state.revealOnOpen, formId),
              saveAll: withoutFailedResult(state.saveAll, formId),
              draftsVersion: state.draftsVersion + 1,
            };
          }, DEVTOOLS_ACTION.discardStoredDraft);
        },

        discardWaiting: (formId, discarded) => {
          const { userId, branch, held, forms } = readFormStore();
          const scope = forms[formId];
          // What the form holds must be confirmed stored before the waiting copies
          // go, because a failed Resume or edit write may have left it in memory only.
          if (isEdited(scope) && formStatus(scope) === 'dirty') {
            const result = writeDraft(
              formId,
              draftOfScope(scope),
              userId,
              branch
            );
            if (result === 'failed') {
              apply(
                (state) => ({
                  unstored: { ...state.unstored, [formId]: true },
                  failures: withFailure(state.failures, formId),
                }),
                DEVTOOLS_ACTION.discardWaiting
              );
              return;
            }
          } else if (held[formId]) {
            removeDraft(formId, userId, branch);
          }
          const remaining = readWaitingDrafts(formId, userId, branch).filter(
            (copy) => !discarded.some((gone) => sameDraft(gone, copy))
          );
          writeWaitingDrafts(formId, remaining, userId, branch);
          apply((state) => {
            const { [formId]: _waiting, ...waiting } = state.waiting;
            const { [formId]: _held, ...rest } = state.held;
            const { [formId]: _unstored, ...unstored } = state.unstored;
            return {
              waiting:
                remaining.length > 0
                  ? { ...waiting, [formId]: remaining }
                  : waiting,
              held: rest,
              unstored,
              saves: withoutConflict(state.saves, formId),
              draftsVersion: state.draftsVersion + 1,
            };
          }, DEVTOOLS_ACTION.discardWaiting);
        },

        clearCarriedBase: (formId) =>
          apply((state) => {
            if (!state.carriedBase[formId]) return state;
            return { carriedBase: withoutKey(state.carriedBase, formId) };
          }, DEVTOOLS_ACTION.clearCarriedBase),

        setBranch: (branch, carry = [], unchosen = []) => {
          const before = readFormStore();
          if (before.branch === branch) return;
          const carried = carry.filter((formId) => before.forms[formId]);
          const unstoredDropped = openFormIds(before.forms).filter(
            (formId) =>
              !carried.includes(formId) && holdsUnstoredEdits(before, formId)
          );
          const moves = carried.map(
            (formId) =>
              [
                formId,
                moveDraftsToBranch(
                  formId,
                  before.userId,
                  before.branch,
                  branch
                ),
              ] as const
          );
          const unmoved = moves.flatMap(([formId, result]) =>
            result === 'failed' ? [formId] : []
          );
          // Waiting copies the new branch already held now wait for this form too.
          const joined = moves.flatMap(([formId, result]) =>
            result === 'ok'
              ? [
                  [
                    formId,
                    waitingOf(
                      formId,
                      before.userId,
                      branch,
                      before.held[formId] === true
                    ),
                  ] as const,
                ]
              : []
          );
          apply((state) => {
            if (state.branch === branch) return state;
            const kept = carriedEntries(state, carried);
            const from = parkedKey(state.branch);
            const to = parkedKey(branch);
            const { [from]: leftBefore, [to]: back, ...parked } = state.parked;
            if (unstoredDropped.length > 0) {
              const dropped = carriedEntries(state, unstoredDropped);
              parked[from] = leftBefore
                ? mergedEntries(leftBefore, dropped)
                : dropped;
            } else if (leftBefore) {
              parked[from] = leftBefore;
            }
            // A carried form wins over a parked one of the same id, which stays parked.
            const parkedIds = back ? openFormIds(back.forms) : [];
            const restored = parkedIds.filter((id) => !carried.includes(id));
            const stillParked = parkedIds.filter((id) => carried.includes(id));
            if (back && stillParked.length > 0) {
              parked[to] = carriedEntries(back, stillParked);
            }
            const moved: PerForm = {
              ...kept,
              // A copy that stayed under the old branch is not on this one.
              waiting: joined.reduce(
                (waiting, [formId, copies]) =>
                  copies.length > 0
                    ? { ...waiting, [formId]: copies }
                    : waiting,
                unmoved.reduce(withoutKey, kept.waiting)
              ),
              unstored: unmoved.reduce(
                (unstored, formId) => ({
                  ...unstored,
                  [formId]: true as const,
                }),
                kept.unstored
              ),
              // An older live copy left under the new key is not the form's own.
              held: unmoved.reduce(
                (held, formId) =>
                  readDraft(formId, before.userId, branch)
                    ? { ...held, [formId]: true as const }
                    : withoutKey(held, formId),
                kept.held
              ),
              failures: unmoved.reduce(withFailure, kept.failures),
              carriedBase: unchosen
                .filter((formId) => carried.includes(formId))
                .reduce(
                  (marks, formId) => ({ ...marks, [formId]: true as const }),
                  kept.carriedBase
                ),
            };
            return {
              ...(back
                ? mergedEntries(moved, carriedEntries(back, restored))
                : moved),
              parked,
              instances: Object.fromEntries(
                carried.map((formId) => [formId, formInstance(state, formId)])
              ),
              branch,
              branchEpoch: state.branchEpoch + 1,
              active: null,
              hovered: null,
              saveAll: IDLE_SAVE_ALL,
            };
          }, DEVTOOLS_ACTION.setBranch);
        },

        beginSave: () =>
          apply(
            (state) => ({ savesRunning: state.savesRunning + 1 }),
            DEVTOOLS_ACTION.beginSave
          ),

        endSave: () =>
          apply(
            (state) => ({ savesRunning: Math.max(0, state.savesRunning - 1) }),
            DEVTOOLS_ACTION.endSave
          ),

        setSavePhase: (formId, phase) =>
          apply((state) => {
            const at = ++savePhaseClock;
            const { endedAt, superseded } = state.saveAll;
            const newer = endedAt !== null && at > endedAt && !superseded;
            return {
              saves: { ...state.saves, [formId]: { ...phase, at } },
              ...(newer
                ? { saveAll: { ...state.saveAll, superseded: true } }
                : {}),
            };
          }, DEVTOOLS_ACTION.setSavePhase),

        clearSavePhase: (formId) =>
          apply((state) => {
            if (!state.saves[formId]) return state;
            const { [formId]: _cleared, ...saves } = state.saves;
            return { saves };
          }, DEVTOOLS_ACTION.clearSavePhase),
        clearNewer: (formId) =>
          apply((state) => {
            const save = state.saves[formId];
            if (save?.phase === 'saving' || !save?.newer) return state;
            const { newer: _cleared, ...rest } = save;
            return { saves: { ...state.saves, [formId]: rest } };
          }, DEVTOOLS_ACTION.clearNewer),

        setAsideForConflict: (formId, theirs) => {
          const { userId, branch, forms } = readFormStore();
          const scope = forms[formId];
          if (!scope) return false;
          const copy: StoredDraft = {
            values: toDocument(scope.values),
            // What the editor started from, so Resume puts back only their changes.
            baseline: toDocument(
              isEdited(scope)
                ? (scope.carriedFrom ?? scope.baseline)
                : scope.values
            ),
            cause: 'conflict',
          };
          const copies = [...readWaitingDrafts(formId, userId, branch), copy];
          if (writeWaitingDrafts(formId, copies, userId, branch) !== 'ok') {
            return false;
          }
          apply(
            (state) => ({
              forms: {
                ...state.forms,
                [formId]: {
                  status: 'pristine',
                  values: { ...theirs },
                  equal: scope.equal,
                },
              },
              waiting: { ...state.waiting, [formId]: copies },
              carriedBase: withoutKey(state.carriedBase, formId),
              hidden: withoutKey(state.hidden, formId),
              promptDown: withoutKey(state.promptDown, formId),
              draftsVersion: state.draftsVersion + 1,
            }),
            DEVTOOLS_ACTION.setAsideForConflict
          );
          return true;
        },

        restoreSavePhase: (formId, previous) =>
          apply((state) => {
            const { [formId]: _current, ...others } = state.saves;
            return {
              saves: previous ? { ...others, [formId]: previous } : others,
            };
          }, DEVTOOLS_ACTION.restoreSavePhase),

        setUserId: (userId) =>
          apply((state) => {
            if (state.userId === userId) return state;
            return {
              userId,
              userEpoch: state.userEpoch + 1,
              parked: {},
              carriedBase: {},
              forms: {},
              saves: {},
              waiting: {},
              held: {},
              unstored: {},
              failures: {},
              swapFailures: {},
              hidden: {},
              promptDown: {},
              active: null,
              hovered: null,
              collections: {},
              revealOnOpen: {},
              savePending: {},
              saveAll: IDLE_SAVE_ALL,
            };
          }, DEVTOOLS_ACTION.setUserId),

        registerForm: (formId, values, equal = STRUCTURAL_EQUALITY) =>
          apply((state) => {
            const scope = state.forms[formId];
            const opening = openingScope(scope, values);
            const settled = opening
              ? { held: state.held[formId] === true, failed: false }
              : settleStoredDrafts(
                  formId,
                  values,
                  equal,
                  state.userId,
                  state.branch,
                  state.held[formId] === true
                );
            const copies = waitingOf(
              formId,
              state.userId,
              state.branch,
              settled.held
            );
            const before = state.waiting[formId] ?? [];
            const sameCopies =
              JSON.stringify(copies) === JSON.stringify(before);
            const newCopy = copies.some(
              (copy) => !before.some((seen) => sameDraft(seen, copy))
            );
            const storage = {
              waiting: sameCopies
                ? state.waiting
                : { ...state.waiting, [formId]: copies },
              held: settled.held
                ? { ...state.held, [formId]: true as const }
                : state.held,
              unstored: settled.failed
                ? { ...state.unstored, [formId]: true as const }
                : state.unstored,
              failures: settled.failed
                ? withFailure(state.failures, formId)
                : state.failures,
              hidden: opening ? state.hidden : withoutKey(state.hidden, formId),
              promptDown: newCopy
                ? withoutKey(state.promptDown, formId)
                : state.promptDown,
              draftsVersion: sameCopies
                ? state.draftsVersion
                : state.draftsVersion + 1,
            };
            if (opening) {
              if (opening === scope && sameCopies) return state;
              return {
                ...storage,
                forms: { ...state.forms, [formId]: opening },
              };
            }
            return {
              ...storage,
              forms: {
                ...state.forms,
                [formId]: { status: 'pristine', values: { ...values }, equal },
              },
            };
          }, DEVTOOLS_ACTION.register),

        setFieldValue: (formId, address, value) =>
          apply((state) => {
            const scope = state.forms[formId];
            if (!scope) return state;
            if (scope.equal(address, scope.values[address], value))
              return state;
            return {
              forms: {
                ...state.forms,
                [formId]: {
                  ...scope,
                  status: 'edited',
                  values: { ...scope.values, [address]: value },
                  baseline: isEdited(scope) ? scope.baseline : scope.values,
                  errors: isEdited(scope) ? scope.errors : {},
                },
              },
            };
          }, DEVTOOLS_ACTION.setFieldValue),

        setFieldErrors: (formId, errors) =>
          apply((state) => {
            const scope = state.forms[formId];
            if (!isEdited(scope)) return state;
            if (errorsEqual(scope.errors, errors)) return state;
            return {
              forms: {
                ...state.forms,
                [formId]: { ...scope, errors: { ...errors } },
              },
            };
          }, DEVTOOLS_ACTION.setFieldErrors),

        setActive: (formId, address, options) =>
          apply(
            () => ({
              active: address == null ? null : { formId, address, ...options },
            }),
            DEVTOOLS_ACTION.setActive
          ),

        setHovered: (formId, address) =>
          apply((state) => {
            const same =
              address == null
                ? state.hovered === null
                : state.hovered?.formId === formId &&
                  state.hovered.address === address;
            if (same) return state;
            return { hovered: address == null ? null : { formId, address } };
          }, DEVTOOLS_ACTION.setHovered),

        markSaved: (formId, savedValues, stored) => {
          const before = readFormStore();
          const open = before.forms[formId];
          if (open) {
            dropSavedCopies(formId, savedValues ?? open.values, open.equal);
          }
          apply((state) => {
            const scope = state.forms[formId];
            if (!scope) return state;
            const saved = isEdited(scope) ? withoutNew(scope) : scope;
            const values = stored
              ? { ...scope.values, ...stored }
              : scope.values;
            return {
              carriedBase: withoutKey(state.carriedBase, formId),
              forms: {
                ...state.forms,
                [formId]: {
                  ...saved,
                  status: 'edited',
                  values,
                  // A caller passes the form library's own value tree, which it
                  // keeps mutating in place. The baseline must be a private
                  // snapshot or a later edit mutates it too and never reads as
                  // dirty.
                  baseline: structuredClone(savedValues ?? scope.values),
                  errors: isEdited(scope) ? scope.errors : {},
                },
              },
            };
          }, DEVTOOLS_ACTION.markSaved);
        },

        discardEdits: (formId) =>
          apply((state) => {
            const scope = state.forms[formId];
            if (!isEdited(scope)) return state;
            const { [formId]: _failed, ...saves } = state.saves;
            return {
              saves,
              hidden: withoutKey(state.hidden, formId),
              revealOnOpen: withoutKey(state.revealOnOpen, formId),
              saveAll: withoutFailedResult(state.saveAll, formId),
              forms: {
                ...state.forms,
                [formId]: {
                  status: 'pristine',
                  values: scope.baseline,
                  equal: scope.equal,
                },
              },
            };
          }, DEVTOOLS_ACTION.discardEdits),

        resumeWaiting: (formId) => {
          const state = readFormStore();
          const scope = state.forms[formId];
          if (!scope) return undefined;
          const { userId, branch } = state;
          const document = isEdited(scope) ? scope.baseline : scope.values;
          const old = waitingOf(
            formId,
            userId,
            branch,
            state.held[formId] === true
          );
          const { values, copies, swapped } = resumeWaiting({
            document,
            current: scope.values,
            copies: old.map(toWaitingCopy),
            equal: scope.equal,
          });
          const next = copies.map(toStoredDraft);
          const dirty = !valuesEqual(values, document, scope.equal);
          // Each step runs only when the one before is confirmed, and the old copies
          // go last, so a failed write at any point leaves every value stored.
          const added = next.filter(
            (copy) => !old.some((kept) => sameDraft(kept, copy))
          );
          let failed = storeFailed(
            writeWaitingDrafts(formId, [...old, ...added], userId, branch)
          );
          const isNew = isEdited(scope) && scope.isNew === true;
          if (!failed) {
            if (dirty) {
              failed = storeFailed(
                writeDraft(
                  formId,
                  isNew
                    ? draftOfScope({ ...scope, values })
                    : {
                        values: toDocument(values),
                        baseline: toDocument(document),
                      },
                  userId,
                  branch
                )
              );
            } else {
              removeDraft(formId, userId, branch);
            }
          }
          if (!failed) {
            failed = storeFailed(
              writeWaitingDrafts(formId, next, userId, branch)
            );
          }
          // A swap that cannot be stored changes nothing, so both values stay put.
          const keep = failed && swapped;
          apply((current) => {
            const { [formId]: _held, ...held } = current.held;
            const { [formId]: _unstored, ...unstored } = current.unstored;
            return {
              forms: keep
                ? current.forms
                : {
                    ...current.forms,
                    [formId]: dirty
                      ? {
                          status: 'edited',
                          values,
                          baseline: document,
                          errors: {},
                          equal: scope.equal,
                          ...(isNew
                            ? {
                                isNew: true as const,
                                carriedFrom: scope.carriedFrom,
                              }
                            : {}),
                        }
                      : {
                          status: 'pristine',
                          values: document,
                          equal: scope.equal,
                        },
                  },
              waiting: {
                ...current.waiting,
                [formId]: failed ? old : next,
              },
              held: failed && current.held[formId] ? current.held : held,
              unstored: failed
                ? { ...current.unstored, [formId]: true }
                : unstored,
              failures: failed
                ? withFailure(current.failures, formId)
                : current.failures,
              swapFailures: keep
                ? withFailure(current.swapFailures, formId)
                : current.swapFailures,
              // A swap that failed changed nothing, so its prompt stays.
              hidden:
                failed && !swapped
                  ? { ...current.hidden, [formId]: true }
                  : withoutKey(current.hidden, formId),
              saves: keep
                ? current.saves
                : withoutConflict(current.saves, formId),
              draftsVersion: current.draftsVersion + 1,
            };
          }, DEVTOOLS_ACTION.resumeWaiting);
          return keep ? scope.values : values;
        },

        moveForm: (from, to) => {
          const { userId, branch } = readFormStore();
          moveDrafts(from, to, userId, branch);
          apply((state) => {
            const rekey = <T>(record: Partial<Record<FormId, T>>) => {
              const { [from]: moved, ...rest } = record;
              return moved === undefined ? record : { ...rest, [to]: moved };
            };
            return {
              forms: rekey(state.forms),
              saves: rekey(state.saves),
              waiting: rekey(state.waiting),
              held: rekey(state.held),
              unstored: rekey(state.unstored),
              failures: rekey(state.failures),
              swapFailures: rekey(state.swapFailures),
              hidden: rekey(state.hidden),
              collections: rekey(state.collections),
              revealOnOpen: rekey(state.revealOnOpen),
              savePending: rekey(state.savePending),
              carriedBase: rekey(state.carriedBase),
              saveAll: {
                ...state.saveAll,
                results: rekey(state.saveAll.results),
              },
              active:
                state.active?.formId === from
                  ? { ...state.active, formId: to }
                  : state.active,
              draftsVersion: state.draftsVersion + 1,
            };
          }, DEVTOOLS_ACTION.moveForm);
        },

        seedNewDocument: (formId, values, equal = STRUCTURAL_EQUALITY, from) =>
          apply((state) => {
            const scope = state.forms[formId];
            if (isEdited(scope) && scope.isNew) return state;
            const started =
              from ?? (isEdited(scope) ? scope.baseline : scope?.values);
            return {
              forms: {
                ...state.forms,
                [formId]: {
                  status: 'edited',
                  values,
                  baseline: {},
                  errors: {},
                  equal,
                  isNew: true,
                  ...(started && Object.keys(started).length > 0
                    ? { carriedFrom: started }
                    : {}),
                },
              },
            };
          }, DEVTOOLS_ACTION.seedNewDocument),

        openAsNewDocument: (formId, equal) => {
          const { userId, branch, forms, seedNewDocument } = readFormStore();
          const scope = forms[formId];
          if (scope && formStatus(scope) === 'dirty') {
            seedNewDocument(formId, scope.values, scope.equal);
            return;
          }
          const copy =
            readDraft(formId, userId, branch) ??
            readWaitingDrafts(formId, userId, branch).at(-1);
          if (!copy) return;
          seedNewDocument(
            formId,
            toFormValues(copy.values),
            equal,
            toFormValues(copy.baseline)
          );
        },

        storeNewDocumentDraft: (formId, values) => {
          const { userId, branch } = readFormStore();
          const result = writeDraft(
            formId,
            { values, baseline: {}, new: true },
            userId,
            branch
          );
          apply(
            (state) => ({ draftsVersion: state.draftsVersion + 1 }),
            DEVTOOLS_ACTION.storeNewDocumentDraft
          );
          return result;
        },

        removeForm: (formId) =>
          apply((state) => {
            if (!state.forms[formId]) return state;
            const { [formId]: _removed, ...rest } = state.forms;
            return {
              forms: rest,
              active: state.active?.formId === formId ? null : state.active,
              hovered: state.hovered?.formId === formId ? null : state.hovered,
            };
          }, DEVTOOLS_ACTION.removeForm),
      };
    },
    { name: DEVTOOLS_STORE_NAME }
  )
);

export const readFormStore = (): FormStore => useFormStore.getState();

/**
 * The user and branch an operation started under, as change counts. A change
 * and back still counts, so an operation never acts on a later user's state.
 */
export interface ScopeTicket {
  user: number;
  branch: number;
}

export const takeScopeTicket = (): ScopeTicket => {
  const { userEpoch, branchEpoch } = readFormStore();
  return { user: userEpoch, branch: branchEpoch };
};

/** The user or the branch changed since the ticket was taken. */
export const isStaleTicket = (ticket: ScopeTicket): boolean => {
  const { userEpoch, branchEpoch } = readFormStore();
  return ticket.user !== userEpoch || ticket.branch !== branchEpoch;
};

export const readOpeningScope = (
  formId: FormId,
  incoming: FormValues
): EditedForm | undefined =>
  openingScope(readFormStore().forms[formId], incoming);

// Mirrors this tab's edits into storage. Only forms whose scope changed in an
// update are touched, so another tab's drafts are never rewritten. A form that
// stops being dirty (saved, discarded, edited back) drops its draft; a form that
// merely leaves memory keeps it.
export const syncDrafts = () =>
  useFormStore.subscribe((next, prev) => {
    if (next.userId !== prev.userId || next.userId === null) return;
    for (const formId of openFormIds(next.forms)) {
      const scope = next.forms[formId];
      const before = prev.forms[formId];
      if (scope === before) continue;
      // A held draft still owns the live slot: edits stay in memory until the
      // editor resumes or discards it.
      if (next.held[formId]) continue;
      if (isEdited(scope) && formStatus(scope) === 'dirty') {
        const result = writeDraft(
          formId,
          draftOfScope(scope),
          next.userId,
          next.branch
        );
        markStorage(formId, result === 'failed');
      } else if (formStatus(before) === 'dirty') {
        removeDraft(formId, next.userId, next.branch);
        markStorage(formId, false);
      }
    }
  });

// Records whether the newest edits of a form are confirmed stored. Only a change
// updates the store, so the subscriber does not loop.
const markStorage = (formId: FormId, failed: boolean) => {
  const { unstored } = readFormStore();
  if ((unstored[formId] === true) === failed) return;
  useFormStore.setState(
    (state) => {
      const { [formId]: _gone, ...rest } = state.unstored;
      return {
        unstored: failed ? { ...rest, [formId]: true } : rest,
        failures: failed ? withFailure(state.failures, formId) : state.failures,
      };
    },
    false,
    DEVTOOLS_ACTION.storage
  );
};

export const useFormInstance = (formId: FormId): number =>
  useFormStore((state) => formInstance(state, formId));

export const useFormStatus = (formId: FormId): FormStatus =>
  useFormStore((state) => formStatus(state.forms[formId]));

export type SaveState = 'idle' | 'unsaved' | 'saving' | 'saved' | 'failed';

export interface SaveSummary {
  state: SaveState;
  /** The newest failed save's message, when `state` is `failed`. */
  message?: string;
  /** True when no form is dirty but confirmed stored edits wait for Resume or Discard. */
  kept?: boolean;
  /** Set while a running save makes a new branch. */
  toNewBranch?: true;
  /** Why the newest save failed, when the provider says. The Status bar words it. */
  reason?: SaveFailureReason;
  /** The file name of the document the newest save wrote, when `state` is `saved`. */
  document?: string;
  // The Save All fields stay flat: `useSaveSummary` compares them shallowly.
  /** The document Save All is on, and how many it will save, while it runs. */
  runIndex?: number;
  runTotal?: number;
  /** The documents of the latest Save All that did not save, out of those it tried. */
  runFailed?: number;
  runTried?: number;
  /** The documents the latest Save All saved, when nothing in it failed. */
  runSaved?: number;
  runWarnings?: boolean;
}

// A document the editor edited back to its saved values has nothing left to fail.
// One that was set aside is clean, but its copy still waits.
const failedIds = (state: FormStore): FormId[] =>
  formEntries(state.saveAll.results)
    .filter(([formId, result]) => {
      if (result.status !== 'failed' && result.status !== 'not-saved') {
        return false;
      }
      if (formStatus(state.forms[formId]) === 'dirty') return true;
      return (
        result.status === 'not-saved' && Boolean(state.waiting[formId]?.length)
      );
    })
    .map(([formId]) => formId);

/**
 * One answer for the whole shell, first match wins: Save All running, a
 * Document save running, the failures of the latest Save All, then today's
 * order: newest failure, unsaved edits, newest success, idle. A single save
 * that starts after a run ends replaces the run's words for good. A form whose
 * `afterSave` hook failed during the run is written, so that phase does not count
 * as a failure; a later save attempt of the same form still does.
 */
export const summarizeSaves = (state: FormStore): SaveSummary => {
  const { running, results, superseded, attempted, endedAt } = state.saveAll;
  if (running)
    return {
      state: 'saving',
      runIndex: running.index,
      runTotal: running.total,
    };
  const entries = formEntries(state.saves).map(([formId, save]) => ({
    formId,
    ...save,
  }));
  if (entries.some((save) => save.phase === 'saving')) {
    return entries.some((save) => save.phase === 'saving' && save.toNewBranch)
      ? { state: 'saving', toNewBranch: true }
      : { state: 'saving' };
  }
  const failed = failedIds(state).length;
  if (failed > 0 && !superseded) {
    return { state: 'failed', runFailed: failed, runTried: attempted };
  }
  // A failed save of a carried form stays in the status; a newer save of another
  // form does not replace it.
  const carriedFailure = entries.find(
    (save) => save.phase === 'failed' && hasCarriedEdits(state, save.formId)
  );
  if (carriedFailure?.phase === 'failed') {
    return {
      state: 'failed',
      message: carriedFailure.message,
      reason: carriedFailure.reason,
    };
  }
  const newest = entries
    .filter(
      (save) =>
        !(
          save.phase === 'failed' &&
          endedAt !== null &&
          save.at < endedAt &&
          results[save.formId]?.status === 'saved-with-warning'
        )
    )
    .sort((a, b) => b.at - a.at)[0];
  if (newest?.phase === 'failed') {
    return { state: 'failed', message: newest.message, reason: newest.reason };
  }
  const written = Object.values(results).filter(
    (result) =>
      result.status === 'saved' || result.status === 'saved-with-warning'
  );
  const runSaved =
    written.length > 0 && !superseded
      ? {
          runSaved: written.length,
          runWarnings: written.some(
            (result) => result.status === 'saved-with-warning'
          ),
        }
      : {};
  if (anyFormDirty(state)) return { state: 'unsaved' };
  if (newest?.phase === 'saved') {
    return {
      state: 'saved',
      document: newest.formId.split('/').at(-1),
      ...runSaved,
    };
  }
  if (keptEdits(state)) return { state: 'idle', kept: true };
  return { state: 'idle', ...runSaved };
};

// Whether a form holds unsaved edits that a switch the editor did not choose moved here.
const hasCarriedEdits = (state: FormStore, formId: FormId): boolean =>
  state.carriedBase[formId] === true &&
  formStatus(state.forms[formId]) === 'dirty';

const keptEdits = (state: FormStore): boolean =>
  (Object.entries(state.waiting) as [FormId, readonly StoredDraft[]][]).some(
    ([formId, copies]) => copies.length > 0 && !state.unstored[formId]
  );

const anyFormDirty = (state: FormStore): boolean =>
  Object.values(state.forms).some((scope) => formStatus(scope) === 'dirty');

export const useIsFormDirty = (formId: FormId): boolean =>
  useFormStore((state) => formStatus(state.forms[formId]) === 'dirty');

export const useIsFieldDirty = (
  formId: FormId,
  address: FieldAddress
): boolean => useFormStore((state) => fieldDirty(state.forms[formId], address));

export const useFormValues = (formId: FormId): TinaDocument | undefined => {
  const values = useFormStore((state) => state.forms[formId]?.values);
  return useMemo(() => (values ? toDocument(values) : undefined), [values]);
};

const NO_FIELD_ERRORS: FieldErrors = {};

export const useFormErrors = (formId: FormId): FieldErrors =>
  useFormStore((state) => {
    const scope = state.forms[formId];
    return isEdited(scope) ? scope.errors : NO_FIELD_ERRORS;
  });

export const useSaveSummary = (): SaveSummary =>
  useFormStore(useShallow(summarizeSaves));

export const useSaveAllFailureCount = (): number =>
  useFormStore((state) => failedIds(state).length);

export const useAnyFormDirty = (): boolean => useFormStore(anyFormDirty);

/** The open forms with unsaved edits, for a branch change that carries them all. */
export const readDirtyFormIds = (): FormId[] => {
  const { forms } = readFormStore();
  return openFormIds(forms).filter((id) => formStatus(forms[id]) === 'dirty');
};

/** Whether any form is dirty right now, for code that runs outside a render. */
export const readAnyFormDirty = (): boolean => anyFormDirty(readFormStore());

const saveRunning = (state: FormStore): boolean =>
  state.savesRunning > 0 || summarizeSaves(state).state === 'saving';

/** Whether any save is still running, afterSave included, even across the branch switch a save makes itself. */
export const useSaveRunning = (): boolean => useFormStore(saveRunning);

/** `useSaveRunning` for code that runs outside a render. */
export const readSaveRunning = (): boolean => saveRunning(readFormStore());

const saveOrSaveAllRunning = (state: FormStore): boolean =>
  saveRunning(state) || state.saveAll.running !== null;

/** Whether any save runs, Save All between two documents included. */
export const useSaveOrSaveAllRunning = (): boolean =>
  useFormStore(saveOrSaveAllRunning);

/** `useSaveOrSaveAllRunning` for code that runs outside a render. */
export const readSaveOrSaveAllRunning = (): boolean =>
  saveOrSaveAllRunning(readFormStore());

export interface FormSaveState {
  saving: boolean;
  /** Also true between a press of Save and the end of what it started. */
  busy: boolean;
  /** Another form's save makes a new branch. */
  blocked: boolean;
  /** The last save, or an afterSave failure after its write, left typed changes out. */
  newer: boolean;
}

/** The one source for a Save button's state, so a remount mid-save keeps it. */
export const useFormSaveState = (formId: FormId): FormSaveState =>
  useFormStore(
    useShallow((state) => {
      const save = state.saves[formId];
      const saving = save?.phase === 'saving';
      return {
        saving,
        busy: saving || state.savePending[formId] === true,
        blocked: formEntries(state.saves).some(
          ([other, phase]) =>
            other !== formId &&
            phase.phase === 'saving' &&
            phase.toNewBranch === true
        ),
        newer: save?.phase !== 'saving' && save?.newer === true,
      };
    })
  );

export const useSaveAllState = (): SaveAllState =>
  useFormStore((state) => state.saveAll);

export const useAnySaveRunning = (): boolean =>
  useFormStore(
    (state) =>
      state.saveAll.running !== null ||
      Object.keys(state.savePending).length > 0 ||
      Object.values(state.saves).some((save) => save?.phase === 'saving')
  );

/**
 * The documents with unsaved edits: the open forms that are dirty, and the
 * documents whose edits wait in a stored draft after a reload. The selector reads
 * storage on each store change, so a draft written or removed shows at once.
 */
export const useUnsavedFormIds = (): FormId[] =>
  useFormStore(
    useShallow((state) => {
      const dirty = openFormIds(state.forms).filter(
        (id) => formStatus(state.forms[id]) === 'dirty'
      );
      const stored = listStoredDraftIds(state.userId, state.branch);
      return [...new Set([...dirty, ...stored])];
    })
  );

/**
 * The documents that have no file yet, for this editor on this branch: the open
 * forms marked new, and the stored copies marked new.
 */
export const useNewDocumentIds = (): FormId[] =>
  useFormStore(
    useShallow((state) => {
      const open = openFormIds(state.forms).filter((id) => {
        const scope = state.forms[id];
        return isEdited(scope) && scope.isNew === true;
      });
      const stored = listStoredDraftIds(state.userId, state.branch).filter(
        (id) => readDraft(id, state.userId, state.branch)?.new === true
      );
      return [...new Set([...open, ...stored])].sort();
    })
  );

export interface UnsavedDocument {
  path: string;
  values: TinaDocument;
}

/**
 * Every unsaved copy this editor holds on this branch: dirty open forms, open new
 * documents, and stored live and waiting drafts. A document with several copies
 * appears once per copy.
 */
export const readUnsavedDocuments = (): UnsavedDocument[] => {
  const { userId, branch, forms } = readFormStore();
  const documents: UnsavedDocument[] = [];
  for (const id of openFormIds(forms)) {
    const scope = forms[id];
    if (
      isEdited(scope) &&
      (scope.isNew === true || formStatus(scope) === 'dirty')
    ) {
      documents.push({ path: id, values: toDocument(scope.values) });
    }
  }
  for (const id of listStoredDraftIds(userId, branch)) {
    const live = readDraft(id, userId, branch);
    if (live) documents.push({ path: id, values: live.values });
    for (const copy of readWaitingDrafts(id, userId, branch)) {
      documents.push({ path: id, values: copy.values });
    }
  }
  return documents;
};

/** Whether the open form is for a document that has no file yet. */
export const useIsNewForm = (formId: FormId | undefined): boolean =>
  useFormStore((state) => {
    const scope = formId ? state.forms[formId] : undefined;
    return isEdited(scope) && scope.isNew === true;
  });

/** Whether this editor holds unsaved edits of a document on this branch, open or stored. */
export const useHasUnsavedEdits = (formId: FormId | undefined): boolean =>
  useFormStore((state) => {
    if (!formId) return false;
    const scope = state.forms[formId];
    if (formStatus(scope) === 'dirty') return true;
    if (isEdited(scope) && scope.isNew) return true;
    return (
      readDraft(formId, state.userId, state.branch) !== undefined ||
      readWaitingDrafts(formId, state.userId, state.branch).length > 0
    );
  });
