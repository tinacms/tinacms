import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { ContentFieldErrors } from '../../core/content/contract';
import type { RouteCaller, RouteContext } from '../../core/route/contract';
import {
  type CollectionSchema,
  type FieldSchema,
  hasValidator,
} from '../../core/schema/types';
import { RpcError } from '../../rpc/proxy';
import { TINACLOUD_AUTHORIZATION_SERVER_URL } from '../tinacloud/client';
import type { McpContentOps } from './content-ops';

const MAX_LIST_LIMIT = 50;

const DEFAULT_LIST_LIMIT = 20;

const RESERVED_VALUE_KEYS = new Set(['_sys', '_template']);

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

const unsupportedMessage = (op: string, route: RouteContext): string =>
  op === 'create' &&
  route.authorizationServer === TINACLOUD_AUTHORIZATION_SERVER_URL
    ? 'Creating documents over MCP is not available on TinaCloud yet. Create the document in the admin, then edit it here.'
    : `This content provider does not support \`content/${op}\` over MCP.`;

// The SDK's own catch returns a thrown message as is, so every tool catches
// every failure here. A failure with no known code keeps its message private
// (ADR-028 §5).
const failureOf = (
  cause: unknown,
  op: string,
  route: RouteContext
): ToolFailure => {
  if (cause instanceof ToolError) {
    return { code: cause.code, message: cause.message };
  }
  if (cause instanceof RpcError) {
    // An op that no plugin mounts is a 404. A missing document is a 422.
    if (cause.status === 404 && cause.code === 'not-found') {
      return { code: 'unsupported', message: unsupportedMessage(op, route) };
    }
    return cause.fieldErrors
      ? {
          code: cause.code,
          message: cause.message,
          fieldErrors: cause.fieldErrors,
        }
      : { code: cause.code, message: cause.message };
  }
  console.error(`[tinacms] MCP tool for content/${op} failed:`, cause);
  return { code: 'op-failed', message: 'Operation failed.' };
};

const runTool = async (
  op: string,
  route: RouteContext,
  run: () => Promise<unknown>
): Promise<CallToolResult> => {
  try {
    return jsonResult(await run());
  } catch (cause) {
    return failureResult(failureOf(cause, op, route));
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
      ? {
          templates: field.templates.map((template) => ({
            name: template.name,
            ...(template.label === undefined ? {} : { label: template.label }),
            fields: template.fields.map(summaryOf),
          })),
        }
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
  fields: collection.fields.map(summaryOf),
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

const branchInput = (branch: string | undefined) =>
  branch === undefined ? {} : { branch };

const valuesError = (
  collection: CollectionSchema,
  values: Record<string, unknown>
): string | undefined => {
  const keys = Object.keys(values);
  if (keys.length === 0) return 'Send at least one field to change.';
  const fieldNames = new Set(collection.fields.map(({ name }) => name));
  const refused = keys.find(
    (key) => RESERVED_VALUE_KEYS.has(key) || !fieldNames.has(key)
  );
  if (refused === undefined) return undefined;
  return RESERVED_VALUE_KEYS.has(refused)
    ? `"${refused}" cannot be changed.`
    : `The collection "${collection.name}" has no field "${refused}".`;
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
      runTool('list', route, async () => ({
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
      runTool('list', route, async () => {
        collectionNamed(route, collection);
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIST_LIMIT) {
          throw new ToolError(
            'invalid-input',
            `limit must be a whole number from 1 to ${MAX_LIST_LIMIT}.`
          );
        }
        const page = await content.list({
          collection,
          query: {
            first: limit,
            ...(cursor === undefined ? {} : { after: cursor }),
          },
          ...branchInput(branch),
        });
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
        'Reads one document. `value` is its saved value. `path` comes from list_documents.',
      inputSchema: {
        collection: z.string(),
        path: z.string(),
        branch: z.string().optional(),
      },
    },
    ({ collection, path, branch }) =>
      runTool('get', route, async () => {
        collectionNamed(route, collection);
        const entry = await content.get({
          collection,
          path,
          ...branchInput(branch),
        });
        if (!entry) {
          throw new ToolError('not-found', `No document at "${path}".`);
        }
        return { path: entry.path, value: entry.document };
      })
  );

  server.registerTool(
    'update_document',
    {
      description:
        'Changes top-level fields of one document. Fields you do not send keep their saved value. To change one nested field, send the whole object or list. The save runs the validators and the server save hooks.',
      inputSchema: {
        collection: z.string(),
        path: z.string(),
        values: z.record(z.string(), z.unknown()),
        branch: z.string().optional(),
      },
    },
    ({ collection, path, values, branch }) =>
      runTool('update', route, async () => {
        const schema = collectionNamed(route, collection);
        const refusal = valuesError(schema, values);
        if (refusal) throw new ToolError('invalid-input', refusal);
        // An update to a missing path is a create on the local Data Layer, so the
        // tool reads first and never sends that update.
        const saved = await content.get({
          collection,
          path,
          ...branchInput(branch),
        });
        if (!saved) {
          throw new ToolError('not-found', `No document at "${path}".`);
        }
        const { entry, hookWarnings } = await content.update({
          collection,
          path,
          value: { ...saved.document, ...values },
          ...branchInput(branch),
        });
        return { path: entry.path, hookWarnings };
      })
  );

  server.registerTool(
    'create_document',
    {
      description:
        'Creates one document at `path` in a collection. For a collection with templates, `value` holds `_template`.',
      inputSchema: {
        collection: z.string(),
        path: z.string(),
        value: z.record(z.string(), z.unknown()),
        branch: z.string().optional(),
      },
    },
    ({ collection, path, value, branch }) =>
      runTool('create', route, async () => {
        collectionNamed(route, collection);
        const { entry, hookWarnings } = await content.create({
          collection,
          path,
          value,
          ...branchInput(branch),
        });
        return { path: entry.path, hookWarnings };
      })
  );
};
