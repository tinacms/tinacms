import { toast } from '@tinacms/ui/components/toast';
import {
  type ConflictTarget,
  useTakeSavedVersion,
} from '../editor/save-conflict';
import type { FormId } from '../form/form-store';

export const showAlreadyIncluded = (formId: FormId) => {
  toast({
    id: `resumed:${formId}`,
    tone: 'neutral',
    title: 'This version already includes your edits.',
  });
};

/** `useTakeSavedVersion`, saying so when the saved version needs no Resume. */
export function useSettleWithSavedVersion() {
  const takeSavedVersion = useTakeSavedVersion();
  return async (target: ConflictTarget) => {
    const taken = await takeSavedVersion(target);
    if (taken === 'included') showAlreadyIncluded(target.formId);
    return taken;
  };
}
