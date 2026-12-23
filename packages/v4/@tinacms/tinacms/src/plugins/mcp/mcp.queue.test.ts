import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { TinaSchema } from '../../config';
import type { ContentSaveInput } from '../../core/content/contract';
import {
  defineHook,
  defineHooksPlugin,
  defineServerHook,
  reject,
} from '../../core/form/hooks';
import { definePlugin } from '../../core/plugin';
import type { TinaDocument, FieldDefinition } from '../../core/schema/types';
import { createRpcHandler } from '../../rpc/handler';
import { defineServerPlugin, toUserId } from '../../server';
import { type McpToolOutcome, mcpClient } from '../../test/mcp-client';
import coreValidatorsPlugin from '../validators/core-validators.plugin';
import { mcpPlugin } from './mcp.plugin';

const MCP_URL = 'https://site.example/api/tina/mcp';

let files = new Map<string, TinaDocument>();
let events: string[] = [];
// Each `get` of a path takes the next hold for that path, if one is set.
const holds = new Map<string, Promise<void>[]>();
let failNextGet: (() => never) | undefined;
let missingOnNextGet = false;

const holdNextGet = (key: string): (() => void) => {
  let release: () => void = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  holds.set(key, [...(holds.get(key) ?? []), hold]);
  return release;
};

const keyOf = (collection: string, path: string) => `${collection}:${path}`;

const contentPlugin = definePlugin({
  name: 'test-content',
  provides: ['content'],
  server: async () => ({
    default: defineServerPlugin({
      get: async ({
        collection,
        path,
      }: {
        collection: string;
        path: string;
      }) => {
        const key = keyOf(collection, path);
        events.push(`get ${key}`);
        const hold = holds.get(key)?.shift();
        if (hold) await hold;
        if (failNextGet) {
          const fail = failNextGet;
          failNextGet = undefined;
          fail();
        }
        if (missingOnNextGet) {
          missingOnNextGet = false;
          return null;
        }
        const document = files.get(key);
        return document ? { path, document: structuredClone(document) } : null;
      },
      update: async ({ collection, path, value }: ContentSaveInput) => {
        events.push(`update ${keyOf(collection, path)}`);
        files.set(keyOf(collection, path), value);
        return { path, document: value };
      },
    }),
  }),
});

const hooksPlugin = defineHooksPlugin('test:hooks', [
  defineHook('noPublish', {
    server: async () => ({
      default: defineServerHook(() => ({
        beforeSave: (document) => {
          if (document.status === 'published') reject('No publishing');
          return document;
        },
      })),
    }),
  }),
]);

const fields: FieldDefinition[] = [
  { type: 'string', name: 'title', validators: [{ name: 'required' }] },
  { type: 'string', name: 'body' },
  { type: 'string', name: 'status' },
];

const schema: TinaSchema = {
  collections: [
    {
      name: 'post',
      path: 'content/posts',
      format: 'md',
      hooks: [{ name: 'noPublish' }],
      fields,
    },
    { name: 'page', path: 'content/posts', format: 'md', fields },
  ],
};

const handler = createRpcHandler({
  plugins: [
    definePlugin({
      name: 'test-auth',
      provides: ['auth'],
      auth: { authorizationServer: 'https://auth.example.com' },
      server: async () => ({
        default: defineServerPlugin({
          getSession: async () => ({
            identity: { id: toUserId('eli') },
            roles: ['admin'],
          }),
        }),
      }),
    }),
    contentPlugin,
    coreValidatorsPlugin,
    hooksPlugin,
    mcpPlugin(),
  ],
  schema,
});

const client = mcpClient(handler, MCP_URL, 'editor-token');

const update = (
  values: Record<string, unknown>,
  { collection = 'post', path = 'content/posts/a.md' } = {}
): Promise<McpToolOutcome> =>
  client.callTool('update_document', { collection, path, values });

// Lets every pending promise run, without timers.
const settle = async () => {
  for (let turn = 0; turn < 50; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

const A = keyOf('post', 'content/posts/a.md');

// Composes the runtime and loads the server segments, so `settle` measures
// only the tool calls.
beforeAll(async () => {
  await client.callTool('list_collections');
});

beforeEach(() => {
  files = new Map([
    [A, { title: 'Old', body: 'old' }],
    [keyOf('post', 'content/posts/b.md'), { title: 'Bee' }],
    [keyOf('page', 'content/posts/a.md'), { title: 'Page' }],
  ]);
});

afterEach(() => {
  events = [];
  holds.clear();
  failNextGet = undefined;
  missingOnNextGet = false;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('update_document on one document', () => {
  it('applies two parallel calls one after the other, so both edits land', async () => {
    const release = holdNextGet(A);
    const first = update({ title: 'A' });
    await settle();
    const second = update({ body: 'B' });
    await settle();
    expect(events).toEqual([`get ${A}`]);
    release();
    expect((await first).isError).toBe(false);
    expect((await second).isError).toBe(false);
    expect(events).toEqual([
      `get ${A}`,
      `update ${A}`,
      `get ${A}`,
      `update ${A}`,
    ]);
    expect(files.get(A)).toEqual({ title: 'A', body: 'B' });
  });

  it('keeps the second value when both calls set the same field', async () => {
    const release = holdNextGet(A);
    const first = update({ title: 'First' });
    await settle();
    const second = update({ title: 'Second' });
    await settle();
    release();
    await Promise.all([first, second]);
    expect(files.get(A)?.title).toBe('Second');
  });

  it('shares one queue for spellings of one path', async () => {
    const release = holdNextGet(A);
    const first = update({ title: 'A' });
    await settle();
    const second = update({ body: 'B' }, { path: './content/posts//a.md' });
    await settle();
    expect(events).toEqual([`get ${A}`]);
    release();
    await Promise.all([first, second]);
    expect(events.indexOf(`update ${A}`)).toBeLessThan(
      events.lastIndexOf(`get ${keyOf('post', './content/posts//a.md')}`)
    );
  });

  it('lets other documents and reads run while one call waits', async () => {
    const release = holdNextGet(A);
    const held = update({ title: 'A' });
    await settle();
    expect(
      (await update({ title: 'B2' }, { path: 'content/posts/b.md' })).isError
    ).toBe(false);
    expect(
      (await update({ title: 'P2' }, { collection: 'page' })).isError
    ).toBe(false);
    expect(
      (
        await client.callTool('get_document', {
          collection: 'post',
          path: 'content/posts/a.md',
        })
      ).isError
    ).toBe(false);
    release();
    expect((await held).isError).toBe(false);
  });

  it.each([
    ['validation', () => update({ title: null }), undefined],
    ['hook-rejected', () => update({ status: 'published' }), undefined],
    ['not-found', () => update({ title: 'A' }), 'missing'],
    ['op-failed', () => update({ title: 'A' }), 'throw'],
  ] as const)(
    'runs the next call after a held call fails with %s',
    async (code, failing, setup) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      if (setup === 'missing') missingOnNextGet = true;
      if (setup === 'throw') {
        failNextGet = () => {
          throw new Error('secret internals');
        };
      }
      const release = holdNextGet(A);
      const held = failing();
      await settle();
      const next = update({ body: 'after' });
      await settle();
      release();
      expect(await held).toMatchObject({ isError: true, value: { code } });
      expect((await next).isError).toBe(false);
      expect(files.get(A)?.body).toBe('after');
    }
  );

  it('answers document-busy after 30 seconds, and later calls still wait for the running call', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const release = holdNextGet(A);
    const first = update({ title: 'A' });
    await settle();
    const busy = update({ status: 'busy' });
    await settle();
    await vi.advanceTimersByTimeAsync(20_000);
    const queuedBehindBusy = update({ status: 'C' });
    await settle();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await busy).toEqual({
      isError: true,
      value: {
        code: 'document-busy',
        message:
          'Another change to this document is still saving. Try again in a moment.',
      },
    });
    const afterBusy = update({ body: 'D' });
    await settle();
    expect(events).toEqual([`get ${A}`]);
    release();
    expect((await first).isError).toBe(false);
    expect((await queuedBehindBusy).isError).toBe(false);
    expect((await afterBusy).isError).toBe(false);
    expect(events).toEqual([
      `get ${A}`,
      `update ${A}`,
      `get ${A}`,
      `update ${A}`,
      `get ${A}`,
      `update ${A}`,
    ]);
    expect(files.get(A)).toEqual({ title: 'A', body: 'D', status: 'C' });
    expect((await update({ title: 'Later' })).isError).toBe(false);
  });
});
