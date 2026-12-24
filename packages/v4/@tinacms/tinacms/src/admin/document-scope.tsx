import { toast } from '@tinacms/ui/components/toast';
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { DocumentEntry } from '../core/content/contract';
import { nameOf } from '../core/content/names';
import { toFieldAddress } from '../core/field/address';
import { fieldEqualityFor } from '../core/form/compare';
import { documentShapeOf, TEMPLATE_KEY } from '../core/schema/children';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { useDocument, useSaveDocument } from '../editor/content-queries';
import { TinaRuntimeContext } from '../editor/context';
import { useContentSlice } from '../editor/hooks';
import { FormProvider } from '../editor/provider';
import { saveFailedToastId } from '../editor/save-pipeline';
import { readDraft } from '../form/drafts';
import {
  formInstance,
  formStatus,
  hasCarriedEdits,
  offeredCopies,
  readFormStore,
  toFormId,
  toFormValues,
  useFormStore,
  useHasNewDocument,
  useIsNewForm,
} from '../form/form-store';
import {
  awaitsFirstView,
  dropFirstView,
  takeFirstView,
} from './created-document';

export type DocumentNotice =
  | {
      kind: 'unsupported';
      collection: CollectionSchema;
      discard?: () => void;
    }
  | {
      kind: 'unknown-template';
      collection: CollectionSchema;
      template?: string;
    }
  | {
      kind: 'vanished-template';
      collection: CollectionSchema;
      template: string;
      discard: () => void;
    };

const DocumentNoticeContext = createContext<DocumentNotice | null>(null);

export const useDocumentNotice = (): DocumentNotice | null =>
  use(DocumentNoticeContext);

export interface DocumentScopeProps {
  collection?: CollectionSchema;
  path?: string;
  /** Where Discard goes for a document that has no file yet. */
  onDiscardNew?: () => void;
  children: ReactNode;
}

// A pinned entry holds the form on one document while the document query
// refetches. A refetch that brings newer content must reach the form, or a save
// writes the stale values back over the file. A dirty form keeps its pin: the
// edits of the user come first, and so does a moved form while its save runs.
// A branch change that does not carry the form ends the pin, and so does a moved
// form with nothing left to hold while the read runs, so no form shows the
// document of the old branch.
const usePinnedDocument = (
  path: string | undefined,
  cached: DocumentEntry | undefined,
  instance: number
): DocumentEntry | undefined => {
  const holds = useFormStore((state) => {
    if (!path) return false;
    const formId = toFormId(path);
    return (
      formStatus(state.forms[formId]) === 'dirty' ||
      hasCarriedEdits(state, formId)
    );
  });
  const moved = useFormStore(
    (state) => path !== undefined && state.carriedBase[toFormId(path)] === true
  );
  const pinned = useRef<{
    path: string;
    instance: number;
    entry: DocumentEntry;
  } | null>(null);
  const newerContent =
    !holds && cached !== undefined && pinned.current?.entry !== cached;
  const stale =
    pinned.current?.path !== path ||
    pinned.current?.instance !== instance ||
    (moved && !holds && cached === undefined);
  if (stale || newerContent) {
    pinned.current = path && cached ? { path, instance, entry: cached } : null;
  }
  return pinned.current?.entry;
};

export function DocumentScope({
  collection,
  path,
  onDiscardNew,
  children,
}: DocumentScopeProps) {
  const runtime = use(TinaRuntimeContext);
  const {
    entry: loaded,
    isLoading,
    error: loadError,
  } = useDocument(collection?.name, path);
  const instance = useFormStore((state) =>
    path ? formInstance(state, toFormId(path)) : 0
  );
  const entry = usePinnedDocument(path, loaded ?? undefined, instance);
  const formId = collection && path ? toFormId(path) : undefined;
  // The end of a new branch's read gives no focus back: the editor can be in another
  // box, or hold a key down. A form with unsaved edits is not rebuilt then. Any other
  // is rebuilt from a passive effect, so this has to be a layout effect to run first.
  const showsOldBranch = isLoading && entry !== undefined;
  useLayoutEffect(() => {
    if (!(showsOldBranch && formId)) return;
    return () => {
      const { active, setActive } = readFormStore();
      if (active?.formId === formId) setActive(formId, null);
    };
  }, [showsOldBranch, formId]);
  const holdsNewDocument = useHasNewDocument(formId);
  // A form marked new stays new whatever the read of the current branch says.
  const isNewForm = useIsNewForm(formId);
  const isNew =
    isNewForm || (!isLoading && loaded === null && holdsNewDocument);
  // Whether the form holds edits, or a save, moved from another branch.
  const carried = useFormStore(
    (state) => formId !== undefined && hasCarriedEdits(state, formId)
  );
  // Its fields are the form's, so a file of another template must not replace them.
  const holdsOwnTemplate = isNewForm || carried;
  const isCarriedWithoutFile =
    carried && !isLoading && loadError === null && loaded === null;
  const formTemplate = useFormStore((state) =>
    formId ? state.forms[formId]?.values[TEMPLATE_KEY] : undefined
  );
  const content = useContentSlice();

  // An undo by hand ends a moved form's failed save, as Discard does. The failure
  // message is about edits that are gone, so its toast, its Status bar words and
  // its Save All row go. This waits for the Save button to finish, which
  // raises its toast after a conflict it could not set aside.
  const failureReverted = useFormStore((state) => {
    if (!formId || !state.carriedBase[formId]) return false;
    const save = state.saves[formId];
    return (
      save?.phase === 'failed' &&
      (save.reason === undefined || save.reason === 'conflict') &&
      state.savePending[formId] !== true &&
      formStatus(state.forms[formId]) !== 'dirty'
    );
  });
  useEffect(() => {
    if (!(failureReverted && formId)) return;
    toast.dismiss(saveFailedToastId(formId));
    readFormStore().clearSavePhase(formId);
    readFormStore().clearFailedResult(formId);
  }, [failureReverted, formId]);

  const draftTemplate = useMemo(() => {
    if (!(path && isNew)) return undefined;
    const { userId, branch } = readFormStore();
    return readDraft(toFormId(path), userId, branch)?.values[TEMPLATE_KEY];
  }, [path, isNew]);
  const template =
    entry && !holdsOwnTemplate
      ? entry.document[TEMPLATE_KEY]
      : (formTemplate ?? draftTemplate);
  const shape = collection ? documentShapeOf(collection, template) : undefined;
  const hasTemplates = collection?.templates !== undefined;
  const notice: DocumentNotice | null = (() => {
    const opens = entry || isNew || isCarriedWithoutFile;
    if (!(collection && path && hasTemplates && opens)) return null;
    const discard = () => {
      readFormStore().discardStoredDraft(toFormId(path));
      onDiscardNew?.();
    };
    if (!content.templateSaves) {
      return {
        kind: 'unsupported',
        collection,
        discard: isNew ? discard : undefined,
      };
    }
    if (shape) return null;
    if (entry && !holdsOwnTemplate) {
      const named = entry.document[TEMPLATE_KEY];
      return {
        kind: 'unknown-template',
        collection,
        template: typeof named === 'string' && named !== '' ? named : undefined,
      };
    }
    return {
      kind: 'vanished-template',
      collection,
      template: typeof template === 'string' ? template : '',
      discard,
    };
  })();

  // A document with no file opens on its stored copy, with an empty baseline, so it reads as unsaved.
  const [seededPath, setSeededPath] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!holdsNewDocument) {
      setSeededPath(undefined);
      return;
    }
    if (!(collection && shape && path && runtime && isNew)) return;
    const formId = toFormId(path);
    const { userId, branch } = readFormStore();
    const stored = readDraft(formId, userId, branch);
    if (stored?.new) {
      readFormStore().seedNewDocument(
        formId,
        toFormValues(stored.values),
        fieldEqualityFor(shape.fields, {
          documentPath: path,
          registry: runtime.registry,
        })
      );
    }
    setSeededPath(path);
  }, [collection, shape, path, runtime, isNew, holdsNewDocument]);

  const ghostDraft = notice?.kind === 'vanished-template';
  useEffect(() => {
    if (!(ghostDraft && collection && path)) return;
    const formId = toFormId(path);
    const { userId, branch } = readFormStore();
    const stored = readDraft(formId, userId, branch);
    if (stored?.new) {
      readFormStore().seedNewDocument(formId, toFormValues(stored.values));
      readFormStore().registerCollection(formId, collection.name);
    }
  }, [ghostDraft, collection, path]);

  const { save: saveDocument } = useSaveDocument();
  const collectionName = collection?.name;
  const save = useCallback(
    async (value: TinaDocument) => {
      if (!(collectionName && path)) return;
      return saveDocument({ collection: collectionName, path, isNew, value });
    },
    [collectionName, path, isNew, saveDocument]
  );

  const opensWithoutEntry =
    isNewForm ||
    isCarriedWithoutFile ||
    (holdsNewDocument && seededPath === path);
  const hasNotice = notice !== null;
  const formShows =
    Boolean(shape) && !hasNotice && (entry !== undefined || opensWithoutEntry);
  const [announcement, setAnnouncement] = useState('');
  const shownPath = useRef(path);
  useEffect(() => {
    const left = shownPath.current;
    shownPath.current = path;
    if (left === undefined || left === path) return;
    dropFirstView(toFormId(left));
    setAnnouncement('');
  }, [path]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const left = shownPath.current;
      queueMicrotask(() => {
        if (left !== undefined && !mounted.current) {
          dropFirstView(toFormId(left));
        }
      });
    };
  }, []);
  const loadFailed = loadError != null;
  useEffect(() => {
    if (!(collection && path) || isLoading) return;
    const formId = toFormId(path);
    if (!awaitsFirstView(formId)) return;
    const waitingForSeed = isNew && !hasNotice && !formShows && !loadFailed;
    if (waitingForSeed) return;
    const created = takeFirstView(formId)?.created;
    // The Resume prompt keeps its own focus rules (ADR-026).
    if (!created && offeredCopies(readFormStore(), formId)) return;
    const first = formShows && !loadFailed ? shape?.fields[0] : undefined;
    if (first) {
      useFormStore.getState().setActive(formId, toFieldAddress(first.name));
      if (created) setAnnouncement(`Created “${nameOf(path)}”.`);
    }
    requestAnimationFrame(() => {
      const root = Array.from(
        document.querySelectorAll<HTMLElement>('[data-form-id]')
      ).find((node) => node.getAttribute('data-form-id') === formId);
      if (first && root?.contains(document.activeElement)) return;
      const heading =
        document.querySelector<HTMLElement>('[data-missing-panel] h2') ??
        document.querySelector<HTMLElement>('[data-form-part="head"] h2');
      heading?.setAttribute('tabindex', '-1');
      heading?.focus();
    });
  }, [
    collection,
    path,
    isLoading,
    isNew,
    hasNotice,
    formShows,
    shape,
    loadFailed,
  ]);

  if (!(collection && path)) return children;

  if (notice) {
    return (
      <DocumentNoticeContext value={notice}>{children}</DocumentNoticeContext>
    );
  }

  if (!shape || (!entry && !opensWithoutEntry)) return children;

  return (
    <FormProvider
      collection={shape}
      path={path}
      document={entry?.document}
      onSave={save}
      onDiscardNew={isNew ? onDiscardNew : undefined}
    >
      <p role='status' data-created-status='' className='sr-only'>
        {announcement}
      </p>
      {children}
    </FormProvider>
  );
}
