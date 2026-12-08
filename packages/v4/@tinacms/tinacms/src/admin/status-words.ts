import type { BranchMode } from '../core/branch/contract';
import type { SaveFailureReason, SaveSummary } from '../form/form-store';

const FAILURE_WORDS: Record<SaveFailureReason, string> = {
  conflict: 'Save failed: someone else saved first',
  'branch-gone': 'Save failed: branch no longer exists',
  'after-save': 'Save failed',
  refused: 'Save failed',
};

const savedWords = (saved: number, warnings: boolean | undefined) =>
  `Saved ${saved} ${saved === 1 ? 'document' : 'documents'}${warnings ? ' with warnings' : ''}`;

const shortSavedWords = (saved: number, warnings: boolean | undefined) =>
  warnings ? 'Saved, with warnings' : `Saved ${saved}`;

/**
 * The Status bar's words for a save summary. Local files say so when nothing
 * has saved; only a branch switcher gets the words about switching branch.
 * `newBranch` names the branch a running Save to new branch goes to.
 */
export function statusWords(
  summary: SaveSummary,
  mode: BranchMode | undefined,
  newBranch?: string
): string {
  const local = mode === 'local';
  switch (summary.state) {
    case 'idle':
      if (summary.runSaved) {
        return savedWords(summary.runSaved, summary.runWarnings);
      }
      if (summary.kept) return 'Unsaved edits kept in this browser';
      return local ? 'No saves yet this session' : 'No changes';
    case 'unsaved':
      return 'Unsaved changes';
    case 'saving':
      if (summary.runIndex !== undefined) {
        return `Saving ${summary.runIndex} of ${summary.runTotal}…`;
      }
      if (summary.toNewBranch) {
        return `Saving to ${newBranch ?? 'a new branch'}. Save, branches and uploads wait until it finishes.`;
      }
      if (mode === 'branches') {
        return 'Saving. You can switch branch and upload when it finishes.';
      }
      return 'Saving…';
    case 'saved':
      if (summary.runSaved) {
        return savedWords(summary.runSaved, summary.runWarnings);
      }
      return summary.document ? `Saved: “${summary.document}”` : 'Saved';
    case 'failed':
      if (summary.runFailed !== undefined) {
        return `Save failed: ${summary.runFailed} of ${summary.runTried} documents`;
      }
      return summary.reason ? FAILURE_WORDS[summary.reason] : 'Save failed';
  }
}

/** The phone's Status bar words: the same branches as `statusWords`, without the reason or the document name. */
export function shortStatusWords(
  summary: SaveSummary,
  mode: BranchMode | undefined,
  newBranch?: string
): string {
  const local = mode === 'local';
  switch (summary.state) {
    case 'idle':
      if (summary.runSaved) {
        return shortSavedWords(summary.runSaved, summary.runWarnings);
      }
      if (summary.kept) return 'Kept in this browser';
      return local ? 'No saves yet' : 'No changes';
    case 'unsaved':
      return 'Unsaved';
    case 'saving':
      if (summary.runIndex !== undefined) {
        return `Saving ${summary.runIndex} of ${summary.runTotal}…`;
      }
      if (summary.toNewBranch && newBranch) return `Saving to ${newBranch}…`;
      return 'Saving…';
    case 'saved':
      if (summary.runSaved) {
        return shortSavedWords(summary.runSaved, summary.runWarnings);
      }
      return 'Saved';
    case 'failed':
      if (summary.runFailed !== undefined) {
        return `${summary.runFailed} of ${summary.runTried} failed`;
      }
      return 'Save failed';
  }
}
