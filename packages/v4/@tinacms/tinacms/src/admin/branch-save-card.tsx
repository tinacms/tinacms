import {
  SaveProgressCard,
  type SaveStep,
} from '@tinacms/ui/components/save-progress';
import { useTier } from '@tinacms/ui/hooks/use-tier';
import { use, useEffect, useState } from 'react';
import { useBranchView } from '../editor/branch';
import { useSaveDocument } from '../editor/content-queries';
import { TinaRuntimeContext } from '../editor/context';
import { useOptionalContentSlice } from '../editor/hooks';
import { useTakeSavedVersion } from '../editor/save-conflict';
import { formStatus, useFormStore } from '../form/form-store';
import {
  type BranchSave,
  type BranchSaveDeps,
  closeBranchSave,
  dismissBranchSave,
  retryBranchSave,
  saveAgainFromCard,
  setBranchSaveCollapsed,
  useBranchSaveStore,
} from './branch-save';
import { useAdminRoute } from './use-admin-route';
import { useFormBarUnder } from './use-form-bar-under';

// The corner card's width and its right inset.
const CARD_REACH_PX = 376;

const elapsedWords = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

const stepsOf = (record: BranchSave): SaveStep[] => {
  const labels = [
    'Check your edits',
    `Save to ${record.name}`,
    `Finish on ${record.name}`,
  ];
  const at = record.failure?.step ?? record.step;
  return labels.map((label, index) => {
    const step = index + 1;
    if (record.state === 'done' || step < at) return { label, state: 'done' };
    if (step > at) return { label, state: 'pending' };
    return { label, state: record.state === 'failed' ? 'failed' : 'running' };
  });
};

const focusAfterClose = () => {
  const save = document.querySelector<HTMLElement>(
    '[data-slot=form-bar] [data-resolve]'
  );
  save?.focus();
  if (save && document.activeElement === save) return;
  const main = document.querySelector<HTMLElement>('main');
  if (!main) return;
  if (!main.hasAttribute('tabindex')) main.tabIndex = -1;
  main.focus();
};

function useElapsed(record: BranchSave): string | undefined {
  const running = record.state === 'running';
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, record.startedAt]);
  return running ? elapsedWords(now - record.startedAt) : undefined;
}

// A held result closes once it no longer applies: a new save starts, the branch changes, or a failed write's edits are gone.
function useHeldCardLifecycle(record: BranchSave) {
  const branch = useBranchView()?.name;
  const otherSave = useFormStore(
    (state) =>
      state.saveAll.running !== null ||
      Object.values(state.saves).some((save) => save?.phase === 'saving')
  );
  const editsGone = useFormStore(
    (state) => formStatus(state.forms[record.formId]) !== 'dirty'
  );
  const held = record.state !== 'running';
  const stale =
    held &&
    (otherSave ||
      branch !== record.heldOn ||
      (record.failure?.retry.kind === 'request' && editsGone));
  useEffect(() => {
    if (stale) closeBranchSave();
  }, [stale]);
}

function BranchSaveCard({ record }: { record: BranchSave }) {
  const runtime = use(TinaRuntimeContext);
  const content = useOptionalContentSlice();
  const { save } = useSaveDocument();
  const { navigate } = useAdminRoute();
  const phone = useTier() === 'phone';
  const overFormBar = useFormBarUnder(CARD_REACH_PX);
  const elapsed = useElapsed(record);
  useHeldCardLifecycle(record);
  const takeSavedVersion = useTakeSavedVersion();
  const newer = useFormStore((state) => {
    const last = state.saves[record.formId];
    return (
      last?.phase === 'saved' &&
      last.newer === true &&
      formStatus(state.forms[record.formId]) === 'dirty'
    );
  });
  if (!runtime) return null;
  const deps: BranchSaveDeps = {
    runtime,
    readBranchNames: () =>
      content?.branches?.list().then(
        (list) => list.map((entry) => entry.name),
        () => undefined
      ) ?? Promise.resolve(undefined),
    write: ({ collection, path, value }) => save({ collection, path, value }),
    openDocument: ({ collection, path }) =>
      navigate({ view: 'document', collection, path }),
    takeSavedVersion,
  };
  const dismiss = () => {
    dismissBranchSave();
    focusAfterClose();
  };
  return (
    <SaveProgressCard
      className={overFormBar ? 'bottom-23' : undefined}
      steps={stepsOf(record)}
      elapsed={elapsed}
      collapsed={record.collapsed ?? phone}
      onCollapsedChange={setBranchSaveCollapsed}
      title='Saving to a new branch'
      subtitle={`“${record.document}” to ${record.name}`}
      failure={
        record.state === 'failed' && record.failure
          ? {
              text: record.failure.text,
              onRetry:
                record.failure.retry.kind === 'none'
                  ? undefined
                  : () => void retryBranchSave(deps),
              onDismiss: dismiss,
            }
          : undefined
      }
      done={
        record.state === 'done'
          ? {
              title: 'Saved to a new branch',
              subtitle: `You’re now on ${record.name}`,
              newerEdits: newer
                ? { onSaveAgain: () => saveAgainFromCard(deps) }
                : undefined,
              onDismiss: dismiss,
            }
          : undefined
      }
    />
  );
}

/** The Save to new branch card while its record lives. */
export function ShellBranchSave() {
  const record = useBranchSaveStore((state) => state.record);
  return record ? <BranchSaveCard record={record} /> : null;
}

/** Whether a Save to new branch card shows. */
export const useBranchSaveShows = (): boolean =>
  useBranchSaveStore((state) => state.record !== null);
