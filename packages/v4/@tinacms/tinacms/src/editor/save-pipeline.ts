import { ContentError } from '../core/content/contract';
import type { FieldAddress } from '../core/field/address';
import { toFieldAddress } from '../core/field/address';
import type { ValidatorRegistry } from '../core/field/contract';
import type { FieldRegistry } from '../core/field/registry';
import { withoutStoredSentinels, writesBetween } from '../core/form/absent';
import { jsonEqual } from '../core/form/deep-equal';
import {
  type FormHooks,
  runAfterSaveHooks,
  runBeforeSave,
} from '../core/form/hooks';
import { digestShape, ingestShape } from '../core/form/ingest';
import {
  blockOriginsOf,
  captureListItems,
  copyWithMarks,
  fieldErrorsBefore,
  keepUnchangedFields,
  markNewItems,
  markOwnItems,
  movePlaces,
  placesAfterSave,
  placesEveryHeld,
  placesForSentinels,
  savedIndexIn,
  traceHooks,
  undeclaredItemsOf,
  withoutHiddenMarks,
  withoutStoredItemMarks,
} from '../core/form/stored-items';
import {
  documentShapeOf,
  omitTemplate,
  TEMPLATE_KEY,
} from '../core/schema/children';
import type {
  CollectionSchema,
  DocumentShape,
  TinaDocument,
} from '../core/schema/types';
import {
  type FieldErrors,
  type FormId,
  type FormValues,
  formStatus,
  isEdited,
  isStaleTicket,
  type SavePhase,
  type ScopeTicket,
  takeScopeTicket,
  toDocument,
  toFormValues,
  useFormStore,
  valuesEqual,
} from '../form/form-store';
import type { SavedDocument, SaveHandler, SaveOrigin } from './context';
import { type FormBindings } from './form-bindings';
import type { FormViewStore } from './form-view-state';
import { validateDocument } from './resolver';
import { forgetServerErrors, holdServerErrors } from './server-errors';

// Save refused because the document has validation errors. The form stays
// dirty and every field keeps its messages (ADR-018 §2).
export class FormValidationError extends Error {
  constructor() {
    super('The document has validation errors. Fix them, then save again.');
    this.name = 'FormValidationError';
  }
}

export class AfterSaveHookError extends Error {
  constructor(cause: unknown) {
    super('The document was saved, but an afterSave hook failed.', { cause });
    this.name = 'AfterSaveHookError';
  }
}

/**
 * The signed-in user or the branch changed while a save or a step Retry ran,
 * or a newer save or Discard replaced the step a Retry ran. The operation
 * stopped and changed nothing that a newer operation owns.
 */
export class StaleSaveError extends Error {
  constructor() {
    super('The user or the branch changed while the save ran.');
    this.name = 'StaleSaveError';
  }
}

/** A server-side `afterSave` hook failed. Only the provider can run it again, so the editor gets no Retry. */
export class AfterSaveHookWarning extends AfterSaveHookError {
  constructor(cause: unknown) {
    super(cause);
    this.name = 'AfterSaveHookWarning';
  }
}

// What the write left in the form: whether the editor had changed a value the
// save did not send, and the form's values once the saved ones were in.
interface Adopted {
  typed: boolean;
  values: FormValues;
}

// Names the items that this save adds, in the form and in the store, so that the
// saved positions reach them even when the editor moves them during the write. A
// provider that gives no revision has no use for them.
const markNewItemsInForm = (
  formId: FormId,
  shape: DocumentShape,
  bindings: FormBindings | undefined
) => {
  const store = useFormStore.getState();
  const open = store.forms[formId];
  if (!open || (open.revision === undefined && !(isEdited(open) && open.isNew)))
    return;
  const mark = (values: TinaDocument) =>
    markNewItems(values, shape.fields, open.revision);
  store.setItemMarks(formId, toFormValues(mark(toDocument(open.values))));
  if (!bindings) return;
  const values = bindings.getValues();
  const marked = mark(values);
  for (const { name } of shape.fields) {
    const address = toFieldAddress(name);
    for (const write of writesBetween(address, values[name], marked[name])) {
      bindings.settleValue(write.address, write.value);
    }
  }
};

// The mirror is compared only with its own snapshot (`mirrored`): it keeps an
// untouched object or list field in the file's shape, which `submitted` does not.
const adoptSavedValues = (
  formId: FormId,
  submitted: FormValues,
  mirrored: FormValues,
  saved: FormValues,
  revision: string | undefined,
  settle: (
    address: FieldAddress,
    value: unknown,
    isSubmitted: boolean
  ) => unknown,
  bindings: () => FormBindings | undefined
): (Adopted & { rewritten: boolean }) | null => {
  const store = useFormStore.getState();
  const open = store.forms[formId];
  if (!open) return null;
  const typed = new Set(
    Object.keys({ ...mirrored, ...open.values })
      .map(toFieldAddress)
      .filter(
        (address) =>
          !open.equal(address, open.values[address], mirrored[address])
      )
  );

  const stored: FormValues = {};
  // An object the save stored is no longer absent. Only the changed paths are
  // written: a whole-list write re-keys its items and closes every open card.
  const writePaths = (
    address: FieldAddress,
    current: unknown,
    next: unknown
  ) => {
    for (const write of writesBetween(address, current, next)) {
      bindings()?.settleValue(write.address, write.value);
    }
  };
  let rewritten = false;
  for (const address of Object.keys(saved).map(toFieldAddress)) {
    if (typed.has(address)) {
      const current = open.values[address];
      const kept = settle(address, current, false);
      if (kept !== current) {
        writePaths(address, current, kept);
        stored[address] = kept;
      }
      continue;
    }
    store.setFieldValue(formId, address, saved[address]);
    const sent = settle(address, submitted[address], true);
    if (!open.equal(address, sent, saved[address])) {
      bindings()?.setValue(address, saved[address]);
      rewritten = true;
      continue;
    }
    if (sent !== submitted[address]) {
      writePaths(address, submitted[address], sent);
      stored[address] = saved[address];
    }
  }
  store.markSaved(formId, saved, stored, revision);
  return {
    typed: typed.size > 0,
    values: useFormStore.getState().forms[formId]?.values ?? saved,
    rewritten,
  };
};

// The save left changes out: the editor changed a value while it was written,
// or a value after it, while `afterSave` ran.
const leftChangesOut = (formId: FormId, adopted: Adopted | undefined) => {
  const open = useFormStore.getState().forms[formId];
  if (!adopted || !open || formStatus(open) !== 'dirty') return false;
  return adopted.typed || !valuesEqual(open.values, adopted.values, open.equal);
};

// The `afterSave` step of a save whose write landed and whose hook threw. The
// toast's Retry runs it alone: no `beforeSave`, no second write. It belongs to
// one document on one branch, for the signed-in user it was kept under: a save
// or Discard of the document on another branch leaves it. A write of it that
// lands on this branch drops it.
interface KeptAfterSave {
  adopted: Adopted | undefined;
  run: (ticket: ScopeTicket) => Promise<void>;
  /** The failure toast is on screen, or the editor closed it. A reopened document shows it only when this is false. */
  offered: boolean;
}
const keptAfterSave = new Map<string, KeptAfterSave>();
const keptHere = (formId: FormId) =>
  `${useFormStore.getState().branch ?? ''}\u0000${formId}`;
// A user change forgets every kept step in the same store change, before any render.
useFormStore.subscribe((state, previous) => {
  if (state.userEpoch !== previous.userEpoch) keptAfterSave.clear();
});

/** The id of the toast that reports a failed save of a document. */
export const saveFailedToastId = (formId: FormId) => `save-failed:${formId}`;

/** Forgets every kept `afterSave` step. For tests that share the module. */
export const forgetKeptAfterSaves = () => keptAfterSave.clear();

/** Whether a step is kept for the document on the branch the editor is on. */
export const hasKeptAfterSave = (formId: FormId): boolean =>
  keptAfterSave.has(keptHere(formId));

/** Forgets the step kept for the document on this branch. Discard calls it. */
export const forgetKeptAfterSave = (formId: FormId) => {
  keptAfterSave.delete(keptHere(formId));
};

/** Whether the failure toast of the step kept here was shown and not yet lost to leaving the document. */
export const keptAfterSaveOffered = (formId: FormId): boolean =>
  keptAfterSave.get(keptHere(formId))?.offered === true;

export const markKeptAfterSaveOffered = (formId: FormId) => {
  const kept = keptAfterSave.get(keptHere(formId));
  if (kept) kept.offered = true;
};

/** The editor left the document: its failure toast is gone, so a reopened document shows it again. */
export const unofferKeptAfterSave = (formId: FormId) => {
  for (const [key, kept] of keptAfterSave) {
    if (key.endsWith(`\u0000${formId}`)) kept.offered = false;
  }
};

/** The signed-in user, as a change count, and the branch a failure toast was shown on. */
export interface ToastScope {
  user: number;
  branch: string | undefined;
}

export const currentToastScope = (): ToastScope => {
  const { userEpoch, branch } = useFormStore.getState();
  return { user: userEpoch, branch };
};

/**
 * Runs the kept `afterSave` step of a document again, and nothing else.
 * Returns nothing when no step is kept here, when the editor is on another
 * branch than the toast was shown on, or when the user changed since.
 */
export function retryAfterSave(
  formId: FormId,
  shownUnder: ToastScope,
  toNewBranch = false
): Promise<void> | undefined {
  const now = currentToastScope();
  if (now.user !== shownUnder.user || now.branch !== shownUnder.branch) {
    return undefined;
  }
  const key = keptHere(formId);
  const kept = keptAfterSave.get(key);
  if (!kept) return undefined;
  const ticket = takeScopeTicket();
  const found = useFormStore.getState().saves[formId];
  // A Discard or a newer write that replaced the step while it ran owns the outcome.
  const superseded = () => keptAfterSave.get(key) !== kept;
  return recordSavePhase(
    formId,
    ticket,
    async (report) => {
      if (kept.adopted) report(kept.adopted);
      try {
        await kept.run(ticket);
      } catch (cause) {
        if (superseded()) throw new StaleSaveError();
        throw cause;
      }
      if (superseded()) throw new StaleSaveError();
      keptAfterSave.delete(key);
    },
    toNewBranch,
    {
      saved: () => settleRetry(formId, found),
      // A newer save that failed before its write keeps its words.
      failed: () =>
        found?.phase === 'failed' && found.reason !== 'after-save'
          ? found
          : undefined,
    }
  );
}

// What the form's save phase reads once a step Retry succeeded. A newer save
// that failed before its write keeps its words, except a refusal the form's
// errors already show; edits the kept save does not hold read Unsaved, not Saved.
const settleRetry = (formId: FormId, found: SavePhase | undefined): Settled => {
  if (found?.phase !== 'failed') return undefined;
  if (found.reason !== 'after-save' && found.reason !== 'refused') return found;
  const open = useFormStore.getState().forms[formId];
  if (!found.newer && open && formStatus(open) === 'dirty') return 'clear';
  return undefined;
};

// A phase to set instead of the default one, or to clear the current one.
type Settled = SavePhase | 'clear' | undefined;

interface Settle {
  saved?: () => Settled;
  failed?: () => Settled;
}

const applySettled = (
  formId: FormId,
  settled: Settled,
  fallback: SavePhase
) => {
  const store = useFormStore.getState();
  if (settled === 'clear') store.clearSavePhase(formId);
  else store.setSavePhase(formId, settled ?? fallback);
};

async function recordSavePhase(
  formId: FormId,
  ticket: ScopeTicket,
  run: (report: (adopted: Adopted) => void) => Promise<void>,
  toNewBranch: boolean,
  settle: Settle = {}
): Promise<void> {
  const { setSavePhase, restoreSavePhase, saves, beginSave, endSave } =
    useFormStore.getState();
  const previous = saves[formId];
  setSavePhase(
    formId,
    toNewBranch ? { phase: 'saving', toNewBranch } : { phase: 'saving' }
  );
  const own = useFormStore.getState().saves[formId];
  beginSave();
  let adopted: Adopted | undefined;
  try {
    await run((next) => {
      adopted = next;
    });
  } catch (cause) {
    endSave();
    if (cause instanceof StaleSaveError || isStaleTicket(ticket)) {
      // Only the operation's own phase goes; a newer operation's stays.
      if (useFormStore.getState().saves[formId] === own) {
        useFormStore.getState().clearSavePhase(formId);
      }
      if (cause instanceof StaleSaveError) throw cause;
      throw new StaleSaveError();
    }
    if (cause instanceof FormValidationError) {
      restoreSavePhase(formId, previous);
      throw cause;
    }
    let message = 'Save failed.';
    if (cause instanceof Error && cause.message) message = cause.message;
    if (cause instanceof ContentError && cause.code === 'branch-not-found') {
      setSavePhase(formId, { phase: 'failed', message, reason: 'branch-gone' });
    } else if (cause instanceof ContentError && cause.code === 'conflict') {
      setSavePhase(formId, { phase: 'failed', message, reason: 'conflict' });
    } else if (isServerFieldRefusal(cause)) {
      setSavePhase(formId, { phase: 'failed', message, reason: 'refused' });
    } else if (cause instanceof AfterSaveHookWarning) {
      // The write landed and the provider's hook warned: the form is saved.
      setSavePhase(
        formId,
        leftChangesOut(formId, adopted)
          ? { phase: 'saved', newer: true }
          : { phase: 'saved' }
      );
    } else if (cause instanceof AfterSaveHookError) {
      applySettled(
        formId,
        settle.failed?.(),
        leftChangesOut(formId, adopted)
          ? { phase: 'failed', message, reason: 'after-save', newer: true }
          : { phase: 'failed', message, reason: 'after-save' }
      );
    } else {
      setSavePhase(formId, { phase: 'failed', message });
    }
    throw cause;
  }
  endSave();
  applySettled(
    formId,
    settle.saved?.(),
    leftChangesOut(formId, adopted)
      ? { phase: 'saved', newer: true }
      : { phase: 'saved' }
  );
}

// Checks every field, not only the edited ones, so a required field the editor
// never touched surfaces its message at submit. Resolves false, and records the
// save as failed, when the form is invalid. A check that ends after the user or
// the branch changed records nothing.
export async function checkForm(
  formId: FormId,
  view: FormViewStore,
  trigger: () => Promise<boolean>
): Promise<boolean> {
  const ticket = takeScopeTicket();
  forgetServerErrors(formId);
  view.getState().attemptSave();
  // The save starts here: a picker left open would write into a form that is saving.
  view.getState().closePicker();
  const valid = await trigger();
  if (isStaleTicket(ticket)) return false;
  const store = useFormStore.getState();
  if (!valid) {
    store.setSavePhase(formId, {
      phase: 'failed',
      message: new FormValidationError().message,
    });
  } else {
    const last = store.saves[formId];
    if (last?.phase === 'failed' && last.reason !== 'branch-gone') {
      store.clearSavePhase(formId);
    }
  }
  return valid;
}

// A hook cannot change or drop the document's template.
const pinTemplate = (document: TinaDocument, shape: DocumentShape) => {
  if (shape.template === undefined) {
    return shape.fields.some((field) => field.name === TEMPLATE_KEY)
      ? document
      : omitTemplate(document);
  }
  return { [TEMPLATE_KEY]: shape.template, ...omitTemplate(document) };
};

/** The shape the document's own `_template` names. A vanished template refuses the save. */
const shapeOfValues = (
  collection: CollectionSchema,
  values: TinaDocument
): DocumentShape => {
  const shape = documentShapeOf(collection, values[TEMPLATE_KEY]);
  if (!shape) {
    throw new ContentError(
      'invalid-template',
      `This document uses a template that ${collection.label ?? collection.name} no longer has.`
    );
  }
  return shape;
};

export type SaveStage = 'validate' | 'beforeSave' | 'write' | 'afterSave';

export interface SaveTarget {
  formId: FormId;
  path: string;
  collection: CollectionSchema;
  hooks: readonly FormHooks[];
  registry: FieldRegistry;
  validators: ValidatorRegistry;
}

export interface SaveSteps {
  /**
   * Runs before validation, for a document that moved with a save to a new
   * branch. A throw stops the save with nothing written.
   */
  check?: (target: SaveTarget, values: TinaDocument) => Promise<void>;
  /** Writes the document after `beforeSave`. */
  write?: SaveHandler | null;
  /** Runs once the write resolves and the form is marked saved, before `afterSave`. */
  afterWrite?: () => void;
  /** Reports the step the save has reached, so a caller can say which one failed. */
  onStage?: (stage: SaveStage) => void;
  toNewBranch?: boolean;
  /**
   * The scope the caller started under. The save renews it after its own
   * branch switch (`afterWrite`), so the caller can still tell a change made
   * by something else.
   */
  ticket?: ScopeTicket;
}

const mirrorErrors = (flat: Record<string, string[]>): FieldErrors => {
  const errors: FieldErrors = {};
  for (const [address, messages] of Object.entries(flat)) {
    errors[toFieldAddress(address)] = messages;
  }
  return errors;
};

// Without a mounted form, the store holds the values and the errors. The form
// that opens later reveals them once (`revealOnOpen`).
const validateWithoutForm = (target: SaveTarget): void => {
  const store = useFormStore.getState();
  const open = store.forms[target.formId];
  if (!open) throw new Error('The document is no longer open.');
  const flat = validateDocument(
    shapeOfValues(target.collection, toDocument(open.values)),
    target.registry,
    target.validators,
    toDocument(open.values)
  );
  store.setFieldErrors(target.formId, mirrorErrors(flat));
  if (Object.keys(flat).length === 0) return;
  store.setRevealOnOpen(target.formId);
  throw new FormValidationError();
};

// A refusal with field errors that the form can show and list.
export const isServerFieldRefusal = (cause: unknown): cause is ContentError => {
  if (cause instanceof ContentError) {
    return (
      cause.code === 'validation' &&
      cause.fieldErrors !== undefined &&
      Object.keys(cause.fieldErrors).length > 0
    );
  }
  return false;
};

// The refusal names the document that the `beforeSave` hooks returned. The form
// shows its messages on the items that it holds, or as one message when any item has no match.
const refusalInForm = (
  cause: unknown,
  written: TinaDocument,
  unhooked: TinaDocument
): unknown => {
  if (!isServerFieldRefusal(cause) || !cause.fieldErrors) return cause;
  const { fieldErrors, message } = fieldErrorsBefore(
    cause.fieldErrors,
    written,
    unhooked
  );
  return message !== undefined
    ? new ContentError('unplaced-validation', message)
    : new ContentError(cause.code, cause.detail, fieldErrors);
};

// Shows the refusal like the form's own errors: on the open form, or in the store for
// the form that opens later. The values stay as the editor typed them.
const showServerFieldErrors = (
  { formId }: SaveTarget,
  mounted: FormBindings | undefined,
  cause: unknown,
  sent: TinaDocument
): void => {
  if (!isServerFieldRefusal(cause) || !cause.fieldErrors) return;
  const flat: Record<string, string[]> = {};
  for (const [address, messages] of Object.entries(cause.fieldErrors)) {
    if (messages) flat[address] = messages;
  }
  const open = useFormStore.getState().forms[formId];
  const shown = holdServerErrors(
    formId,
    flat,
    sent,
    mounted ? mounted.getValues() : toDocument(open?.values ?? {})
  );
  if (Object.keys(shown).length === 0) return;
  if (mounted) {
    mounted.setServerErrors(shown);
    return;
  }
  const store = useFormStore.getState();
  store.setFieldErrors(formId, mirrorErrors(shown));
  store.setRevealOnOpen(formId);
};

/**
 * The one save flow: check a moved document (ADR-018 §4), validate, digest,
 * `beforeSave`, write, adopt the saved values, `afterSave`. The form can mount
 * or unmount during the save. `saveDocument` reads `bindings` at each step that
 * needs the form.
 */
export function saveDocument(
  target: SaveTarget,
  bindings: () => FormBindings | undefined,
  {
    check,
    write,
    afterWrite,
    onStage,
    toNewBranch = false,
    ticket = takeScopeTicket(),
  }: SaveSteps = {}
): Promise<void> {
  const { formId, path, collection, hooks, registry } = target;
  const stage = (next: SaveStage) => onStage?.(next);
  const stopIfStale = () => {
    if (isStaleTicket(ticket)) throw new StaleSaveError();
  };
  return recordSavePhase(
    formId,
    ticket,
    async (report) => {
      stage('validate');
      forgetServerErrors(formId);
      const { moved, forms } = useFormStore.getState();
      if (check && moved[formId]) {
        try {
          await check(
            target,
            bindings()?.getValues() ?? toDocument(forms[formId]?.values ?? {})
          );
        } finally {
          stopIfStale();
        }
      }
      const mounted = bindings();
      if (mounted) {
        if (!(await mounted.validate())) throw new FormValidationError();
      } else {
        validateWithoutForm(target);
      }
      stopIfStale();
      const current = bindings();
      const shape = shapeOfValues(
        collection,
        current
          ? current.getValues()
          : toDocument(useFormStore.getState().forms[formId]?.values ?? {})
      );
      markNewItemsInForm(formId, shape, current);
      const open = useFormStore.getState().forms[formId];
      const values = current
        ? current.getValues()
        : toDocument(open?.values ?? {});
      const submitted = structuredClone(toFormValues(values));
      const captured = captureListItems(values, submitted);
      const mirrored = structuredClone(open?.values ?? submitted);
      const sent = structuredClone(values);
      const context = { documentPath: path, registry };
      const hookScope = { formId, path, collection: shape };
      stage('beforeSave');
      const baseRef = open?.revision;
      const digest = digestShape(values, shape, context);
      const document = markOwnItems(digest, shape.fields);
      const unhooked = copyWithMarks(document);
      const hooked = await runBeforeSave(hooks, document, hookScope);
      const placed = keepUnchangedFields(pinTemplate(hooked, shape), unhooked);
      const digested = withoutHiddenMarks(placed);
      let origin: SaveOrigin | undefined;
      if (baseRef !== undefined) {
        const trace = traceHooks(placed, unhooked, shape.fields);
        const held = undeclaredItemsOf(unhooked, shape.fields);
        if (trace.losesFields((pointer) => held.has(pointer))) {
          throw new ContentError('untraceable-items');
        }
        const blockOrigins = trace.originsFrom(
          blockOriginsOf(unhooked, shape.fields, baseRef)
        );
        origin = { baseRef, blockOrigins };
      }
      stopIfStale();
      stage('write');
      let saved: void | SavedDocument;
      try {
        saved = await (origin ? write?.(digested, origin) : write?.(digested));
      } catch (cause) {
        stopIfStale();
        const refusal = refusalInForm(cause, placed, unhooked);
        showServerFieldErrors(target, bindings(), refusal, sent);
        throw refusal;
      }
      stopIfStale();
      const savedDocument = saved ? saved.document : digested;
      const revision = saved ? saved.revision : undefined;
      const { fields } = shape;
      const places = placesAfterSave(
        placed,
        fields,
        revision ?? '',
        savedDocument,
        saved ? saved.itemMoves : undefined
      );
      const live = bindings()?.getValues();
      const isGone = placesEveryHeld(savedDocument, fields, places);
      const savedValues = toFormValues(
        ingestShape(savedDocument, shape, context, revision)
      );
      const savedPositions = captureListItems(savedValues);
      const sentinelPlaces = placesForSentinels(
        places,
        unhooked,
        savedDocument,
        fields,
        revision ?? ''
      );
      const adopted: (Adopted & { rewritten: boolean }) | null =
        adoptSavedValues(
          formId,
          submitted,
          mirrored,
          savedValues,
          revision,
          (address, value, isSubmitted) => {
            const settled = withoutStoredSentinels(
              value,
              savedValues[address],
              savedIndexIn(
                sentinelPlaces,
                captured,
                savedPositions,
                jsonEqual(unhooked[address], savedDocument[address])
              ),
              isSubmitted ? value : live?.[address],
              isSubmitted
            );
            const field = fields.find(({ name }) => name === address);
            return revision === undefined || !field
              ? withoutStoredItemMarks(settled)
              : movePlaces(settled, field, places, isGone);
          },
          bindings
        );
      if (adopted) report(adopted);
      if (adopted?.rewritten) bindings()?.reseedFields();
      useFormStore.getState().clearFailedResult(formId);
      try {
        afterWrite?.();
      } finally {
        // The save's own branch switch does not make it stale, nor a throw after it.
        ticket.branch = useFormStore.getState().branchEpoch;
      }
      // A write that landed replaces the step kept for this branch. A save that
      // stopped before its write leaves it.
      keptAfterSave.delete(keptHere(formId));
      stage('afterSave');
      // Hooks that threw are the only ones a Retry runs again.
      let pending = hooks;
      const finishAfterSave = async (run: ScopeTicket) => {
        const { failed, causes, unstarted } = await runAfterSaveHooks(
          pending,
          savedDocument,
          hookScope,
          () => !isStaleTicket(run)
        );
        pending = [...failed, ...unstarted];
        if (isStaleTicket(run)) throw new StaleSaveError();
        if (causes.length > 0) {
          for (const cause of causes.slice(1)) {
            console.error('[tinacms] afterSave hook failed:', cause);
          }
          throw new AfterSaveHookError(causes[0]);
        }
        bindings()?.resetReveal();
      };
      try {
        await finishAfterSave(ticket);
      } catch (cause) {
        if (cause instanceof StaleSaveError) throw cause;
        keptAfterSave.set(keptHere(formId), {
          adopted: adopted ?? undefined,
          run: finishAfterSave,
          offered: false,
        });
        const warned = saved ? (saved.hookWarnings ?? []) : [];
        if (warned.length > 0) {
          console.error(
            '[tinacms] The write also reported afterSave warnings:',
            warned
          );
        }
        throw cause;
      }
      const warnings = saved ? (saved.hookWarnings ?? []) : [];
      if (warnings.length > 0) {
        throw new AfterSaveHookWarning(new Error(warnings.join(' ')));
      }
    },
    toNewBranch
  );
}
