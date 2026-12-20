import { defineClientPlugin } from '../../../client';
import {
  ABSENT_OBJECT_KEY,
  isAbsentObject,
  visibleObject,
} from '../../../core/form/absent';
import { digestObject, ingestObject } from '../../../core/form/ingest';
import { joinAddress, validateFieldTree } from '../../../core/validation';
import {
  absentObjectValue,
  asObjectFieldSchema,
  isPlainObject,
  objectSchema,
} from './object-field.schema';
import { ObjectDrillIn, ObjectField } from './object-field.ui';

export default defineClientPlugin({
  field: {
    Component: ObjectField,
    DrillInComponent: ObjectDrillIn,
    metadata: {
      layout: 'block',
      labelable: false,
      drillable: true,
      // An explicit `display` wins above level 3. From level 3 an object always drills in.
      drillsIn: (node) => {
        const { display } = asObjectFieldSchema(node);
        return display === undefined ? undefined : display === 'drillIn';
      },
    },
    absentValue: absentObjectValue,
    isEmpty: (value: unknown) => value == null || isAbsentObject(value),
    schema: objectSchema,
    parse: (stored: unknown, node, context) => {
      const value = stored ?? {};
      if (!isPlainObject(value)) return value;
      const { fields } = asObjectFieldSchema(node);
      const parsed = ingestObject(value, fields, context, true);
      const missing = fields
        .filter((f) => {
          const descriptor = context.registry.get(f.type);
          return (
            value[f.name] === undefined &&
            parsed[f.name] === null &&
            (descriptor?.defaultValue !== undefined ||
              descriptor?.isEqual !== undefined)
          );
        })
        .map((f) => f.name);
      if (missing.length) parsed[ABSENT_OBJECT_KEY] = missing;
      return parsed;
    },
    // serialize keeps a wrong-shape stored value as it is; the pre-save
    // schema check then blocks the save until the editor clears the value
    // (ADR-012: never throw on open).
    serialize: (value: unknown, node, context) => {
      if (!isPlainObject(value)) return value;
      const { fields } = asObjectFieldSchema(node);
      const visible = visibleObject(value, fields, context.registry);
      if (!visible) return undefined;
      const stored = digestObject(visible, fields, context);
      return value[ABSENT_OBJECT_KEY] === true && !Object.keys(stored).length
        ? undefined
        : stored;
    },
    validateChildren: (value: unknown, node, address, registry, scope) => {
      const object = value ?? {};
      if (!isPlainObject(object)) return {};
      const field = asObjectFieldSchema(node);
      const errors: Record<string, string[]> = {};
      for (const subfield of field.fields) {
        const descriptor = registry.get(subfield.type);
        Object.assign(
          errors,
          validateFieldTree(
            subfield,
            descriptor,
            object[subfield.name],
            joinAddress(address, subfield.name),
            registry,
            { ...scope, siblings: object }
          )
        );
      }
      return errors;
    },
  },
});
