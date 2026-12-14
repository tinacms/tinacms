import { type FieldAddress, toFieldAddress } from '../field/address';
import type { FieldTransformContext } from '../field/contract';
import { fieldsOf, scalarItemOf } from '../schema/children';
import type { FieldSchema } from '../schema/types';

export const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
};

export type FieldEquality = (
  address: FieldAddress,
  a: unknown,
  b: unknown
) => boolean;

export const STRUCTURAL_EQUALITY: FieldEquality = (_address, a, b) =>
  sameValue(a, b);

const childrenOf = (node: FieldSchema): FieldSchema[] => {
  const item = scalarItemOf(node);
  return [
    ...(fieldsOf(node) ?? []),
    ...(node.templates?.flatMap((template) => template.fields) ?? []),
    ...(item ? [item] : []),
  ];
};

const holdsOwnEquality = (
  node: FieldSchema,
  registry: FieldTransformContext['registry']
): boolean =>
  childrenOf(node).some(
    (child) =>
      registry.get(child.type)?.isEqual !== undefined ||
      holdsOwnEquality(child, registry)
  );

export const fieldEqualityFor = (
  fields: FieldSchema[],
  context: FieldTransformContext
): FieldEquality => {
  const { registry } = context;
  const declared = new Map<FieldAddress, (a: unknown, b: unknown) => boolean>();
  for (const node of fields) {
    const descriptor = registry.get(node.type);
    const isEqual = descriptor?.isEqual;
    const serialize = descriptor?.serialize;
    const compound = fieldsOf(node) || node.templates || scalarItemOf(node);
    // A compound field compares what it writes, so a field nested in it
    // with its own equality (rich text) counts as unchanged the same way.
    const sameWritten =
      serialize && compound && (!isEqual || holdsOwnEquality(node, registry))
        ? (a: unknown, b: unknown) => {
            try {
              return sameValue(
                serialize(a, node, context),
                serialize(b, node, context)
              );
            } catch {
              return false;
            }
          }
        : undefined;
    if (isEqual) {
      declared.set(
        toFieldAddress(node.name),
        (a, b) => isEqual(a, b, node, context) || (sameWritten?.(a, b) ?? false)
      );
    } else if (sameWritten) {
      declared.set(toFieldAddress(node.name), sameWritten);
    }
  }
  if (declared.size === 0) return STRUCTURAL_EQUALITY;
  return (address, a, b) =>
    sameValue(a, b) || (declared.get(address)?.(a, b) ?? false);
};
