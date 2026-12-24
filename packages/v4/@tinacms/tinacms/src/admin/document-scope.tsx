import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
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
import { readDraft } from '../form/drafts';
import {
  formStatus,
  isEdited,
  offeredCopies,
  readFormStore,
  toFormId,
  toFormValues,
  useFormStore,
  useHasNewDocument,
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
// edits of the user come first.
const usePinnedDocument = (
  path: string | undefined,
  cached: DocumentEntry | undefined
): DocumentEntry | undefined => {
  const dirty = useFormStore((state) =>
    path ? formStatus(state.forms[toFormId(path)]) === 'dirty' : false
  );
  const pinned = useRef<{ path: string; entry: DocumentEntry } | null>(null);
  const newerContent =
    !dirty && cached !== undefined && pinned.current?.entry !== cached;
  if (pinned.current?.path !== path || newerContent) {
    pinned.current = path && cached ? { path, entry: cached } : null;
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
  const entry = usePinnedDocument(path, loaded ?? undefined);
  const holdsNewDocument = useHasNewDocument(
    collection && path ? toFormId(path) : undefined
  );
  const hasNoFile = !isLoading && loaded === null && holdsNewDocument;
  // A form that is still new creates, so a file that appeared at its path since
  // is `name-taken` and not overwritten.
  const formIsNew = useFormStore((state) => {
    if (!path) return false;
    const form = state.forms[toFormId(path)];
    return isEdited(form) && form.isNew === true;
  });
  const isNew = hasNoFile || formIsNew;
  const formTemplate = useFormStore((state) =>
    path && formIsNew
      ? state.forms[toFormId(path)]?.values[TEMPLATE_KEY]
      : undefined
  );
  const content = useContentSlice();

  const draftTemplate = useMemo(() => {
    if (!(path && hasNoFile)) return undefined;
    const { userId, branch } = readFormStore();
    return readDraft(toFormId(path), userId, branch)?.values[TEMPLATE_KEY];
  }, [path, hasNoFile]);
  const shape = collection
    ? documentShapeOf(
        collection,
        entry && !formIsNew
          ? entry.document[TEMPLATE_KEY]
          : (formTemplate ?? draftTemplate)
      )
    : undefined;
  const hasTemplates = collection?.templates !== undefined;
  const notice: DocumentNotice | null = (() => {
    if (!(collection && path && hasTemplates && (entry || isNew))) return null;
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
    if (entry) {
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
      template: typeof draftTemplate === 'string' ? draftTemplate : '',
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
    if (!(collection && shape && path && runtime && hasNoFile)) return;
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
  }, [collection, shape, path, runtime, hasNoFile, holdsNewDocument]);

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
    async (value: TinaDocument, baseRef?: string) => {
      if (!(collectionName && path)) return;
      return saveDocument({
        collection: collectionName,
        path,
        isNew,
        value,
        baseRef,
      });
    },
    [collectionName, path, isNew, saveDocument]
  );

  const opensNewDocument = holdsNewDocument && seededPath === path;
  const hasNotice = notice !== null;
  const formShows =
    Boolean(shape) && !hasNotice && (entry !== undefined || opensNewDocument);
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
  // A document that cannot be shown drops the Resume asked of it.
  useEffect(() => {
    if (!path || isLoading || formShows) return;
    if (readFormStore().resumeRequest === toFormId(path)) {
      readFormStore().requestResume(undefined);
    }
  }, [path, isLoading, formShows]);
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

  if (!shape || (!entry && !opensNewDocument)) return children;

  return (
    <FormProvider
      collection={shape}
      path={path}
      document={entry?.document}
      version={entry?.version}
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
