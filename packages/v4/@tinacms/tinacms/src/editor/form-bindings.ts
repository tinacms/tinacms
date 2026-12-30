import type { FieldAddress } from '../core/field/address';
import type { TinaDocument } from '../core/schema/types';
import type { FormId } from '../form/form-store';

export interface FormBindings {
  /** Reveals the form's errors in place. Resolves false when the form is invalid. */
  validate: () => Promise<boolean>;
  getValues: () => TinaDocument;
  /** Writes back a saved value. Open levels follow their fields through the reseed after it. */
  setValue: (address: FieldAddress, value: unknown) => void;
  /** Writes an item mark or an absent-object sentinel. Its content stays the same, so no reseed follows. */
  settleValue: (address: FieldAddress, value: unknown) => void;
  /** Shows the Backend's messages on their fields. A later validation of the address clears them. */
  setServerErrors: (errors: Record<string, string[]>) => void;
  /** Lists the failing fields in the Errors pane. False when none fail. */
  blockOnErrors: () => boolean;
  reseedFields: () => void;
  /** Replaces every value with `values`, as a Discard does. */
  reset: (values: TinaDocument) => void;
  resetReveal: () => void;
}

// Bindings are read at each save step, so a form that mounts or unmounts mid-save is handled.
const mounted = new Map<FormId, FormBindings>();

export const registerFormBindings = (
  formId: FormId,
  bindings: FormBindings
): (() => void) => {
  mounted.set(formId, bindings);
  return () => {
    if (mounted.get(formId) === bindings) mounted.delete(formId);
  };
};

export const readFormBindings = (formId: FormId): FormBindings | undefined =>
  mounted.get(formId);
