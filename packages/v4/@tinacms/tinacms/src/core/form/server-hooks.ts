import { z } from 'zod';
import type { Session } from '../auth/contract';
import {
  CONTENT_ERROR_MESSAGES,
  type ContentSaveInput,
  type ContentSaveResult,
  type DocumentEntry,
  DocumentValidationError,
  InvalidSaveInputError,
  isDocumentValidationError,
  ProviderRefusalError,
  UnplacedValidationError,
} from '../content/contract';
import { invariant } from '../invariant';
import type { PluginManifest, ResolvedServerSegment } from '../plugin';
import {
  documentShapeOf,
  omitTemplate,
  TEMPLATE_KEY,
} from '../schema/children';
import type { CollectionSchema, HookRef } from '../schema/types';
import type { ServerValidatorRegistry } from '../validator/server-registry';
import { jsonEqual } from './deep-equal';
import {
  hookProvidersOf,
  runBeforeSave,
  type ServerFormHooks,
  type ServerHookFactory,
  type ServerHookScope,
} from './hooks';
import {
  type StoredValidationConfig,
  validateStoredDocument,
} from './server-validation';
import {
  copyWithMarks,
  fieldErrorsBefore,
  keepUnchangedFields,
  markOwnItems,
  riskOf,
  traceHooks,
  undeclaredItemsOf,
  withoutHiddenMarks,
} from './stored-items';

export type ServerHookRegistry = ReadonlyMap<string, ServerHookFactory>;

// A server factory comes from the plugin that wins the hook name, so an
// override that has no server side removes the server side of the name.
export const createServerHookRegistry = (
  plugins: PluginManifest[],
  resolved: ResolvedServerSegment[]
): ServerHookRegistry => {
  for (const { manifest, ops } of resolved) {
    for (const name of Object.keys(ops.hooks ?? {})) {
      invariant(
        manifest.serverHooks?.includes(name),
        'hooks-plugin-undeclared-server-factory',
        `Plugin "${manifest.name}" exports a server hook factory for "${name}" but its manifest does not declare "${name}" in \`serverHooks\`.`
      );
    }
  }
  const registry = new Map<string, ServerHookFactory>();
  for (const plugin of plugins) {
    for (const name of plugin.serverHooks ?? []) {
      invariant(
        plugin.hooks?.includes(name),
        'hooks-plugin-undeclared-server-hook',
        `Plugin "${plugin.name}" declares the server hook "${name}" but does not declare "${name}" in \`hooks\`.`
      );
    }
  }
  for (const [name, plugin] of hookProvidersOf(plugins)) {
    if (!plugin.serverHooks?.includes(name)) continue;
    const factory = resolved.find(({ manifest }) => manifest === plugin)?.ops
      .hooks?.[name];
    invariant(
      factory,
      'hooks-plugin-missing-server-factory',
      `Plugin "${plugin.name}" declares the server hook "${name}" but its server segment has no factory for "${name}".`
    );
    registry.set(name, factory);
  }
  return registry;
};

interface NamedServerHooks {
  name: string;
  hooks: ServerFormHooks;
}

const resolveServerHooks = (
  registry: ServerHookRegistry,
  refs: readonly HookRef[]
): NamedServerHooks[] =>
  refs.flatMap((ref) => {
    const factory = registry.get(ref.name);
    return factory
      ? [{ name: ref.name, hooks: factory(...(ref.args ?? [])) }]
      : [];
  });

const blockOriginsSchema = z.record(
  z.string(),
  z.array(z.number().int().nonnegative().nullable())
);

const contentSaveInputSchema = z.object({
  collection: z.string(),
  path: z.string(),
  value: z.record(z.string(), z.unknown()),
  branch: z.string().optional(),
  baseRef: z.string().optional(),
  blockOrigins: blockOriginsSchema.optional(),
});

const documentEntrySchema = z.object({
  path: z.string(),
  title: z.string().optional(),
  updatedAt: z.string().optional(),
  lastAuthor: z.object({ name: z.string() }).optional(),
  document: z.record(z.string(), z.unknown()),
  revision: z.string().optional(),
});

export interface ServerSaveConfig {
  hooks: ServerHookRegistry;
  validators: ServerValidatorRegistry;
  // The stored-value helpers of each field type, from the plugin manifests.
  stored: StoredValidationConfig['stored'];
  // Undefined when the host passed no schema, which only holds while no
  // server hook and no custom validator is installed.
  collections: readonly CollectionSchema[] | undefined;
  write: (input: ContentSaveInput) => Promise<unknown>;
  // The stored document. Without it, a save that a hook makes unsafe is refused.
  read?: (input: {
    collection: string;
    path: string;
    branch?: string;
  }) => Promise<unknown>;
  resolveBranch?: (branch: string | undefined) => Promise<string | undefined>;
  resolvePath?: (collection: string, documentPath: string) => Promise<string>;
}

export type ServerSave = (
  input: unknown,
  session: Session | null
) => Promise<ContentSaveResult>;

const parseSave = (
  input: unknown,
  collections: readonly CollectionSchema[] | undefined
) => {
  const parsed = contentSaveInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new InvalidSaveInputError(
      'A save needs a collection, a path and a document value.'
    );
  }
  const save = parsed.data;
  const collection = collections?.find(({ name }) => name === save.collection);
  if (collections && !collection) {
    throw new InvalidSaveInputError(`Unknown collection "${save.collection}".`);
  }
  return { save, collection };
};

export const createServerSave =
  ({
    hooks,
    validators,
    stored,
    collections,
    write,
    read,
    resolveBranch,
    resolvePath,
  }: ServerSaveConfig): ServerSave =>
  async (input, session) => {
    const { save, collection } = parseSave(input, collections);
    const shape = collection
      ? documentShapeOf(collection, save.value[TEMPLATE_KEY])
      : undefined;
    if (collection && !shape) {
      throw new ProviderRefusalError(
        'invalid-template',
        CONTENT_ERROR_MESSAGES['invalid-template']
      );
    }
    const documentPath = resolvePath
      ? await resolvePath(save.collection, save.path)
      : save.path;
    const resolved = collection
      ? resolveServerHooks(hooks, collection.hooks ?? [])
      : [];
    const branch = resolveBranch
      ? await resolveBranch(save.branch)
      : save.branch;
    if (collection) {
      const fieldErrors = validateStoredDocument(collection, save.value, {
        validators,
        stored,
      });
      if (Object.keys(fieldErrors).length > 0) {
        throw new DocumentValidationError(fieldErrors);
      }
    }
    const scope: ServerHookScope | null = shape
      ? { path: documentPath, collection: shape, session, branch }
      : null;
    const { baseRef, blockOrigins } = save;
    const marked = shape ? markOwnItems(save.value, shape.fields) : save.value;
    const unhooked = copyWithMarks(marked);
    const hooked = scope
      ? await runBeforeSave(
          resolved.map((hook) => hook.hooks),
          marked,
          scope
        )
      : marked;
    const declaresTemplate = shape?.fields.some(
      (field) => field.name === TEMPLATE_KEY
    );
    const value = !shape
      ? hooked
      : shape.template !== undefined
        ? { [TEMPLATE_KEY]: shape.template, ...omitTemplate(hooked) }
        : declaresTemplate
          ? hooked
          : omitTemplate(hooked);
    const placed = keepUnchangedFields(value, unhooked);
    const writeOrRefuse = async (toWrite: ContentSaveInput) => {
      try {
        return await write(toWrite);
      } catch (cause) {
        if (!isDocumentValidationError(cause)) throw cause;
        const { fieldErrors, message } = fieldErrorsBefore(
          cause.fieldErrors,
          placed,
          unhooked
        );
        throw message !== undefined
          ? new UnplacedValidationError(message)
          : new DocumentValidationError(fieldErrors);
      }
    };
    const fields = shape?.fields ?? [];
    const trace = traceHooks(placed, unhooked, fields);
    const moves = jsonEqual(
      trace.moves,
      traceHooks(unhooked, unhooked, fields).moves
    )
      ? undefined
      : trace.moves;
    // Nothing that the browser sends can show that a stored item is safe to drop,
    // because a client hook can have removed its fields. The file can.
    if (
      baseRef !== undefined &&
      trace.losesFields(riskOf(blockOrigins ?? {}))
    ) {
      const stored = read
        ? documentEntrySchema.nullable().parse(
            await read({
              collection: save.collection,
              path: documentPath,
              branch,
            })
          )
        : undefined;
      if (stored !== undefined && stored?.revision !== baseRef) {
        throw new ProviderRefusalError(
          'conflict',
          CONTENT_ERROR_MESSAGES.conflict
        );
      }
      const held = stored
        ? undeclaredItemsOf(stored.document, fields)
        : undefined;
      if (trace.losesFields(riskOf(blockOrigins ?? {}, held))) {
        throw new ProviderRefusalError(
          'untraceable-items',
          CONTENT_ERROR_MESSAGES['untraceable-items']
        );
      }
    }
    const origins =
      moves && blockOrigins ? trace.originsFrom(blockOrigins) : blockOrigins;
    const written = documentEntrySchema.parse(
      await writeOrRefuse({
        collection: save.collection,
        path: documentPath,
        value: withoutHiddenMarks(placed),
        branch,
        ...(baseRef === undefined ? {} : { baseRef }),
        ...(origins ? { blockOrigins: origins } : {}),
      })
    );
    const entry: DocumentEntry = {
      path: written.path,
      title: written.title,
      updatedAt: written.updatedAt,
      lastAuthor: written.lastAuthor
        ? { name: written.lastAuthor.name }
        : undefined,
      document: written.document,
      ...(written.revision === undefined ? {} : { revision: written.revision }),
    };
    const hookWarnings: string[] = [];
    if (scope) {
      for (const { name, hooks: hook } of resolved) {
        try {
          await hook.afterSave?.(entry.document, scope);
        } catch (cause) {
          console.error(
            `[tinacms] Server afterSave hook "${name}" failed:`,
            cause
          );
          hookWarnings.push(`The afterSave hook "${name}" failed.`);
        }
      }
    }
    // The editor follows its items only in a document that has a revision.
    const itemMoves = entry.revision === undefined ? undefined : moves;
    return { entry, hookWarnings, ...(itemMoves ? { itemMoves } : {}) };
  };
