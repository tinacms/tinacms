import { ContentError } from '../core/content/contract';
import type { FieldAddress } from '../core/field/address';
import { toFieldAddress } from '../core/field/address';
import type { ValidatorRegistry } from '../core/field/contract';
import type { FieldRegistry } from '../core/field/registry';
import {
  normalizeSubmittedForAdoption,
  reconcileSavedAbsentValues,
  reconcileSavedDocumentValues,
  writesForReconciled,
} from '../core/form/absent';
import type { FormHooks } from '../core/form/hooks';
import { runAfterSave, runBeforeSave } from '../core/form/hooks';
import { digestDocument, ingestDocument } from '../core/form/ingest';
import type {
  CollectionSchema,
  FieldSchema,
  TinaDocument,
} from '../core/schema/types';
import {
  type FieldErrors,
  type FormId,
  type FormValues,
  toDocument,
  toFormValues,
  useFormStore,
} from '../form/form-store';
import type { SavedDocument, SaveHandler } from './context';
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

// The stored document becomes the baseline. A field the save changed takes the
// stored value, unless the editor changed it again while the save ran. Returns
// the fields it wrote, or null when the save changed nothing.
const adoptSavedValues = (
  formId: FormId,
  submitted: FormValues,
  saved: FormValues,
  fields: FieldSchema[],
  registry: FieldRegistry,
  setValue: (address: FieldAddress, value: unknown) => void
): FieldAddress[] | null => {
  const store = useFormStore.getState();
  const open = store.forms[formId];
  if (!open) return null;
  const fieldByName = new Map(fields.map((field) => [field.name, field]));
  const addresses = Object.keys(saved).map(toFieldAddress);
  const changed = addresses.filter((address) => {
    const normalizedSubmitted = normalizeSubmittedForAdoption(
      submitted[address],
      saved[address],
      fieldByName.get(address),
      registry
    );
    return !open.equal(address, normalizedSubmitted, saved[address]);
  });
  const written = changed.filter((address) =>
    open.equal(address, open.values[address], submitted[address])
  );
  const writtenSet = new Set(written);
  for (const address of written) {
    store.setFieldValue(formId, address, saved[address]);
    setValue(address, saved[address]);
  }
  // Reconcile absent sentinels and untouched default-bearing siblings in RHF
  // against what `saved` persisted (while `markSaved` reconciles `useFormStore`
  // directly) without calling `reseedFields()`. The writes stay at the changed
  // paths: writing a whole list re-keys its items in react-hook-form, which
  // collapses every open card.
  for (const address of addresses) {
    if (writtenSet.has(address)) continue;
    const current = open.values[address];
    const reconciled = reconcileSavedAbsentValues(
      current,
      saved[address],
      submitted[address],
      fieldByName.get(address),
      registry
    );
    if (reconciled !== current) {
      for (const write of writesForReconciled(address, current, reconciled)) {
        setValue(toFieldAddress(write.address), write.value);
      }
    }
  }
  store.markSaved(formId, saved, (current, nextSaved) =>
    reconcileSavedDocumentValues(
      current,
      nextSaved,
      submitted,
      fields,
      registry
    )
  );
  return changed.length === 0 ? null : written;
};

async function recordSavePhase(
  formId: FormId,
  run: () => Promise<void>
): Promise<void> {
  const { setSavePhase, restoreSavePhase, saves, beginSave, endSave } =
    useFormStore.getState();
  const previous = saves[formId];
  setSavePhase(formId, { phase: 'saving' });
  beginSave();
  try {
    await run();
  } catch (cause) {
    endSave();
    if (cause instanceof FormValidationError) {
      restoreSavePhase(formId, previous);
      throw cause;
    }
    let message = 'Save failed.';
    if (cause instanceof Error && cause.message) message = cause.message;
    if (cause instanceof ContentError && cause.code === 'branch-not-found') {
      setSavePhase(formId, { phase: 'failed', message, reason: 'branch-gone' });
    } else {
      setSavePhase(formId, { phase: 'failed', message });
    }
    throw cause;
  }
  endSave();
  setSavePhase(formId, { phase: 'saved' });
}

// Checks every field, not only the edited ones, so a required field the editor
// never touched surfaces its message at submit. Resolves false, and records the
// save as failed, when the form is invalid.
export async function checkForm(
  formId: FormId,
  view: FormViewStore,
  trigger: () => Promise<boolean>
): Promise<boolean> {
  forgetServerErrors(formId);
  view.getState().attemptSave();
  // The save starts here: a picker left open would write into a form that is saving.
  view.getState().closePicker();
  const valid = await trigger();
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
  /** Writes the document after `beforeSave`. */
  write?: SaveHandler | null;
  /** Runs once the write resolves and the form is marked saved, before `afterSave`. */
  afterWrite?: () => void;
  /** Reports the step the save has reached, so a caller can say which one failed. */
  onStage?: (stage: SaveStage) => void;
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
    target.collection,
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
 * The one save flow: validate, digest, `beforeSave`, write, adopt the saved
 * values, `afterSave`. `bindings` is read at each step that needs the form,
 * because the form can mount or unmount while the write runs.
 */
export function saveDocument(
  target: SaveTarget,
  bindings: () => FormBindings | undefined,
  { write, afterWrite, onStage }: SaveSteps = {}
): Promise<void> {
  const { formId, path, collection, hooks, registry } = target;
  const stage = (next: SaveStage) => onStage?.(next);
  return recordSavePhase(formId, async () => {
    stage('validate');
    forgetServerErrors(formId);
    const mounted = bindings();
    if (mounted) {
      if (!(await mounted.validate())) throw new FormValidationError();
    } else {
      validateWithoutForm(target);
    }
    const open = useFormStore.getState().forms[formId];
    const current = bindings();
    const values = current
      ? current.getValues()
      : toDocument(open?.values ?? {});
    const submitted = structuredClone(toFormValues(values));
    const sent = structuredClone(values);
    const context = { documentPath: path, registry };
    const hookScope = { formId, path, collection };
    stage('beforeSave');
    const digested = await runBeforeSave(
      hooks,
      digestDocument(values, collection.fields, context),
      hookScope
    );
    stage('write');
    let saved: void | SavedDocument;
    try {
      saved = await write?.(digested);
    } catch (cause) {
      showServerFieldErrors(target, bindings(), cause, sent);
      throw cause;
    }
    const savedDocument = saved ? saved.document : digested;
    const savedValues = toFormValues(
      ingestDocument(savedDocument, collection.fields, context)
    );
    const written = adoptSavedValues(
      formId,
      submitted,
      savedValues,
      collection.fields,
      registry,
      (address, value) => bindings()?.setValue(address, value)
    );
    if (written && written.length > 0) bindings()?.reseedFields();
    useFormStore.getState().clearFailedResult(formId);
    afterWrite?.();
    stage('afterSave');
    try {
      await runAfterSave(hooks, savedDocument, hookScope);
    } catch (cause) {
      throw new AfterSaveHookError(cause);
    }
    bindings()?.resetReveal();
    const warnings = saved ? (saved.hookWarnings ?? []) : [];
    if (warnings.length > 0) {
      throw new AfterSaveHookError(new Error(warnings.join(' ')));
    }
  });
}
