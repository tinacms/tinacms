import { toast } from '@tinacms/ui/components/toast';
import { useEffect } from 'react';
import { openFormIds, useFormStore } from '../form/form-store';
import { keptNoticeId } from './use-kept-edits-notice';

export const storageWarningId = (path: string) => `storage-warning:${path}`;

/**
 * Closes the toasts about a path whose form left it, by a rename or a discard:
 * the notice that offers to open it, and its storage warning. A branch or user
 * switch drops forms too, and leaves the toasts alone.
 */
export function useGoneFormToasts() {
  useEffect(
    () =>
      useFormStore.subscribe((next, prev) => {
        if (next.branch !== prev.branch || next.userId !== prev.userId) return;
        for (const path of openFormIds(prev.forms)) {
          if (next.forms[path]) continue;
          toast.dismiss(keptNoticeId(path));
          // A discard keeps the failure count, as storage may still be full.
          if (prev.failures[path] && !next.failures[path]) {
            toast.dismiss(storageWarningId(path));
          }
        }
      }),
    []
  );
}
