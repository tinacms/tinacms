import { Button } from '@tinacms/ui/components/button';
import { EmptyState } from '@tinacms/ui/components/empty-state';
import { cn } from '@tinacms/ui/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuNote,
  DropdownMenuTrigger,
} from '@tinacms/ui/components/dropdown-menu';
import { tinaResolveLabel } from '@tinacms/ui/components/error-summary-pane';
import type { BreadcrumbStep } from '@tinacms/ui/components/breadcrumb';
import { FormLevel } from '@tinacms/ui/components/form-level';
import { SaveToBranchDialog } from '@tinacms/ui/components/save-to-branch-dialog';
import { toast } from '@tinacms/ui/components/toast';
import {
  branchNameError,
  branchNameFromPath,
  freeName,
} from '@tinacms/ui/lib/branch-name';
import {
  Fragment,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { get, useFormContext } from 'react-hook-form';
import { useStore } from 'zustand';
import {
  FieldLockContext,
  type FormScope,
  FormScopeContext,
  TinaRuntimeContext,
} from '../editor/context';
import { Field, FieldNode } from '../editor/field';
import {
  fieldsAlong,
  holdsRevealedError,
  levelDrillsIn,
  levelsFor,
  lockAbove,
  type OpenLevel,
} from '../editor/form-view-state';
import { useBranchView } from '../editor/branch';
import { formRootProps } from '../editor/outline-markup';
import {
  AfterSaveHookError,
  AfterSaveHookWarning,
  FormValidationError,
  hasKeptAfterSave,
  isServerFieldRefusal,
  keptAfterSaveOffered,
  markKeptAfterSaveOffered,
  retryAfterSave,
  StaleSaveError,
  type ToastScope,
  currentToastScope,
  unofferKeptAfterSave,
  useDiscardEdits,
  useFieldRegistry,
  useFormCheck,
  useFormId,
  useFormSave,
  useOptionalContentSlice,
  useStaleDraft,
} from '../editor/hooks';
import type { UnfitEdits } from '../editor/context';
import {
  type FormId,
  useFormErrors,
  formStatus,
  useFormSaveState,
  useFormStore,
  useFormValues,
  useHasNewDocument,
  useIsFormDirty,
  useSaveOrSaveAllRunning,
  type FormStore,
  readFormStore,
  type ScopeTicket,
  isStaleTicket,
  takeScopeTicket,
  offeredCopies,
} from '../form/form-store';
import {
  startBranchSave,
  canStartBranchSave,
  cardShows,
  closeDiscardedBranchSave,
  takeReopen,
  takeSaveAgain,
  useBranchSaveStore,
} from './branch-save';
import { useCardTop } from './use-card-top';
import { isConflictError, useTakeSavedVersion } from '../editor/save-conflict';
import type { TinaDocument } from '../core/schema/types';
import type { StoredDraft } from '../form/drafts';
import { DiscardConfirm } from './discard-confirm';
import { DOCUMENT_TOOLS, type DocumentTool } from './document-tools';
import { type DocumentNotice, useDocumentNotice } from './document-scope';
import { DocumentStatus } from './document-status';
import { ContentError } from '../core/content/contract';
import { ErrorSuccessBubble, useErrorSummary } from './error-summary';
import { saveFailureWords } from './save-failure';
import { leftoverText } from './leftover-text';
import { ABSENT_OBJECT_KEY } from '../core/schema/children';
import { copyPath as copyText } from './copy-path';
import { Segmented } from '@tinacms/ui/components/segmented';
import { useTier } from '@tinacms/ui/hooks/use-tier';
import { OneViewContext } from './one-view';

const toastOwners = new Map<string, number>();
const liveRetries = new Map<
  string,
  (cause: unknown, shownOn: ToastScope) => void
>();
// The Save gate of each mounted Save button, newest last. Cmd/Ctrl+S presses the newest.
// `again` resolves whether a save started.
const saveGates = new Map<
  FormId,
  { press: () => void; again: () => boolean }
>();

export function runOpenDocumentSave(): void {
  [...saveGates.values()].at(-1)?.press();
}
const TOAST_REMOUNT_GRACE_MS = 400;
// The grace, then Sonner's exit: after this a toast under the same id can show again.
const TOAST_CLOSED_BY_MS = TOAST_REMOUNT_GRACE_MS + 300;
const ownerLeftAt = new Map<string, number>();
const SONNER_SETTLE_MS = 100;
const TOAST_HOLD_STEP_MS = 50;
const TOAST_HOLD_MAX_MS = 3000;
// When a toast was last closed. Sonner needs a moment before it shows that id again.
const closedAt = new Map<string, number>();

// A toast under this id was just closed, or Sonner still draws one leaving.
const toastsClosing = (toastId: string) =>
  Date.now() - (closedAt.get(toastId) ?? 0) < SONNER_SETTLE_MS ||
  document.querySelector('[data-sonner-toast][data-removed="true"]') !== null;

// The failures whose toast offers Retry of a kept step. A server warning keeps none.
const retryableHookFailure = (cause: unknown): boolean => {
  if (cause instanceof AfterSaveHookWarning) return false;
  if (cause instanceof AfterSaveHookError) return true;
  return false;
};

// The id of the Resume or template prompt that is up, by document path. The
// form can remount under a prompt, so this outlives it.
const promptsUp = new Map<string, string>();

const forgetPrompt = (toastId: string) => {
  for (const [path, up] of promptsUp) {
    if (up === toastId) promptsUp.delete(path);
  }
};

/** Forgets when toasts last closed, and which prompts are up. For tests that share the module. */
export const resetToastClocks = () => {
  closedAt.clear();
  ownerLeftAt.clear();
  promptsUp.clear();
};

const dismissTimers = new Map<string, ReturnType<typeof setTimeout>>();

const clearDismissTimer = (toastId: string) => {
  clearTimeout(dismissTimers.get(toastId));
  dismissTimers.delete(toastId);
};

const FAILED_TOAST_PREFIX = 'save-failed:';

const dismissNowIfUnowned = (toastId: string) => {
  clearDismissTimer(toastId);
  if (toastOwners.get(toastId)) return;
  toast.dismiss(toastId);
  forgetPrompt(toastId);
  closedAt.set(toastId, Date.now());
  if (toastId.startsWith(FAILED_TOAST_PREFIX)) {
    unofferKeptAfterSave(toastId.slice(FAILED_TOAST_PREFIX.length) as FormId);
  }
};

const dismissIfUnowned = (toastId: string) => {
  clearDismissTimer(toastId);
  dismissTimers.set(
    toastId,
    setTimeout(() => dismissNowIfUnowned(toastId), TOAST_REMOUNT_GRACE_MS)
  );
};

export function dismissSaveFailedToast(formId: FormId) {
  const toastId = `save-failed:${formId}`;
  goneToasts.delete(toastId);
  toast.dismiss(toastId);
}

export function flushPendingToastDismissals() {
  for (const toastId of [...dismissTimers.keys()]) dismissNowIfUnowned(toastId);
}

// Removes the toast once no form owns it. The form unmounts while a save reloads
// its document; one that comes back soon keeps the toast, because Sonner drops a
// toast that is dismissed and shown again under one id.
function useToastOwner(toastId: string, present: boolean) {
  useEffect(() => {
    if (!present) return;
    clearDismissTimer(toastId);
    toastOwners.set(toastId, (toastOwners.get(toastId) ?? 0) + 1);
    return () => {
      toastOwners.set(toastId, (toastOwners.get(toastId) ?? 1) - 1);
      ownerLeftAt.set(toastId, Date.now());
      dismissIfUnowned(toastId);
    };
  }, [present, toastId]);
}

type DialogState = {
  reason: 'protected' | 'deleted';
  branch: string;
  defaultName: string;
};

type NewBranchRequest = { name: string; from: string | undefined };

// Failed toasts whose action means "save to a new branch" rather than Retry.
const goneToasts = new Set<string>();

const isBranchGoneError = (cause: unknown) => {
  if (cause instanceof ContentError) {
    return cause.code === 'branch-not-found';
  }
  return false;
};

// Sonner puts focus back where it was when focus leaves the toasts. A dialog a
// toast action opens would lose its focus to that, so focus leaves first.
export const leaveToaster = () => {
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active.closest('[data-sonner-toaster]')
  ) {
    active.blur();
  }
};

// Discard waits while the document saves, and while a conflict sets its edits
// aside: a discard then would leave an empty copy behind for Resume.
const discardLockOf = (state: FormStore, formId: FormId): boolean => {
  const save = state.saves[formId];
  if (save?.phase === 'saving') return true;
  return (
    state.savePending[formId] === true &&
    save?.phase === 'failed' &&
    save.reason === 'conflict'
  );
};

const isBranchGone = (save: { phase: string; reason?: string } | undefined) =>
  save?.phase === 'failed' && save.reason === 'branch-gone';

// A Save kept focusable while disabled carries aria-disabled, which the Button's
// own disabled look does not match. It fades fill and label by colour, not by
// opacity, so the focus ring keeps full strength.
const HELD_DISABLED =
  'aria-disabled:cursor-not-allowed aria-disabled:bg-primary/45 aria-disabled:hover:bg-primary/45 aria-disabled:text-primary-foreground aria-disabled:not-focus-visible:shadow-none';

const DEFAULT_LABEL = 'Save';
const SAVING_LABEL = 'Saving';
// The form remounts as a save lands and its active field takes focus on mount,
// so a hold outlives the save by a moment.
const FOCUS_HOLD_AFTER_SAVE_MS = 1000;
const HOLD_ENDING_EVENTS = ['pointerdown', 'keydown', 'input'] as const;
type FocusHold = { moved: boolean; release: () => void };
const focusHolds = new Map<FormId, FocusHold>();
const holdEndWatchers = new Map<FormId, Set<() => void>>();

const holdFocusForSave = (formId: FormId) => {
  focusHolds.get(formId)?.release();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onInput = (event: Event) => {
    // Enter or Space on Save, or on the bare page, is another press of the
    // action that started the hold.
    if (
      event instanceof KeyboardEvent &&
      (event.key === 'Enter' || event.key === ' ') &&
      (event.target === document.body ||
        (event.target instanceof Element &&
          event.target.closest('[data-resolve]')))
    ) {
      return;
    }
    hold.moved = true;
  };
  const unsubscribe = useFormStore.subscribe((state) => {
    const running =
      state.saves[formId]?.phase === 'saving' ||
      state.savePending[formId] === true;
    if (running || timer) return;
    timer = setTimeout(() => hold.release(), FOCUS_HOLD_AFTER_SAVE_MS);
  });
  const hold: FocusHold = {
    moved: false,
    release: () => {
      for (const type of HOLD_ENDING_EVENTS) {
        document.removeEventListener(type, onInput, true);
      }
      unsubscribe();
      clearTimeout(timer);
      if (focusHolds.get(formId) !== hold) return;
      focusHolds.delete(formId);
      for (const watcher of holdEndWatchers.get(formId) ?? []) watcher();
    },
  };
  for (const type of HOLD_ENDING_EVENTS) {
    document.addEventListener(type, onInput, true);
  }
  focusHolds.set(formId, hold);
};
let newerShows = 0;
const NEW_BRANCH_LABEL = 'Save to new branch';
const SHORT_BRANCH_LABEL = 'Save to branch';
const shortResolveLabel = (count: number) =>
  `${count > 99 ? '99+' : count} ${count === 1 ? 'error' : 'errors'}`;

// Save, or Save to new branch on a protected branch. `run` is the one gate:
// Save, the toast's action and Retry all come through it.
function SaveButton() {
  const scope = use(FormScopeContext);
  const formId = useFormId();
  const dirty = useIsFormDirty(formId);
  const values = useFormValues(formId);
  const save = useFormSave();
  const runtime = use(TinaRuntimeContext);
  const check = useFormCheck();
  const content = useOptionalContentSlice();
  const narrow = useTier() !== 'desktop';
  const view = useBranchView();
  const summary = useErrorSummary();
  const phone = useTier() === 'phone';
  const {
    saving: inFlight,
    busy,
    blocked: newBranchElsewhere,
    newer,
  } = useFormSaveState(formId);
  const saveAllRunning = useFormStore(
    (state) => state.saveAll.running !== null
  );
  const anySaveRunning = useSaveOrSaveAllRunning();
  const heldByCard = useBranchSaveStore(
    (state) => state.record?.formId === formId
  );
  const setPending = (next: boolean) =>
    useFormStore.getState().setSavePending(formId, next);
  const takeSavedVersion = useTakeSavedVersion();
  const [dialog, setDialog] = useState<DialogState | null>(null);
  // What the dialog shows, kept while it fades out.
  const [shownDialog, setShownDialog] = useState<DialogState | null>(null);
  const [name, setName] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [reread, setReread] = useState<readonly string[]>([]);
  const saveButton = useRef<HTMLButtonElement>(null);
  const failedToastId = `save-failed:${formId}`;
  const branchName = view?.name;
  const isProtected =
    view?.mode === 'branches' &&
    view.listState === 'ready' &&
    branchName !== undefined &&
    view.branches.some((entry) => entry.name === branchName && entry.protected);
  const listed = [
    ...(view?.branches.map((entry) => entry.name) ?? []),
    ...reread,
  ];
  const taken =
    dialog?.reason === 'deleted'
      ? listed.filter((entry) => entry !== dialog.branch)
      : listed;
  const nameError = branchNameError(name.trim(), taken, revealed);
  const [closingError, setClosingError] = useState<typeof nameError>();
  useToastOwner(failedToastId, true);
  const currentBranch = useRef(branchName);
  useEffect(() => {
    currentBranch.current = branchName;
  }, [branchName]);
  // A failed client `afterSave` retries that step alone; any other failure
  // goes through the Save gate again. A step left on another branch has
  // nothing to retry here, so its toast goes.
  const retry = useEffectEvent((cause: unknown, shownOn: ToastScope) => {
    if (!(cause instanceof AfterSaveHookError)) return run();
    const live = useFormStore.getState();
    if (
      dialog ||
      live.savePending[formId] === true ||
      live.saves[formId]?.phase === 'saving' ||
      live.saveAll.running ||
      newBranchElsewhere
    ) {
      return;
    }
    const step = retryAfterSave(formId, shownOn);
    if (!step) {
      toast.dismiss(failedToastId);
      unofferKeptAfterSave(formId);
      return;
    }
    const release = holdPending();
    step
      .then(() => closeFailureToast())
      .catch(showFailure)
      .finally(release);
  });
  useEffect(() => {
    const live = (cause: unknown, shownOn: ToastScope) => retry(cause, shownOn);
    liveRetries.set(failedToastId, live);
    return () => {
      if (liveRetries.get(failedToastId) === live) {
        liveRetries.delete(failedToastId);
      }
    };
  }, [failedToastId]);

  const openDialog = (
    reason: DialogState['reason'],
    branch: string,
    refused?: string
  ) => {
    const defaultName =
      refused !== undefined
        ? refused
        : reason === 'deleted'
          ? freeName(
              branch,
              listed.filter((entry) => entry !== branch),
              { suffixed: true }
            )
          : freeName(branchNameFromPath(scope?.path ?? ''), listed);
    setName(defaultName);
    setRevealed(false);
    setDialog({ reason, branch, defaultName });
    setShownDialog({ reason, branch, defaultName });
  };

  const savePhase = useFormStore((state) => state.saves[formId]);
  const newerToast = useRef<string | null>(null);
  useEffect(() => {
    if (newer && !dirty) useFormStore.getState().clearNewer(formId);
  }, [newer, dirty, formId]);
  const showNewer = newer && dirty;
  useEffect(() => {
    if (!showNewer || heldByCard) return;
    newerToast.current = toast({
      id: `saved-newer:${formId}#${++newerShows}`,
      tone: 'neutral',
      title: 'Saved. Changes made while saving aren’t in it.',
      text: 'Save again to include them.',
      actionsInline: !narrow,
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: 'Save again',
        onClick: () => {
          leaveToaster();
          saveAgain();
        },
      },
      onEnd: () => useFormStore.getState().clearNewer(formId),
    }).toString();
    return () => {
      if (newerToast.current !== null) toast.dismiss(newerToast.current);
      newerToast.current = null;
    };
  }, [showNewer, heldByCard, formId, narrow]);
  // Discard and a branch switch clear the failure, and the toast that named it goes too.
  useEffect(() => {
    if (!isBranchGone(savePhase) && goneToasts.delete(failedToastId)) {
      closeFailureToast();
    }
  }, [savePhase, failedToastId]);

  // Closing the failure toast marks every kept step of this document as not
  // shown, so a branch round trip shows it again.
  const closeFailureToast = () => {
    toast.dismiss(failedToastId);
    unofferKeptAfterSave(formId);
  };

  // The editor closed the toast: Sonner marks it closing a moment later.
  const closedByEditor = () => closedAt.set(failedToastId, Date.now());

  // Sets the pending flag for one operation. Its release clears the flag only
  // while the user and branch it started under still hold, so a stale
  // operation never clears a newer operation's flag.
  const holdPending = (ticket: ScopeTicket = takeScopeTicket()) => {
    setPending(true);
    return () => {
      if (!isStaleTicket(ticket)) setPending(false);
    };
  };

  const showFailure = (
    cause: unknown,
    log = true,
    waited = 0,
    shownUnder: ScopeTicket = takeScopeTicket()
  ) => {
    if (cause instanceof StaleSaveError || isStaleTicket(shownUnder)) return;
    // The raw reason is for the console. The editor reads fixed words.
    if (log) console.error('[tinacms] Save failed:', cause);
    if (cause instanceof AfterSaveHookError) {
      if (retryableHookFailure(cause)) {
        // The step is gone once a Retry, Discard or full save ended it.
        if (!hasKeptAfterSave(formId)) return;
      }
      // Sonner drops a toast shown while an earlier one under its id still closes.
      if (toastsClosing(failedToastId) && waited < TOAST_HOLD_MAX_MS) {
        setTimeout(
          () =>
            showFailure(cause, false, waited + TOAST_HOLD_STEP_MS, shownUnder),
          TOAST_HOLD_STEP_MS
        );
        return;
      }
      if (retryableHookFailure(cause)) markKeptAfterSaveOffered(formId);
    }
    // A Retry runs only the step kept for the branch and user this toast is shown to.
    const shownOn = currentToastScope();
    if (isBranchGoneError(cause)) goneToasts.add(failedToastId);
    else goneToasts.delete(failedToastId);
    const { title, text, disk, action, retry } = saveFailureWords(
      cause,
      view?.defaultBranch
    );
    const warning = cause instanceof AfterSaveHookWarning;
    toast({
      id: failedToastId,
      tone: 'error',
      title,
      text,
      dismissible: !disk,
      actionsInline: !narrow && !disk,
      action:
        warning || action === undefined
          ? undefined
          : {
              label: action,
              onClick: () => {
                leaveToaster();
                if (!retry) {
                  closeFailureToast();
                  return;
                }
                const live = liveRetries.get(failedToastId);
                if (
                  goneToasts.has(failedToastId) &&
                  !isBranchGone(useFormStore.getState().saves[formId])
                ) {
                  closeFailureToast();
                } else if (live) live(cause, shownOn);
                else closeFailureToast();
              },
            },
      secondaryAction: disk
        ? {
            label: 'Dismiss',
            onClick: () => {
              closedByEditor();
              closeFailureToast();
            },
          }
        : undefined,
      onEnd: closedByEditor,
    });
    dismissIfUnowned(failedToastId);
  };

  // An afterSave failure that landed while this document was not open, or
  // before a branch round trip, left no toast. Opening the document shows it
  // once, with its Retry; the editor closing it keeps it closed. Sonner drops a
  // toast shown again while the old one still closes, so a document reopened in
  // that window waits for it to go. The check runs again when the wait ends:
  // a Retry, Discard or full Save in between ends the step.
  const seenBranch = useRef(branchName);
  useEffect(() => {
    // Switching branches closes the failure toast of the branch left; a step
    // kept for the branch switched to shows its toast below.
    if (seenBranch.current === branchName) return;
    seenBranch.current = branchName;
    closeFailureToast();
  }, [branchName]);

  useEffect(() => {
    const due = () => {
      const live = useFormStore.getState();
      return (
        !cardShows(formId, branchName) &&
        hasKeptAfterSave(formId) &&
        !keptAfterSaveOffered(formId) &&
        live.savePending[formId] !== true &&
        live.saves[formId]?.phase !== 'saving'
      );
    };
    if (!due()) return;
    const wait = Math.max(
      0,
      (ownerLeftAt.get(failedToastId) ?? 0) + TOAST_CLOSED_BY_MS - Date.now()
    );
    const show = () => {
      if (due()) showFailure(new AfterSaveHookError(undefined), false);
    };
    if (wait === 0) {
      show();
      return;
    }
    const timer = setTimeout(show, wait);
    return () => clearTimeout(timer);
  }, [formId, branchName, heldByCard]);

  // Query the provider again. The cached branch list can be out of date.
  const readBranchNames = (): Promise<string[] | undefined> =>
    content?.branches?.list().then(
      (list) => list.map((entry) => entry.name),
      () => undefined
    ) ?? Promise.resolve(undefined);

  const branchIsBack = () =>
    readBranchNames().then(
      (names) =>
        branchName !== undefined && names?.includes(branchName) === true
    );

  // Someone else saved first: the form takes their version, and the editor's
  // edits wait for Resume. Save stays busy until this ends.
  const settleConflict = async (
    cause: unknown,
    ticket: ScopeTicket
  ): Promise<boolean> => {
    if (!isConflictError(cause) || !scope) return false;
    const taken = await takeSavedVersion({ ...scope, ticket });
    if (taken === true) closeFailureToast();
    return taken !== false;
  };

  const isBlockingFailure = (cause: unknown): boolean => {
    if (cause instanceof FormValidationError) return true;
    return isServerFieldRefusal(cause);
  };

  const saveHere = () => {
    const ticket = takeScopeTicket();
    const release = holdPending(ticket);
    if (isProtected && branchName !== undefined) {
      const previous = useFormStore.getState().saves[formId];
      check()
        .then((valid) => {
          if (isStaleTicket(ticket)) return;
          if (valid) {
            closeFailureToast();
            openDialog('protected', branchName);
          } else if (summary.block()) {
            useFormStore.getState().restoreSavePhase(formId, previous);
            closeFailureToast();
          } else showFailure(new FormValidationError());
        })
        .finally(release);
      return;
    }
    save()
      .then(() => closeFailureToast())
      .catch(async (cause) => {
        if (cause instanceof StaleSaveError) return;
        if (isBlockingFailure(cause) && summary.block()) {
          closeFailureToast();
          return;
        }
        if (await settleConflict(cause, ticket)) return;
        showFailure(cause, true, 0, ticket);
        if (isBranchGoneError(cause)) {
          openDialog('deleted', branchName ?? '');
        }
      })
      .finally(release);
  };

  const startOnNewBranch = (
    request: NewBranchRequest,
    route: DialogState['reason']
  ) => {
    if (!runtime || !scope || !view?.saveToNewBranch) return;
    if (!canStartBranchSave()) return;
    setClosingError(undefined);
    setDialog(null);
    goneToasts.delete(failedToastId);
    closeFailureToast();
    holdFocusForSave(formId);
    setKeepFocusable(true);
    void startBranchSave(
      runtime,
      {
        ...request,
        route,
        formId,
        path: scope.path,
        collection: scope.collection.name,
        document: documentTitle(values, scope.path),
      },
      takeSavedVersion
    );
  };

  // Resolves false when the press starts nothing.
  const run = useEffectEvent((): boolean => {
    const live = useFormStore.getState();
    const running =
      live.savePending[formId] === true ||
      live.saves[formId]?.phase === 'saving';
    if (
      dialog ||
      running ||
      newBranchElsewhere ||
      live.saveAll.running ||
      useBranchSaveStore.getState().record?.state === 'running'
    ) {
      return false;
    }
    if (isBranchGone(useFormStore.getState().saves[formId])) {
      const ticket = takeScopeTicket();
      const release = holdPending(ticket);
      const failure = useFormStore.getState().saves[formId];
      const startedOn = branchName;
      branchIsBack().then((back) => {
        const stale =
          isStaleTicket(ticket) ||
          useFormStore.getState().saves[formId] !== failure ||
          currentBranch.current !== startedOn;
        if (stale) {
          release();
        } else if (back) {
          useFormStore.getState().clearSavePhase(formId);
          saveHere();
        } else {
          release();
          openDialog('deleted', branchName ?? '');
        }
      });
      return true;
    }
    saveHere();
    return true;
  });

  // A disabled button drops focus, and Save turns disabled once the form is clean.
  const [keepFocusable, setKeepFocusable] = useState(() => {
    const hold = focusHolds.get(formId);
    return hold !== undefined && !hold.moved;
  });
  useEffect(() => {
    const watchers = holdEndWatchers.get(formId) ?? new Set<() => void>();
    // A Save that holds focus keeps it until blur.
    const watcher = () => {
      if (document.activeElement !== saveButton.current) {
        setKeepFocusable(false);
      }
    };
    watchers.add(watcher);
    holdEndWatchers.set(formId, watchers);
    return () => {
      watchers.delete(watcher);
    };
  }, [formId]);
  // Sonner puts focus back once it leaves the toasts, so Save takes it a turn later.
  const saveAgain = useEffectEvent((): boolean => {
    // The press on the toast is what the hold waits for, so it is not moving on.
    const held = focusHolds.get(formId);
    if (held) held.moved = false;
    const refocus = () => {
      setKeepFocusable(true);
      saveButton.current?.focus();
      setTimeout(() => saveButton.current?.focus());
    };
    const started =
      formStatus(useFormStore.getState().forms[formId]) === 'dirty' && run();
    if (!started) {
      if (held) refocus();
      return false;
    }
    if (!isProtected) holdFocusForSave(formId);
    refocus();
    return true;
  });
  useEffect(() => {
    const hold = focusHolds.get(formId);
    if (inFlight || !hold || hold.moved) return;
    saveButton.current?.focus();
  }, [inFlight, formId]);

  const { blocked } = summary;
  const enabled =
    busy || (!saveAllRunning && !newBranchElsewhere && (blocked || dirty));
  const press = useEffectEvent(() => {
    if (!enabled) return;
    if (blocked && !inFlight) summary.resolve();
    else run();
  });
  const takeRequests = useEffectEvent(() => {
    const reopen = takeReopen(formId);
    if (reopen) {
      setReread(reopen.names);
      openDialog(reopen.route, reopen.branch, reopen.name);
    }
    if (takeSaveAgain(formId)) saveAgain();
  });
  const requests = useBranchSaveStore(
    (state) => state.reopen?.formId === formId || state.saveAgain === formId
  );
  useEffect(() => {
    if (requests) takeRequests();
  }, [requests]);
  useEffect(() => {
    const gate = { press: () => press(), again: () => saveAgain() };
    saveGates.delete(formId);
    saveGates.set(formId, gate);
    return () => {
      if (saveGates.get(formId) === gate) saveGates.delete(formId);
    };
  }, [formId]);

  const confirm = (typed: string) => {
    if (!dialog) return;
    const chosen = typed.trim();
    setRevealed(true);
    if (!view?.saveToNewBranch || branchNameError(chosen, taken, true)) return;
    if (dialog.reason === 'protected') {
      startOnNewBranch({ name: chosen, from: dialog.branch }, 'protected');
      return;
    }
    startOnNewBranch({ name: chosen, from: undefined }, 'deleted');
  };

  return (
    <>
      <Button
        ref={saveButton}
        variant='primary'
        type='button'
        size={phone ? undefined : 'sm'}
        className={`phone:min-w-0 phone:flex-1 phone:truncate shrink-0${phone ? '' : ' px-3.75 text-base'}${busy ? '' : ` ${HELD_DISABLED}`}`}
        disabled={!enabled}
        focusableWhenDisabled={keepFocusable}
        onBlur={() => {
          // A remount removes the focused Save mid-commit, which blurs it.
          if (keepFocusable) queueMicrotask(() => setKeepFocusable(false));
        }}
        busy={busy}
        data-resolve=''
        aria-keyshortcuts='Meta+S Control+S'
        icon={blocked && !inFlight ? 'error' : undefined}
        aria-expanded={blocked && !inFlight ? summary.paneOpen : undefined}
        aria-controls={blocked && !inFlight ? 'error-pane' : undefined}
        onClick={blocked && !inFlight ? summary.resolve : run}
      >
        {inFlight
          ? SAVING_LABEL
          : blocked
            ? phone
              ? shortResolveLabel(summary.count)
              : tinaResolveLabel(summary.count)
            : isProtected
              ? phone
                ? SHORT_BRANCH_LABEL
                : NEW_BRANCH_LABEL
              : DEFAULT_LABEL}
      </Button>
      <SaveToBranchDialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (open) return;
          setClosingError(nameError);
          setDialog(null);
        }}
        reason={shownDialog?.reason}
        branch={shownDialog?.branch ?? ''}
        document={documentTitle(values, scope?.path ?? '')}
        name={name}
        onNameChange={(next) => {
          setName(next);
          setRevealed(true);
        }}
        error={dialog ? nameError : closingError}
        canSave={view?.saveToNewBranch !== undefined && !anySaveRunning}
        onSave={confirm}
        returnFocusTo={saveButton}
      />
    </>
  );
}

const VIEW_OPTIONS = [
  { value: 'form', label: 'Form' },
  { value: 'preview', label: 'Preview' },
] as const;

// The Unsaved tag, the Document actions menu and Save, fixed at the foot of the form. In one view
// the View switch comes first and, on a phone, replaces the Unsaved tag.
function FormBar() {
  const formId = useFormId();
  const dirty = useIsFormDirty(formId);
  const discard = useDiscardEdits();
  const values = useFormValues(formId);
  const scope = use(FormScopeContext);
  const isNewDocument = useHasNewDocument(formId);
  const discardLocked = useFormStore((state) => discardLockOf(state, formId));
  const [confirming, setConfirming] = useState(false);
  // Read when the confirm opens, so typing in the title does not change it.
  const [documentName, setDocumentName] = useState('');
  const menuButton = useRef<HTMLButtonElement>(null);
  const oneView = use(OneViewContext);
  const tier = useTier();
  return (
    <div
      data-slot='form-bar'
      className='relative order-last flex h-14 flex-none items-center gap-2 border-t border-border bg-card px-3'
    >
      <ErrorSuccessBubble />
      {oneView.active ? (
        <Segmented
          aria-label='View'
          size='sm'
          value={oneView.view}
          onValueChange={(next) => {
            if (document.activeElement instanceof HTMLElement) {
              document.activeElement.blur();
            }
            oneView.setView(next);
          }}
          options={VIEW_OPTIONS}
        />
      ) : null}
      <div
        className={
          oneView.active && tier === 'phone' ? 'hidden' : 'min-w-0 flex-1'
        }
      >
        <DocumentStatus />
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              ref={menuButton}
              variant='icon'
              size='sm'
              icon='more'
              aria-label='Document actions'
            />
          }
        />
        <DropdownMenuContent
          side='top'
          align='end'
          aria-label='Document actions'
        >
          <DropdownMenuItem
            variant='destructive'
            disabled={!dirty || discardLocked}
            hint={discardLocked ? 'Saving' : undefined}
            onClick={() => {
              setDocumentName(documentTitle(values, scope?.path ?? ''));
              setConfirming(true);
            }}
          >
            Discard unsaved edits
          </DropdownMenuItem>
          <DropdownMenuNote>More document actions come later.</DropdownMenuNote>
        </DropdownMenuContent>
      </DropdownMenu>
      <SaveButton />
      <DiscardConfirm
        open={confirming}
        onOpenChange={setConfirming}
        onConfirm={() => {
          if (discardLockOf(useFormStore.getState(), formId)) return;
          dismissSaveFailedToast(formId);
          closeDiscardedBranchSave(formId);
          discard();
        }}
        returnFocusTo={menuButton}
        isNewDocument={isNewDocument}
        title={`Discard unsaved edits to “${documentName}”?`}
      />
    </div>
  );
}

const REFUSED_TITLE = 'Couldn’t save your changes';

const RESUME_TEXT = {
  kept: 'Kept in this browser since your last visit.',
  changed: 'The document changed since. Resume puts your edits on top.',
  conflict:
    'Someone else saved this document first. Your edits are safe. Select Resume to apply them to the latest version.',
} as const;

// The prompt stays up after a copy, so the editor can still Discard.
const copyEdits = async (values: UnfitEdits['values']) => {
  const copied = await copyText(
    JSON.stringify(
      values,
      // The marker of an absent object is form state, also inside a list item.
      (key, value) => (key === ABSENT_OBJECT_KEY ? undefined : value),
      2
    )
  );
  toast(
    copied
      ? { title: 'Edits copied' }
      : { tone: 'error', title: 'Couldn’t copy your edits' }
  );
};

const documentTitle = (values: TinaDocument | undefined, path: string) => {
  const named = values?.title;
  if (typeof named === 'string' && named.trim() !== '') return named;
  return path.split('/').at(-1) ?? path;
};

// After Resume of edits set aside by a conflict: they sit on top of the saved version,
// unsaved. It closes when the form's next save starts, however that save was asked for.
const showResumed = (formId: FormId, narrow: boolean) => {
  // Sonner drops a toast that reuses the id of one it is still removing.
  const id = `resumed:${formId}:${readFormStore().refusals[formId] ?? 0}`;
  const stop = useFormStore.subscribe((state, previous) => {
    if (state.saves[formId]?.phase !== 'saving') return;
    if (previous.saves[formId]?.phase === 'saving') return;
    stop();
    const focused = document.activeElement?.closest('[data-sonner-toast]');
    if (focused?.querySelector('[data-resumed]')) leaveToaster();
    toast.dismiss(id);
  });
  toast({
    ...{ 'data-resumed': true },
    id,
    onDismiss: stop,
    tone: 'neutral',
    title: 'Your changes are back on top of the saved version.',
    text: 'Save again to add them.',
    actionsInline: !narrow,
    action: {
      label: 'Save again',
      onClick: () => {
        leaveToaster();
        saveGates.get(formId)?.again();
      },
    },
  });
};

// The prompt is a bottom-right toast, so the form stays editable behind it. One
// toast per document: its id holds the path, and leaving the document removes it
// until reload or until a new copy joins the waiting list (ADR-026 §2).
function ResumeDraftToast({ scope }: { scope: FormScope }) {
  const stale = useStaleDraft();
  const values = useFormValues(scope.formId);
  const narrow = useTier() !== 'desktop';
  const [confirming, setConfirming] = useState(false);
  const discardButton = useRef<HTMLElement | null>(null);
  // The copies on screen when the confirm opened. Only these go on Confirm.
  const shown = useRef<readonly StoredDraft[]>([]);
  const cause = stale?.cause;
  const fields = stale?.leftoverFields.join(', ');
  const fieldCount = stale?.leftoverFields.length ?? 0;
  const template = stale?.unfit?.template;
  const unfitFields = stale?.unfit?.fields.join(', ');
  const refused = stale?.refused === true;
  // `stale` is a new object whenever the form changes. The toast must not show
  // again for that, so the effect keys on what the toast says, and the buttons
  // read the latest actions. While the confirm is open the buttons do nothing.
  const resume = useEffectEvent(() => {
    if (confirming) return;
    // Sonner returns focus to its toast; the new form column must find focus on `body`.
    leaveToaster();
    stale?.resume();
    const store = readFormStore();
    const unsaved = formStatus(store.forms[scope.formId]) === 'dirty';
    // A prompt that follows needs an answer first, and two would stack. A save
    // already running reports its own result.
    const prompted = offeredCopies(store, scope.formId) !== undefined;
    const saving = store.saves[scope.formId]?.phase === 'saving';
    if (refused && unsaved && !prompted && !saving) {
      showResumed(scope.formId, narrow);
    }
  });
  // Save results asked for this Resume, also while the prompt is down.
  const requested = useFormStore(
    (state) => state.resumeRequest === scope.formId
  );
  const resumeRequested = useEffectEvent(() => {
    const store = readFormStore();
    if (store.resumeRequest !== scope.formId) return;
    if (stale && stale.cause !== 'template') {
      store.raisePrompt(scope.formId);
      // A request still set would offer every copy to the check after Resume.
      store.requestResume(undefined);
      resume();
      return;
    }
    store.requestResume(undefined);
  });
  useEffect(() => {
    if (!requested) return;
    // After the effects that open the form on the document have run.
    const timer = setTimeout(resumeRequested);
    return () => clearTimeout(timer);
  }, [requested]);
  // The picker closes with the discard. The toast's Discard button goes away with the copies,
  // so focus returns to the picker's opener, else to the form's scroll region.
  const confirmDiscard = () => {
    const picker = scope.view.getState().picker;
    stale?.discard(shown.current);
    if (!picker) return;
    scope.view.getState().closePicker();
    const region = Array.from(
      document.querySelectorAll<HTMLElement>('[data-form-id]')
    ).find((node) => node.getAttribute('data-form-id') === scope.formId);
    discardButton.current = picker.opener?.isConnected
      ? picker.opener
      : (region ?? null);
  };
  const askToDiscard = useEffectEvent(() => {
    if (confirming) return;
    discardButton.current = document.activeElement as HTMLElement | null;
    shown.current = stale?.copies ?? [];
    setConfirming(true);
  });
  const copy = useEffectEvent(() => {
    if (confirming || !stale?.unfit) return;
    void copyEdits(stale.unfit.values);
  });
  // Sonner drops a toast that reuses the id of one it is still removing. So a
  // prompt that closed takes a new id after a refused save. A prompt that is
  // up keeps its id and changes in place, so two never show together.
  const refusals = useFormStore((state) => state.refusals[scope.formId]);
  const nextId = refusals
    ? `resume-draft:${scope.path}:${refusals}`
    : `resume-draft:${scope.path}`;
  const toastId = (cause && promptsUp.get(scope.path)) || nextId;
  const raisedId = useRef(toastId);
  useEffect(() => {
    if (raisedId.current !== toastId) {
      toast.dismiss(raisedId.current);
      forgetPrompt(raisedId.current);
    }
    raisedId.current = toastId;
    if (!cause) {
      toast.dismiss(toastId);
      forgetPrompt(toastId);
      return;
    }
    if (requested) return;
    const discard = {
      label: 'Discard',
      destructive: true,
      onClick: askToDiscard,
    };
    promptsUp.set(scope.path, toastId);
    const shared = {
      id: toastId,
      actionsInline: !narrow,
      dismissible: false,
      duration: Number.POSITIVE_INFINITY,
      secondaryAction: discard,
    };
    if (cause === 'template') {
      toast({
        ...shared,
        tone: refused ? 'error' : 'warning',
        title: refused ? REFUSED_TITLE : 'Some edits don’t fit this template',
        text: `This document now uses the ${template} template. Kept in this browser: ${unfitFields}.`,
        action: { label: 'Copy edits', onClick: copy },
      });
      return;
    }
    toast({
      ...shared,
      tone: refused ? 'error' : 'warning',
      title: refused ? REFUSED_TITLE : 'Resume your unsaved edits?',
      text:
        cause === 'leftover'
          ? leftoverText(fields ?? '', fieldCount)
          : RESUME_TEXT[refused ? 'conflict' : cause],
      action: { label: 'Resume', onClick: resume },
    });
  }, [
    cause,
    fields,
    fieldCount,
    template,
    unfitFields,
    refused,
    toastId,
    narrow,
    requested,
  ]);
  // A change of wording replaces the toast in place; only an empty list or a
  // different document takes it away.
  useToastOwner(toastId, cause !== undefined);
  return (
    <DiscardConfirm
      open={confirming}
      onOpenChange={setConfirming}
      onConfirm={confirmDiscard}
      returnFocusTo={discardButton}
      title={`Discard earlier unsaved edits to “${documentTitle(values, scope.path)}”?`}
      description='Discarded edits can’t be brought back. What you typed since stays.'
    />
  );
}

// Edits that cannot be written to storage are not kept. The warning stays until
// dismissed and shows once per document in a session.
const warnedStorage = new Set<string>();
function StorageWarning({ scope }: { scope: FormScope }) {
  const failures = useFormStore((state) => state.failures[scope.formId]);
  const swapFailures = useFormStore(
    (state) => state.swapFailures[scope.formId]
  );
  const lastSwap = useRef(swapFailures);
  useEffect(() => {
    // A swap that did nothing warns every time, so Resume never looks dead.
    const swapped = swapFailures !== lastSwap.current;
    lastSwap.current = swapFailures;
    if (!failures) return;
    if (warnedStorage.has(scope.path) && !swapped) return;
    warnedStorage.add(scope.path);
    toast({
      id: `storage-warning:${scope.path}`,
      tone: 'warning',
      title: 'Edits can’t be stored in this browser',
      text: 'The browser’s storage is full or blocked. Free space, then reload.',
      dismissible: true,
      duration: Number.POSITIVE_INFINITY,
    });
  }, [failures, swapFailures, scope.path]);
  return null;
}

function ActiveFieldLevels({ scope }: { scope: FormScope }) {
  const registry = useFieldRegistry();
  const { getValues } = useFormContext();
  const active = useFormStore((state) => state.active);
  const showLevelsFor = useEffectEvent((address: string) => {
    const { view, collection } = scope;
    const { openLevels } = view.getState();
    const levels = levelsFor(
      address,
      collection.fields,
      (path) => getValues(path),
      (step) => levelDrillsIn(registry.get(step.node.type), step),
      registry
    );
    const top = openLevels.at(-1)?.address;
    const sameLevels =
      levels.length === openLevels.length &&
      levels.every(
        (level, index) => level.address === openLevels[index]?.address
      );
    if (sameLevels) return;
    const opensItself = levels.at(-1)?.address === address;
    if (!opensItself && (top === address || top?.startsWith(`${address}.`))) {
      return;
    }
    view.getState().showLevels(levels);
  });
  useEffect(() => {
    if (active && active.formId === scope.formId) showLevelsFor(active.address);
  }, [active, scope.formId]);
  return null;
}

function OpenLevelFrame({ children }: { children: ReactNode }) {
  return <FormLevel pinHeaders>{children}</FormLevel>;
}

/**
 * The levels the form is drilled into, as trail steps for the head. `parents`
 * are the levels above the open one, each returning to its level; `heading` is
 * the open level; `closeAll` returns to the document.
 */
export function useLevelTrail(scope: FormScope): {
  heading: string | null;
  parents: BreadcrumbStep[];
  documentInvalid: boolean;
  closeAll: () => void;
} {
  const errors = useFormErrors(scope.formId);
  const registry = useFieldRegistry();
  const values = useFormStore((state) => state.forms[scope.formId]?.values);
  const view = useStore(scope.view);
  const { closeLevelsAbove } = scope.view.getState();
  const current = view.openLevels.at(-1);
  const errorAddresses = Object.keys(errors);
  const documentInvalid = holdsRevealedError(view, errorAddresses);
  if (!current) {
    return {
      heading: null,
      parents: [],
      documentInvalid,
      closeAll: () => closeLevelsAbove(0),
    };
  }
  const along = fieldsAlong(
    current.address,
    scope.collection.fields,
    (address) => (values ? get(values, address) : undefined),
    registry
  );
  const parents = along.slice(0, -1).map((step) => {
    const keep = view.openLevels.filter(
      (level) =>
        level.address === step.address ||
        step.address.startsWith(`${level.address}.`)
    ).length;
    return {
      label: step.label,
      onClick: () => closeLevelsAbove(keep),
      invalid: holdsRevealedError(view, errorAddresses, step.address),
    };
  });
  return {
    heading: along.at(-1)?.label ?? current.address,
    parents,
    documentInvalid,
    closeAll: () => closeLevelsAbove(0),
  };
}

function FormFields({ scope }: { scope: FormScope }) {
  const current = useStore(scope.view, (state) => state.openLevels.at(-1));
  const { getValues } = useFormContext();
  const registry = useFieldRegistry();
  if (!current) {
    return (
      <FormLevel pinHeaders>
        {scope.collection.fields.map((node) => (
          <Field key={node.name} address={node.name} />
        ))}
      </FormLevel>
    );
  }
  return (
    <OpenLevelFrame>
      <FieldLockContext
        value={lockAbove(
          current.address,
          scope.collection.fields,
          getValues,
          registry
        )}
      >
        {/* A level reusing the last level's controllers would register its
            address with that level's value (react-hook-form). A save that
            rewrote the values remounts it, as the same address can hold other values. */}
        <FieldNode
          key={`${current.address}~${scope.fieldReseeds}`}
          address={current.address}
          node={current.node}
        />
      </FieldLockContext>
    </OpenLevelFrame>
  );
}

/**
 * The form's scroll area. It remembers its scroll position and puts it back when it shows again
 * after it was hidden, so the result does not rely on the browser keeping the scroll of a
 * `display: none` element.
 */
function FormScroller({
  formId,
  hidden,
  children,
}: {
  formId: FormId;
  hidden: boolean;
  children: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const remembered = useRef(0);
  const branchCard = useBranchSaveStore((state) => state.record !== null);
  const cardTop = useCardTop();
  // The template prompt covers the last field on a narrow screen.
  const unfit = useStaleDraft()?.cause === 'template';
  const narrow = useTier() !== 'desktop';
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    let visible = element.clientHeight > 0;
    const onScroll = () => {
      if (element.clientHeight > 0) remembered.current = element.scrollTop;
    };
    const observer = new ResizeObserver(() => {
      const shown = element.clientHeight > 0;
      if (shown && !visible) element.scrollTop = remembered.current;
      visible = shown;
    });
    element.addEventListener('scroll', onScroll);
    observer.observe(element);
    return () => {
      element.removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }, []);
  return (
    <div
      ref={scroller}
      data-form-part='fields'
      tabIndex={-1}
      hidden={hidden}
      className={cn(
        'min-h-0 flex-1 overflow-y-auto outline-none',
        unfit && narrow && 'pb-72',
        hidden && 'hidden'
      )}
      style={
        branchCard && cardTop !== null ? { paddingBottom: cardTop } : undefined
      }
      {...formRootProps(formId)}
    >
      {children}
    </div>
  );
}

function DocumentNoticeView({ notice }: { notice: DocumentNotice }) {
  const [confirming, setConfirming] = useState(false);
  const discardButton = useRef<HTMLButtonElement>(null);
  const { collection } = notice;
  const label = collection.label ?? collection.name;
  const discard = 'discard' in notice ? notice.discard : undefined;
  return (
    <div role='alert' className='m-4 flex flex-col items-start gap-3 text-sm'>
      {notice.kind === 'unsupported' ? (
        <p className='m-0'>
          Documents that use a template can’t be edited here yet.
        </p>
      ) : null}
      {notice.kind === 'unknown-template' ? (
        <p className='m-0'>
          {notice.template === undefined ? (
            <>This document does not name a template of {label}.</>
          ) : (
            <>
              This document names the template <code>{notice.template}</code>,
              which {label} does not have.
            </>
          )}{' '}
          Set <code>_template</code> to one of:{' '}
          {(collection.templates ?? []).map((template, index) => (
            <Fragment key={template.name}>
              {index > 0 ? ', ' : null}
              <code>{template.name}</code>
              {template.label ? ` (${template.label})` : null}
            </Fragment>
          ))}
          .
        </p>
      ) : null}
      {notice.kind === 'vanished-template' ? (
        notice.template === '' ? (
          <p className='m-0'>
            This unsaved document names no template of {label}.
          </p>
        ) : (
          <p className='m-0'>
            This unsaved document uses the template{' '}
            <code>{notice.template}</code>, which {label} no longer has.
          </p>
        )
      ) : null}
      {discard ? (
        <>
          <Button
            ref={discardButton}
            variant='destructive'
            onClick={() => setConfirming(true)}
          >
            Discard
          </Button>
          <DiscardConfirm
            open={confirming}
            onOpenChange={setConfirming}
            onConfirm={discard}
            returnFocusTo={discardButton}
            isNewDocument
            title='Discard this unsaved document?'
          />
        </>
      ) : null}
    </div>
  );
}

export function DocumentForm({ tool }: { tool?: DocumentTool | null }) {
  const scope = use(FormScopeContext);
  const notice = useDocumentNotice();
  const view = scope?.view;
  const formId = scope?.formId;
  useLayoutEffect(() => {
    if (!view?.getState().takeFocusHandoff()) return;
    const focused = document.activeElement;
    if (focused && focused !== document.body) return;
    Array.from(document.querySelectorAll<HTMLElement>('[data-form-id]'))
      .find((node) => node.getAttribute('data-form-id') === formId)
      ?.focus();
  }, [view, formId]);
  if (!scope) return notice ? <DocumentNoticeView notice={notice} /> : null;

  return (
    <>
      <ResumeDraftToast scope={scope} />
      <StorageWarning scope={scope} />
      <ActiveFieldLevels scope={scope} />
      <FormScroller formId={scope.formId} hidden={tool != null}>
        <FormFields scope={scope} />
      </FormScroller>
      {tool ? (
        <div
          data-form-part='tool'
          className='min-h-0 flex-1 overflow-y-auto bg-card p-4'
        >
          <EmptyState variant='block' text={DOCUMENT_TOOLS[tool].text} />
        </div>
      ) : null}
      <FormBar />
    </>
  );
}
