import type { ComponentType } from 'react';
import type { ZodType } from 'zod';
import type { JsonValue } from '../json';
import type { FieldSchema, TinaDocument } from '../schema/types';
import type { FieldRegistry } from './registry';

export type FieldLayout = 'inline' | 'block';

/** The inline box a list card holds for one value, with the settings of the field's own widget. */
export type InlineBox =
  | { type: 'text'; placeholder?: string }
  | { type: 'number'; min?: number; max?: number; step?: number };

export interface FieldMetadata {
  layout?: FieldLayout;
  labelable?: boolean;
  drillable?: boolean;
  /**
   * For a drillable field: `true` drills in and `false` opens in place, at any
   * level. `undefined` opens in place above level 3 and drills in from level 3.
   */
  drillsIn?: (node: FieldSchema) => boolean | undefined;
  /**
   * For a single-value field: the kind of inline box a list card can hold in
   * place of the field's own widget. `undefined` keeps the widget.
   */
  inlineBox?: (node: FieldSchema) => InlineBox | undefined;
}

export interface FieldTransformContext {
  documentPath?: string;
  /**
   * This ingestion seeds a new item (ADR-029): a descriptor `defaultValue`
   * fills a field the seed does not state, including inside objects. A
   * loaded document never sets it, so its unstated subfields hold `null`.
   */
  seeding?: true;
  // A compound field reads this to parse, serialize, and validate its item
  // fields.
  registry: FieldRegistry;
}

export interface PluginValidationContext {
  node: FieldSchema;
  /**
   * Where this field instance sits in the document, as a dotted path from the
   * form root: `title`, or `authors.1.alias` for a field inside an array item.
   * The same schema node validates at many addresses, one for each item, so a
   * rule reads this to know which instance it has. The form also keys its
   * errors by address, so a message returned here lands under this field.
   */
  address: string;
}

/**
 * What a validator a collection attaches receives. A field-level rule sits in
 * a collection, so it also sees the fields around it.
 */
export interface FieldValidationContext extends PluginValidationContext {
  siblings: TinaDocument;
  values: TinaDocument;
  /**
   * Whether the field holds no content. A field type that cannot answer this
   * with a generic check declares `isEmpty` on its descriptor; the rich-text
   * field does, because an empty paragraph is an empty document.
   */
  isEmpty: (value: unknown) => boolean;
  /**
   * The amount `min` and `max` compare, and the noun for their message.
   * A string measures its length, an array its items, a number its own value.
   * `null` means this field type has no amount to compare.
   */
  measure: (value: unknown) => FieldMeasure | null;
}

/** What `min` and `max` compare for a field type, and the noun for a message. */
export interface FieldMeasure {
  amount: number;
  unit?: string;
}

/**
 * One validation rule. Return `null` when the value passes, or the message to
 * show under the field. Return an array to report more than one problem.
 *
 * `TContext` is `PluginValidationContext` for a rule a field plugin owns, and
 * `FieldValidationContext` for a validator a collection attaches, which also
 * sees the fields around it.
 */
export type Validate<TValue = unknown, TContext = PluginValidationContext> = (
  value: TValue,
  context: TContext
) => string | string[] | null;

/**
 * Builds a rule from the arguments a collection supplied. A factory is called
 * once per validation pass with the `args` of the field's `{ name, args }`
 * entry, and returns the `Validate` that then runs against the value, the way
 * `z.string().min(5)` takes `5` and gives back a check.
 *
 * Take every parameter through `args`; never hard-code a sibling name.
 */
export type ValidatorFactory = (
  ...args: JsonValue[]
) => Validate<unknown, FieldValidationContext>;

/** Every registered factory, keyed by the name a plugin declared it under. */
export type ValidatorRegistry = ReadonlyMap<string, ValidatorFactory>;

// What travels down a validation pass beside the field registry.
export interface ValidationScope {
  validators?: ValidatorRegistry;
  siblings?: TinaDocument;
  values?: TinaDocument;
}

/** A child below a field that its `fields` cannot name, as a form level. */
export interface ResolvedChild {
  label: string;
  fields: FieldSchema[];
  /** Where the child sits among its siblings, for document order. */
  order: number;
}

export interface FieldDescriptor<TValue = unknown, TStored = unknown> {
  Component: ComponentType;
  /** Draws a list of this field type in place of one row per item. */
  ListView?: ComponentType;
  /** Draws a drillable field where it drills in. Without it, the generic button shows. */
  DrillInComponent?: ComponentType;
  defaultValue?: TValue;
  /**
   * Form value for an absent stored field (`stored === undefined`). Takes
   * precedence over `defaultValue` and `null` during ingestion so a compound
   * field can populate nested paths without seeding defaults on save. A
   * compound skeleton must carry `__tina_absent__: true` (`core/form/absent.ts`):
   * the digest, the live preview and the post-save reconcile all recognize the
   * skeleton by that key.
   */
  absentValue?: (node: FieldSchema, context: FieldTransformContext) => TValue;
  metadata?: FieldMetadata;
  schema?: (node: FieldSchema) => ZodType;
  validate?: Validate<TValue>;
  /** Answers the built-in `required` validator for this field type. */
  isEmpty?: (value: TValue) => boolean;
  /** Answers the built-in `min` and `max` validators for this field type. */
  measure?: (value: TValue) => FieldMeasure | null;
  parse?: (
    stored: TStored,
    node: FieldSchema,
    context: FieldTransformContext
  ) => TValue;
  /**
   * Converts the form value back to the stored shape. Returning `undefined`
   * omits the document key or the scalar list item. Explicit null slots remain.
   */
  serialize?: (
    value: TValue,
    node: FieldSchema,
    context: FieldTransformContext
  ) => TStored | undefined;
  isEqual?: (
    a: TValue,
    b: TValue,
    node: FieldSchema,
    context: FieldTransformContext
  ) => boolean;
  /**
   * Resolves the segment below this field into a level, for a field whose
   * value holds children its schema does not name (ADR-009 §5 anchors).
   * `undefined` when the segment names no live child.
   */
  resolveChild?: (
    value: TValue,
    node: FieldSchema,
    segment: string,
    registry?: Pick<FieldRegistry, 'get'>
  ) => ResolvedChild | undefined;
  /** The value the preview reads, when the form value holds more than the document does. */
  toDocumentValue?: (
    value: TValue,
    node: FieldSchema,
    context: FieldTransformContext
  ) => unknown;
  // A compound field validates its own item fields and returns their
  // messages as address -> messages. Key them off `address`, not `node.name`
  // — a nested compound field is not addressed by its bare name.
  validateChildren?: (
    value: TValue,
    node: FieldSchema,
    address: string,
    registry: FieldRegistry,
    scope?: ValidationScope
  ) => Record<string, string[]>;
}
