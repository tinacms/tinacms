import { toast } from '@tinacms/ui/components/toast';
import { useEffect } from 'react';
import { openFormIds, useFormStore } from '../form/form-store';
import { keptNoticeId } from './use-kept-edits-notice';

export const storageWarningId = (path: string) => `storage-warning:${path}`;

// The paths that already warned, with the rename failure each last warned at.
export const warnedStorage = new Map<string, number | undefined>();

/**
 * Closes a path's toasts once nothing there needs them. These are the notice
 * that offers to open its form, and its storage warning. A rename or a discard
 * takes the form away. A branch or user switch leaves the toasts alone.
 */
export function useGoneFormToasts() {
  useEffect(
    () =>
      useFormStore.subscribe((next, prev) => {
        if (next.branch !== prev.branch || next.userId !== prev.userId) return;
        for (const path of openFormIds({ ...prev.forms, ...prev.failures })) {
          const left = prev.forms[path] && !next.forms[path];
          if (left) toast.dismiss(keptNoticeId(path));
          // A discard keeps the failure count, as storage may still be full.
          if (next.failures[path]) {
            // A count that starts over belongs to a document that has not warned.
            if (!prev.failures[path]) warnedStorage.delete(path);
            continue;
          }
          // Storing or moving a copy to the path can clear its count later.
          if (!left && !prev.failures[path]) continue;
          toast.dismiss(storageWarningId(path));
          warnedStorage.delete(path);
        }
      }),
    []
  );
}
