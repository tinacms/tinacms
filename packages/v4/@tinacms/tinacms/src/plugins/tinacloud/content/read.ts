import type {
  DocumentConnection,
  DocumentEntry,
  DocumentSummary,
  ListQuery,
} from '../../../core/content/contract';
import { queryDocuments } from '../../../core/content/list-query';
import type { TinaCloudClient } from '../client';
import { toContentError } from './errors';
import {
  TinaCloudGraphQLError,
  fetchDocument,
  fetchDocumentPage,
} from './request';

// `relativePath` is the path inside the collection's configured `path`, so
// the difference is the collection's folder. A `relativePath` that is not a
// whole trailing segment of `path` gives the unrooted listing.
const collectionFolderOf = (path: string, relativePath: string): string =>
  relativePath !== '' && path.endsWith(`/${relativePath}`)
    ? path.slice(0, -(relativePath.length + 1))
    : '';

export const titleOf = (values: Record<string, unknown>): string | undefined =>
  typeof values.title === 'string' && values.title !== ''
    ? values.title
    : undefined;

/** Reads one document from TinaCloud. Every failure is a `ContentError`. */
export const readDocument = async (
  client: TinaCloudClient,
  branch: () => Promise<string>,
  collection: string,
  path: string
): Promise<DocumentEntry | null> => {
  try {
    const document = await fetchDocument(
      client,
      await branch(),
      collection,
      path
    );
    if (!document) return null;
    return { path: document._sys.path, document: document._values };
  } catch (cause) {
    const error = toContentError(cause);
    if (cause instanceof TinaCloudGraphQLError && error.code === 'not-found') {
      return null;
    }
    throw error;
  }
};

/**
 * Lists a collection from TinaCloud. A TinaCloud failure is a `ContentError`.
 * A `query` that is not valid, such as a foreign cursor, is a `ProviderRefusalError`.
 */
export const listDocuments = async (
  client: TinaCloudClient,
  branch: () => Promise<string>,
  collection: string,
  query?: ListQuery
): Promise<DocumentConnection> => {
  const summaries: DocumentSummary[] = [];
  let root = '';
  try {
    const target = await branch();
    let after: string | null = null;
    while (true) {
      const page = await fetchDocumentPage(client, target, collection, after);
      for (const { node } of page.edges) {
        const title = titleOf(node._values);
        root = collectionFolderOf(node._sys.path, node._sys.relativePath);
        summaries.push({
          path: node._sys.path,
          ...(title === undefined ? {} : { title }),
        });
      }
      const { hasNextPage, endCursor } = page.pageInfo;
      if (!hasNextPage || !endCursor || endCursor === after) break;
      after = endCursor;
    }
  } catch (cause) {
    throw toContentError(cause);
  }
  return queryDocuments({ summaries, root, query });
};
