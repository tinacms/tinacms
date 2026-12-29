import type { JsonValue } from '../json';
import type { FieldTypes } from './field-types';

/**
 * A rule attached to one field, by the name a plugin registered it under.
 *
 * `args` configures the rule and is passed to its factory, so it holds plain
 * JSON and never a function: `compileSchema` writes this entry into
 * `tina-lock.json`. The build fails on a name no installed plugin registers.
 *
 * Prefer a plugin's typed helper over writing this by hand:
 * `validators: [min(3)]` rather than `validators: [{ name: 'min', args: [3] }]`.
 */
export interface ValidatorRef {
  name: string;
  args?: JsonValue[];
}

/** Whether a field carries a validator, by the name it was registered under. */
export const hasValidator = (
  node: { validators?: ValidatorRef[] },
  name: string
): boolean => (node.validators ?? []).some((ref) => ref.name === name);

/**
 * A form hook attached to one collection, by the name a plugin registered it
 * under. Same rules as `ValidatorRef`: `args` is plain JSON, it lands in
 * `tina-lock.json`, and the build fails on a name no installed plugin registers.
 */
export interface HookRef {
  name: string;
  args?: JsonValue[];
}

export interface BaseFieldSchema {
  name: string;
  label?: string;
  description?: string;
  defaultValue?: Exclude<JsonValue, null>;
  hidden?: boolean;
  /** The field shows its value and cannot be edited. It also drops out of the Tab order. */
  disabled?: boolean;
  /** Says why the field is disabled. It shows under the control, apart from the description. */
  disabledNote?: string;
  /** The field shows its value, takes focus and cannot be edited. */
  readOnly?: boolean;
  validators?: ValidatorRef[];
}

// ADR-017 §3: a template is a named fieldset. A field plugin extends it with
// its own options, as rich-text does for MDX embeds.
export interface TemplateSchema {
  name: string;
  label?: string;
  fields: FieldDefinition[];
  defaultItem?: TinaDocument;
}

/**
 * A field as an author writes it: `{ type: 'string', name: 'title' }`. The
 * `type` decides which options the field takes.
 */
export type FieldDefinition = {
  // The key wins over a plugin that types its own `type` as any string.
  [Type in keyof FieldTypes]: FieldTypes[Type] & { type: Type };
}[keyof FieldTypes];

/**
 * A `t` helper for a single-value field. An array's `of` refuses `hidden` and
 * `description`, so the result keeps whether the author set them.
 */
export type ValueFieldHelper<Schema extends BaseFieldSchema> = <
  Hidden extends boolean | undefined = undefined,
  Description extends string | undefined = undefined,
>(
  config: Omit<Schema, 'type' | 'hidden' | 'description'> & {
    hidden?: Hidden;
    description?: Description;
  }
) => Schema & { hidden?: Hidden; description?: Description };

/** A field of any type, as the runtime reads it from a config or the lock. */
export interface FieldSchema extends BaseFieldSchema {
  type: string;
  isBody?: boolean;
  templates?: TemplateSchema[];
  collections?: string[];
}

export const COLLECTION_FORMATS = ['md', 'mdx', 'json', 'yaml'] as const;

export type CollectionFormat = (typeof COLLECTION_FORMATS)[number];

export const FORMAT_EXTENSIONS: Record<CollectionFormat, string> = {
  md: '.md',
  mdx: '.mdx',
  json: '.json',
  yaml: '.yaml',
};

export const collectionFormats = (
  format: CollectionBase['format']
): CollectionFormat[] => (Array.isArray(format) ? format : [format]);

export const formatForPath = (
  documentPath: string
): CollectionFormat | undefined => {
  const lowerPath = documentPath.toLowerCase();
  return COLLECTION_FORMATS.find((format) =>
    lowerPath.endsWith(FORMAT_EXTENSIONS[format])
  );
};

/** Each switch defaults to true. A false switch hides the action and the server refuses it. */
export interface AllowedActions {
  /** False also hides Duplicate, and the server refuses every create. */
  canCreate?: boolean;
  canDelete?: boolean;
  /** Counts only when `canCreate` is on. The server cannot tell a Duplicate from a create, so only the UI reads it. */
  canDuplicate?: boolean;
  canCreateFolder?: boolean;
  canCreateNestedFolder?: boolean;
}

export const ALLOWED_ACTION_NAMES = [
  'canCreate',
  'canDelete',
  'canDuplicate',
  'canCreateFolder',
  'canCreateNestedFolder',
] as const satisfies readonly (keyof AllowedActions)[];

export interface CollectionHelp {
  /** Must start with `https://` or `http://`. The build fails on anything else. */
  url: string;
  /**
   * Names the link for its tooltip and its accessible name. The Admin UI
   * shows "Open help" when `label` is unset or blank.
   */
  label?: string;
}

export const HELP_KEY_NAMES = [
  'url',
  'label',
] as const satisfies readonly (keyof CollectionHelp)[];

/** The one scheme rule a help url must match, shared by the codegen assertion and the Admin UI's runtime guard. */
export const HELP_URL_PATTERN = /^https?:\/\/\S/i;

export interface CollectionBase {
  name: string;
  label?: string;
  path?: string;
  format: CollectionFormat | CollectionFormat[];
  hooks?: HookRef[];
  allowedActions?: AllowedActions;
  /** Shown above the collection's table at its top level. */
  description?: string;
  /**
   * True leaves the collection out of the Admin UI lists (ADR-032). Its
   * documents still open by URL, save and resolve through the API.
   * This is not access control.
   */
  hidden?: boolean;
  /**
   * A (?) link in the collection's header bar, to the team's own
   * documentation (ADR-032). The build fails on a url that does not start
   * with `https://` or `http://`, or on a key other than `url` and `label`.
   */
  help?: CollectionHelp;
}

export type CollectionSchema = CollectionBase &
  (
    | { fields: FieldDefinition[]; templates?: undefined }
    | { templates: TemplateSchema[]; fields?: undefined }
  );

export type DocumentShape = CollectionBase & {
  fields: FieldDefinition[];
  template?: string;
  templates?: undefined;
};

/** True when the Admin UI lists the collection. */
export const isListedCollection = (collection: CollectionSchema): boolean =>
  collection.hidden !== true;

export type TinaDocument = Record<string, unknown>;
