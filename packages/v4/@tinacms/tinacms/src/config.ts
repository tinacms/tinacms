import type { Brand } from './core/brand';
import { invariant } from './core/invariant';
import type { Capability, PluginManifest } from './core/plugin';
import { validateCapabilityGraph } from './core/resolve';
import { fieldsetsOf, TEMPLATE_KEY } from './core/schema/children';
import type { CollectionSchema, TemplateSchema } from './core/schema/types';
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

const bodyNamesOf = (template: TemplateSchema): string[] =>
  template.fields.filter((field) => field.isBody).map((field) => field.name);

const assertTemplates = (collection: CollectionSchema, templates: unknown) => {
  const { name } = collection;
  invariant(
    Array.isArray(templates) && templates.length > 0,
    'collection-templates-empty',
    `Collection "${name}" has an empty \`templates\` list. List at least one template, or use \`fields\`.`
  );
  const list = templates as TemplateSchema[];
  const seen = new Set<string>();
  for (const template of list) {
    invariant(
      typeof template?.name === 'string' && template.name !== '',
      'collection-template-no-name',
      `A template of collection "${name}" has no \`name\`.`
    );
    invariant(
      !seen.has(template.name),
      'collection-template-duplicate',
      `Collection "${name}" has two templates named "${template.name}". Template names must be unique.`
    );
    seen.add(template.name);
    invariant(
      Array.isArray(template.fields),
      'collection-template-no-fields',
      `Template "${template.name}" of collection "${name}" has no \`fields\` list.`
    );
    invariant(
      !template.fields.some((field) => field.name === TEMPLATE_KEY),
      'collection-template-reserved-field',
      `Template "${template.name}" of collection "${name}" has a field named "${TEMPLATE_KEY}". Tina uses that name to store the template.`
    );
    invariant(
      bodyNamesOf(template).length <= 1,
      'collection-template-many-bodies',
      `Template "${template.name}" of collection "${name}" has more than one \`isBody\` field. A template may have one.`
    );
  }
  const bodyNames = new Set(list.flatMap(bodyNamesOf));
  invariant(
    bodyNames.size <= 1,
    'collection-template-body-names',
    `The templates of collection "${name}" name their \`isBody\` field differently (${[...bodyNames].map((it) => `"${it}"`).join(', ')}). Use one name in every template that has a body.`
  );
  const [bodyName] = bodyNames;
  const clash = list.find((template) =>
    template.fields.some((field) => !field.isBody && field.name === bodyName)
  );
  invariant(
    !clash,
    'collection-template-body-name-taken',
    `Template "${clash?.name}" of collection "${name}" has a field named "${bodyName}" that is not \`isBody\`. The collection's body field uses that name.`
  );
};

const assertCollectionShapes = (schema: TinaSchema) => {
  for (const collection of schema.collections) {
    const hasFields = collection.fields !== undefined;
    const hasTemplates = collection.templates !== undefined;
    invariant(
      hasFields !== hasTemplates,
      'collection-fields-or-templates',
      hasFields
        ? `Collection "${collection.name}" sets both \`fields\` and \`templates\`. Use one.`
        : `Collection "${collection.name}" sets neither \`fields\` nor \`templates\`. Use one.`
    );
    if (hasTemplates) assertTemplates(collection, collection.templates);
  }
};

const assertOmittedFieldTypesUnused = (
  schema: TinaSchema,
  plugins: PluginManifest[],
  omitted: OmittedPlugin[]
) => {
  const used = new Set(
    schema.collections.flatMap((collection) =>
      fieldsetsOf(collection).flatMap(fieldTypesIn)
    )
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
  assertCollectionShapes(config.schema);
  assertOmittedFieldTypesUnused(config.schema, plugins, omitted);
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
