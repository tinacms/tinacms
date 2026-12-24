import {
  CONTENT_ERROR_MESSAGES,
  ContentError,
  type ContentSaveInput,
  type DocumentConnection,
  type DocumentEntry,
  DocumentValidationError,
  type ListQuery,
  ProviderRefusalError,
  isProviderRefusalCode,
  isProviderRefusalError,
} from '../../../core/content/contract';
import { invariant } from '../../../core/invariant';
import type { ServerSegment } from '../../../core/plugin';
import { requestContext } from '../../../server/request-context';
import { bearerTokenOf } from '../../../core/auth/bearer';
import { type TinaCloudOptions, createTinaCloudClient } from '../client';
import { TINACLOUD_PLUGIN_NAME } from '../name';
import { toContentError } from './errors';
import { listDocuments, readDocument } from './read';
import { createDocument, toDocumentEntry, updateDocument } from './request';

const asProviderRefusal = (cause: unknown): unknown => {
  if (isProviderRefusalError(cause)) return cause;
  const error = toContentError(cause);
  if (
    error.code === 'validation' &&
    error.fieldErrors &&
    Object.keys(error.fieldErrors).length > 0
  ) {
    return new DocumentValidationError(error.fieldErrors);
  }
  if (isProviderRefusalCode(error.code)) {
    return new ProviderRefusalError(error.code, error.message);
  }
  return cause;
};

const refusingKnownFailures = async <T>(run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch (cause) {
    throw asProviderRefusal(cause);
  }
};

// The deadline of the other server-side TinaCloud calls, and under the document
// queue's wait, so a stalled read frees the queue before the next call gives up.
const READ_TIMEOUT_MS = 10_000;

// A browser bundle can reach this module through the lazy `server` segment, so
// it imports no node module.
export const createTinaCloudContentServer = (options: TinaCloudOptions) => {
  const editorClient = (requestTimeoutMs?: number) => {
    const context = requestContext();
    invariant(
      context.authProvider === TINACLOUD_PLUGIN_NAME,
      'tinacloud-update-foreign-auth',
      `The tinaCloud() content write needs tinaCloud() as the auth provider, but "${context.authProvider ?? 'no plugin'}" provides auth. Remove the auth override, or use a content provider that matches it.`
    );
    return createTinaCloudClient({
      ...options,
      getToken: () => bearerTokenOf(context.request),
      requestTimeoutMs,
    });
  };
  const readerClient = () => editorClient(READ_TIMEOUT_MS);
  const branchOf = async (branch: string | undefined): Promise<string> => {
    if (branch) return branch;
    const { defaultBranch } = await readerClient().getProject();
    if (!defaultBranch) {
      throw new Error('The TinaCloud project has no default branch.');
    }
    return defaultBranch;
  };
  const resolveBranch = (branch: string | undefined): Promise<string> =>
    refusingKnownFailures(() => branchOf(branch));
  return {
    resolveBranch,
    get: async ({
      collection,
      path,
      branch,
    }: {
      collection: string;
      path: string;
      branch?: string;
    }): Promise<DocumentEntry | null> => {
      const client = readerClient();
      return refusingKnownFailures(() =>
        readDocument(client, () => branchOf(branch), collection, path)
      );
    },
    list: async ({
      collection,
      query,
      branch,
    }: {
      collection: string;
      query?: ListQuery;
      branch?: string;
    }): Promise<DocumentConnection> => {
      const client = readerClient();
      return refusingKnownFailures(() =>
        listDocuments(client, () => branchOf(branch), collection, query)
      );
    },
    update: async ({
      collection,
      path,
      value,
      branch,
      baseRef,
      blockOrigins,
    }: ContentSaveInput) => {
      const target = await resolveBranch(branch);
      const document = await refusingKnownFailures(() =>
        updateDocument(
          editorClient(),
          target,
          collection,
          path,
          value,
          baseRef,
          blockOrigins
        )
      );
      return toDocumentEntry(document);
    },
    create: async ({ collection, path, value, branch }: ContentSaveInput) => {
      const target = await resolveBranch(branch);
      const client = editorClient();
      const reader = readerClient();
      const document = await refusingKnownFailures(async () => {
        const existing = await readDocument(
          reader,
          async () => target,
          collection,
          path
        );
        if (existing) {
          throw new ContentError(
            'name-taken',
            CONTENT_ERROR_MESSAGES['name-taken']
          );
        }
        return createDocument(client, target, collection, path, value);
      });
      return { path: document._sys.path, document: document._values };
    },
  } satisfies ServerSegment;
};

export type TinaCloudContentServer = ReturnType<
  typeof createTinaCloudContentServer
>;
