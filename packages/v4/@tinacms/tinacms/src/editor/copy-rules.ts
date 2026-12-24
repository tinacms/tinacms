import type { FieldRegistry } from '../core/field/registry';
import { documentShapeOf } from '../core/schema/children';
import type { CollectionSchema } from '../core/schema/types';
import { toFormValues } from '../form/form-store';
import {
  type CopyRules,
  editFits,
  originTemplateOf,
} from '../form/template-fit';
import { seedItem } from '../plugins/fields/array/seed-item';

/** The rules for the waiting copies of a document that now uses `template`. */
export const copyRulesFor = (
  collection: CollectionSchema,
  template: unknown,
  path: string,
  registry: FieldRegistry
): CopyRules => ({
  fits: (copy, name) =>
    editFits(collection, originTemplateOf(copy), template, name),
  startOf: (copy) => {
    const origin = originTemplateOf(copy);
    const shape = documentShapeOf(collection, origin);
    if (!shape) return undefined;
    const defaultItem = collection.templates?.find(
      ({ name }) => name === origin
    )?.defaultItem;
    return toFormValues(
      seedItem(defaultItem, shape.fields, { documentPath: path, registry })
    );
  },
});
