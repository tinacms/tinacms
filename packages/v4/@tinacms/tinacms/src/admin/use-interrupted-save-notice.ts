import { toast } from '@tinacms/ui/components/toast';
import { use, useEffect } from 'react';
import { branchSliceOf } from '../core/branch/contract';
import { TinaRuntimeContext } from '../editor/context';
import { useTinaStore } from '../editor/hooks';
import { clearSaveMarker, readSaveMarker } from './branch-save-marker';
import { blockedReason } from './shell-bars';

const TOAST_ID = 'interrupted-branch-save';

/** How long after it started a cut-off save may still make its branch. */
const MAY_STILL_LAND_MS = 15 * 60 * 1000;

/**
 * After a reload that cut off a save to a new branch, offers a switch to that branch once the
 * branch list shows it. The server may have finished the save, so the words only say it may have.
 */
export function useInterruptedSaveNotice(): void {
  const runtime = use(TinaRuntimeContext);
  const ready = useTinaStore((state) => {
    const slice = branchSliceOf(state);
    return slice?.mode === 'branches' && slice.listState === 'ready';
  });
  useEffect(() => {
    if (!ready || !runtime) return;
    const slice = branchSliceOf(runtime.store.getState());
    const marker = readSaveMarker();
    // A marker newer than this page load belongs to a save running in it.
    if (!slice || !marker || marker.startedAt >= performance.timeOrigin) return;
    const listed = slice.list.includes(marker.name);
    if (!listed && Date.now() - marker.startedAt < MAY_STILL_LAND_MS) return;
    clearSaveMarker();
    if (!listed || marker.name === (slice.current ?? slice.fallback)) return;
    toast({
      id: TOAST_ID,
      tone: 'info',
      title: `Your save to ${marker.name} may have finished`,
      text: 'The page reloaded while it ran.',
      duration: Number.POSITIVE_INFINITY,
      action: {
        label: 'Switch',
        onClick: () => {
          const blocked = blockedReason();
          if (blocked) {
            toast({
              id: `refused:${blocked}`,
              tone: 'warning',
              title: blocked,
            });
            return;
          }
          toast.dismiss(TOAST_ID);
          slice.switchTo(marker.name);
        },
      },
    });
  }, [ready, runtime]);
}
