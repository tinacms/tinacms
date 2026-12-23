import { toast } from '@tinacms/ui/components/toast';
import { takenBy } from '@tinacms/ui/lib/branch-name';
import { create } from 'zustand';
import { branchSliceOf } from '../core/branch/contract';
import { ContentError, isProviderRefusalError } from '../core/content/contract';
import type { TinaDocument } from '../core/schema/types';
import { resolveFormHooks } from '../core/form/hooks';
import { CarriedTemplateError, checkCarriedBase } from '../editor/carried-base';
import type { SavedDocument, TinaRuntime } from '../editor/context';
import { readFormBindings } from '../editor/form-bindings';
import {
  AfterSaveHookError,
  AfterSaveHookWarning,
  FormValidationError,
  type SaveTarget,
  StaleSaveError,
  type ToastScope,
  currentToastScope,
  hasKeptAfterSave,
  isServerFieldRefusal,
  markKeptAfterSaveOffered,
  retryAfterSave,
  saveDocument,
} from '../editor/save-pipeline';
import { isConflictError, type ConflictTarget } from '../editor/save-conflict';
import {
  type FormId,
  type ScopeTicket,
  formStatus,
  isStaleTicket,
  readDirtyFormIds,
  readSaveOrSaveAllRunning,
  takeScopeTicket,
  useFormStore,
} from '../form/form-store';
import { clearSaveMarker, writeSaveMarker } from './branch-save-marker';
import { firstInvalidField } from './first-invalid-field';
import { saveFailureWords } from './save-failure';

export type BranchSaveStep = 1 | 2 | 3;
export type BranchSaveRoute = 'protected' | 'deleted';

/**
 * What Retry runs on a failed card. `request` sends the whole save again,
 * `hooks` runs only the `afterSave` hooks that failed, `save` saves the document
 * on the new branch, and `none` offers no Retry.
 */
export type BranchSaveRetry =
  | { readonly kind: 'request' | 'save' | 'none' }
  | { readonly kind: 'hooks'; readonly scope: ToastScope };

export type TakeSavedVersion = (
  target: ConflictTarget
) => Promise<boolean | 'dropped'>;

/** One Save to a new branch, from the dialog's confirm to the editor closing its card. Never persisted. */
export interface BranchSave {
  readonly run: number;
  readonly formId: FormId;
  readonly path: string;
  readonly collection: string;
  readonly document: string;
  readonly name: string;
  readonly from: string | undefined;
  readonly startedOn: string | undefined;
  readonly route: BranchSaveRoute;
  readonly startedAt: number;
  readonly step: BranchSaveStep;
  readonly state: 'running' | 'done' | 'failed';
  readonly failure?: {
    readonly step: BranchSaveStep;
    readonly text: string;
    readonly retry: BranchSaveRetry;
  };
  /** The editor's choice. Unset until the editor toggles the card. */
  readonly collapsed?: boolean;
  /** The branch the editor was on when the save ended. */
  readonly heldOn?: string;
}

/** Asks the document's Save button to open the dialog again with a name. */
export interface BranchSaveReopen {
  readonly formId: FormId;
  readonly name: string;
  readonly names: readonly string[];
  readonly route: BranchSaveRoute;
  readonly branch: string;
}

interface BranchSaveState {
  record: BranchSave | null;
  reopen: BranchSaveReopen | null;
  /** Asks the document's Save button to save, as "Save again" in a toast does. */
  saveAgain: FormId | null;
}

export const useBranchSaveStore = create<BranchSaveState>(() => ({
  record: null,
  reopen: null,
  saveAgain: null,
}));

// A new signed-in user must not see the last user's card or one-shot requests.
useFormStore.subscribe((state, previous) => {
  if (state.userId !== previous.userId) {
    useBranchSaveStore.setState({
      record: null,
      reopen: null,
      saveAgain: null,
    });
  }
});

/** Drops one-shot requests for any document other than the one the editor has open. */
export function dropStaleBranchRequests(open: FormId | undefined): void {
  const { reopen, saveAgain } = useBranchSaveStore.getState();
  const staleReopen = reopen !== null && reopen.formId !== open;
  const staleAgain = saveAgain !== null && saveAgain !== open;
  if (!staleReopen && !staleAgain) return;
  useBranchSaveStore.setState({
    ...(staleReopen ? { reopen: null } : {}),
    ...(staleAgain ? { saveAgain: null } : {}),
  });
}

export type SaveWrite = (input: {
  collection: string;
  path: string;
  value: TinaDocument;
}) => Promise<SavedDocument | void>;

export interface BranchSaveDeps {
  runtime: TinaRuntime;
  /** The branch names, read again from the provider. Undefined when the read fails. */
  readBranchNames: () => Promise<string[] | undefined>;
  /** An ordinary save on the current branch. */
  write: SaveWrite;
  /** Opens the document, so its Save button can act on a one-shot request. */
  openDocument: (record: BranchSave) => void;
  takeSavedVersion: TakeSavedVersion;
}

let runs = 0;
let retrying = false;

const live = (run: number): BranchSave | undefined => {
  const { record } = useBranchSaveStore.getState();
  return record?.run === run ? record : undefined;
};

const patch = (run: number, next: Partial<BranchSave>) =>
  useBranchSaveStore.setState((state) =>
    state.record?.run === run ? { record: { ...state.record, ...next } } : state
  );

const branchNow = (runtime: TinaRuntime): string | undefined => {
  const slice = branchSliceOf(runtime.store.getState());
  return slice?.current ?? slice?.fallback;
};

const isBlocking = (cause: unknown): boolean => {
  if (cause instanceof FormValidationError) return true;
  return isServerFieldRefusal(cause);
};

/**
 * Ends a save that a validation error or a server field refusal blocked. The open form
 * shows it when `blockOnErrors()` returns true and the card closes. Otherwise the card
 * ends failed with the failure's words, as Save All does for a form it cannot block.
 */
const endBlocked = (
  runtime: TinaRuntime,
  record: BranchSave,
  cause: unknown,
  step: BranchSaveStep
): void => {
  if (readFormBindings(record.formId)?.blockOnErrors() === true) {
    if (live(record.run)) useBranchSaveStore.setState({ record: null });
    return;
  }
  const collection = runtime.schema.collections.find(
    ({ name }) => name === record.collection
  );
  let text = saveFailureWords(cause).title;
  if (cause instanceof FormValidationError && collection) {
    text = `Couldn't save. ${firstInvalidField(record.formId, collection)}`;
  }
  console.error('[tinacms] Save blocked:', cause);
  patch(record.run, {
    state: 'failed',
    heldOn: branchNow(runtime),
    failure: { step, text, retry: retryFor(step) },
  });
};

const retryFor = (step: BranchSaveStep): BranchSaveRetry => ({
  kind: step === 3 ? 'save' : 'request',
});

// What Retry runs after a failure that followed the write.
const retryAfterWrite = (formId: FormId, cause: unknown): BranchSaveRetry => {
  // A server warning keeps no step here: only another save runs its hooks again.
  if (cause instanceof AfterSaveHookWarning) return { kind: 'save' };
  if (cause instanceof AfterSaveHookError && hasKeptAfterSave(formId)) {
    return { kind: 'hooks', scope: currentToastScope() };
  }
  return { kind: 'save' };
};

const closeCard = () => useBranchSaveStore.setState({ record: null });

// The branch changed under a running save, which then stops where it is.
const endStopped = (record: BranchSave): void => {
  if (!live(record.run)) return;
  closeCard();
  toast({
    tone: 'neutral',
    title: `Stopped saving to ${record.name}.`,
    text: 'The branch changed while it ran.',
  });
};

/**
 * Someone else saved first: the form takes their version and the edits wait for
 * Resume, as an ordinary save does. Resolves false when that could not happen.
 */
const settleConflict = async (
  runtime: TinaRuntime,
  record: BranchSave,
  cause: unknown,
  step: BranchSaveStep,
  ticket: ScopeTicket,
  takeSavedVersion: TakeSavedVersion
): Promise<boolean> => {
  const target = targetOf(runtime, record);
  if (!isConflictError(cause) || !target) return false;
  const { formId } = record;
  const store = useFormStore.getState();
  const failed = store.saves[formId];
  store.beginSave();
  store.setSavePending(formId, true);
  // The save still runs while it reads: Save elsewhere and the Status bar say so.
  store.setSavePhase(formId, { phase: 'saving', toNewBranch: true });
  const reading = useFormStore.getState().saves[formId];
  let taken: boolean | 'dropped';
  try {
    taken = await takeSavedVersion({ ...target, ticket });
  } finally {
    useFormStore.getState().endSave();
    if (useFormStore.getState().saves[formId] === reading) {
      useFormStore.getState().restoreSavePhase(formId, failed);
    }
    if (!isStaleTicket(ticket)) {
      useFormStore.getState().setSavePending(formId, false);
    }
  }
  if (taken === false) return false;
  // The open form shows Resume. With no form open, the card has to say it.
  const failureEnded = !useFormStore.getState().saves[formId];
  if (taken === 'dropped' || failureEnded || readFormBindings(formId)) {
    if (live(record.run)) closeCard();
    return true;
  }
  patch(record.run, {
    state: 'failed',
    heldOn: branchNow(runtime),
    failure: {
      step,
      text: saveFailureWords(cause).title,
      retry: { kind: 'none' },
    },
  });
  return true;
};

const retryFailureText = (cause: unknown, name: string): string => {
  if (cause instanceof AfterSaveHookError) return afterSaveText(name);
  return saveFailureWords(cause).title;
};

const targetOf = (
  runtime: TinaRuntime,
  record: BranchSave
): SaveTarget | undefined => {
  const collection = runtime.schema.collections.find(
    ({ name }) => name === record.collection
  );
  if (!collection) return undefined;
  return {
    formId: record.formId,
    path: record.path,
    collection,
    hooks: resolveFormHooks(runtime.hooks, collection.hooks ?? []),
    registry: runtime.registry,
    validators: runtime.validators,
  };
};

const afterSaveText = (name: string) =>
  `Saved to ${name}, but a step after the save failed.`;

/** Whether no save runs, so a branch save can start. */
export const canStartBranchSave = (): boolean => !readSaveOrSaveAllRunning();

/** Whether the card shows this document's save on `branch`, so no toast repeats it. */
export const cardShows = (
  formId: FormId,
  branch: string | undefined
): boolean => {
  const { record } = useBranchSaveStore.getState();
  if (record?.formId !== formId) return false;
  return record.state === 'running' || record.heldOn === branch;
};

/** Closes a done or failed card. A done card's "Edited since this save" offer ends with it. */
export function closeBranchSave(): void {
  const { record } = useBranchSaveStore.getState();
  if (!record || record.state === 'running') return;
  if (record.state === 'done') {
    useFormStore.getState().clearNewer(record.formId);
  }
  useBranchSaveStore.setState({ record: null, reopen: null, saveAgain: null });
}

/** Dismiss: on a failed `afterSave` card it counts as the editor closing that failure's toast. */
export function dismissBranchSave(): void {
  const { record } = useBranchSaveStore.getState();
  if (record?.failure?.retry.kind === 'hooks') {
    markKeptAfterSaveOffered(record.formId);
  }
  closeBranchSave();
}

/** Discarding the document drops what its failed card would retry. */
export function closeDiscardedBranchSave(formId: FormId): void {
  const { record } = useBranchSaveStore.getState();
  if (record?.formId === formId && record.state === 'failed') closeBranchSave();
}

export function setBranchSaveCollapsed(collapsed: boolean): void {
  const { record } = useBranchSaveStore.getState();
  if (record) patch(record.run, { collapsed });
}

// A reload rejects the pending request before the page goes, so only an answer from the server ends the marker.
const serverAnswered = (cause: unknown): boolean => {
  if (!(cause instanceof Error) || !('code' in cause)) return false;
  // By name, as `isConflictFailure` does, for a provider built against another copy of the package.
  const typed = isProviderRefusalError(cause) || cause.name === 'ContentError';
  return typed && cause.code !== 'network';
};

async function sendToNewBranch(
  runtime: TinaRuntime,
  run: number,
  takeSavedVersion: TakeSavedVersion
): Promise<void> {
  const record = live(run);
  if (!record) return;
  const target = targetOf(runtime, record);
  const action = branchSliceOf(runtime.store.getState())?.saveToNewBranch;
  const previous = useFormStore.getState().saves[record.formId];
  const reached: { step: BranchSaveStep } = { step: 1 };
  const reach = (step: BranchSaveStep) => {
    reached.step = step;
    patch(run, { step });
  };
  const end = (next: Partial<BranchSave>) =>
    patch(run, { ...next, heldOn: branchNow(runtime) });
  const ticket = takeScopeTicket();
  try {
    if (!target || !action) throw new Error('Save to a new branch is gone.');
    await saveDocument(target, () => readFormBindings(record.formId), {
      ticket,
      toNewBranch: true,
      write: async (value) => {
        // Before the marker and the provider call, so no branch is made.
        if (useFormStore.getState().carriedBase[record.formId]) {
          try {
            await checkCarriedBase(
              runtime,
              target.collection,
              record.path,
              value
            );
          } catch (cause) {
            // On the deleted route the read is of the deleted branch itself. If
            // the form was carried there, nothing is left to compare with.
            if (record.route !== 'deleted') throw cause;
            if (!(cause instanceof ContentError)) throw cause;
            if (cause.code !== 'branch-not-found') throw cause;
          }
        }
        writeSaveMarker({
          name: record.name,
          collection: record.collection,
          path: record.path,
          startedAt: Date.now(),
        });
        try {
          const entry = await action({
            name: record.name,
            from: record.from,
            collection: record.collection,
            path: record.path,
            value,
          });
          clearSaveMarker();
          return entry;
        } catch (cause) {
          if (serverAnswered(cause)) clearSaveMarker();
          throw cause;
        }
      },
      onStage: (stage) => {
        if (stage === 'write') reach(2);
      },
      afterWrite: () => {
        reach(3);
        const slice = branchSliceOf(runtime.store.getState());
        if (slice && !slice.list.includes(record.name)) {
          runtime.store.setState((state) => ({
            branch: { ...state.branch, list: [...slice.list, record.name] },
          }));
        }
        // Every other unsaved edit moves too, including any typed during the save.
        const others = readDirtyFormIds().filter((id) => id !== record.formId);
        useFormStore
          .getState()
          .setBranch(record.name, [record.formId, ...others], others);
        slice?.switchTo(record.name);
      },
    });
    end({ state: 'done' });
  } catch (cause) {
    if (cause instanceof StaleSaveError) {
      endStopped(record);
      return;
    }
    if (reached.step === 3 || cause instanceof AfterSaveHookError) {
      console.error('[tinacms] afterSave failed:', cause);
      end({
        state: 'failed',
        failure: {
          step: 3,
          text: afterSaveText(record.name),
          retry: retryAfterWrite(record.formId, cause),
        },
      });
      return;
    }
    const settled = await settleConflict(
      runtime,
      record,
      cause,
      reached.step,
      ticket,
      takeSavedVersion
    );
    if (settled) return;
    if (record.route === 'deleted') {
      useFormStore.getState().restoreSavePhase(record.formId, previous);
    }
    if (isBlocking(cause)) {
      endBlocked(runtime, record, cause, reached.step);
      return;
    }
    console.error('[tinacms] Save failed:', cause);
    const words = saveFailureWords(cause);
    // The card is the only place these words show, so it says how to keep the text.
    let text = words.title;
    if (cause instanceof CarriedTemplateError) text = `${text} ${words.text}`;
    end({
      state: 'failed',
      failure: {
        step: reached.step,
        text,
        retry: retryFor(reached.step),
      },
    });
  }
}

/**
 * Starts a save to a new branch and shows its card. Refused while any save runs.
 * Resolves once the save ends; the card holds the result.
 */
export function startBranchSave(
  runtime: TinaRuntime,
  request: Pick<
    BranchSave,
    'formId' | 'path' | 'collection' | 'document' | 'name' | 'from' | 'route'
  >,
  takeSavedVersion: TakeSavedVersion
): Promise<void> {
  if (!canStartBranchSave()) return Promise.resolve();
  const run = ++runs;
  useBranchSaveStore.setState({
    record: {
      ...request,
      run,
      startedOn: branchNow(runtime),
      startedAt: Date.now(),
      step: 1,
      state: 'running',
    },
  });
  return sendToNewBranch(runtime, run, takeSavedVersion);
}

const restartAtStep3 = (run: number) =>
  patch(run, {
    state: 'running',
    step: 3,
    failure: undefined,
    startedAt: Date.now(),
  });

// Runs only the hooks that failed: no second write (ADR-018 §2).
async function retryHooks(
  runtime: TinaRuntime,
  record: BranchSave,
  scope: ToastScope
): Promise<void> {
  const { run, formId } = record;
  restartAtStep3(run);
  const step = retryAfterSave(formId, scope, true);
  if (!step) {
    closeCard();
    return;
  }
  try {
    await step;
    // The hooks wrote nothing, so edits typed since the save are still unsent.
    const store = useFormStore.getState();
    if (formStatus(store.forms[formId]) === 'dirty') {
      store.setSavePhase(formId, { phase: 'saved', newer: true });
    }
    patch(run, { state: 'done', heldOn: branchNow(runtime) });
  } catch (cause) {
    if (cause instanceof StaleSaveError) {
      endStopped(record);
      return;
    }
    console.error('[tinacms] afterSave failed:', cause);
    patch(run, {
      state: 'failed',
      heldOn: branchNow(runtime),
      failure: {
        step: 3,
        text: afterSaveText(record.name),
        retry: { kind: 'hooks', scope },
      },
    });
  }
}

async function saveOnNewBranch(
  deps: BranchSaveDeps,
  record: BranchSave
): Promise<void> {
  const { runtime, write } = deps;
  const { run } = record;
  const target = targetOf(runtime, record);
  if (!target) return;
  restartAtStep3(run);
  const ticket = takeScopeTicket();
  try {
    await saveDocument(target, () => readFormBindings(record.formId), {
      ticket,
      toNewBranch: true,
      write: (value) =>
        write({ collection: record.collection, path: record.path, value }),
    });
    patch(run, { state: 'done', heldOn: branchNow(runtime) });
  } catch (cause) {
    if (cause instanceof StaleSaveError) {
      endStopped(record);
      return;
    }
    const settled = await settleConflict(
      runtime,
      record,
      cause,
      3,
      ticket,
      deps.takeSavedVersion
    );
    if (settled) return;
    if (isBlocking(cause)) {
      endBlocked(runtime, record, cause, 3);
      return;
    }
    console.error('[tinacms] Save failed:', cause);
    patch(run, {
      state: 'failed',
      heldOn: branchNow(runtime),
      failure: {
        step: 3,
        text: retryFailureText(cause, record.name),
        retry: retryAfterWrite(record.formId, cause),
      },
    });
  }
}

const closeAndReopen = (
  deps: BranchSaveDeps,
  record: BranchSave,
  names: readonly string[]
) => {
  useBranchSaveStore.setState({
    record: null,
    reopen: {
      formId: record.formId,
      name: record.name,
      names,
      route: record.route,
      branch: record.startedOn ?? '',
    },
  });
  if (!readFormBindings(record.formId)) deps.openDocument(record);
};

/**
 * Retry on a failed card. After the write it runs what the failure left undone.
 * Before it, the whole request goes again, once the branch and the edits are
 * still the ones the card names and the name is still free.
 */
export async function retryBranchSave(deps: BranchSaveDeps): Promise<void> {
  const record = useBranchSaveStore.getState().record;
  if (retrying || record?.state !== 'failed' || !record.failure) return;
  const { runtime } = deps;
  const { retry } = record.failure;
  if (retry.kind === 'none') return;
  if (retry.kind !== 'request') {
    if (!canStartBranchSave()) return;
    if (retry.kind === 'hooks') {
      await retryHooks(runtime, record, retry.scope);
    } else await saveOnNewBranch(deps, record);
    return;
  }
  const ticket = takeScopeTicket();
  // Closes the card and says why nothing was sent. A new user is told nothing.
  const dropped = (): boolean => {
    const moved = branchNow(runtime) !== record.startedOn;
    const gone =
      formStatus(useFormStore.getState().forms[record.formId]) !== 'dirty';
    if (!isStaleTicket(ticket) && !moved && !gone) return false;
    if (ticket.user !== takeScopeTicket().user) return true;
    if (live(record.run)) closeCard();
    toast({
      tone: 'neutral',
      title: `Didn’t retry the save to ${record.name}.`,
      text:
        gone && !moved && !isStaleTicket(ticket)
          ? 'Those edits are gone.'
          : 'The branch changed.',
    });
    return true;
  };
  if (dropped() || !canStartBranchSave()) return;
  retrying = true;
  useFormStore.getState().setSavePending(record.formId, true);
  let names: string[] | undefined;
  try {
    names = await deps.readBranchNames();
  } finally {
    retrying = false;
    if (!isStaleTicket(ticket)) {
      useFormStore.getState().setSavePending(record.formId, false);
    }
  }
  if (dropped() || live(record.run)?.state !== 'failed') return;
  const action = branchSliceOf(runtime.store.getState())?.saveToNewBranch;
  if (!action || (names && takenBy(record.name, names) !== undefined)) {
    closeAndReopen(deps, record, names ?? []);
    return;
  }
  if (!canStartBranchSave()) return;
  patch(record.run, {
    state: 'running',
    step: 1,
    failure: undefined,
    heldOn: undefined,
    startedAt: Date.now(),
  });
  await sendToNewBranch(runtime, record.run, deps.takeSavedVersion);
}

/** "Save again" on a done card: an ordinary save of the document on the new branch. */
export function saveAgainFromCard(deps: BranchSaveDeps): void {
  const { record } = useBranchSaveStore.getState();
  if (record?.state !== 'done') return;
  closeBranchSave();
  useBranchSaveStore.setState({ saveAgain: record.formId });
  if (!readFormBindings(record.formId)) deps.openDocument(record);
}

/** Takes a one-shot request for `formId`, or null when there is none. */
export function takeReopen(formId: FormId): BranchSaveReopen | null {
  const { reopen } = useBranchSaveStore.getState();
  if (reopen?.formId !== formId) return null;
  useBranchSaveStore.setState({ reopen: null });
  return reopen;
}

export function takeSaveAgain(formId: FormId): boolean {
  if (useBranchSaveStore.getState().saveAgain !== formId) return false;
  useBranchSaveStore.setState({ saveAgain: null });
  return true;
}
