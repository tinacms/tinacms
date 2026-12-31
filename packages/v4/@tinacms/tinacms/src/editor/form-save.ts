import { use, useCallback } from 'react';
import { useCheckMovedDocument } from './content-queries';
import { TinaRuntimeContext } from './context';
import { readFormBindings } from './form-bindings';
import { useFieldRegistry, useFormScope } from './hooks';
import { saveDocument } from './save-pipeline';

// Moving this hook to `hooks.ts` creates an import cycle through
// `content-queries.ts`.
export function useFormSave(): () => Promise<void> {
  const registry = useFieldRegistry();
  const runtime = use(TinaRuntimeContext);
  const scope = useFormScope('form-save-outside-provider', 'useFormSave');
  const { formId, path, collection, onSave, hooks } = scope;
  const validators = runtime?.validators;
  const check = useCheckMovedDocument();
  return useCallback(
    () =>
      saveDocument(
        {
          formId,
          path,
          collection,
          hooks,
          registry,
          validators: validators ?? new Map(),
        },
        () => readFormBindings(formId),
        { check, write: onSave }
      ),
    [formId, path, collection, hooks, registry, validators, onSave, check]
  );
}
