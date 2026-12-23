import { toast } from '@tinacms/ui/components/toast';
import { useEffect, useRef } from 'react';
import { useBranchView } from '../editor/branch';
import type { ReferenceStep } from '../editor/preview-activate';
import {
  type FormId,
  formStatus,
  readFormStore,
  toFormId,
  useFormStore,
} from '../form/form-store';
import { documentTitle } from './document-title';
import type { AdminRoute } from './routing';

type DocumentRoute = Extract<AdminRoute, { view: 'document' }>;

const noticeId = (path: string) => `kept-edits:${path}`;

/**
 * Leaving a document that holds unsaved edits never asks and never blocks. A
 * notice says the edits stay in this browser and offers a way back to them.
 * Entering a reference step keeps the document it came from open, so it says
 * nothing until the step is left for somewhere other than that document.
 * Waiting copies the editor leaves keep their Resume prompt down until reload
 * or until a new copy joins the waiting list (ADR-026 §2).
 * A branch change takes the notices down, because each names the branch it was
 * raised on. A save of the document takes its notice down.
 */
export function useKeptEditsNotice(
  route: AdminRoute,
  navigate: (route: AdminRoute) => void,
  step: ReferenceStep | null = null
) {
  const previous = useRef<{ route: AdminRoute; step: ReferenceStep | null }>({
    route,
    step,
  });
  const branch = useBranchView()?.name;
  const raised = useRef({ branch, ids: new Map<string, FormId>() });
  useEffect(
    () =>
      useFormStore.subscribe(({ forms, saves }) => {
        for (const [id, formId] of raised.current.ids) {
          if (saves[formId]?.phase !== 'saved') continue;
          if (formStatus(forms[formId]) === 'dirty') continue;
          toast.dismiss(id);
          raised.current.ids.delete(id);
        }
      }),
    []
  );
  useEffect(() => {
    // The name is unknown while the branch list loads, which is not a change.
    const last = raised.current.branch;
    if (branch !== undefined && branch !== last) {
      if (last !== undefined) {
        for (const id of raised.current.ids.keys()) toast.dismiss(id);
        raised.current.ids.clear();
      }
      raised.current.branch = branch;
    }
    const { route: left, step: leftStep } = previous.current;
    previous.current = { route, step };
    if (route.view === 'document') toast.dismiss(noticeId(route.path));
    if (left.view !== 'document') return;
    const sameDocument =
      route.view === 'document' &&
      route.collection === left.collection &&
      route.path === left.path;
    const notify = (target: DocumentRoute) => {
      readFormStore().lowerPrompt(toFormId(target.path));
      const scope = readFormStore().forms[toFormId(target.path)];
      if (formStatus(scope) !== 'dirty') return;
      if (readFormStore().unstored[toFormId(target.path)]) return;
      const title = documentTitle(target.path, scope?.values);
      raised.current.ids.set(noticeId(target.path), toFormId(target.path));
      toast({
        id: noticeId(target.path),
        tone: 'info',
        title: `Edits to “${title}” are kept in this browser`,
        text: branch ? `Still unsaved on ${branch}.` : undefined,
        dismissible: true,
        action: {
          label: 'Open',
          onClick: () =>
            navigate({
              view: 'document',
              collection: target.collection,
              path: target.path,
            }),
        },
      });
    };
    const enteringStepFromLeft =
      route.view === 'document' && step?.from.path === left.path;
    if (!sameDocument && !enteringStepFromLeft) notify(left);
    const stillLeadsBack =
      step !== null &&
      route.view === 'document' &&
      step.from.path === leftStep?.from.path;
    if (
      leftStep &&
      !stillLeadsBack &&
      !(route.view === 'document' && route.path === leftStep.from.path)
    ) {
      notify({
        view: 'document',
        collection: leftStep.from.collection,
        path: leftStep.from.path,
      });
    }
  }, [route, step, branch, navigate]);
}
