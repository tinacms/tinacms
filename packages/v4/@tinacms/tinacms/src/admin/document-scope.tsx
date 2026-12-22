import {
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { DocumentEntry } from '../core/content/contract';
import { fieldEqualityFor } from '../core/form/compare';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { useDocument, useSaveDocument } from '../editor/content-queries';
import { TinaRuntimeContext } from '../editor/context';
import { FormProvider } from '../editor/provider';
import { readDraft } from '../form/drafts';
import {
  formInstance,
  formStatus,
  readFormStore,
  toFormId,
  toFormValues,
  useFormStore,
  useHasCarriedEdits,
  useHasNewDocument,
} from '../form/form-store';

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
  } = useDocument(collection?.name, path);
  const instance = useFormStore((state) =>
    path ? formInstance(state, toFormId(path)) : 0
  );
  const entry = usePinnedDocument(path, loaded ?? undefined, instance);
  const holdsNewDocument = useHasNewDocument(
    collection && path ? toFormId(path) : undefined
  );
  const isNew = !isLoading && loaded === null && holdsNewDocument;

  // Carried edits of a document this branch has no file for are a new document.
  const carried = useHasCarriedEdits(path ? toFormId(path) : undefined);
  useEffect(() => {
    if (!(path && carried && isMissing)) return;
    const formId = toFormId(path);
    const scope = readFormStore().forms[formId];
    if (scope) {
      readFormStore().seedNewDocument(formId, scope.values, scope.equal);
    }
  }, [path, carried, isMissing]);

  // A document with no file opens on its stored copy, with an empty baseline, so it reads as unsaved.
  const [seeded, setSeeded] = useState<{ path: string; instance: number }>();
  useEffect(() => {
    if (!holdsNewDocument) {
      setSeeded(undefined);
      return;
    }
    if (!(collection && path && runtime && isNew)) return;
    const formId = toFormId(path);
    const { userId, branch } = readFormStore();
    const stored = readDraft(formId, userId, branch);
    if (stored?.new) {
      readFormStore().seedNewDocument(
        formId,
        toFormValues(stored.values),
        fieldEqualityFor(collection.fields, {
          documentPath: path,
          registry: runtime.registry,
        })
      );
    }
    setSeeded({ path, instance });
  }, [collection, path, runtime, isNew, holdsNewDocument, instance]);

  const { save: saveDocument } = useSaveDocument();
  const collectionName = collection?.name;
  const save = useCallback(
    async (value: TinaDocument) => {
      if (!(collectionName && path)) return;
      return saveDocument({ collection: collectionName, path, isNew, value });
    },
    [collectionName, path, isNew, saveDocument]
  );

  if (!(collection && path)) return children;

  const opensNewDocument =
    holdsNewDocument && seeded?.path === path && seeded.instance === instance;
  if (!entry && !opensNewDocument) return children;

  return (
    <FormProvider
      collection={collection}
      path={path}
      document={entry?.document}
      onSave={save}
      onDiscardNew={isNew ? onDiscardNew : undefined}
    >
      {children}
    </FormProvider>
  );
}
