import { defineClientPlugin } from '../../../client';
import { isAbsentObject } from '../../../core/form/absent';
import { digestDocument, ingestDocument } from '../../../core/form/ingest';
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
    isEmpty: (value: unknown) => {
      if (value == null) return true;
      if (!isPlainObject(value)) return false;
      if (isAbsentObject(value)) return true;
      return Object.keys(value).length === 0;
    },
    schema: objectSchema,
    // A stored value that is not an object stays as it is, so a save writes it
    // back unchanged (ADR-012: never throw on open).
    parse: (stored: unknown, node, context) => {
      const value = stored ?? {};
      if (!isPlainObject(value)) return value;
      return ingestDocument(value, asObjectFieldSchema(node).fields, context);
    },
    serialize: (value: unknown, node, context) => {
      if (!isPlainObject(value)) return value;
      if (isAbsentObject(value)) return undefined;
      const field = asObjectFieldSchema(node);
      return digestDocument(value, field.fields, context);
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
