import {
  type QueryClient,
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { use, useMemo } from 'react';
import type { AuthSlice } from '../core/auth/contract';
import {
  CONTENT_CREATE_PERMISSION,
  CONTENT_DELETE_PERMISSION,
  CONTENT_RENAME_PERMISSION,
  ContentError,
  type ContentProvider,
  type DocumentConnection,
  type DocumentReferrer,
  type FolderSummary,
  type ListQuery,
  type RenameFolderResult,
  type RenameResult,
} from '../core/content/contract';
import { ingestShape } from '../core/form/ingest';
import { invariant } from '../core/invariant';
import { documentShapeOf, TEMPLATE_KEY } from '../core/schema/children';
import {
  type CollectionSchema,
  collectionFormats,
  FORMAT_EXTENSIONS,
} from '../core/schema/types';
import { seedItem } from '../plugins/fields/array/seed-item';
import {
  listStoredDraftIds,
  readDraft,
  readWaitingDrafts,
  unmarkStoredDrafts,
} from '../form/drafts';
import {
  type FormId,
  hasNoFileUnder,
  keepFormText,
  openFormIds,
  readFormStore,
  readUnsavedDocuments,
  releaseForm,
  toFormId,
  useNewDocumentIds,
  useUnsavedFormIds,
} from '../form/form-store';
import { TinaRuntimeContext } from './context';
import {
  findUnsavedReferrers,
  type UnsavedReferrer,
} from './unsaved-referrers';

export type { UnsavedReferrer };
import {
  contentKeys,
  CONTENT_STALE_TIME,
  PAGE_KEY_PART,
  useCurrentBranch,
} from './content-queries';
import { useContentSlice, useOptionalAuthSlice } from './hooks';
import { type PermissionsState, permissionsStateOf } from './permissions';
import {
  extensionOf,
  folderPartsInside,
  isUnder,
  isValidFileName,
  isValidName,
  nameOf,
  parentOf,
  trimSlashes,
} from '../core/content/names';

/** The repo-relative directory of a folder of the collection. */
export const directoryOf = (
  collection: CollectionSchema,
  folder: string
): string =>
  [trimSlashes(collection.path ?? ''), trimSlashes(folder)]
    .filter((part) => part !== '')
    .join('/');

/** The folder path form of the folder that holds a document. `''` is the collection's top level. */
export const folderOfDocument = (
  collection: CollectionSchema,
  documentPath: string
): string => {
  const root = directoryOf(collection, '');
  const parent = parentOf(documentPath);
  if (!isUnder(parent, root) || parent === root) return '';
  return parent.slice(root.length === 0 ? 0 : root.length + 1);
};

/**
 * A rename was refused because unsaved edits hold a reference to a path it moves.
 * Nothing was renamed and no draft moved; the dialogs list `referrers`.
 */
export class UnsavedReferrersError extends Error {
  readonly referrers: UnsavedReferrer[];

  constructor(referrers: UnsavedReferrer[]) {
    super('Save or discard your unsaved edits to these documents first.');
    this.name = 'UnsavedReferrersError';
    this.referrers = referrers;
  }
}

export interface UnstoredDocument {
  collection: string;
  path: string;
  title?: string;
}

/**
 * The browser cannot store unsaved edits, so the rename does not run. A folder
 * rename lists the documents with those edits in `documents`. A document rename lists none,
 * because its dialog names the document.
 */
export class UnstoredEditsError extends Error {
  readonly documents: UnstoredDocument[];

  constructor(documents: UnstoredDocument[] = []) {
    const what =
      documents.length === 0
        ? 'this document'
        : documents.length === 1
          ? 'the document below'
          : 'the documents below';
    super(
      `This browser can’t store your unsaved edits to ${what}, so nothing was renamed. Free some space or discard the edits, then try again.`
    );
    this.name = 'UnstoredEditsError';
    this.documents = documents;
  }
}

export const toContentError = (cause: unknown): ContentError => {
  if (cause instanceof ContentError) return cause;
  if (cause instanceof TypeError)
    return new ContentError('network', cause.message);
  if (cause instanceof Error) {
    return new ContentError('backend-failure', cause.message);
  }
  return new ContentError('backend-failure', String(cause));
};

const attempt = async <Result>(run: () => Promise<Result>): Promise<Result> => {
  try {
    return await run();
  } catch (cause) {
    throw toContentError(cause);
  }
};

/** One table page of a collection. The key sits under the collection's list key. */
const documentsPageKey = (
  collection: string,
  query: ListQuery,
  branch?: string
) => [
  ...contentKeys.list(collection, branch),
  PAGE_KEY_PART,
  query.folder ?? '',
  query.filter ?? '',
  query.sort?.by ?? '',
  query.sort?.direction ?? '',
  query.after ?? '',
];

export const useDocumentsPage = (
  collection: string,
  query: ListQuery,
  enabled = true
) => {
  const content = useContentSlice();
  const branch = useCurrentBranch();
  return useQuery<DocumentConnection>({
    queryKey: documentsPageKey(collection, query, branch),
    queryFn: () => attempt(() => content.list(collection, query)),
    enabled,
    staleTime: CONTENT_STALE_TIME,
    placeholderData: keepPreviousData,
  });
};

/** The state of the permissions question, or null when no auth plugin is mounted. */
export const usePermissionsState = (): PermissionsState | null =>
  permissionsStateOf(useOptionalAuthSlice());

// With no auth plugin there is no slice and every action shows (the server checks nothing).
const userMay = (auth: AuthSlice | null, permission: string): boolean => {
  if (!auth) return true;
  return auth.status === 'signed-in' && auth.can(permission);
};

export interface CollectionCapabilities {
  canCreateFolder: boolean;
  canCreateDocument: boolean;
  canRename: boolean;
  canDuplicate: boolean;
  canDelete: boolean;
}

const useCollectionSchema = (name: string): CollectionSchema | undefined => {
  const runtime = use(TinaRuntimeContext);
  invariant(
    runtime,
    'collection-documents-outside-provider',
    'Collection hooks must be used within a TinaProvider'
  );
  return runtime.schema.collections.find(
    (candidate) => candidate.name === name
  );
};

/**
 * What the signed-in user may do in a collection. The result is false when the
 * provider lacks the operation, `can` denies the permission, the collection's
 * `allowedActions` switch is off, or (for New document and Duplicate) the collection has
 * `templates` and the provider does not set `templateSaves`. The server stays the boundary.
 */
export const useCollectionCapabilities = (
  collection: string,
  folder: string
): CollectionCapabilities => {
  const content: ContentProvider = useContentSlice();
  const auth = useOptionalAuthSlice();
  const schema = useCollectionSchema(collection);
  const switches = schema?.allowedActions;
  const may = (permission: string) => userMay(auth, permission);
  const mayCreateDocument =
    content.create !== undefined &&
    may(CONTENT_CREATE_PERMISSION) &&
    switches?.canCreate !== false &&
    (schema?.templates === undefined || content.templateSaves === true);
  return {
    canCreateFolder:
      content.createFolder !== undefined &&
      may(CONTENT_CREATE_PERMISSION) &&
      switches?.canCreateFolder !== false &&
      (folder === '' || switches?.canCreateNestedFolder !== false),
    canCreateDocument: mayCreateDocument,
    canRename: content.rename !== undefined && may(CONTENT_RENAME_PERMISSION),
    canDuplicate: mayCreateDocument && switches?.canDuplicate !== false,
    canDelete:
      content.delete !== undefined &&
      may(CONTENT_DELETE_PERMISSION) &&
      switches?.canDelete !== false,
  };
};

/** The unsaved documents of the collection that hold no file yet and sit directly in `folder`. */
export const useNewDocumentDrafts = (
  collection: string,
  folder: string
): { path: string }[] => {
  const schema = useCollectionSchema(collection);
  const ids = useNewDocumentIds();
  return useMemo(() => {
    if (!schema) return [];
    const directory = directoryOf(schema, folder);
    return ids
      .filter((id) => parentOf(id) === directory)
      .map((id) => ({ path: id }));
  }, [schema, folder, ids]);
};

export interface DraftCounts {
  /** How many of the paths hold unsaved edits. */
  documentsWithDraft: (paths: string[]) => number;
  /** How many unsaved copies sit anywhere under the folder. */
  newDraftsUnder: (folder: string) => number;
  /** How many documents hold unsaved edits anywhere under the folder, unsaved copies included. */
  draftsUnder: (folder: string) => number;
}

export const useDraftCounts = (collection: string): DraftCounts => {
  const schema = useCollectionSchema(collection);
  const unsaved = useUnsavedFormIds();
  const created = useNewDocumentIds();
  return useMemo(() => {
    const under = (ids: readonly FormId[], folder: string) =>
      schema
        ? ids.filter((id) => isUnder(id, directoryOf(schema, folder))).length
        : 0;
    return {
      documentsWithDraft: (paths) =>
        paths.filter((path) => unsaved.includes(toFormId(path))).length,
      newDraftsUnder: (folder) => under(created, folder),
      draftsUnder: (folder) => under(unsaved, folder),
    };
  }, [schema, unsaved, created]);
};

export interface ReferrerLookup {
  referrers: DocumentReferrer[];
  /** False when the provider lookup failed, so no saved referrer is listed. */
  checked: boolean;
  /** False when the scan of unsaved edits failed, so no unsaved referrer is listed. */
  unsavedChecked: boolean;
}

/** Lists each document once. A non-empty unsaved title wins over the saved one. The target is never listed. */
const mergeReferrers = (
  target: string,
  saved: readonly DocumentReferrer[],
  unsaved: readonly UnsavedReferrer[]
): DocumentReferrer[] => {
  const edits = new Map(unsaved.map((referrer) => [referrer.path, referrer]));
  const merged = saved.map((referrer) => ({
    ...referrer,
    ...edits.get(referrer.path),
  }));
  const known = new Set(merged.map(({ path }) => path));
  const added = unsaved
    .filter(({ path }) => !known.has(path))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const result: DocumentReferrer[] = [];
  let next = 0;
  for (const referrer of merged) {
    for (
      let add = added[next];
      add !== undefined && add.path < referrer.path;
      add = added[++next]
    ) {
      result.push(add);
    }
    result.push(referrer);
  }
  return [...result, ...added.slice(next)].filter(
    ({ path }) => path !== target
  );
};

export interface CollectionActions {
  renameDocument(from: string, to: string): Promise<RenameResult>;
  deleteDocument(path: string): Promise<void>;
  /** Never rejects. A failed provider lookup or unsaved-edits scan resolves with that half unchecked. */
  referrersOf(path: string): Promise<ReferrerLookup>;
  createFolder(folder: string): Promise<FolderSummary>;
  renameFolder(from: string, to: string): Promise<RenameFolderResult>;
  deleteFolder(folder: string): Promise<{ deleted: string[] }>;
  /**
   * Stores a new-document draft at `to`, seeded with the saved values of `from`.
   * Nothing is written to the provider. The caller opens the document route.
   */
  duplicateDocument(from: string, to: string): Promise<void>;
  /**
   * Stores a new-document draft at `path`, seeded with the defaults of the collection's fields
   * or of the chosen template. A `templates` collection needs a template, a `fields` collection
   * refuses one. Nothing is written to the provider. The caller opens the document route.
   */
  createDocument(path: string, template?: string): Promise<void>;
}

/** The extension of a new file: the first format of the collection, the one indexing uses. */
export const extensionOfNewDocument = (collection: CollectionSchema): string =>
  FORMAT_EXTENSIONS[collectionFormats(collection.format)[0]];

const invalidateCollection = (
  queryClient: QueryClient,
  collection: string,
  branch: string | undefined,
  touched: readonly string[],
  otherCollectionsChanged: boolean
) => {
  const touchedPaths = new Set(touched);
  const listPrefix = contentKeys.list(collection, branch);
  void queryClient.invalidateQueries({ queryKey: listPrefix });
  void queryClient.invalidateQueries({
    predicate: ({ queryKey }) => {
      const [scope, kind, type, , pathOrBranch, documentBranch] = queryKey;
      if (scope !== 'tina' || kind !== 'content') return false;
      if (type === 'document') {
        return (
          typeof pathOrBranch === 'string' &&
          touchedPaths.has(pathOrBranch) &&
          documentBranch === (branch ?? '')
        );
      }
      return (
        otherCollectionsChanged &&
        type === 'list' &&
        pathOrBranch === (branch ?? '')
      );
    },
  });
};

const requireOperation = <Operation>(
  operation: Operation | undefined
): Operation => {
  if (operation === undefined) throw new ContentError('forbidden');
  return operation;
};

const draftIdsUnder = (directory: string): FormId[] => {
  const { userId, branch } = readFormStore();
  return listStoredDraftIds(userId, branch).filter((id) =>
    isUnder(id, directory)
  );
};

// A rename the provider reports as done shows that a file held each old path, so
// a copy stored there as a new document is not one. Left marked, it would block
// the rename back after a failed move.
const unmarkMovedDrafts = (paths: readonly string[]) => {
  const { userId, branch } = readFormStore();
  for (const path of paths) {
    unmarkStoredDrafts(toFormId(path), userId, branch);
  }
};

// A file has moved from this path. A form with no file under it must not follow
// the file, so its values wait in storage for Resume. A form whose values cannot
// be stored stays in memory and follows the file.
const releaseMovedForms = (paths: readonly string[]) => {
  for (const path of paths) {
    const formId = toFormId(path);
    if (!hasNoFileUnder(readFormStore().forms[formId])) continue;
    if (keepFormText(formId)) releaseForm(formId);
  }
};

const newDraftIdsUnder = (directory: string): FormId[] => {
  const { userId, branch, forms } = readFormStore();
  const open = openFormIds(forms).filter((id) => {
    const scope = forms[id];
    return scope?.status === 'edited' && scope.isNew === true;
  });
  const stored = draftIdsUnder(directory).filter(
    (id) => readDraft(id, userId, branch)?.new === true
  );
  return [...new Set([...open, ...stored])].filter((id) =>
    isUnder(id, directory)
  );
};

export const useCollectionActions = (collection: string): CollectionActions => {
  const content: ContentProvider = useContentSlice();
  const runtime = use(TinaRuntimeContext);
  invariant(
    runtime,
    'collection-actions-outside-provider',
    'useCollectionActions must be used within a TinaProvider'
  );
  const schema = useCollectionSchema(collection);
  const queryClient = useQueryClient();
  const branch = useCurrentBranch();

  const refuseUnsavedReferrers = (isMoved: (path: string) => boolean) => {
    const referrers = findUnsavedReferrers(
      runtime.schema.collections,
      readUnsavedDocuments(),
      isMoved
    );
    if (referrers.length > 0) throw new UnsavedReferrersError(referrers);
  };

  const invalidate = (touched: readonly string[], rewrote: boolean) =>
    invalidateCollection(queryClient, collection, branch, touched, rewrote);

  // A delete or rename only marks a cached document as out of date, so a new
  // document at that name would open on the old file and set its draft aside.
  // Call it once the provider has found no file there. The cancel stops a read
  // that is already running from putting the old file back.
  const forgetFile = (path: string) => {
    const queryKey = contentKeys.document(collection, path, branch);
    if (!queryClient.getQueryState(queryKey)) return;
    void queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData(queryKey, null);
  };

  // A file moves to this path, and a cached read shows the old file there. A
  // stored draft equal to it then looks saved. A reset entry holds no data, and
  // the preview does not read it again, so remove each entry with no observer.
  const forgetRead = (path: string) => {
    const queryKey = contentKeys.document(collection, path, branch);
    queryClient.removeQueries({ queryKey, exact: true, type: 'inactive' });
    void queryClient.resetQueries({ queryKey, exact: true });
  };

  return {
    renameDocument: async (from, to) => {
      assertRenameTarget(to);
      refuseUnsavedReferrers((path) => path === from);
      const id = toFormId(from);
      if (hasNoFileUnder(readFormStore().forms[id]) && !keepFormText(id)) {
        throw new UnstoredEditsError();
      }
      return attempt(async () => {
        const result = await requireOperation(content.rename)(
          collection,
          from,
          to
        );
        forgetRead(to);
        releaseMovedForms([from]);
        unmarkMovedDrafts([from]);
        readFormStore().moveForm(toFormId(from), toFormId(to));
        invalidate(
          [from, to, ...result.referrers],
          result.referrers.length > 0
        );
        return result;
      });
    },

    deleteDocument: (path) =>
      attempt(async () => {
        await requireOperation(content.delete)(collection, path);
        readFormStore().discardStoredDraft(toFormId(path));
        invalidate([path], false);
      }),

    referrersOf: async (path) => {
      const lookup = await attempt(() =>
        requireOperation(content.referrers)(collection, path)
      ).then(
        (referrers) => ({ referrers, checked: true }),
        () => ({ referrers: [], checked: false })
      );
      try {
        const unsaved = findUnsavedReferrers(
          runtime.schema.collections,
          readUnsavedDocuments(),
          (reference) => reference === path
        );
        return {
          referrers: mergeReferrers(path, lookup.referrers, unsaved),
          checked: lookup.checked,
          unsavedChecked: true,
        };
      } catch {
        return {
          referrers: mergeReferrers(path, lookup.referrers, []),
          checked: lookup.checked,
          unsavedChecked: false,
        };
      }
    },

    createFolder: (folder) =>
      attempt(async () => {
        const created = await requireOperation(content.createFolder)(
          collection,
          folder
        );
        invalidate([], false);
        return created;
      }),

    renameFolder: async (from, to) => {
      const fromDirectory = schema ? directoryOf(schema, from) : from;
      const toDirectory = schema ? directoryOf(schema, to) : to;
      if (newDraftIdsUnder(toDirectory).length > 0) {
        throw new ContentError('name-taken');
      }
      refuseUnsavedReferrers((path) => isUnder(path, fromDirectory));
      const unstored = await attempt(async () => {
        const { forms, collections } = readFormStore();
        const blocked: UnstoredDocument[] = [];
        for (const id of openFormIds(forms)) {
          if (!isUnder(id, fromDirectory) || !hasNoFileUnder(forms[id])) {
            continue;
          }
          if (keepFormText(id)) continue;
          // With no file at the path, no file moves and the form keeps its text.
          const owner = collections[id] ?? collection;
          const file = await content.get(owner, id);
          if (!file) continue;
          const { title } = file.document;
          blocked.push({
            collection: owner,
            path: id,
            ...(typeof title === 'string' && title ? { title } : {}),
          });
        }
        return blocked;
      });
      if (unstored.length > 0) throw new UnstoredEditsError(unstored);
      return attempt(async () => {
        const result = await requireOperation(content.renameFolder)(
          collection,
          from,
          to
        );
        for (const pair of result.moved) forgetRead(pair.to);
        const movedFiles = new Set(result.moved.map((pair) => pair.from));
        releaseMovedForms([...movedFiles]);
        unmarkMovedDrafts([...movedFiles]);
        const store = readFormStore();
        // A stored copy stays marked new when the browser refuses the rewrite.
        const copies = newDraftIdsUnder(fromDirectory)
          .filter((path) => !movedFiles.has(path))
          .map((path) => ({
            from: path,
            to: `${toDirectory}${path.slice(fromDirectory.length)}`,
          }));
        // No file moved to these paths, and the folder did not exist before.
        for (const copy of copies) forgetFile(copy.to);
        const pairs = [...result.moved, ...copies];
        for (const pair of pairs) {
          store.moveForm(toFormId(pair.from), toFormId(pair.to));
        }
        invalidate(
          [
            ...pairs.flatMap((pair) => [pair.from, pair.to]),
            ...result.referrers,
          ],
          result.referrers.length > 0
        );
        return result;
      });
    },

    deleteFolder: (folder) =>
      attempt(async () => {
        const result = await requireOperation(content.deleteFolder)(
          collection,
          folder
        );
        const directory = schema ? directoryOf(schema, folder) : folder;
        const gone = new Set<string>([
          ...result.deleted,
          ...newDraftIdsUnder(directory),
        ]);
        for (const path of gone) {
          readFormStore().discardStoredDraft(toFormId(path));
        }
        invalidate([...gone], false);
        return result;
      }),

    duplicateDocument: (from, to) =>
      attempt(async () => {
        requireOperation(content.create);
        if (
          !isValidFileName(nameOf(to), extensionOf(nameOf(from))) ||
          parentOf(to) !== parentOf(from) ||
          extensionOf(nameOf(to)) !== extensionOf(nameOf(from))
        ) {
          throw new ContentError('invalid-path');
        }
        if ((await content.get(collection, to)) !== null) {
          throw new ContentError('name-taken');
        }
        assertNoDraft(to);
        const original = await content.get(collection, from);
        if (!original || !schema) throw new ContentError('not-found');
        const shape = documentShapeOf(schema, original.document[TEMPLATE_KEY]);
        if (!shape) {
          throw new ContentError(
            'invalid-template',
            'This document names no template of this collection, so it cannot be duplicated.'
          );
        }
        const values = ingestShape(original.document, shape, {
          documentPath: to,
          registry: runtime.registry,
        });
        assertNoDraft(to);
        forgetFile(to);
        const stored = readFormStore().storeNewDocumentDraft(
          toFormId(to),
          values
        );
        if (stored !== 'ok') {
          throw new ContentError('draft-not-stored');
        }
      }),

    createDocument: (path, template) =>
      attempt(async () => {
        requireOperation(content.create);
        if (!schema) throw new ContentError('not-found');
        const shape = documentShapeOf(schema, template);
        if (!shape || (template !== undefined && !schema.templates)) {
          throw new ContentError('invalid-template');
        }
        const root = directoryOf(schema, '');
        if (
          !isValidFileName(nameOf(path), extensionOfNewDocument(schema)) ||
          !(parentOf(path) === root || isUnder(parentOf(path), root))
        ) {
          throw new ContentError('invalid-path');
        }
        assertNoDraft(path);
        if (await content.get(collection, path)) {
          throw new ContentError('name-taken');
        }
        const defaultItem = schema.templates?.find(
          (candidate) => candidate.name === template
        )?.defaultItem;
        const seeded = seedItem(defaultItem, shape.fields, {
          documentPath: path,
          registry: runtime.registry,
        });
        const values =
          shape.template === undefined
            ? seeded
            : { [TEMPLATE_KEY]: shape.template, ...seeded };
        assertNoDraft(path);
        forgetFile(path);
        const stored = readFormStore().storeNewDocumentDraft(
          toFormId(path),
          values
        );
        if (stored !== 'ok') {
          throw new ContentError('draft-not-stored');
        }
      }),
  };
};

/**
 * Refuses a name that holds a draft of this editor, open or stored, new or not.
 * Callers run it again right before they store, after their awaited lookups: a stale
 * create or Duplicate must not overwrite a draft that appeared meanwhile.
 */
const assertNoDraft = (path: string): void => {
  if (holdsAnyDraft(path)) throw new ContentError('name-taken');
};

const holdsAnyDraft = (path: string): boolean => {
  const { userId, branch, forms } = readFormStore();
  const id = toFormId(path);
  return (
    forms[id]?.status === 'edited' ||
    readDraft(id, userId, branch) !== undefined ||
    readWaitingDrafts(id, userId, branch).length > 0
  );
};

/**
 * Refuses a rename that would replace an edited form or take a new document's draft.
 * It allows a saved document's stored edits, because the move keeps both copies.
 * The editor uses this to get back edits that a failed rename left behind.
 */
const assertRenameTarget = (path: string): void => {
  const { userId, branch, forms } = readFormStore();
  const id = toFormId(path);
  if (
    forms[id]?.status === 'edited' ||
    readDraft(id, userId, branch)?.new ||
    readWaitingDrafts(id, userId, branch).some((copy) => copy.new)
  ) {
    throw new ContentError('name-taken');
  }
};
