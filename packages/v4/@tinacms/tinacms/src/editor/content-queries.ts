import {
  hashKey,
  skipToken,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { use, useCallback } from 'react';
import { currentBranchOf } from '../core/branch/contract';
import {
  ContentError,
  type ContentSaveInput,
  type ContentSaveResult,
  type DocumentEntry,
  type DocumentSummary,
  type ContentErrorCode,
  nodesOf,
  isContentRefusalCode,
  isProviderRefusalCode,
} from '../core/content/contract';
import { invariant } from '../core/invariant';
import {
  documentShapeOf,
  fieldsetsOf,
  fieldsOf,
  scalarItemOf,
  TEMPLATE_KEY,
} from '../core/schema/children';
import type { FieldRegistry } from '../core/field/registry';
import type {
  CollectionSchema,
  FieldSchema,
  TinaDocument,
} from '../core/schema/types';
import {
  type OpenForm,
  isEdited,
  isStaleTicket,
  takeScopeTicket,
  toDocument,
  toFormValues,
  useFormStore,
  valuesEqual,
} from '../form/form-store';
import { ingestShape } from '../core/form/ingest';
import { RpcError } from '../rpc/proxy';
import type { SaveTarget } from './save-pipeline';
import { type SavedDocument, TinaRuntimeContext } from './context';
import { isMissingRouteError } from './rpc-errors';
import {
  useContentSlice,
  useOptionalContentSlice,
  useRpcClient,
  useTinaStore,
} from './hooks';

// The branch is the last element, so `all()` still prefixes every key. A key
// built without a branch names the default branch.
export const contentKeys = {
  all: () => ['tina', 'content'] as const,
  list: (collection: string, branch?: string) => [
    ...contentKeys.all(),
    'list',
    collection,
    branch ?? '',
  ],
  document: (collection: string, path: string, branch?: string) => [
    ...contentKeys.all(),
    'document',
    collection,
    path,
    branch ?? '',
  ],
};

// Table pages sit under the collection's list key, after this part.
export const PAGE_KEY_PART = 'page';
export const LEVEL_KEY_PART = 'level';

export const useCurrentBranch = (): string | undefined =>
  useTinaStore(currentBranchOf);

export const CONTENT_STALE_TIME = 30_000;

const EMPTY_DOCUMENTS: DocumentSummary[] = [];

export interface CollectionDocuments {
  documents: DocumentSummary[];
  isLoading: boolean;
  error: Error | null;
}

export const useCollectionDocuments = (
  collection: string | undefined
): CollectionDocuments => {
  const content = useContentSlice();
  const branch = useCurrentBranch();
  const query = useQuery({
    queryKey: contentKeys.list(collection ?? '', branch),
    queryFn: collection
      ? async () => nodesOf(await content.list(collection))
      : skipToken,
    staleTime: CONTENT_STALE_TIME,
  });
  return {
    documents: query.data ?? EMPTY_DOCUMENTS,
    isLoading: query.isLoading,
    error: query.error,
  };
};

/** The file paths of every listed collection, and whether every list has been read. */
export const useCollectionsDocumentPaths = (
  collections: readonly string[]
): { paths: ReadonlySet<string>; settled: boolean } => {
  const content = useContentSlice();
  const branch = useCurrentBranch();
  const results = useQueries({
    queries: collections.map((collection) => ({
      queryKey: contentKeys.list(collection, branch),
      queryFn: async () => nodesOf(await content.list(collection)),
      staleTime: CONTENT_STALE_TIME,
    })),
  });
  return {
    paths: new Set(
      results.flatMap((result) => (result.data ?? []).map(({ path }) => path))
    ),
    settled: results.every((result) => result.isSuccess),
  };
};

export interface DocumentRead {
  entry: DocumentEntry | null;
  isLoading: boolean;
  error: Error | null;
}

export const useDocument = (
  collection: string | undefined,
  path: string | undefined
): DocumentRead => {
  const content = useContentSlice();
  const branch = useCurrentBranch();
  const query = useQuery({
    queryKey: contentKeys.document(collection ?? '', path ?? '', branch),
    queryFn:
      collection && path ? () => content.get(collection, path) : skipToken,
    staleTime: CONTENT_STALE_TIME,
  });
  return {
    entry: query.data ?? null,
    isLoading: query.isLoading,
    error: query.error,
  };
};

const upsertByPath = (
  summaries: DocumentSummary[],
  summary: DocumentSummary
): DocumentSummary[] => {
  const index = summaries.findIndex((cached) => cached.path === summary.path);
  if (index === -1) return [...summaries, summary];
  const next = [...summaries];
  next[index] = summary;
  return next;
};

export interface SaveDocumentInput {
  collection: string;
  path: string;
  value: TinaDocument;
  /** The document has no file yet, so Save creates it. */
  isNew?: boolean;
}

export type SavedEntry = DocumentEntry & SavedDocument;

export interface DocumentSave {
  save: (input: SaveDocumentInput) => Promise<SavedEntry>;
  isSaving: boolean;
}

interface ContentSaveSegments {
  content: {
    update: (input: ContentSaveInput) => Promise<ContentSaveResult>;
    create: (input: ContentSaveInput) => Promise<ContentSaveResult>;
  };
}

// A static host answers a route it lacks with 404 or 405, or with an HTML page.
const STATUS_ERROR_CODES: Partial<Record<number, ContentErrorCode>> = {
  401: 'unauthorized',
  403: 'forbidden',
};

// Whether a field at any depth lists a custom validator. It reads the schema,
// not the values, so an empty list still routes: every template, object field
// and `of` item counts.
const listsCustomValidator = (
  fields: readonly FieldSchema[],
  custom: ReadonlySet<string>
): boolean =>
  fields.some((node) => {
    if (node.validators?.some(({ name }) => custom.has(name))) return true;
    const children = [
      ...(fieldsOf(node) ?? []),
      ...(node.templates?.flatMap(({ fields: own }) => own) ?? []),
      ...(scalarItemOf(node) ? [scalarItemOf(node) as FieldSchema] : []),
    ];
    return listsCustomValidator(children, custom);
  });

const toServerSaveError = (cause: unknown): ContentError => {
  if (cause instanceof TypeError) {
    return new ContentError('network', cause.message);
  }
  if (!(cause instanceof RpcError)) {
    if (cause instanceof Error) {
      return new ContentError('backend-failure', cause.message);
    }
    return new ContentError('backend-failure', String(cause));
  }
  if (isContentRefusalCode(cause.code)) {
    return new ContentError(cause.code, cause.message);
  }
  if (cause.code === 'validation') {
    return new ContentError('validation', cause.message, cause.fieldErrors);
  }
  if (isMissingRouteError(cause)) {
    return new ContentError('server-route-missing', cause.message);
  }
  if (isProviderRefusalCode(cause.code)) {
    return new ContentError(cause.code, cause.message);
  }
  return new ContentError(
    STATUS_ERROR_CODES[cause.status] ?? 'backend-failure',
    cause.message
  );
};

export const useSaveDocument = (): DocumentSave => {
  const runtime = use(TinaRuntimeContext);
  invariant(
    runtime,
    'save-document-outside-provider',
    'useSaveDocument must be used within a TinaProvider'
  );
  const content = useContentSlice();
  const server = useRpcClient<ContentSaveSegments>({ url: runtime.rpcUrl });
  const queryClient = useQueryClient();
  const schemaOf = (collection: string) =>
    runtime.schema.collections.find(({ name }) => name === collection);
  const savesThroughServer = (collection: string): boolean => {
    const schema = schemaOf(collection);
    if (!schema) return false;
    return (
      schema.hooks?.some(({ name }) => runtime.serverHooks.has(name)) ===
        true ||
      fieldsetsOf(schema).some((fields) =>
        listsCustomValidator(fields, runtime.customValidators)
      )
    );
  };
  const saveThroughServer = async ({
    isNew,
    ...input
  }: SaveDocumentInput): Promise<SavedEntry> => {
    const branch = currentBranchOf(runtime.store.getState());
    const write = isNew ? server.content.create : server.content.update;
    try {
      const { entry, hookWarnings } = await write({
        ...input,
        ...(typeof branch === 'string' && branch ? { branch } : {}),
      });
      return { ...entry, hookWarnings };
    } catch (cause) {
      throw toServerSaveError(cause);
    }
  };
  const mutation = useMutation({
    mutationFn: async (input: SaveDocumentInput): Promise<SavedEntry> => {
      if (savesThroughServer(input.collection)) return saveThroughServer(input);
      if (input.isNew) {
        invariant(
          content.create,
          'content-create-missing',
          'This content provider cannot create documents'
        );
        const template = input.value[TEMPLATE_KEY];
        const hasTemplates =
          schemaOf(input.collection)?.templates !== undefined;
        return hasTemplates && typeof template === 'string'
          ? content.create(input.collection, input.path, input.value, template)
          : content.create(input.collection, input.path, input.value);
      }
      return content.update(input.collection, input.path, input.value);
    },
    onMutate: () => ({
      branch: currentBranchOf(runtime.store.getState()),
      ticket: takeScopeTicket(),
    }),
    onSuccess: (
      { document, hookWarnings, ...summary },
      { collection },
      { branch, ticket }
    ) => {
      if (ticket.user !== useFormStore.getState().userEpoch) return;
      queryClient.setQueryData<DocumentSummary[]>(
        contentKeys.list(collection, branch),
        (cached) => (cached ? upsertByPath(cached, summary) : undefined)
      );
      queryClient.setQueryData<DocumentEntry>(
        contentKeys.document(collection, summary.path, branch),
        { ...summary, document }
      );
      void queryClient.invalidateQueries({
        queryKey: [...contentKeys.list(collection, branch), PAGE_KEY_PART],
      });
      void queryClient.invalidateQueries({
        queryKey: [...contentKeys.list(collection, branch), LEVEL_KEY_PART],
      });
    },
  });
  return { save: mutation.mutateAsync, isSaving: mutation.isPending };
};

// Throws unless the file has the form's template and the values its edits
// started from.
const assertUnchangedFile = (
  file: TinaDocument,
  {
    schema,
    template,
    path,
    registry,
    form,
  }: {
    schema: CollectionSchema;
    template: string | undefined;
    path: string;
    registry: FieldRegistry;
    form: Extract<OpenForm, { status: 'edited' }>;
  }
): void => {
  const shape = documentShapeOf(schema, file[TEMPLATE_KEY]);
  if (!shape || shape.template !== template) {
    throw new ContentError('invalid-template');
  }
  const theirs = ingestShape(file, shape, { documentPath: path, registry });
  if (!valuesEqual(toFormValues(theirs), form.baseline, form.equal)) {
    throw new ContentError('conflict');
  }
};

/**
 * The `check` step of a save on the current branch (ADR-018 §4). It reads the
 * file of the document again. A file that differs from the baseline stops the
 * save. A different template also stops it.
 */
export const useCheckMovedDocument = (): ((
  target: Pick<SaveTarget, 'formId' | 'path' | 'collection'>,
  values: TinaDocument
) => Promise<void>) => {
  const runtime = use(TinaRuntimeContext);
  const reread = useRereadDocument();
  return useCallback(
    async ({ formId, path, collection }, values) => {
      const scope = useFormStore.getState().forms[formId];
      // The target can describe only one template. Look up the full collection by
      // name.
      const schema = runtime?.schema.collections.find(
        ({ name }) => name === collection.name
      );
      if (!isEdited(scope) || !runtime || !schema) return;
      const own = documentShapeOf(
        schema,
        toDocument(scope.values)[TEMPLATE_KEY]
      );
      // The target's shape names the template the save pins (`pinTemplate`).
      const sent = documentShapeOf(collection, values[TEMPLATE_KEY]);
      if (sent?.template !== own?.template) {
        throw new ContentError('invalid-template');
      }
      const ticket = takeScopeTicket();
      const stale = () => isStaleTicket(ticket);
      const file = await reread(schema.name, path, stale);
      if (stale()) throw new ContentError('conflict');
      if (!file) return;
      assertUnchangedFile(file.document, {
        schema,
        template: own?.template,
        path,
        registry: runtime.registry,
        form: scope,
      });
    },
    [runtime, reread]
  );
};

export const useInvalidateContent = (): (() => Promise<void>) => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: contentKeys.all() });
};

/**
 * Reads a document from the provider again, past the cache, on the current
 * branch. A fresh entry goes into the cache, so an open document shows it. A
 * failed read leaves the cache as it was, so the open document stays on screen.
 * A read that `stale` says is no longer wanted writes nothing and resolves null.
 */
export const useRereadDocument = (): ((
  collection: string,
  path: string,
  stale?: () => boolean
) => Promise<DocumentEntry | null>) => {
  const runtime = use(TinaRuntimeContext);
  const content = useOptionalContentSlice();
  const queryClient = useQueryClient();
  return useCallback(
    async (collection, path, stale = () => false) => {
      invariant(
        runtime && content,
        'reread-document-outside-provider',
        'useRereadDocument must be used within a TinaProvider with content'
      );
      const branch = currentBranchOf(runtime.store.getState());
      const queryKey = contentKeys.document(collection, path, branch);
      // A read already running would land after this one. It is left to end, not
      // cancelled, because other callers (the preview) wait on it too. It is
      // waited for unless it has paused for the network by then. Any other read
      // that lands before this one ends is newer, and stays.
      const cache = queryClient.getQueryCache();
      const running = cache.find({ queryKey, exact: true });
      const older =
        running?.state.fetchStatus === 'fetching' ? running : undefined;
      let olderLanded = false;
      older?.promise.then(
        () => {
          olderLanded = true;
        },
        () => {}
      );
      let landed = 0;
      const stop = cache.subscribe((event) => {
        if (
          event.type === 'updated' &&
          event.action.type === 'success' &&
          event.query.queryHash === hashKey(queryKey)
        ) {
          landed += 1;
        }
      });
      try {
        const entry = await content.get(collection, path);
        if (older && older.state.fetchStatus === 'fetching') {
          await older.promise.catch(() => {});
        }
        if (stale()) return null;
        if (landed > (olderLanded ? 1 : 0)) {
          return (
            queryClient.getQueryData<DocumentEntry | null>(queryKey) ?? null
          );
        }
        queryClient.setQueryData(queryKey, entry);
        return entry;
      } finally {
        stop();
      }
    },
    [runtime, content, queryClient]
  );
};
