import type { Brand } from './core/brand';
import { ABSENT_OBJECT_KEY } from './core/form/absent';
import { invariant } from './core/invariant';
import type { Capability, PluginManifest } from './core/plugin';
import { validateCapabilityGraph } from './core/resolve';
import { TEMPLATE_KEY } from './core/schema/children';
import type { CollectionSchema } from './core/schema/types';
import { corePlugins } from './plugins/fields';

export interface TinaSchema {
  collections: CollectionSchema[];
}

export const defineCollection = (
  collection: CollectionSchema
): CollectionSchema => collection;

export interface TinaBuildConfig {
  publicFolder?: string;
  outputFolder?: string;
}

export const DEFAULT_BUILD: Required<TinaBuildConfig> = {
  publicFolder: 'public',
  outputFolder: 'admin',
};

export const resolveBuild = (
  build?: TinaBuildConfig
): Required<TinaBuildConfig> => ({ ...DEFAULT_BUILD, ...build });

export interface TinaConfig {
  plugins?: PluginManifest[];
  schema: TinaSchema;
  build?: TinaBuildConfig;
  /** Where the site mounts its RPC handler. `/api/tina` by default. */
  rpcUrl?: string;
  /** Shown in the Top bar after the logo. The Top bar omits it when unset. */
  projectName?: string;
}

export interface ComposedConfig {
  plugins: PluginManifest[];
  schema: TinaSchema;
  build?: Required<TinaBuildConfig>;
  rpcUrl?: string;
  projectName?: string;
}

export type ResolvedConfig = Brand<ComposedConfig, 'ResolvedConfig'>;

export const asResolvedConfig = (config: ComposedConfig): ResolvedConfig =>
  config as ResolvedConfig;

const CONTENT_CAPABILITY = 'content' as const satisfies Capability;

const CAPABILITY_EXAMPLES: Partial<Record<Capability, string>> = {
  media: 'localMediaPlugin()',
};

interface OmittedPlugin {
  plugin: PluginManifest;
  missing: Capability;
}

// A user plugin with an unmet dependency still fails in validateCapabilityGraph.
const composePlugins = (
  plugins: PluginManifest[],
  core: PluginManifest[]
): { plugins: PluginManifest[]; omitted: OmittedPlugin[] } => {
  const replaced = new Set(plugins.map((plugin) => plugin.name));
  let kept = core.filter((plugin) => !replaced.has(plugin.name));
  const omitted: OmittedPlugin[] = [];
  while (true) {
    const provided = new Set(
      [...kept, ...plugins].flatMap((plugin) => plugin.provides)
    );
    const unmet = kept.flatMap((plugin) => {
      const missing = plugin.dependsOn.find((dep) => !provided.has(dep));
      return missing ? [{ plugin, missing }] : [];
    });
    if (!unmet.length) break;
    omitted.push(...unmet);
    kept = kept.filter((plugin) => !unmet.some((it) => it.plugin === plugin));
  }
  return { plugins: [...kept, ...plugins], omitted };
};

interface FieldTree {
  type?: string;
  name?: string;
  fields?: FieldTree[];
  templates?: { fields?: FieldTree[] }[];
}

const fieldTypesIn = (fields: FieldTree[]): string[] =>
  fields.flatMap((field) => [
    ...(field.type ? [field.type] : []),
    ...fieldTypesIn(field.fields ?? []),
    ...(field.templates ?? []).flatMap((template) =>
      fieldTypesIn(template.fields ?? [])
    ),
  ]);

// Internal keys the form machinery owns (ADR-012); a field named like one
// would be stripped from the form values on save.
const RESERVED_FIELD_NAMES = [ABSENT_OBJECT_KEY, TEMPLATE_KEY];

const assertReservedNamesUnused = (schema: TinaSchema): void => {
  for (const collection of schema.collections) {
    for (const name of reservedNamesIn(collection.fields)) {
      invariant(
        false,
        'field-name-reserved',
        `The field "${name}" in "${collection.name}" uses a reserved name. Rename the field.`
      );
    }
  }
};

const reservedNamesIn = (fields: FieldTree[]): string[] =>
  fields.flatMap((field) => [
    ...(field.name && RESERVED_FIELD_NAMES.includes(field.name)
      ? [field.name]
      : []),
    ...reservedNamesIn(field.fields ?? []),
    ...(field.templates ?? []).flatMap((template) =>
      reservedNamesIn(template.fields ?? [])
    ),
  ]);

const assertOmittedFieldTypesUnused = (
  schema: TinaSchema,
  plugins: PluginManifest[],
  omitted: OmittedPlugin[]
) => {
  const used = new Set(
    schema.collections.flatMap((collection) => fieldTypesIn(collection.fields))
  );
  const installed = new Set(plugins.map((plugin) => plugin.field?.type));
  const blocked = omitted.find(
    ({ plugin }) =>
      plugin.field &&
      used.has(plugin.field.type) &&
      !installed.has(plugin.field.type)
  );
  if (!blocked) return;
  const example = CAPABILITY_EXAMPLES[blocked.missing];
  invariant(
    false,
    'field-type-missing-capability',
    `\`${blocked.plugin.field?.type}\` fields need a ${blocked.missing} plugin` +
      (example ? `, e.g. ${example}` : '') +
      `. Add a plugin that provides the "${blocked.missing}" capability to \`plugins\`.`
  );
};

/** `defineConfig` over a given core plugin list. */
export const composeConfig = (
  config: TinaConfig,
  core: PluginManifest[]
): ResolvedConfig => {
  invariant(
    Array.isArray(config.schema?.collections),
    'config-schema-not-collections',
    '`schema.collections` must be an array of collections.'
  );
  const { plugins, omitted } = composePlugins(config.plugins ?? [], core);
  invariant(
    plugins.some((plugin) => plugin.provides.includes(CONTENT_CAPABILITY)),
    'config-no-content-provider',
    'No installed plugin provides the "content" capability. Add a Data Layer ' +
      'provider to `plugins` — `localContentPlugin()` for local development.'
  );
  assertOmittedFieldTypesUnused(config.schema, plugins, omitted);
  assertReservedNamesUnused(config.schema);
  validateCapabilityGraph(plugins);
  return asResolvedConfig({
    plugins,
    schema: config.schema,
    build: resolveBuild(config.build),
    ...(config.rpcUrl ? { rpcUrl: config.rpcUrl } : {}),
    ...(config.projectName ? { projectName: config.projectName } : {}),
  });
};

/**
 * Prepends `corePlugins`, leaving out any whose `dependsOn` no installed
 * plugin provides: the `image` field installs only alongside a media plugin.
 */
export const defineConfig = (config: TinaConfig): ResolvedConfig =>
  composeConfig(config, corePlugins);
