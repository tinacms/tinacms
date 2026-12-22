import { type ReactNode, use, useCallback, useEffect, useRef } from 'react';
import type { DocumentEntry } from '../core/content/contract';
import { fieldEqualityFor } from '../core/form/compare';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { useDocument, useSaveDocument } from '../editor/content-queries';
import { TinaRuntimeContext } from '../editor/context';
import { FormProvider } from '../editor/provider';
import {
  formInstance,
  formStatus,
  readFormStore,
  toFormId,
  useFormStore,
  useHasUnsavedEdits,
  useIsNewForm,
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
    isMissing,
    error,
  } = useDocument(collection?.name, path);
  const instance = useFormStore((state) =>
    path ? formInstance(state, toFormId(path)) : 0
  );
  const entry = usePinnedDocument(path, loaded ?? undefined, instance);
  const formId = path ? toFormId(path) : undefined;
  const isNew = useIsNewForm(formId);
  const unsaved = useHasUnsavedEdits(formId);

  // A path with no file and unsaved edits opens as a new, unsaved document.
  useEffect(() => {
    if (!(collection && path && runtime)) return;
    if (!(isMissing && !error && unsaved) || isNew) return;
    readFormStore().openAsNewDocument(
      toFormId(path),
      fieldEqualityFor(collection.fields, {
        documentPath: path,
        registry: runtime.registry,
      })
    );
  }, [collection, path, runtime, isMissing, error, unsaved, isNew]);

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

  if (!entry && !isNew) return children;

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
