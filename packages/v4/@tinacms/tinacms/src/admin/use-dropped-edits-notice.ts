import { toast } from '@tinacms/ui/components/toast';
import { useEffect, useEffectEvent, useRef } from 'react';
import { useBranchView } from '../editor/branch';
import {
  type FormId,
  type FormStore,
  formStatus,
  openFormIds,
  parkedKey,
  toFormId,
  useFormStore,
} from '../form/form-store';
import { dismissStorageWarning } from './document-form';
import { documentTitle } from './document-title';
import { dismissKeptEditsNotices } from './use-kept-edits-notice';

const KEPT_TOAST_ID = 'dropped-edits';
const NOT_SAVED_TOAST_ID = 'unsaved-edits';

interface Doc {
  id: FormId;
  values: Parameters<typeof documentTitle>[1];
}

const parkedDocs = (state: FormStore) =>
  Object.entries(state.parked).flatMap(([key, entries]) =>
    openFormIds(entries?.forms ?? {}).map((id) => ({
      key,
      id,
      values: entries?.forms[id]?.values,
    }))
  );

const signature = (state: FormStore) =>
  JSON.stringify(parkedDocs(state).map(({ key, id }) => [key, id]));

const subjectOf = (docs: readonly Doc[]) =>
  docs.length === 1
    ? `“${documentTitle(docs[0].id, docs[0].values)}”`
    : `${docs.length} documents`;

/**
 * Says where the edits went when a branch change drops dirty forms: a toast that
 * they are kept, or, when storage holds not all of them, only a warning that
 * stays for as long as any are held in memory. Every branch change also dismisses the kept-edits notices, so
 * their "Open" never opens another branch's copy. `onScreen` are the paths the
 * editor is looking at: a toast about one of them waits to be dismissed.
 */
export function useDroppedEditsNotice(
  onScreen: readonly (string | undefined)[]
) {
  const defaultBranch = useBranchView()?.defaultBranch;
  const keptOn = useRef<string | null>(null);
  const notify = useEffectEvent((next: FormStore, previous: FormStore) => {
    if (next.userId !== previous.userId) {
      toast.dismiss(KEPT_TOAST_ID);
      toast.dismiss(NOT_SAVED_TOAST_ID);
      return;
    }
    if (next.branchEpoch === previous.branchEpoch) return;
    dismissKeptEditsNotices();
    const nameOf = (key: string) =>
      key || defaultBranch || 'the default branch';
    const from = parkedKey(previous.branch);
    const dropped = openFormIds(previous.forms)
      .filter(
        (id) =>
          formStatus(previous.forms[id]) === 'dirty' &&
          next.forms[id] !== previous.forms[id]
      )
      .map((id) => ({ id, values: previous.forms[id]?.values }));
    const justParked = dropped.filter(
      ({ id }) => next.parked[from]?.forms[id] === previous.forms[id]
    );
    // The storage warning's "reload" advice would lose the edits this toast says
    // to save first.
    for (const { id } of justParked) dismissStorageWarning(id);
    const parked = parkedDocs(next);
    if (parked.length === 0) {
      toast.dismiss(NOT_SAVED_TOAST_ID);
    } else if (signature(next) !== signature(previous)) {
      // Everything this switch dropped, and what earlier ones still hold.
      const docs = new Map<string, Doc>(
        parked.map((doc) => [`${doc.key}\n${doc.id}`, doc])
      );
      if (justParked.length > 0) {
        for (const doc of dropped) docs.set(`${from}\n${doc.id}`, doc);
      }
      const branches = [...new Set(parked.map(({ key }) => nameOf(key)))];
      toast({
        id: NOT_SAVED_TOAST_ID,
        tone: 'warning',
        title: `Edits to ${subjectOf([...docs.values()])} are not saved in this browser`,
        text: `Not stored. Switch back to ${branches.join(' and ')} and save before reloading.`,
        dismissible: true,
        duration: Number.POSITIVE_INFINITY,
      });
    }
    if (justParked.length > 0 || keptOn.current === parkedKey(next.branch)) {
      toast.dismiss(KEPT_TOAST_ID);
      keptOn.current = null;
    }
    if (dropped.length === 0 || justParked.length > 0) return;
    const seen = onScreen.map((path) => (path ? toFormId(path) : undefined));
    keptOn.current = from;
    toast({
      id: KEPT_TOAST_ID,
      tone: 'info',
      title: `Edits to ${subjectOf(dropped)} are kept in this browser`,
      text: `Still unsaved on ${nameOf(from)}.`,
      dismissible: true,
      ...(dropped.some(({ id }) => seen.includes(id))
        ? { duration: Number.POSITIVE_INFINITY }
        : {}),
    });
  });
  useEffect(
    () => useFormStore.subscribe((next, previous) => notify(next, previous)),
    []
  );
}
