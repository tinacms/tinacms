import type { ResolvedConfig, TinaSchema } from '../config';
import { fieldConflictError, overridesFieldKey } from '../core/field/registry';
import { hookProvidersOf } from '../core/form/hooks';
import { invariant } from '../core/invariant';
import { capabilityProvider } from '../core/mount';
import { composeOverridableRegistry } from '../core/overridable-registry';
import { SEARCH_INDEX_HOOK } from '../core/search/index-contract';
import { isRecord } from '../utils/is-record';
import { fieldsOf, fieldsetsOf, scalarItemOf } from '../core/schema/children';
import type { FieldProvision, PluginManifest } from '../core/plugin';
import {
  ALLOWED_ACTION_NAMES,
  HELP_KEY_NAMES,
  HELP_URL_PATTERN,
  type CollectionSchema,
  type FieldSchema,
  type TemplateSchema,
} from '../core/schema/types';
import {
  overridesValidatorKey,
  validatorConflictError,
} from '../core/validator/registry';
import { RICH_TEXT_FIELD_TYPE } from '../plugins/fields/rich-text/rich-text-field.type';
import { STRING_FIELD_TYPE } from '../plugins/fields/string/string-field.schema';
import {
  ARRAY_FIELD_TYPE,
  isListDisplay,
  LIST_DISPLAYS,
} from '../plugins/fields/array/array-field.schema';
import {
  isObjectDisplay,
  OBJECT_DISPLAYS,
  OBJECT_FIELD_TYPE,
} from '../plugins/fields/object/object-field.schema';
import { type PackageVersion, packageVersion } from './package-version';

export const LOCK_VERSION = 5;

export interface TinaLock {
  version: number;
  schema: TinaSchema & { version: PackageVersion };
  primitives: Record<string, number>;
}

const fieldProvisionsOf = (
  plugins: PluginManifest[]
): Map<string, FieldProvision> =>
  composeOverridableRegistry(
    plugins.flatMap((plugin) =>
      plugin.field
        ? [
            {
              key: plugin.field.type,
              value: plugin.field,
              isOverride: overridesFieldKey(plugin, plugin.field.type),
            },
          ]
        : []
    ),
    fieldConflictError
  );

const registeredValidatorsOf = (plugins: PluginManifest[]): Set<string> =>
  new Set(
    composeOverridableRegistry(
      plugins.flatMap((plugin) =>
        (plugin.validators ?? []).map((name) => ({
          key: name,
          value: plugin,
          isOverride: overridesValidatorKey(plugin, name),
        }))
      ),
      validatorConflictError
    ).keys()
  );

const templateFieldTypesIn = (templates: TemplateSchema[] = []): string[] =>
  templates.flatMap((template) => fieldTypesIn(template.fields ?? []));

const ofAsList = (field: FieldSchema): FieldSchema[] => {
  const of = scalarItemOf(field);
  return of ? [of] : [];
};

const fieldTypesIn = (fields: FieldSchema[]): string[] =>
  fields.flatMap((field) => [
    field.type,
    ...fieldTypesIn(fieldsOf(field) ?? []),
    ...templateFieldTypesIn(field.templates),
    ...fieldTypesIn(ofAsList(field)),
  ]);

const usedFieldTypes = (collections: CollectionSchema[]): string[] => [
  ...new Set(
    collections.flatMap((collection) =>
      fieldsetsOf(collection).flatMap(fieldTypesIn)
    )
  ),
];

const validatorNamesIn = (fields: FieldSchema[]): string[] =>
  fields.flatMap((field) => [
    ...(field.validators ?? []).map((ref) => ref.name),
    ...(field.templates ?? []).flatMap((template) =>
      validatorNamesIn(template.fields ?? [])
    ),
    ...validatorNamesIn(ofAsList(field)),
  ]);

const usedValidators = (collections: CollectionSchema[]): string[] => [
  ...new Set(
    collections.flatMap((collection) =>
      fieldsetsOf(collection).flatMap(validatorNamesIn)
    )
  ),
];

const registeredHooksOf = (plugins: PluginManifest[]): Set<string> =>
  new Set(hookProvidersOf(plugins).keys());

const usedHooks = (collections: CollectionSchema[]): string[] => [
  ...new Set(
    collections.flatMap((collection) =>
      (collection.hooks ?? []).map((ref) => ref.name)
    )
  ),
];

// v3 field options that v4 does not have, with what replaces each (ADR-029).
const DROPPED_OPTIONS: Record<string, string> = {
  ui: 'v4 has no `ui` wrapper: put description, defaultValue, hidden, itemLabel, picker and display at the top level of the field',
  component:
    'register a field plugin for the widget; the field type picks the plugin that renders it',
  parse:
    'declare `parse` on the field plugin, or use a collection hook for a one-off transform',
  format:
    'declare `serialize` on the field plugin, or use a collection hook for a one-off transform',
  validate: 'attach named validators with `validators`',
  min: 'use the `min()` validator in `validators`',
  max: 'use the `max()` validator in `validators`',
};

// Every field node under `fields`, following `fields`, `templates` and `of`.
const nodesIn = (fields: unknown[] = []): Record<string, unknown>[] =>
  fields.flatMap((field) => {
    if (!isRecord(field)) return [];
    const templates = Array.isArray(field.templates) ? field.templates : [];
    return [
      field,
      ...nodesIn(Array.isArray(field.fields) ? field.fields : []),
      ...nodesIn(
        templates.flatMap((template) =>
          isRecord(template) && Array.isArray(template.fields)
            ? template.fields
            : []
        )
      ),
      ...nodesIn(isRecord(field.of) ? [field.of] : []),
    ];
  });

const nodesInCollection = (
  collection: CollectionSchema
): Record<string, unknown>[] => fieldsetsOf(collection).flatMap(nodesIn);

const templatesOf = (
  node: Record<string, unknown>
): Record<string, unknown>[] =>
  Array.isArray(node.templates) ? node.templates.filter(isRecord) : [];

const assertNoDroppedOptions = (collections: CollectionSchema[]): void => {
  for (const collection of collections) {
    for (const node of nodesInCollection(collection)) {
      const owners = [
        { kind: 'field', owner: node },
        ...templatesOf(node).map((owner) => ({ kind: 'template', owner })),
      ];
      for (const { kind, owner } of owners) {
        for (const [option, replacement] of Object.entries(DROPPED_OPTIONS)) {
          invariant(
            !(option in owner),
            'schema-dropped-option',
            `The ${kind} "${String(owner.name)}" in collection "${collection.name}" sets "${option}", which v4 does not have: ${replacement}.`
          );
        }
      }
    }
  }
};

const assertAllowedActionNames = (collections: CollectionSchema[]): void => {
  for (const collection of collections) {
    for (const key of Object.keys(collection.allowedActions ?? {})) {
      invariant(
        ALLOWED_ACTION_NAMES.some((name) => name === key),
        'schema-unknown-allowed-action',
        `Collection "${collection.name}" sets allowedActions.${key}, which v4 does not have. Use ${ALLOWED_ACTION_NAMES.join(', ')}.`
      );
    }
  }
};

const assertHiddenIsBoolean = (collections: CollectionSchema[]): void => {
  for (const collection of collections) {
    const hidden: unknown = collection.hidden;
    invariant(
      hidden === undefined || typeof hidden === 'boolean',
      'schema-collection-hidden-not-boolean',
      `Collection "${collection.name}" sets "hidden" to ${JSON.stringify(hidden)}. "hidden" takes true or false.`
    );
  }
};

const assertHelpIsALink = (collections: CollectionSchema[]): void => {
  for (const collection of collections) {
    const help: unknown = collection.help;
    if (help === undefined) continue;
    invariant(
      isRecord(help),
      'schema-collection-help-invalid',
      `Collection "${collection.name}" sets "help" to ${JSON.stringify(help)}. "help" takes { url, label? }, with a url that starts with "https://" or "http://".`
    );
    for (const key of Object.keys(help)) {
      invariant(
        HELP_KEY_NAMES.some((name) => name === key),
        'schema-collection-help-unknown-key',
        `Collection "${collection.name}" sets "${key}" inside "help", which v4 does not have. "help" takes ${HELP_KEY_NAMES.map((name) => `"${name}"`).join(' and ')}.`
      );
    }
    const url: unknown = help.url;
    invariant(
      typeof url === 'string' && HELP_URL_PATTERN.test(url),
      'schema-collection-help-url',
      `Collection "${collection.name}" sets "url" to ${JSON.stringify(url)} inside "help". A url is a non-empty string that starts with "https://" or "http://".`
    );
    const label: unknown = help.label;
    invariant(
      label === undefined || typeof label === 'string',
      'schema-collection-help-label',
      `Collection "${collection.name}" sets "label" to ${JSON.stringify(label)} inside "help". A label is a short string, or nothing.`
    );
  }
};

// A v3 migrator copies the issue's outdated `ui: { help: … }` wording; the
// dropped-option walk reads field nodes only, so collections need their own guard.
// A spread v3 collection carries `ui: undefined`; `undefined` means unset, as
// for every other collection option.
const assertNoCollectionUi = (collections: CollectionSchema[]): void => {
  for (const collection of collections) {
    const ui: unknown = 'ui' in collection ? collection.ui : undefined;
    invariant(
      ui === undefined,
      'schema-collection-ui',
      `Collection "${collection.name}" sets "ui", which v4 does not have. Put collection options such as description, hidden and help at the top level of the collection.`
    );
  }
};

const isArrayNode = (node: Record<string, unknown>): boolean =>
  node.type === ARRAY_FIELD_TYPE;

// Each `of` item row would repeat the help text, or show a row with no editor.
const assertScalarItemsAreVisible = (collections: CollectionSchema[]): void => {
  for (const collection of collections) {
    for (const node of nodesInCollection(collection)) {
      if (!isArrayNode(node) || !isRecord(node.of)) continue;
      for (const option of ['hidden', 'description']) {
        invariant(
          !(option in node.of),
          'schema-scalar-item-option',
          `The array "${String(node.name)}" in collection "${collection.name}" sets "${option}" on its "of" field. Set it on the array itself.`
        );
      }
    }
  }
};

const PICKERS = ['list', 'grid'];

const assertObjectDisplays = (collections: CollectionSchema[]): void => {
  for (const collection of collections) {
    for (const node of nodesInCollection(collection)) {
      if (node.type !== OBJECT_FIELD_TYPE || !('display' in node)) continue;
      if (node.display === undefined) continue;
      invariant(
        isObjectDisplay(node.display),
        'schema-object-display-invalid',
        `The object "${String(node.name)}" in collection "${collection.name}" sets "display" to ${JSON.stringify(node.display)}. "display" takes ${OBJECT_DISPLAYS.map((display) => `"${display}"`).join(', ')}.`
      );
    }
  }
};

const assertTemplatesArrayOptions = (collections: CollectionSchema[]): void => {
  for (const collection of collections) {
    for (const node of nodesInCollection(collection)) {
      if (!isArrayNode(node)) continue;
      const where = `The array "${String(node.name)}" in collection "${collection.name}"`;
      if ('display' in node && node.display !== undefined) {
        invariant(
          node.of === undefined && isListDisplay(node.display),
          'schema-array-display-invalid',
          `${where} sets "display" to ${JSON.stringify(node.display)}. "display" takes ${LIST_DISPLAYS.map((display) => `"${display}"`).join(' or ')} and only applies to an array with "fields" or "templates".`
        );
      }
      if (Array.isArray(node.templates)) {
        invariant(
          !('defaultItem' in node),
          'schema-templates-default-item',
          `${where} sets "defaultItem" on the array. Set "defaultItem" on each template instead.`
        );
      }
      if ('picker' in node) {
        invariant(
          Array.isArray(node.templates) &&
            PICKERS.includes(String(node.picker)),
          'schema-picker-invalid',
          `${where} sets "picker" to ${JSON.stringify(node.picker)}. "picker" takes ${PICKERS.map((picker) => `"${picker}"`).join(' or ')} and only applies to an array with "templates".`
        );
      }
    }
  }
};

const SEARCHABLE_FIELD_TYPES: readonly string[] = [
  STRING_FIELD_TYPE,
  RICH_TEXT_FIELD_TYPE,
];

// Checks the `fields` of the plugin that wins `search`, so a typo fails here and
// not as a silent gap in the index (ADR-021 §5).
const assertSearchFields = (config: ResolvedConfig): void => {
  const provider = capabilityProvider(config.plugins, 'search');
  if (!provider?.search) return;
  const { fields } = provider.search;
  for (const [collectionName, weights] of Object.entries(fields)) {
    const collection = config.schema.collections.find(
      ({ name }) => name === collectionName
    );
    invariant(
      collection,
      'search-unknown-collection',
      `The search plugin "${provider.name}" lists the collection "${collectionName}" in \`fields\`, but the schema has no such collection.`
    );
    for (const [fieldName, weight] of Object.entries(weights)) {
      const where = `The search plugin "${provider.name}" lists the field "${fieldName}" of collection "${collectionName}"`;
      const matches = fieldsetsOf(collection).flatMap((fields) =>
        fields.filter(({ name }) => name === fieldName)
      );
      invariant(
        matches.length > 0,
        'search-unknown-field',
        `${where}, but the collection has no top-level field with that name.`
      );
      for (const field of matches) {
        invariant(
          SEARCHABLE_FIELD_TYPES.includes(field.type),
          'search-field-type',
          `${where}, but its type is "${field.type}". Search reads "string" and "rich-text" fields only.`
        );
      }
      invariant(
        Number.isFinite(weight) && weight > 0,
        'search-field-weight',
        `${where} with the weight ${String(weight)}. A weight is a finite number above 0.`
      );
    }
  }
  for (const collection of config.schema.collections) {
    const listsIndexHook = (collection.hooks ?? []).some(
      ({ name }) => name === SEARCH_INDEX_HOOK
    );
    invariant(
      !listsIndexHook || Object.hasOwn(fields, collection.name),
      'search-collection-not-configured',
      `The collection "${collection.name}" lists \`searchIndex()\` in \`hooks\`, but the search plugin "${provider.name}" has no \`fields\` for it.`
    );
  }
};

export const compileSchema = (config: ResolvedConfig): TinaLock => {
  assertSearchFields(config);
  assertNoDroppedOptions(config.schema.collections);
  assertAllowedActionNames(config.schema.collections);
  assertHiddenIsBoolean(config.schema.collections);
  assertHelpIsALink(config.schema.collections);
  assertNoCollectionUi(config.schema.collections);
  assertScalarItemsAreVisible(config.schema.collections);
  assertTemplatesArrayOptions(config.schema.collections);
  assertObjectDisplays(config.schema.collections);
  const provisions = fieldProvisionsOf(config.plugins);
  const primitives: Record<string, number> = {};
  for (const type of usedFieldTypes(config.schema.collections).sort()) {
    const provision = provisions.get(type);
    invariant(
      provision,
      'schema-unknown-field-type',
      `The schema uses the field type "${type}", but no installed plugin provides ` +
        'the `field` capability at that type.'
    );
    primitives[type] = provision.contractVersion;
  }
  const registered = registeredValidatorsOf(config.plugins);
  for (const name of usedValidators(config.schema.collections).sort()) {
    invariant(
      registered.has(name),
      'schema-unknown-validator',
      `The schema uses the validator "${name}", but no installed plugin ` +
        'registers it.'
    );
  }
  const registeredHooks = registeredHooksOf(config.plugins);
  for (const name of usedHooks(config.schema.collections).sort()) {
    invariant(
      registeredHooks.has(name),
      'schema-unknown-hook',
      `The schema uses the form hook "${name}", but no installed plugin ` +
        'registers it.'
    );
  }
  return {
    version: LOCK_VERSION,
    schema: { ...config.schema, version: packageVersion() },
    primitives,
  };
};

export type LockCheck =
  | { status: 'current' }
  | { status: 'unreadable'; message: string }
  | { status: 'stale'; message: string }
  | { status: 'incompatible'; message: string };

export const checkLock = (
  lock: TinaLock,
  config: ResolvedConfig
): LockCheck => {
  if (lock.version > LOCK_VERSION) {
    return {
      status: 'unreadable',
      message:
        `tina-lock.json is version ${lock.version}, and this version of tinacms ` +
        `writes version ${LOCK_VERSION}. Upgrade tinacms rather than regenerating ` +
        'the lock, which would downgrade a file your team has committed.',
    };
  }
  const fresh = compileSchema(config);
  const pinned: Record<string, number> = Object.assign(
    Object.create(null),
    lock.primitives
  );
  const changed = Object.entries(fresh.primitives).filter(
    ([type, version]) => pinned[type] !== undefined && pinned[type] !== version
  );
  if (changed.length > 0) {
    return {
      status: 'incompatible',
      message:
        `tina-lock.json pins ${changed
          .map(
            ([type, version]) =>
              `"${type}" at contract version ${pinned[type]}, but the installed plugin is version ${version}`
          )
          .join('; ')}. ` +
        'That field type changed shape. Run `tinacms migrate` to update your content ' +
        'and the lock together.',
    };
  }
  if (JSON.stringify(lock) !== JSON.stringify(fresh)) {
    return {
      status: 'stale',
      message:
        'tina-lock.json is out of date with your schema, your installed plugins, ' +
        'or your tinacms version. Regenerating it.',
    };
  }
  return { status: 'current' };
};
