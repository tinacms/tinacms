import { takenBy } from '@tinacms/ui/lib/branch-name';
import { create } from 'zustand';
import { branchSliceOf } from '../core/branch/contract';
import type { TinaDocument } from '../core/schema/types';
import { resolveFormHooks } from '../core/form/hooks';
import type { SavedDocument, TinaRuntime } from '../editor/context';
import { readFormBindings } from '../editor/form-bindings';
import {
  AfterSaveHookError,
  FormValidationError,
  type SaveTarget,
  isServerFieldRefusal,
  saveDocument,
} from '../editor/save-pipeline';
import {
  type FormId,
  formStatus,
  readSaveRunning,
  useFormStore,
} from '../form/form-store';
import { firstInvalidField } from './first-invalid-field';
import { saveFailureWords } from './save-failure';

export type BranchSaveStep = 1 | 2 | 3;
export type BranchSaveRoute = 'protected' | 'deleted';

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
  readonly failure?: { readonly step: BranchSaveStep; readonly text: string };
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
    failure: { step, text },
  });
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
const readCanStartBranchSave = (): boolean =>
  !readSaveRunning() &&
  useFormStore.getState().saveAll.running === null &&
  useBranchSaveStore.getState().record?.state !== 'running';

/** Closes a done or failed card. A done card's "Edited since this save" offer ends with it. */
export function closeBranchSave(): void {
  const { record } = useBranchSaveStore.getState();
  if (!record || record.state === 'running') return;
  if (record.state === 'done') {
    useFormStore.getState().clearNewer(record.formId);
  }
  useBranchSaveStore.setState({ record: null, reopen: null, saveAgain: null });
}

export function setBranchSaveCollapsed(collapsed: boolean): void {
  const { record } = useBranchSaveStore.getState();
  if (record) patch(record.run, { collapsed });
}

async function sendToNewBranch(
  runtime: TinaRuntime,
  run: number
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
  try {
    if (!target || !action) throw new Error('Save to a new branch is gone.');
    await saveDocument(target, () => readFormBindings(record.formId), {
      toNewBranch: true,
      write: (value) =>
        action({
          name: record.name,
          from: record.from,
          collection: record.collection,
          path: record.path,
          value,
        }),
      onStage: (stage) => {
        if (stage === 'write') reach(2);
      },
      afterWrite: () => {
        reach(3);
        useFormStore.getState().setBranch(record.name, [record.formId]);
        branchSliceOf(runtime.store.getState())?.switchTo(record.name);
      },
    });
    end({ state: 'done' });
  } catch (cause) {
    if (reached.step === 3 || cause instanceof AfterSaveHookError) {
      console.error('[tinacms] afterSave failed:', cause);
      end({
        state: 'failed',
        failure: { step: 3, text: afterSaveText(record.name) },
      });
      return;
    }
    if (record.route === 'deleted') {
      useFormStore.getState().restoreSavePhase(record.formId, previous);
    }
    if (isBlocking(cause)) {
      endBlocked(runtime, record, cause, reached.step);
      return;
    }
    console.error('[tinacms] Save failed:', cause);
    end({
      state: 'failed',
      failure: { step: reached.step, text: saveFailureWords(cause).title },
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
  >
): Promise<void> {
  if (!readCanStartBranchSave()) return Promise.resolve();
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
  return sendToNewBranch(runtime, run);
}

async function saveOnNewBranch(
  runtime: TinaRuntime,
  record: BranchSave,
  write: SaveWrite
): Promise<void> {
  const { run } = record;
  const target = targetOf(runtime, record);
  if (!target) return;
  patch(run, {
    state: 'running',
    step: 3,
    failure: undefined,
    startedAt: Date.now(),
  });
  try {
    await saveDocument(target, () => readFormBindings(record.formId), {
      toNewBranch: true,
      write: (value) =>
        write({ collection: record.collection, path: record.path, value }),
    });
    patch(run, { state: 'done', heldOn: branchNow(runtime) });
  } catch (cause) {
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
 * Retry on a failed card. Step 3 saves the document again on the new branch.
 * Steps 1 and 2 send the whole request again, once the branch and the edits are
 * still the ones the card names and the name is still free.
 */
export async function retryBranchSave(deps: BranchSaveDeps): Promise<void> {
  const record = useBranchSaveStore.getState().record;
  if (retrying || record?.state !== 'failed' || !record.failure) return;
  const { runtime } = deps;
  if (record.failure.step === 3) {
    if (!readCanStartBranchSave()) return;
    await saveOnNewBranch(runtime, record, deps.write);
    return;
  }
  const dirty = () =>
    formStatus(useFormStore.getState().forms[record.formId]) === 'dirty';
  if (branchNow(runtime) !== record.startedOn || !dirty()) {
    useBranchSaveStore.setState({ record: null });
    return;
  }
  if (!readCanStartBranchSave()) return;
  retrying = true;
  useFormStore.getState().setSavePending(record.formId, true);
  let names: string[] | undefined;
  try {
    names = await deps.readBranchNames();
  } finally {
    retrying = false;
    useFormStore.getState().setSavePending(record.formId, false);
  }
  if (live(record.run)?.state !== 'failed') return;
  if (branchNow(runtime) !== record.startedOn || !dirty()) {
    useBranchSaveStore.setState({ record: null });
    return;
  }
  const action = branchSliceOf(runtime.store.getState())?.saveToNewBranch;
  if (!action || (names && takenBy(record.name, names) !== undefined)) {
    closeAndReopen(deps, record, names ?? []);
    return;
  }
  if (!readCanStartBranchSave()) return;
  patch(record.run, {
    state: 'running',
    step: 1,
    failure: undefined,
    heldOn: undefined,
    startedAt: Date.now(),
  });
  await sendToNewBranch(runtime, record.run);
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
