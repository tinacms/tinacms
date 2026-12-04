import type {
  FieldDescriptor,
  FieldMeasure,
  FieldValidationContext,
  PluginValidationContext,
  ValidationScope,
} from './field/contract';
import type { FieldRegistry } from './field/registry';
import { invariant } from './invariant';
import { nestedValuesOf } from './schema/children';
import type { FieldSchema } from './schema/types';
import { isRecord } from '../utils/is-record';

export interface ValidateFieldOptions extends ValidationScope {
  address?: string;
}

// An editor cannot see, or cannot change, a hidden, disabled or read-only
// field, so it never blocks Save, and the Backend skips it the same way. Its
// children are not checked either.
export const isSkippedField = (node: FieldSchema): boolean =>
  Boolean(node.hidden) || node.disabled === true || node.readOnly === true;

// The one address join: the form and the Backend key errors the same way.
export const joinAddress = (prefix: string, key: string | number): string =>
  prefix ? `${prefix}.${key}` : String(key);

// What `required` means when a field type declares no `isEmpty` of its own.
export const isEmptyValue = (value: unknown): boolean => {
  if (value == null || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (value instanceof Date) return false;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
};

// What `min` and `max` compare when a field type declares no `measure`.
export const measureValue = (value: unknown): FieldMeasure | null => {
  if (typeof value === 'string') {
    return { amount: value.length, unit: 'characters' };
  }
  if (Array.isArray(value)) return { amount: value.length, unit: 'items' };
  if (typeof value === 'number') return { amount: value };
  return null;
};

const flattenRuleReturnMessage = (
  result: string | string[] | null
): string[] => {
  if (result === null) return [];
  return Array.isArray(result) ? result : [result];
};

export const validateField = (
  node: FieldSchema,
  descriptor: FieldDescriptor | undefined,
  value: unknown,
  options: ValidateFieldOptions = {}
): string[] => {
  const errors: string[] = [];

  // declarative validation via the schema (i.e min, max, required)
  const schema = descriptor?.schema?.(node);
  if (schema) {
    const result = schema.safeParse(value);
    if (!result.success) {
      errors.push(...result.error.issues.map((issue) => issue.message));
    }
  }

  // imperative validation via the `validate` function on a field plugin
  const context: PluginValidationContext = {
    node,
    address: options.address ?? node.name,
  };
  if (descriptor?.validate) {
    errors.push(
      ...flattenRuleReturnMessage(descriptor.validate(value, context))
    );
  }
  // custom validation via the `validators` listed on the field
  const fieldContext: FieldValidationContext = {
    ...context,
    siblings: options.siblings ?? {},
    values: options.values ?? {},
    isEmpty: (candidate) =>
      descriptor?.isEmpty?.(candidate) ?? isEmptyValue(candidate),
    measure: (candidate) =>
      descriptor?.measure?.(candidate) ?? measureValue(candidate),
  };
  for (const ref of node.validators ?? []) {
    const factory = options.validators?.get(ref.name);
    invariant(
      factory,
      'validator-unknown',
      `Field "${context.address}" lists the validator "${ref.name}", but no plugin registers it.`
    );
    const validate = factory(...(ref.args ?? []));
    errors.push(...flattenRuleReturnMessage(validate(value, fieldContext)));
  }
  return errors;
};

// Recurses into a compound field's own `validateChildren`, so a nested
// compound field (an array inside an array) validates at any depth.
//
// This does not roll a child's message onto its ancestors. react-hook-form
// coerces a `useFieldArray` address into a plain array of item errors, and
// drops any sibling `type`/`message` there. `useFieldErrors`
// (`editor/hooks.ts`) rolls messages up instead, by reading the tree with
// `collectFieldErrorMessages`.
export const validateFieldTree = (
  node: FieldSchema,
  descriptor: FieldDescriptor | undefined,
  value: unknown,
  address: string,
  registry: FieldRegistry,
  scope: ValidationScope = {}
): Record<string, string[]> => {
  const errors: Record<string, string[]> = {};
  if (isSkippedField(node)) return errors;
  const messages = validateField(node, descriptor, value, {
    ...scope,
    address,
  });
  if (messages.length > 0) errors[address] = messages;
  const childErrors = descriptor?.validateChildren?.(
    value,
    node,
    address,
    registry,
    scope
  );
  for (const [childAddress, childMessages] of Object.entries(
    childErrors ?? {}
  )) {
    if (childMessages.length > 0) errors[childAddress] = childMessages;
  }
  return errors;
};

// The addresses whose rules can depend on a sibling, so the form knows what to
// validate again when another field changes. `selfContained` names the rules
// that read their own value alone: a field carrying only those needs no
// refresh, because react-hook-form already refreshes the field being edited.
//
// Returns a flat list of addresses, including nested fields. Used to combat a
// bug that saw react-hook-form applying errors to stale fields.
export const addressesWithValidators = (
  fields: FieldSchema[],
  values: unknown,
  selfContained: ReadonlySet<string> = new Set(),
  prefix = '',
  registry?: Pick<FieldRegistry, 'get'>
): string[] => {
  const ownAddress = (node: FieldSchema, address: string): string[] =>
    (node.validators ?? []).some((ref) => !selfContained.has(ref.name))
      ? [address]
      : [];
  return fields.flatMap((node) => {
    const address = joinAddress(prefix, node.name);
    const value = isRecord(values) ? values[node.name] : undefined;
    const children = nestedValuesOf(node, value).flatMap((nested) => {
      const at =
        nested.index === undefined
          ? address
          : joinAddress(address, nested.index);
      return 'field' in nested
        ? ownAddress(nested.field, at)
        : addressesWithValidators(
            nested.fields,
            nested.value,
            selfContained,
            at,
            registry
          );
    });
    // Children only a field's descriptor can name, such as rich-text anchors.
    const resolveChild = registry?.get(node.type)?.resolveChild;
    const resolved =
      resolveChild && isRecord(value)
        ? Object.keys(value).flatMap((key) => {
            const child = resolveChild(value, node, key, registry);
            return child
              ? addressesWithValidators(
                  child.fields,
                  value[key],
                  selfContained,
                  joinAddress(address, key),
                  registry
                )
              : [];
          })
        : [];
    return [...ownAddress(node, address), ...children, ...resolved];
  });
};
