import { toast } from '@tinacms/ui/components/toast';
import { useEffect, useEffectEvent } from 'react';
import { useBranchView } from '../editor/branch';
import {
  type FormStore,
  formStatus,
  openFormIds,
  parkedKey,
  useFormStore,
} from '../form/form-store';
import { documentTitle } from './document-title';
import { dismissKeptEditsNotices } from './use-kept-edits-notice';

const DROPPED_EDITS_TOAST_ID = 'dropped-edits';

/**
 * Says where the edits went when a branch change drops dirty forms. It shows one
 * toast for all of them, and a stronger one when storage does not hold them.
 */
export function useDroppedEditsNotice() {
  const defaultBranch = useBranchView()?.defaultBranch;
  const notify = useEffectEvent((next: FormStore, previous: FormStore) => {
    if (next.userId !== previous.userId) {
      toast.dismiss(DROPPED_EDITS_TOAST_ID);
      return;
    }
    if (next.branchEpoch === previous.branchEpoch) return;
    dismissKeptEditsNotices();
    const dropped = openFormIds(previous.forms).filter(
      (id) =>
        formStatus(previous.forms[id]) === 'dirty' &&
        next.forms[id] !== previous.forms[id]
    );
    if (dropped.length === 0) {
      // Every parked form is back, so no warning to switch back holds.
      if (Object.keys(next.parked).length === 0) {
        toast.dismiss(DROPPED_EDITS_TOAST_ID);
      }
      return;
    }
    const parked = next.parked[parkedKey(previous.branch)]?.forms;
    const unstored = dropped.some((id) => parked?.[id] === previous.forms[id]);
    const [first] = dropped;
    const subject =
      dropped.length === 1
        ? `“${documentTitle(first, previous.forms[first]?.values)}”`
        : `${dropped.length} documents`;
    const branch = previous.branch ?? defaultBranch;
    toast({
      id: DROPPED_EDITS_TOAST_ID,
      tone: unstored ? 'warning' : 'info',
      title: `Edits to ${subject} are ${unstored ? 'not saved' : 'kept'} in this browser`,
      text: unstored
        ? `Not stored. Switch back to ${branch} and save before reloading.`
        : `Still unsaved on ${branch}.`,
      dismissible: true,
    });
  });
  useEffect(
    () => useFormStore.subscribe((next, previous) => notify(next, previous)),
    []
  );
}
