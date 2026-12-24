import { Button } from '@tinacms/ui/components/button';
import { toast } from '@tinacms/ui/components/toast';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@tinacms/ui/components/popover';
import { cn } from '@tinacms/ui/lib/utils';
import { Save } from 'lucide-react';
import {
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ContentError } from '../core/content/contract';
import { toFieldAddress } from '../core/field/address';
import { fieldEqualityFor } from '../core/form/compare';
import { resolveFormHooks } from '../core/form/hooks';
import { documentShapeOf, TEMPLATE_KEY } from '../core/schema/children';
import type { CollectionSchema } from '../core/schema/types';
import { useBranchView } from '../editor/branch';
import { copyRulesFor } from '../editor/copy-rules';
import { TinaRuntimeContext } from '../editor/context';
import { useSaveDocument } from '../editor/content-queries';
import { readFormBindings } from '../editor/form-bindings';
import { isConflictError, useTakeSavedVersion } from '../editor/save-conflict';
import {
  AfterSaveHookError,
  FormValidationError,
  type SaveStage,
  StaleSaveError,
  isServerFieldRefusal,
  saveDocument,
} from '../editor/save-pipeline';
import { editsOf } from '../form/resume';
import {
  type FormId,
  type SaveAllResult,
  type ScopeTicket,
  formStatus,
  formEntries,
  isEdited,
  isStaleTicket,
  summarizeSaves,
  takeScopeTicket,
  toWaitingCopy,
  unresolvedConflictIds,
  useAnyFormDirty,
  useAnySaveRunning,
  useFormStore,
  useSaveAllFailureCount,
  useSaveAllState,
} from '../form/form-store';
import { formatAdminRoute } from './routing';
import { firstInvalidField } from './first-invalid-field';
import { useAdminRoute } from './use-admin-route';
import { revealForm } from './one-view';
import { saveFailureWords } from './save-failure';
import { dismissSaveFailedToast, leaveToaster } from './document-form';
import { statusWords } from './status-words';

const FOCUS_CLICK_MS = 400;

const TEMPLATE_ADDRESS = toFieldAddress(TEMPLATE_KEY);

const RUN_STOPPED = 'the run stopped';

const STOPPING_CODES: readonly string[] = [
  'branch-not-found',
  'unauthorized',
  'forbidden',
  'network',
];

// A new id each time: Sonner drops a new toast that reuses the id of one it is still removing.
let conflictToasts = 0;
let conflictToastId: string | undefined;

// `toast.dismiss` with no id closes every toast.
const dismissConflictToast = () => {
  if (conflictToastId) toast.dismiss(conflictToastId);
};

const showConflictToast = (count: number, viewResults: () => void) => {
  conflictToasts += 1;
  conflictToastId = `save-all-conflict:${conflictToasts}`;
  toast({
    id: conflictToastId,
    tone: 'error',
    title: `Save All: ${count} ${count === 1 ? 'document' : 'documents'} not saved`,
    text: 'Someone else saved first. Your edits are kept.',
    action: {
      label: 'View results',
      onClick: () => {
        // Sonner puts focus back when it leaves the toasts, so it leaves first.
        leaveToaster();
        viewResults();
      },
    },
  });
};

const documentName = (formId: FormId) => formId.split('/').at(-1) ?? formId;

const failureOf = (
  cause: unknown,
  stage: SaveStage,
  formId: FormId,
  collection: CollectionSchema
): { result: SaveAllResult; stop: boolean } => {
  if (cause instanceof AfterSaveHookError) {
    console.error('[tinacms] afterSave failed:', cause.cause);
    return { result: { status: 'saved-with-warning' }, stop: false };
  }
  if (cause instanceof FormValidationError || isServerFieldRefusal(cause)) {
    if (isServerFieldRefusal(cause)) readFormBindings(formId)?.blockOnErrors();
    return {
      result: {
        status: 'failed',
        words: firstInvalidField(formId, collection),
      },
      stop: false,
    };
  }
  console.error('[tinacms] Save failed:', cause);
  if (stage === 'beforeSave') {
    return {
      result: { status: 'failed', words: 'A beforeSave hook failed' },
      stop: false,
    };
  }
  if (cause instanceof ContentError) {
    const stop = STOPPING_CODES.includes(cause.code);
    const { title, text } = saveFailureWords(cause);
    const words =
      cause.code === 'invalid-template'
        ? cause.message
        : cause.code === 'not-found'
          ? // The toast's title without "Couldn't save.": the row says "Failed".
            `This document no longer exists. ${text}`
          : title;
    return { result: { status: 'failed', words }, stop };
  }
  return {
    result: { status: 'failed', words: saveFailureWords(cause).title },
    stop: false,
  };
};

function useSaveAllRun(viewResults: () => void): () => Promise<string> {
  const runtime = use(TinaRuntimeContext);
  const { save } = useSaveDocument();
  const takeSavedVersion = useTakeSavedVersion();
  // Pending while the conflict settles, so Discard waits as it does for Save.
  const settleConflict = async (
    formId: FormId,
    collection: CollectionSchema,
    ticket: ScopeTicket
  ): Promise<boolean | 'dropped'> => {
    useFormStore.getState().setSavePending(formId, true);
    try {
      return await takeSavedVersion({
        formId,
        path: formId,
        collection,
        ticket,
      });
    } finally {
      if (!isStaleTicket(ticket)) {
        useFormStore.getState().setSavePending(formId, false);
      }
    }
  };
  const branch = useBranchView();
  return async () => {
    if (!runtime) return '';
    const startStore = useFormStore.getState();
    const snapshot = formEntries(startStore.forms)
      .filter(([, form]) => formStatus(form) === 'dirty')
      .map(([formId]) => formId);
    const ticket = takeScopeTicket();
    dismissConflictToast();
    startStore.startSaveAll(snapshot.length);
    const record = (formId: FormId, result: SaveAllResult) => {
      if (!isStaleTicket(ticket)) {
        useFormStore.getState().recordSaveAllResult(formId, result);
      }
    };
    const context = () => useFormStore.getState();
    try {
      for (const [index, formId] of snapshot.entries()) {
        const state = context();
        if (isStaleTicket(ticket)) break;
        state.setSaveAllIndex(index + 1);
        const scope = state.forms[formId];
        if (formStatus(scope) !== 'dirty') continue;
        const isNew = isEdited(scope) && scope.isNew === true;
        const collection = runtime.schema.collections.find(
          ({ name }) => name === state.collections[formId]
        );
        if (!collection) {
          record(formId, {
            status: 'failed',
            words: saveFailureWords(undefined).title,
          });
          continue;
        }
        let stage: SaveStage = 'validate';
        let outcome: { result: SaveAllResult; stop: boolean };
        try {
          await saveDocument(
            {
              formId,
              path: formId,
              collection,
              hooks: resolveFormHooks(runtime.hooks, collection.hooks ?? []),
              registry: runtime.registry,
              validators: runtime.validators,
            },
            () => readFormBindings(formId),
            {
              write: (value, baseRef) =>
                save({
                  collection: collection.name,
                  path: formId,
                  value,
                  isNew,
                  baseRef,
                }),
              onStage: (next) => {
                stage = next;
              },
            }
          );
          record(formId, { status: 'saved' });
          dismissSaveFailedToast(formId);
          continue;
        } catch (cause) {
          if (cause instanceof StaleSaveError) break;
          const settled = isConflictError(cause)
            ? await settleConflict(formId, collection, ticket)
            : false;
          if (settled === 'dropped') continue;
          if (settled) {
            record(formId, {
              status: 'not-saved',
              words: saveFailureWords(cause).title,
              conflict: true,
              template: context().forms[formId]?.values[TEMPLATE_ADDRESS],
            });
            continue;
          }
          outcome = failureOf(cause, stage, formId, collection);
          if (outcome.result.status === 'saved-with-warning') {
            dismissSaveFailedToast(formId);
          }
        }
        record(formId, outcome.result);
        if (!outcome.stop) continue;
        const unresolved = unresolvedConflictIds(context());
        for (const rest of snapshot.slice(index + 1)) {
          if (
            formStatus(context().forms[rest]) === 'dirty' &&
            !unresolved.includes(rest)
          ) {
            record(rest, { status: 'not-saved', words: RUN_STOPPED });
          }
        }
        break;
      }
    } finally {
      // A run that a user change left ends without ending a newer user's run.
      if (!isStaleTicket(ticket)) useFormStore.getState().endSaveAll();
    }
    if (!isStaleTicket(ticket)) {
      const count = unresolvedConflictIds(useFormStore.getState()).length;
      if (count > 0) showConflictToast(count, viewResults);
    }
    return statusWords(summarizeSaves(useFormStore.getState()), branch?.mode);
  };
}

const STATUS_WORDS = {
  saved: 'Saved',
  'saved-with-warning': 'Saved with warning',
  failed: 'Failed',
  'not-saved': 'Not saved',
} as const;

/** How the row of an unresolved conflict can be answered. */
function useConflictAnswer(
  formId: FormId,
  result: SaveAllResult
): 'resume' | 'reload' | 'open' | undefined {
  const runtime = use(TinaRuntimeContext);
  return useFormStore((state) => {
    if (result.status !== 'not-saved') return undefined;
    if (!unresolvedConflictIds(state).includes(formId)) return undefined;
    const collection = runtime?.schema.collections.find(
      ({ name }) => name === state.collections[formId]
    );
    const shape = collection && documentShapeOf(collection, result.template);
    if (runtime && collection && shape) {
      const equal = fieldEqualityFor(shape.fields, {
        documentPath: formId,
        registry: runtime.registry,
      });
      const rules = copyRulesFor(
        collection,
        result.template,
        formId,
        runtime.registry
      );
      const fits = state.waiting[formId]?.some(
        (copy) => editsOf(toWaitingCopy(copy), equal, rules).fitting.length > 0
      );
      if (fits) return 'resume';
    }
    return state.promptDown[formId] ? 'reload' : 'open';
  });
}

const UNFIT_ROW_WORDS = {
  reload: 'Your edits are kept. Reload to copy or discard them.',
  open: 'Your edits are kept. Open the document to copy or discard them.',
} as const;

function SaveResultRow({
  formId,
  result,
  close,
}: {
  formId: FormId;
  result: SaveAllResult;
  close: () => void;
}) {
  const collection = useFormStore((state) => state.collections[formId]);
  const saving = useFormStore(
    (state) =>
      state.savePending[formId] === true ||
      state.saves[formId]?.phase === 'saving'
  );
  const answer = useConflictAnswer(formId, result);
  const { navigate } = useAdminRoute();
  const words =
    answer === 'reload' || answer === 'open'
      ? UNFIT_ROW_WORDS[answer]
      : result.status === 'failed' || result.status === 'not-saved'
        ? result.words
        : result.status === 'saved-with-warning'
          ? 'Saved, but an afterSave hook failed'
          : undefined;
  return (
    <li className='flex flex-col gap-0.5'>
      <span className='min-w-0 truncate font-medium' title={formId}>
        {documentName(formId)}
      </span>
      <span>
        <strong className='font-semibold'>{STATUS_WORDS[result.status]}</strong>
        {words ? `: ${words}` : null}
      </span>
      {result.status !== 'saved' && collection ? (
        <span className='flex items-center gap-3'>
          <a
            className='text-primary underline'
            onClick={() => {
              close();
              revealForm();
            }}
            href={formatAdminRoute({
              view: 'document',
              collection,
              path: formId,
            })}
            aria-label={`Open ${documentName(formId)}`}
          >
            Open
          </a>
          {answer === 'resume' ? (
            <Button
              variant='outline'
              size='sm'
              disabled={saving}
              aria-label={`Resume ${documentName(formId)}`}
              onClick={() => {
                close();
                revealForm();
                useFormStore.getState().requestResume(formId);
                navigate({ view: 'document', collection, path: formId });
              }}
            >
              Resume
            </Button>
          ) : null}
        </span>
      ) : null}
    </li>
  );
}

function SaveResults({
  open,
  setOpen,
  trigger,
  onGone,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  trigger: RefObject<HTMLButtonElement | null>;
  /** The last row went while the list, or its button, had the editor's attention. */
  onGone: () => void;
}) {
  const { results } = useSaveAllState();
  const entries = formEntries(results);
  const leave = useEffectEvent(() => {
    if (open || document.activeElement === trigger.current) onGone();
  });
  // A layout cleanup runs while the button is still in the page.
  useLayoutEffect(() => () => leave(), []);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        ref={trigger}
        render={
          <Button
            variant='icon'
            size='sm'
            icon='doc'
            aria-label='Save results'
          />
        }
      />
      <PopoverContent
        aria-label='Save results'
        align='end'
        // Opened from the toast, focus still returns here.
        finalFocus={trigger}
        className='w-80 max-w-[calc(100vw-1rem)]'
      >
        <ul className='m-0 flex list-none flex-col gap-2 p-0'>
          {entries.map(([formId, result]) => (
            <SaveResultRow
              key={formId}
              formId={formId}
              result={result}
              close={() => setOpen(false)}
            />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

// Focus goes to Save all, or to the main region when Save all is off.
const focusAfterResults = (saveAll: HTMLElement | null) => {
  const active = document.activeElement;
  if (active && active !== document.body && active.isConnected) return;
  if (saveAll && !saveAll.matches(':disabled, [aria-disabled="true"]')) {
    saveAll.focus();
    return;
  }
  const main = document.querySelector<HTMLElement>('[data-main-region]');
  main?.setAttribute('tabindex', '-1');
  main?.focus();
};

/** Why Save All is off, when the editor can act on it. Disabled with no words means a save runs or nothing is dirty. */
const useBlockedMessage = (): string | undefined => {
  const view = useBranchView();
  if (view?.mode !== 'branches') return undefined;
  if (view.listState === 'loading') return 'Checking the branch…';
  if (view.listState === 'failed') return 'Could not check the branch';
  const isProtected = view.branches.some(
    (entry) => entry.name === view.name && entry.protected
  );
  return isProtected
    ? 'Save each document to a new branch from its form'
    : undefined;
};

export function SaveAllControl() {
  const [resultsOpen, setResultsOpen] = useState(false);
  const resultsButton = useRef<HTMLButtonElement | null>(null);
  const saveAllButton = useRef<HTMLButtonElement | null>(null);
  const run = useSaveAllRun(() => setResultsOpen(true));
  const anyConflict = useFormStore(
    (state) => unresolvedConflictIds(state).length > 0
  );
  useEffect(() => {
    if (!anyConflict) dismissConflictToast();
  }, [anyConflict]);
  const running = useAnySaveRunning();
  const dirty = useAnyFormDirty();
  const message = useBlockedMessage();
  const { results } = useSaveAllState();
  const failed = useSaveAllFailureCount();
  const messageId = useId();
  const [announcement, setAnnouncement] = useState('');
  const [reasonOpen, setReasonOpen] = useState(false);
  const focusOpenedAt = useRef(0);
  const disabled = running || message !== undefined || !dirty;
  const label = failed > 0 ? `Save all, ${failed} failed` : 'Save all';
  const button: ReactNode = (
    <Button
      ref={saveAllButton}
      variant='primary'
      size='sm'
      icon={failed > 0 ? 'error' : Save}
      disabled={disabled}
      aria-label={label}
      className={cn(
        'phone:w-8 phone:px-0',
        message !== undefined && 'pointer-events-none'
      )}
      onClick={() => {
        setAnnouncement('');
        void run().then(setAnnouncement);
      }}
    >
      <span className='phone:hidden'>Save all</span>
      {failed > 0 ? (
        <span className='phone:hidden'>{failed} failed</span>
      ) : null}
    </Button>
  );
  return (
    <div className='flex items-center gap-1'>
      {message !== undefined && !running ? (
        <Popover
          open={reasonOpen}
          onOpenChange={(next, details) => {
            // A pointer focuses the control, then clicks it: the click must not undo the focus open.
            const isFocusClick =
              !next &&
              details.reason === 'trigger-press' &&
              Date.now() - focusOpenedAt.current < FOCUS_CLICK_MS;
            if (!isFocusClick) setReasonOpen(next);
          }}
        >
          <PopoverTrigger
            nativeButton={false}
            render={
              <span
                tabIndex={0}
                role='group'
                aria-label='Save all, unavailable'
                aria-describedby={messageId}
                className='rounded-sm outline-none focus-visible:shadow-focus-ring'
                onFocus={() => {
                  focusOpenedAt.current = Date.now();
                  setReasonOpen(true);
                }}
                onBlur={() => setReasonOpen(false)}
              />
            }
          >
            {button}
            <span id={messageId} className='sr-only'>
              {message}
            </span>
          </PopoverTrigger>
          <PopoverContent
            aria-label='Save all, unavailable'
            initialFocus={false}
            finalFocus={false}
            align='end'
            className='w-56 max-w-[calc(100vw-1rem)]'
          >
            {message}
          </PopoverContent>
        </Popover>
      ) : (
        button
      )}
      {Object.keys(results).length > 0 ? (
        <SaveResults
          open={resultsOpen}
          setOpen={setResultsOpen}
          trigger={resultsButton}
          onGone={() => {
            setResultsOpen(false);
            // After the popover's own focus return.
            setTimeout(() => focusAfterResults(saveAllButton.current));
          }}
        />
      ) : null}
      <span
        role='status'
        aria-live='polite'
        data-save-all-status
        className='sr-only'
      >
        {announcement}
      </span>
    </div>
  );
}
