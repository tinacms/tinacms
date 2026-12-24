import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  CONTENT_ERROR_MESSAGES,
  type ContentFieldErrors,
} from '../../core/content/contract';
import type { RouteCaller, RouteContext } from '../../core/route/contract';
import {
  documentShapeOf,
  fieldsetsOf,
  TEMPLATE_KEY,
} from '../../core/schema/children';
import {
  type CollectionSchema,
  type DocumentShape,
  type FieldSchema,
  hasValidator,
  type TemplateSchema,
} from '../../core/schema/types';
import { isRpcError } from '../../rpc/proxy';
import type { McpContentOps } from './content-ops';
import {
  createDocumentQueue,
  DocumentBusyError,
  documentKeyOf,
} from './document-queue';

const MAX_LIST_LIMIT = 50;

const DEFAULT_LIST_LIMIT = 20;

const RESERVED_VALUE_KEYS = new Set(['_sys', '_template']);

// Module scope, so the queue spans HTTP requests and the calls of one batch.
const queueByDocument = createDocumentQueue();

// A failure the tool reports with its own code, before or instead of an op call.
class ToolError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'ToolError';
  }
}

interface ToolFailure {
  code: string;
  message: string;
  fieldErrors?: ContentFieldErrors;
}

const jsonResult = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
});

const failureResult = (failure: ToolFailure): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(failure) }],
  isError: true,
});

const unsupportedMessage = (op: string): string =>
  `This content provider does not support \`content/${op}\` over MCP.`;

// An op that no plugin mounts answers 404. A missing document answers 422.
const callOp = async <T>(op: string, call: () => Promise<T>): Promise<T> => {
  try {
    return await call();
  } catch (cause) {
    if (
      isRpcError(cause) &&
      cause.status === 404 &&
      cause.code === 'not-found'
    ) {
      throw new ToolError('unsupported', unsupportedMessage(op));
    }
    throw cause;
  }
};

// The SDK's own catch returns a thrown message as is, so every tool catches
// every failure here. A failure with no known code keeps its message private
// (ADR-028 §5). The brand checks hold across module copies: under `vite dev`
// this module and the RPC client load in two module graphs.
const failureOf = (cause: unknown, tool: string): ToolFailure => {
  if (cause instanceof ToolError) {
    return { code: cause.code, message: cause.message };
  }
  if (cause instanceof DocumentBusyError) {
    return { code: 'document-busy', message: cause.message };
  }
  if (isRpcError(cause)) {
    if (cause.status === 401) {
      return {
        code: 'unauthorized',
        message: CONTENT_ERROR_MESSAGES.unauthorized,
      };
    }
    return cause.fieldErrors
      ? {
          code: cause.code,
          message: cause.message,
          fieldErrors: cause.fieldErrors,
        }
      : { code: cause.code, message: cause.message };
  }
  console.error(`[tinacms] MCP tool "${tool}" failed:`, cause);
  return { code: 'op-failed', message: 'Operation failed.' };
};

const runTool = async (
  tool: string,
  run: () => Promise<unknown>
): Promise<CallToolResult> => {
  try {
    return jsonResult(await run());
  } catch (cause) {
    return failureResult(failureOf(cause, tool));
  }
};

interface FieldSummary {
  name: string;
  type: string;
  label?: string;
  required: boolean;
  options?: unknown[];
  list?: FieldSummary;
  fields?: FieldSummary[];
  templates?: { name: string; label?: string; fields: FieldSummary[] }[];
}

const nestedFieldsOf = (field: FieldSchema): FieldSchema[] | undefined =>
  'fields' in field && Array.isArray(field.fields) ? field.fields : undefined;

const itemFieldOf = (field: FieldSchema): FieldSchema | undefined =>
  'of' in field && typeof field.of === 'object' && field.of !== null
    ? (field.of as FieldSchema)
    : undefined;

const optionsOf = (field: FieldSchema): unknown[] | undefined =>
  'options' in field && Array.isArray(field.options)
    ? field.options
    : undefined;

const templateSummaryOf = (template: TemplateSchema) => ({
  name: template.name,
  ...(template.label === undefined ? {} : { label: template.label }),
  fields: template.fields.map(summaryOf),
});

const summaryOf = (field: FieldSchema): FieldSummary => {
  const fields = nestedFieldsOf(field);
  const item = itemFieldOf(field);
  const options = optionsOf(field);
  return {
    name: field.name,
    type: field.type,
    ...(field.label === undefined ? {} : { label: field.label }),
    required: hasValidator(field, 'required'),
    ...(options ? { options } : {}),
    ...(item ? { list: summaryOf(item) } : {}),
    ...(fields ? { fields: fields.map(summaryOf) } : {}),
    ...(field.templates
      ? { templates: field.templates.map(templateSummaryOf) }
      : {}),
  };
};

// ADR-032: `hidden` is not access control, so a hidden collection is listed.
const collectionSummaryOf = (collection: CollectionSchema) => ({
  name: collection.name,
  ...(collection.label === undefined ? {} : { label: collection.label }),
  format: collection.format,
  ...(collection.path === undefined ? {} : { path: collection.path }),
  hidden: collection.hidden === true,
  canCreate: collection.allowedActions?.canCreate !== false,
  ...(collection.templates
    ? { templates: collection.templates.map(templateSummaryOf) }
    : { fields: collection.fields.map(summaryOf) }),
});

const collectionNamed = (
  route: RouteContext,
  name: string
): CollectionSchema => {
  const collection = route.schema.collections.find(
    (candidate) => candidate.name === name
  );
  if (!collection) {
    throw new ToolError('not-found', `No collection named "${name}".`);
  }
  return collection;
};

const versionField = ({ version }: { version?: string }) =>
  version === undefined ? {} : { version };

const branchInput = (branch: string | undefined) =>
  branch === undefined ? {} : { branch };

// A provider's saved value can hold keys that are not fields, such as
// TinaCloud's `__typename`. A save must not send them back.
const savedFieldsOf = (
  shape: DocumentShape,
  document: Record<string, unknown>
): Record<string, unknown> => {
  const fieldNames = new Set(shape.fields.map(({ name }) => name));
  return Object.fromEntries(
    Object.entries(document).filter(
      ([key]) => fieldNames.has(key) || key === TEMPLATE_KEY
    )
  );
};

const valuesError = (
  collection: CollectionSchema,
  values: Record<string, unknown>
): string | undefined => {
  const keys = Object.keys(values);
  if (keys.length === 0) return 'Send at least one field to change.';
  const fieldNames = new Set(
    fieldsetsOf(collection).flatMap((fields) => fields.map(({ name }) => name))
  );
  const refused = keys.find(
    (key) => RESERVED_VALUE_KEYS.has(key) || !fieldNames.has(key)
  );
  if (refused === undefined) return undefined;
  return RESERVED_VALUE_KEYS.has(refused)
    ? `"${refused}" cannot be changed.`
    : `The collection "${collection.name}" has no field "${refused}".`;
};

const shapeValuesError = (
  shape: DocumentShape,
  values: Record<string, unknown>
): string | undefined => {
  const fieldNames = new Set(shape.fields.map(({ name }) => name));
  const refused = Object.keys(values).find((key) => !fieldNames.has(key));
  if (refused === undefined) return undefined;
  return shape.template === undefined
    ? `The collection "${shape.name}" has no field "${refused}".`
    : `The template "${shape.template}" of collection "${shape.name}" has no field "${refused}".`;
};

/** The five tools. Each call runs as the caller's session, through the host's op dispatch. */
export const registerContentTools = (
  server: McpServer,
  caller: RouteCaller<McpContentOps>,
  route: RouteContext
): void => {
  const { content } = caller.server;

  server.registerTool(
    'list_collections',
    {
      description:
        'Lists the collections of the site, with their fields. Call it first, so values you send have the right shape.',
      inputSchema: {},
    },
    () =>
      runTool('list_collections', async () => ({
        collections: route.schema.collections.map(collectionSummaryOf),
      }))
  );

  server.registerTool(
    'list_documents',
    {
      description: `Lists the documents of one collection, one page at a time (at most ${MAX_LIST_LIMIT}). Send nextCursor as cursor for the next page.`,
      inputSchema: {
        collection: z.string(),
        cursor: z.string().optional(),
        limit: z.number().optional(),
        branch: z.string().optional(),
      },
    },
    ({ collection, cursor, limit = DEFAULT_LIST_LIMIT, branch }) =>
      runTool('list_documents', async () => {
        collectionNamed(route, collection);
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIST_LIMIT) {
          throw new ToolError(
            'invalid-input',
            `limit must be a whole number from 1 to ${MAX_LIST_LIMIT}.`
          );
        }
        const page = await callOp('list', () =>
          content.list({
            collection,
            query: {
              first: limit,
              ...(cursor === undefined ? {} : { after: cursor }),
            },
            ...branchInput(branch),
          })
        );
        const { hasNextPage, endCursor } = page.pageInfo;
        return {
          documents: page.edges.map(
            ({ node: { path, title, updatedAt, lastAuthor } }) => ({
              path,
              ...(title === undefined ? {} : { title }),
              ...(updatedAt === undefined ? {} : { updatedAt }),
              ...(lastAuthor === undefined ? {} : { lastAuthor }),
            })
          ),
          ...(hasNextPage && endCursor ? { nextCursor: endCursor } : {}),
        };
      })
  );

  server.registerTool(
    'get_document',
    {
      description:
        'Reads one document. `value` is its saved value, and `version` names that value. `path` comes from list_documents.',
      inputSchema: {
        collection: z.string(),
        path: z.string(),
        branch: z.string().optional(),
      },
    },
    ({ collection, path, branch }) =>
      runTool('get_document', async () => {
        collectionNamed(route, collection);
        const entry = await callOp('get', () =>
          content.get({ collection, path, ...branchInput(branch) })
        );
        if (!entry) {
          throw new ToolError('not-found', `No document at "${path}".`);
        }
        return {
          path: entry.path,
          value: entry.document,
          ...versionField(entry),
        };
      })
  );

  server.registerTool(
    'update_document',
    {
      description:
        'Changes top-level fields of one document. Fields you do not send keep their saved value. To change one nested field, send the whole object or list. Send all changes to one document in one call, not in parallel calls. The save runs the validators and the server save hooks. Send the `version` you read as `baseRef`: the save is then refused with `conflict` if the document changed since. Read it again before you retry.',
      inputSchema: {
        collection: z.string(),
        path: z.string(),
        values: z.record(z.string(), z.unknown()),
        baseRef: z.string().min(1).optional(),
        branch: z.string().optional(),
      },
    },
    ({ collection, path, values, baseRef, branch }) =>
      runTool('update_document', async () => {
        const schema = collectionNamed(route, collection);
        const refusal = valuesError(schema, values);
        if (refusal) throw new ToolError('invalid-input', refusal);
        // The read and the write of one document run one call at a time (D6),
        // so two parallel calls cannot lose an edit in this server process.
        return queueByDocument(documentKeyOf(collection, path), async () => {
          const saved = await callOp('get', () =>
            content.get({ collection, path, ...branchInput(branch) })
          );
          if (!saved) {
            throw new ToolError('not-found', `No document at "${path}".`);
          }
          // Before the template checks: a changed template is a changed document.
          if (
            baseRef !== undefined &&
            saved.version !== undefined &&
            saved.version !== baseRef
          ) {
            throw new ToolError('conflict', CONTENT_ERROR_MESSAGES.conflict);
          }
          const shape = documentShapeOf(schema, saved.document[TEMPLATE_KEY]);
          if (!shape) {
            throw new ToolError(
              'invalid-template',
              CONTENT_ERROR_MESSAGES['invalid-template']
            );
          }
          const shapeRefusal = shapeValuesError(shape, values);
          if (shapeRefusal) throw new ToolError('invalid-input', shapeRefusal);
          const { entry, hookWarnings } = await callOp('update', () =>
            content.update({
              collection,
              path,
              value: { ...savedFieldsOf(shape, saved.document), ...values },
              ...(baseRef === undefined ? {} : { baseRef }),
              ...branchInput(branch),
            })
          );
          return { path: entry.path, hookWarnings, ...versionField(entry) };
        });
      })
  );

  server.registerTool(
    'create_document',
    {
      description:
        'Creates one document in a collection. `path` has the form `<collection.path>/<name>.<ext>`, the same form list_documents returns, for example `content/pages/new-page.md`.',
      inputSchema: {
        collection: z.string(),
        path: z.string(),
        value: z.record(z.string(), z.unknown()),
        branch: z.string().optional(),
      },
    },
    ({ collection, path, value, branch }) =>
      runTool('create_document', async () => {
        collectionNamed(route, collection);
        const { entry, hookWarnings } = await callOp('create', () =>
          content.create({ collection, path, value, ...branchInput(branch) })
        );
        return { path: entry.path, hookWarnings, ...versionField(entry) };
      })
  );
};
