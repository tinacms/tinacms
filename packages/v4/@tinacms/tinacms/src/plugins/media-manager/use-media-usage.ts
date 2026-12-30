import { useQuery } from '@tanstack/react-query';
import { isSearchProvider } from '../../core/search/contract';
import { useCurrentBranch } from '../../editor/content-queries';
import {
  useMediaSlice,
  useOptionalContentSlice,
  useTinaStore,
} from '../../editor/hooks';
import { readDraft, readWaitingDrafts } from '../../form/drafts';
import {
  type FormId,
  readFormStore,
  toDocument,
  useFormStore,
  useUnsavedFormIds,
} from '../../form/form-store';
import {
  type MediaUsage,
  type MediaUsageDeps,
  type UnsavedDocument,
  findMediaUsage,
} from './media-usage';

export const MEDIA_USAGE_STALE_MS = 30_000;

export const mediaUsageKey = (
  branch: string,
  paths: readonly string[],
  unsavedIds: readonly string[],
  unsavedValues: string
) => [
  'tina',
  'media',
  'usage',
  branch,
  [...paths].sort(),
  [...unsavedIds].sort(),
  unsavedValues,
];

/** One entry per document, with the open form's values or live draft and every waiting copy. */
export const readUnsavedDocuments = (
  ids: readonly FormId[]
): UnsavedDocument[] => {
  const { forms, userId, branch } = readFormStore();
  return ids.flatMap((id) => {
    const open = forms[id];
    const live = open
      ? toDocument(open.values)
      : readDraft(id, userId, branch)?.values;
    const waiting = readWaitingDrafts(id, userId, branch);
    const copies = [live, ...waiting.map(({ values }) => values)];
    return [{ path: id, title: id, values: { copies } }];
  });
};

/**
 * Where each path is used. Shares one lookup per branch and path set for 30 s,
 * so the details line and the delete confirm read the same result.
 */
export function useMediaUsage(paths: readonly string[], enabled: boolean) {
  const media = useMediaSlice();
  const content = useOptionalContentSlice();
  const search = useTinaStore((state) => state.search);
  const branch = useCurrentBranch() ?? '';
  const unsavedIds = useUnsavedFormIds();
  // A dirty form keeps its id as it gains a reference, so the key must follow its values.
  const unsavedValues = useFormStore(() =>
    JSON.stringify(readUnsavedDocuments(unsavedIds).map(({ values }) => values))
  );
  return useQuery<MediaUsage>({
    queryKey: mediaUsageKey(branch, paths, unsavedIds, unsavedValues),
    enabled: enabled && paths.length > 0,
    staleTime: MEDIA_USAGE_STALE_MS,
    queryFn: ({ signal }) => {
      const deps: MediaUsageDeps = {
        resolveUrl: (path) => media.resolveUrl(path),
        search: isSearchProvider(search) ? search : null,
        content,
        unsaved: readUnsavedDocuments(unsavedIds),
      };
      return findMediaUsage(deps, paths, signal);
    },
  });
}
