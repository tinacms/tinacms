import {
  ContentError,
  type ContentProvider,
  type ListQuery,
  isProviderRefusalError,
} from '../../../core/content/contract';
import { currentBranchOf } from '../../../core/branch/contract';
import type { SliceSet, TinaStoreState } from '../../../core/plugin';
import { type TinaCloudClientOptions, createTinaCloudClient } from '../client';
import { toContentError } from './errors';
import { listDocuments, readDocument, titleOf } from './read';
import { toDocumentEntry, updateDocument } from './request';

// Branch is operational data the Data Layer owns (ADR-019, ADR-024), so with
// no branch in the store the slice uses the project's default branch.
export const createTinaCloudContentSlice =
  (options: TinaCloudClientOptions) =>
  (_set: SliceSet, get: () => TinaStoreState) => {
    const client = createTinaCloudClient(options);
    const branch = async (): Promise<string> => {
      const current = currentBranchOf(get());
      if (current) return current;
      const { defaultBranch } = await client.getProject();
      if (!defaultBranch) {
        throw new Error('The TinaCloud project has no default branch.');
      }
      return defaultBranch;
    };
    const content = {
      branches: {
        list: () => client.listBranches(),
        create: ({ name, from }: { name: string; from: string }) =>
          client.createBranch({ name, from }),
        defaultBranch: async () => (await client.getProject()).defaultBranch,
      },
      get: (collection, path) => readDocument(client, branch, collection, path),
      list: async (collection, query?: ListQuery) => {
        try {
          return await listDocuments(client, branch, collection, query);
        } catch (cause) {
          if (isProviderRefusalError(cause)) {
            throw new ContentError(cause.code, cause.message);
          }
          throw cause;
        }
      },
      update: async (collection, path, value, baseRef?, blockOrigins?) => {
        try {
          const document = await updateDocument(
            client,
            await branch(),
            collection,
            path,
            value,
            baseRef,
            blockOrigins
          );
          const title = titleOf(document._values);
          return {
            ...toDocumentEntry(document),
            ...(title === undefined ? {} : { title }),
          };
        } catch (cause) {
          throw toContentError(cause);
        }
      },
    } satisfies ContentProvider;
    return content;
  };
