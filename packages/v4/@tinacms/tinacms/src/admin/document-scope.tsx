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
import { readDraft, readWaitingDrafts } from '../form/drafts';
import {
  formInstance,
  formStatus,
  offeredCopies,
  readFormStore,
  toFormId,
  useFormStore,
  useHasUnsavedEdits,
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
// edits of the user come first. A branch change that does not carry the form
// ends the pin, so no form shows the document of the old branch.
const usePinnedDocument = (
  path: string | undefined,
  cached: DocumentEntry | undefined,
  instance: number
): DocumentEntry | undefined => {
  const dirty = useFormStore((state) =>
    path ? formStatus(state.forms[toFormId(path)]) === 'dirty' : false
  );
  const pinned = useRef<{
    path: string;
    instance: number;
    entry: DocumentEntry;
  } | null>(null);
  const newerContent =
    !dirty && cached !== undefined && pinned.current?.entry !== cached;
  const stale =
    pinned.current?.path !== path || pinned.current?.instance !== instance;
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
    isMissing,
    error: loadError,
  } = useDocument(collection?.name, path);
  const instance = useFormStore((state) =>
    path ? formInstance(state, toFormId(path)) : 0
  );
  const entry = usePinnedDocument(path, loaded ?? undefined, instance);
  const formId = path ? toFormId(path) : undefined;
  const isNew = useIsNewForm(formId);
  const unsaved = useHasUnsavedEdits(formId);
  // A path with no file and unsaved edits, before and after it opens as new.
  // A failed read converts no edits, but a copy already marked new still opens.
  const storedNew = useFormStore(
    (state) =>
      formId !== undefined &&
      readDraft(formId, state.userId, state.branch)?.new === true
  );
  const fileless =
    isNew ||
    (!isLoading &&
      loaded === null &&
      (loadError ? storedNew : isMissing && unsaved));
  const content = useContentSlice();

  const draftTemplate = useMemo(() => {
    if (!(path && fileless)) return undefined;
    const formId = toFormId(path);
    const { userId, branch, forms } = readFormStore();
    const values =
      forms[formId]?.values ??
      readDraft(formId, userId, branch)?.values ??
      readWaitingDrafts(formId, userId, branch).at(-1)?.values;
    return (values as TinaDocument | undefined)?.[TEMPLATE_KEY];
  }, [path, fileless]);
  const shape = collection
    ? documentShapeOf(
        collection,
        entry ? entry.document[TEMPLATE_KEY] : draftTemplate
      )
    : undefined;
  const hasTemplates = collection?.templates !== undefined;
  const notice: DocumentNotice | null = (() => {
    if (!(collection && path && hasTemplates && (entry || fileless))) {
      return null;
    }
    const discard = () => {
      readFormStore().discardStoredDraft(toFormId(path));
      onDiscardNew?.();
    };
    if (!content.templateSaves) {
      return {
        kind: 'unsupported',
        collection,
        discard: fileless ? discard : undefined,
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

  // A path with no file and unsaved edits opens as a new, unsaved document.
  useEffect(() => {
    if (!(collection && path && runtime)) return;
    if (!fileless || isNew) return;
    const formId = toFormId(path);
    readFormStore().openAsNewDocument(
      formId,
      shape &&
        fieldEqualityFor(shape.fields, {
          documentPath: path,
          registry: runtime.registry,
        })
    );
    // No form mounts for a vanished template, so nothing else registers it.
    if (!shape) readFormStore().registerCollection(formId, collection.name);
  }, [collection, shape, path, runtime, fileless, isNew]);

  const { save: saveDocument } = useSaveDocument();
  const collectionName = collection?.name;
  const save = useCallback(
    async (value: TinaDocument) => {
      if (!(collectionName && path)) return;
      return saveDocument({ collection: collectionName, path, isNew, value });
    },
    [collectionName, path, isNew, saveDocument]
  );

  const hasNotice = notice !== null;
  const formShows =
    Boolean(shape) && !hasNotice && (entry !== undefined || isNew);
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
    const waitingForSeed = fileless && !hasNotice && !formShows && !loadFailed;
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
    fileless,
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

  if (!shape || (!entry && !isNew)) return children;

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
