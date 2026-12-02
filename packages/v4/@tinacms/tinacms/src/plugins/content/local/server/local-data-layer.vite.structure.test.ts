import { EventEmitter } from 'node:events';
import { existsSync, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../../../../config';
import { toUserId } from '../../../../core/auth/contract';
import { DEFAULT_CONTENT_URL } from '../../../../core/content/contract';
import {
  defineHook,
  defineHooksPlugin,
  defineServerHook,
  reject,
} from '../../../../core/form/hooks';
import { type PluginManifest, definePlugin } from '../../../../core/plugin';
import type { CollectionSchema } from '../../../../core/schema/types';
import { defineServerPlugin } from '../../../../server';
import { t } from '../../../fields';
import coreValidatorsPlugin from '../../../validators/core-validators.plugin';
import { localContentPlugin } from '../local-content.plugin';
import { createLocalDataLayer } from '@tinacms/tinacms/local-data-layer';
import { tinaLocalDataLayerVitePlugin } from './local-data-layer.vite';

vi.mock('../graphql/graphql-pipeline', () => ({
  createGraphQLPipeline: vi.fn(),
}));

vi.mock('../../../../cli/commands/codegen', () => ({
  runCodegen: vi.fn(async () => ({ outcome: 'unchanged', admin: [] })),
}));

const SAME_ORIGIN = {
  host: 'localhost:5173',
  origin: 'http://localhost:5173',
  'content-type': 'application/json',
};

// A role's permissions come from this map, so a test can hold exactly one.
const ROLES: Record<string, string[]> = {
  saver: ['content:save'],
  creator: ['content:save', 'content:create'],
  renamer: ['content:rename'],
  renamesaver: ['content:rename', 'content:save'],
  deleter: ['content:delete'],
  viewer: [],
};

const authPlugin = (withRoleMap: boolean) =>
  definePlugin({
    name: 'test:auth',
    provides: ['auth'],
    server: async () => ({
      default: defineServerPlugin({
        getSession: async (request: Request) => {
          const token = request.headers.get('authorization')?.slice(7);
          return token
            ? { identity: { id: toUserId(token) }, roles: [token] }
            : null;
        },
        ...(withRoleMap
          ? { rolePermissions: async (role: string) => ROLES[role] ?? [] }
          : {}),
      }),
    }),
  });

let rootDir: string;

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(tmpdir(), 'tina-vite-structure-'));
  await fs.mkdir(path.join(rootDir, 'content/posts'), { recursive: true });
  await fs.writeFile(
    path.join(rootDir, 'content/posts/a.mdx'),
    '---\ntitle: A\n---\n'
  );
});

afterEach(() => fs.rm(rootDir, { recursive: true, force: true }));

const requestDouble = (
  url: string,
  headers: Record<string, string>,
  body: string
) => {
  const req = Object.assign(new EventEmitter(), {
    url,
    method: 'POST',
    headers,
    destroyed: false,
    setEncoding: () => {},
    pause: () => {},
    destroy() {
      req.destroyed = true;
    },
  });
  req.on('newListener', (event) => {
    if (event !== 'data') return;
    queueMicrotask(() => {
      req.emit('data', body);
      req.emit('end');
    });
  });
  return req;
};

const responseDouble = () => {
  const chunks: string[] = [];
  return {
    statusCode: 200,
    destroyed: false,
    setHeader: () => {},
    end(chunk?: string) {
      if (chunk !== undefined) chunks.push(chunk);
    },
    get body() {
      return chunks.join('');
    },
  };
};

const POSTS: CollectionSchema = {
  name: 'posts',
  path: 'content/posts',
  format: 'mdx',
  fields: [{ type: 'string', name: 'title' }],
};

const mount = (
  plugins: PluginManifest[],
  collections: CollectionSchema[] = [POSTS]
) => {
  const plugin = tinaLocalDataLayerVitePlugin({
    rootDir,
    config: asResolvedConfig({
      plugins: [localContentPlugin(), ...plugins],
      schema: { collections },
      build: { publicFolder: 'public', outputFolder: 'admin' },
    }),
  });
  const mounted = new Map<string, Function>();
  (plugin.configureServer as (server: unknown) => void)({
    config: { logger: { info: () => {} } },
    middlewares: {
      use: (route: string | Function, handler?: Function) => {
        if (typeof route === 'string' && handler) mounted.set(route, handler);
      },
    },
  });
  return mounted;
};

type Routes = ReturnType<typeof mount>;

const post = async (
  routes: Routes,
  route: string,
  body: unknown,
  token?: string
) => {
  const res = responseDouble();
  await routes.get(route)?.(
    requestDouble(
      '/',
      {
        ...SAME_ORIGIN,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      JSON.stringify(body)
    ),
    res
  );
  return {
    status: res.statusCode,
    body: res.body ? JSON.parse(res.body) : null,
  };
};

const content = (routes: Routes, body: unknown, token?: string) =>
  post(routes, DEFAULT_CONTENT_URL, body, token);

const onDisk = (relative: string) => existsSync(path.join(rootDir, relative));

describe('permissions per operation', () => {
  const operations = {
    create: {
      token: 'creator',
      body: {
        op: 'create',
        collection: 'posts',
        path: 'content/posts/n.mdx',
        value: {},
      },
    },
    createFolder: {
      token: 'creator',
      body: { op: 'createFolder', collection: 'posts', folder: 'f' },
    },
    rename: {
      token: 'renamer',
      body: {
        op: 'rename',
        collection: 'posts',
        from: 'content/posts/a.mdx',
        to: 'content/posts/b.mdx',
      },
    },
    renameFolder: {
      token: 'renamer',
      body: { op: 'renameFolder', collection: 'posts', from: 'x', to: 'y' },
    },
    delete: {
      token: 'deleter',
      body: { op: 'delete', collection: 'posts', path: 'content/posts/a.mdx' },
    },
    deleteFolder: {
      token: 'deleter',
      body: { op: 'deleteFolder', collection: 'posts', folder: 'x' },
    },
  } as const;

  it.each(Object.entries(operations))(
    'answers 403 to %s from a role that lacks its permission, and changes nothing',
    async (_name, { body, token }) => {
      const routes = mount([authPlugin(true)]);
      const others = [
        'saver',
        'creator',
        'renamer',
        'deleter',
        'viewer',
      ].filter((role) => role !== token);
      for (const role of others) {
        const res = await content(routes, body, role);
        expect(res.status).toBe(403);
      }
      expect(onDisk('content/posts/a.mdx')).toBe(true);
      expect(onDisk('content/posts/n.mdx')).toBe(false);
      expect(onDisk('content/posts/f')).toBe(false);
      expect(onDisk('content/posts/b.mdx')).toBe(false);
    }
  );

  it('lets a viewer list, get and ask for referrers with a session only', async () => {
    const routes = mount([authPlugin(true)]);
    for (const body of [
      { op: 'list', collection: 'posts' },
      { op: 'get', collection: 'posts', path: 'content/posts/a.mdx' },
      { op: 'referrers', collection: 'posts', path: 'content/posts/a.mdx' },
    ]) {
      expect((await content(routes, body, 'viewer')).status).toBe(200);
    }
    expect(
      (await content(routes, { op: 'list', collection: 'posts' })).status
    ).toBe(401);
  });

  it('gives the default editor all four content permissions and the default admin all', async () => {
    const routes = mount([authPlugin(false)]);
    const created = await content(routes, operations.create.body, 'editor');
    expect(created.status).toBe(200);
    expect(
      (await content(routes, operations.rename.body, 'editor')).status
    ).toBe(200);
    expect(
      (
        await content(
          routes,
          { op: 'delete', collection: 'posts', path: 'content/posts/n.mdx' },
          'admin'
        )
      ).status
    ).toBe(200);
    expect(
      (await content(routes, operations.createFolder.body, 'saver')).status
    ).toBe(403);
  });
});

describe('referrers through the content endpoint', () => {
  const LINKED: CollectionSchema = {
    ...POSTS,
    fields: [
      ...POSTS.fields,
      t.reference({ name: 'related', collections: ['posts'] }),
    ],
  };
  const ask = {
    op: 'referrers',
    collection: 'posts',
    path: 'content/posts/a.mdx',
  };

  beforeEach(() =>
    fs.writeFile(
      path.join(rootDir, 'content/posts/b.mdx'),
      '---\ntitle: B\nrelated: content/posts/a.mdx\n---\n'
    )
  );

  it('answers with what a server-side LocalDataLayer returns', async () => {
    const direct = await createLocalDataLayer({
      rootDir,
      collections: [LINKED],
    }).referrers('posts', 'content/posts/a.mdx');
    expect(direct).toEqual([
      { collection: 'posts', path: 'content/posts/b.mdx', title: 'B' },
    ]);
    const res = await content(mount([], [LINKED]), ask);
    expect([res.status, res.body]).toEqual([200, direct]);
  });

  it('gates referrers as it gates get', async () => {
    const gated = mount([authPlugin(true)], [LINKED]);
    const get = { op: 'get', collection: 'posts', path: 'content/posts/a.mdx' };
    for (const body of [get, ask]) {
      expect((await content(gated, body)).status).toBe(401);
      expect((await content(gated, body, 'viewer')).status).toBe(200);
      expect((await content(mount([], [LINKED]), body)).status).toBe(200);
    }
  });

  it('refuses a referrers request with no path as it refuses get', async () => {
    const routes = mount([], [LINKED]);
    const refusal = async (op: string) => {
      const res = await content(routes, { op, collection: 'posts' });
      return [res.status, res.body.error.code];
    };
    expect(await refusal('referrers')).toEqual(await refusal('get'));
    expect((await refusal('referrers'))[0]).toBe(400);
  });
});

describe('an update to a path with no file', () => {
  const missing = {
    collection: 'posts',
    path: 'content/posts/new.mdx',
    value: { title: 'New' },
  };

  it.each([
    ['the content endpoint', DEFAULT_CONTENT_URL, { op: 'update', ...missing }],
    ['the content/update route', '/api/tina/content/update', missing],
  ])(
    'answers 403 on %s to a role with content:save only, and writes nothing',
    async (_name, route, body) => {
      const routes = mount([authPlugin(true)]);
      const res = await post(routes, route, body, 'saver');
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('forbidden');
      expect(onDisk('content/posts/new.mdx')).toBe(false);
    }
  );

  it.each([
    ['the content endpoint', DEFAULT_CONTENT_URL, { op: 'update', ...missing }],
    ['the content/update route', '/api/tina/content/update', missing],
  ])(
    'writes the file on %s for a role with content:create',
    async (_name, route, body) => {
      const routes = mount([authPlugin(true)]);
      expect((await post(routes, route, body, 'creator')).status).toBe(200);
      expect(onDisk('content/posts/new.mdx')).toBe(true);
    }
  );

  it('saves an existing file for a role with content:save only', async () => {
    const routes = mount([authPlugin(true)]);
    const res = await content(
      routes,
      {
        op: 'update',
        collection: 'posts',
        path: 'content/posts/a.mdx',
        value: { title: 'Changed' },
      },
      'saver'
    );
    expect(res.status).toBe(200);
  });

  it('writes the file with no auth plugin, as today', async () => {
    const routes = mount([]);
    expect((await content(routes, { op: 'update', ...missing })).status).toBe(
      200
    );
    expect(onDisk('content/posts/new.mdx')).toBe(true);
  });

  it('refuses with forbidden for every role when canCreate is off, even with canDuplicate on', async () => {
    const routes = mount(
      [authPlugin(false)],
      [{ ...POSTS, allowedActions: { canCreate: false, canDuplicate: true } }]
    );
    const res = await content(routes, { op: 'update', ...missing }, 'admin');
    expect(res.status).toBe(403);
    expect(onDisk('content/posts/new.mdx')).toBe(false);
  });

  const routesOf = (path: string, value: object) =>
    [
      [
        'the content endpoint',
        DEFAULT_CONTENT_URL,
        { op: 'update', collection: 'posts', path, value },
      ],
      [
        'the content/update route',
        '/api/tina/content/update',
        { collection: 'posts', path, value },
      ],
    ] as const;

  it.each(routesOf('content/posts/new.mdx', { title: 'New' }))(
    'refuses %s with forbidden for admin when canCreate is off, even with canDuplicate on',
    async (_name, route, body) => {
      const routes = mount(
        [authPlugin(false)],
        [
          {
            ...POSTS,
            allowedActions: { canCreate: false, canDuplicate: true },
          },
        ]
      );
      const res = await post(routes, route, body, 'admin');
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('forbidden');
      expect(onDisk('content/posts/new.mdx')).toBe(false);
    }
  );

  it.each(routesOf('content/posts/.gitkeep.mdx', {}))(
    'refuses %s with invalid-path for a missing name the rules refuse',
    async (_name, route, body) => {
      const routes = mount([authPlugin(true)]);
      const res = await post(routes, route, body, 'creator');
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('invalid-path');
      expect(onDisk('content/posts/.gitkeep.mdx')).toBe(false);
    }
  );

  it.each(routesOf('content/posts/deep/new.mdx', { title: 'New' }))(
    'refuses %s when it would make a folder the switch forbids, writing nothing',
    async (_name, route, body) => {
      const routes = mount(
        [authPlugin(true)],
        [{ ...POSTS, allowedActions: { canCreateFolder: false } }]
      );
      const res = await post(routes, route, body, 'creator');
      expect(res.status).toBe(403);
      expect(onDisk('content/posts/deep/new.mdx')).toBe(false);
    }
  );

  it.each(routesOf('content/posts/a.mdx', { title: 'Changed' }))(
    'saves an existing file through %s for a role with content:save only',
    async (_name, route, body) => {
      const routes = mount([authPlugin(true)]);
      expect((await post(routes, route, body, 'saver')).status).toBe(200);
    }
  );

  it('refuses a missing name the rules refuse with invalid-path', async () => {
    const routes = mount([]);
    const res = await content(routes, {
      op: 'update',
      collection: 'posts',
      path: 'content/posts/.gitkeep.mdx',
      value: {},
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('invalid-path');
  });
});

describe('error bodies', () => {
  it('answers each refusal with its code and status as a JSON error', async () => {
    const routes = mount([]);
    const cases: [unknown, number, string][] = [
      [
        {
          op: 'create',
          collection: 'posts',
          path: 'content/posts/a.mdx',
          value: {},
        },
        422,
        'name-taken',
      ],
      [
        {
          op: 'rename',
          collection: 'posts',
          from: 'content/posts/a.mdx',
          to: 'content/posts/.x.mdx',
        },
        422,
        'invalid-path',
      ],
      [
        { op: 'delete', collection: 'posts', path: 'content/posts/none.mdx' },
        422,
        'not-found',
      ],
      [
        { op: 'list', collection: 'posts', query: { first: 999 } },
        422,
        'validation',
      ],
      [{ op: 'list', collection: 'nope' }, 400, 'invalid-input'],
      [{ op: 'bogus' }, 400, 'invalid-input'],
    ];
    for (const [body, status, code] of cases) {
      const res = await content(routes, body);
      expect([res.status, res.body.error.code]).toEqual([status, code]);
    }
  });

  it('answers folder-not-owned for a folder another collection owns', async () => {
    await fs.mkdir(path.join(rootDir, 'content/posts/nested'), {
      recursive: true,
    });
    const routes = mount(
      [],
      [
        { ...POSTS, name: 'site', path: 'content' },
        { ...POSTS, name: 'posts', path: 'content/posts/nested' },
      ]
    );
    const res = await content(routes, {
      op: 'deleteFolder',
      collection: 'site',
      folder: 'posts/nested',
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('folder-not-owned');
  });

  it('answers a delete with null and removes the file', async () => {
    const res = await content(mount([]), {
      op: 'delete',
      collection: 'posts',
      path: 'content/posts/a.mdx',
    });
    expect(res).toEqual({ status: 200, body: null });
    expect(onDisk('content/posts/a.mdx')).toBe(false);
  });

  it('answers allowedActions refusals with 403 forbidden for admin too', async () => {
    const routes = mount(
      [authPlugin(false)],
      [
        {
          ...POSTS,
          allowedActions: { canDelete: false, canCreateFolder: false },
        },
      ]
    );
    const deleted = await content(
      routes,
      { op: 'delete', collection: 'posts', path: 'content/posts/a.mdx' },
      'admin'
    );
    const folder = await content(
      routes,
      { op: 'createFolder', collection: 'posts', folder: 'f' },
      'admin'
    );
    expect([deleted.status, folder.status]).toEqual([403, 403]);
    expect(onDisk('content/posts/a.mdx')).toBe(true);
  });
});

describe('create runs the server hooks', () => {
  const noDrafts = defineHook('noDrafts', {
    server: async () => ({
      default: defineServerHook(() => ({
        beforeSave: (document) => {
          if (document.draft) reject('Publish the post before you save it');
          return document;
        },
      })),
    }),
  });
  const hooked: CollectionSchema = { ...POSTS, hooks: [noDrafts()] };
  const plugins = (auth: PluginManifest[] = []) => [
    defineHooksPlugin('test:hooks', [noDrafts]),
    ...auth,
  ];
  const body = (value: Record<string, unknown>) => ({
    collection: 'posts',
    path: 'content/posts/new.mdx',
    value,
  });

  it('vetoes a create on the content endpoint and on content/create, writing nothing', async () => {
    const routes = mount(plugins(), [hooked]);
    const viaContent = await content(routes, {
      op: 'create',
      ...body({ draft: true }),
    });
    const viaRoute = await post(
      routes,
      '/api/tina/content/create',
      body({ draft: true })
    );
    expect([viaContent.status, viaRoute.status]).toEqual([422, 422]);
    expect(viaRoute.body.error).toEqual({
      code: 'hook-rejected',
      message: 'Publish the post before you save it',
    });
    expect(onDisk('content/posts/new.mdx')).toBe(false);
  });

  it('writes through content/create when the hook passes, and refuses a taken path with name-taken', async () => {
    const routes = mount(plugins(), [hooked]);
    expect(
      (await post(routes, '/api/tina/content/create', body({ title: 'N' })))
        .status
    ).toBe(200);
    expect(onDisk('content/posts/new.mdx')).toBe(true);
    const again = await post(routes, '/api/tina/content/create', body({}));
    expect([again.status, again.body.error.code]).toEqual([422, 'name-taken']);
  });

  it('needs content:create on content/create', async () => {
    const routes = mount(plugins([authPlugin(true)]), [hooked]);
    expect(
      (await post(routes, '/api/tina/content/create', body({}), 'saver')).status
    ).toBe(403);
    expect(onDisk('content/posts/new.mdx')).toBe(false);
    expect(
      (await post(routes, '/api/tina/content/create', body({}), 'creator'))
        .status
    ).toBe(200);
  });
});

describe('saves run the collection validators', () => {
  const required = { name: 'required' };
  const checked: CollectionSchema = {
    ...POSTS,
    fields: [{ type: 'string', name: 'title', validators: [required] }],
  };
  const noEmptyHooks = [coreValidatorsPlugin];
  const body = (
    value: Record<string, unknown>,
    path = 'content/posts/new.mdx'
  ) => ({
    collection: 'posts',
    path,
    value,
  });

  it('refuses an invalid create and update on content/create and content/update with 422 validation, writing nothing', async () => {
    const routes = mount(noEmptyHooks, [checked]);
    const created = await post(
      routes,
      '/api/tina/content/create',
      body({ title: '' })
    );
    const updated = await post(
      routes,
      '/api/tina/content/update',
      body({ title: '' }, 'content/posts/a.mdx')
    );
    for (const response of [created, updated]) {
      expect(response.status).toBe(422);
      expect(response.body.error).toEqual({
        code: 'validation',
        message: 'Some fields are not valid. Fix them and try again.',
        fieldErrors: { title: ['title is required'] },
      });
    }
    expect(onDisk('content/posts/new.mdx')).toBe(false);
    expect(onDisk('content/posts/a.mdx')).toBe(true);
  });

  it('refuses an invalid save on the content endpoint, which a built-ins-only collection uses, and writes a valid one', async () => {
    const routes = mount(noEmptyHooks, [checked]);
    const refused = await content(routes, {
      op: 'create',
      ...body({ title: '' }),
    });
    expect([refused.status, refused.body.error.code]).toEqual([
      422,
      'validation',
    ]);
    expect(refused.body.error.fieldErrors).toEqual({
      title: ['title is required'],
    });
    expect(onDisk('content/posts/new.mdx')).toBe(false);
    const written = await content(routes, {
      op: 'create',
      ...body({ title: 'N' }),
    });
    expect(written.status).toBe(200);
    expect(onDisk('content/posts/new.mdx')).toBe(true);
  });
});

describe('a plugin given collections and no config', () => {
  const mountWithCollection = (collection: CollectionSchema) => {
    const plugin = tinaLocalDataLayerVitePlugin({
      rootDir,
      collections: [collection],
    });
    const mounted = new Map<string, Function>();
    (plugin.configureServer as (server: unknown) => void)({
      config: { logger: { info: () => {} } },
      middlewares: {
        use: (route: string | Function, handler?: Function) => {
          if (typeof route === 'string' && handler) mounted.set(route, handler);
        },
      },
    });
    return mounted;
  };
  const create = (
    mounted: Map<string, Function>,
    value: Record<string, unknown>
  ) =>
    content(mounted, {
      op: 'create',
      collection: 'posts',
      path: 'content/posts/new.mdx',
      value,
    });

  it('still registers the core validators, so a required field is refused with 422', async () => {
    const mounted = mountWithCollection({
      ...POSTS,
      fields: [
        { type: 'string', name: 'title', validators: [{ name: 'required' }] },
      ],
    });
    const refused = await create(mounted, { title: '' });
    expect(refused.status).toBe(422);
    expect(refused.body.error.fieldErrors).toEqual({
      title: ['title is required'],
    });
  });

  it('uses the core field plugins, so a required child of an absent object is refused', async () => {
    const mounted = mountWithCollection({
      ...POSTS,
      fields: [
        t.string({ name: 'title' }),
        t.object({
          name: 'seo',
          fields: [
            t.string({
              name: 'description',
              validators: [{ name: 'required' }],
            }),
          ],
        }),
      ],
    });
    const refused = await create(mounted, { title: 'N' });
    expect(refused.status).toBe(422);
    expect(refused.body.error.fieldErrors).toEqual({
      'seo.description': ['description is required'],
    });
  });
});

describe('a rename that rewrites other collections', () => {
  const PEOPLE: CollectionSchema = {
    name: 'people',
    path: 'content/people',
    format: 'md',
    fields: [t.string({ name: 'name' })],
  };
  const NOTES: CollectionSchema = {
    name: 'notes',
    path: 'content/notes',
    format: 'md',
    fields: [
      t.string({ name: 'title' }),
      t.reference({ name: 'author', collections: ['people'] }),
      t.reference({ name: 'friend', collections: ['notes'] }),
    ],
  };
  const NOTE = '---\ntitle: N\nauthor: content/people/ada.md\n---\n';
  const TEAM_NOTE = '---\ntitle: T\nauthor: content/people/team/bob.md\n---\n';
  const rename = {
    op: 'rename',
    collection: 'people',
    from: 'content/people/ada.md',
    to: 'content/people/ada-l.md',
  };

  beforeEach(async () => {
    await fs.mkdir(path.join(rootDir, 'content/people/team'), {
      recursive: true,
    });
    await fs.mkdir(path.join(rootDir, 'content/notes'), { recursive: true });
    await fs.writeFile(
      path.join(rootDir, 'content/people/ada.md'),
      '---\nname: Ada\n---\n'
    );
    await fs.writeFile(
      path.join(rootDir, 'content/people/team/bob.md'),
      '---\nname: Bob\n---\n'
    );
    await fs.writeFile(
      path.join(rootDir, 'content/people/solo.md'),
      '---\nname: Solo\n---\n'
    );
    await fs.writeFile(path.join(rootDir, 'content/notes/n.md'), NOTE);
    await fs.writeFile(
      path.join(rootDir, 'content/notes/team-note.md'),
      TEAM_NOTE
    );
    await fs.writeFile(
      path.join(rootDir, 'content/notes/m.md'),
      '---\ntitle: M\nfriend: content/notes/n.md\n---\n'
    );
  });

  const mountBoth = () => mount([authPlugin(true)], [PEOPLE, NOTES]);
  const noteOnDisk = (file = 'n.md') =>
    fs.readFile(path.join(rootDir, 'content/notes', file), 'utf8');

  it.each([
    ['rename', rename],
    [
      'renameFolder',
      { op: 'renameFolder', collection: 'people', from: 'team', to: 'crew' },
    ],
  ])(
    'refuses %s for a role with content:rename only when a note refers across collections',
    async (_name, body) => {
      const res = await content(mountBoth(), body, 'renamer');
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('forbidden');
      expect(res.body.error.message).toContain('content:save');
      expect(onDisk('content/people/ada.md')).toBe(true);
      expect(onDisk('content/people/team/bob.md')).toBe(true);
      expect(onDisk('content/people/ada-l.md')).toBe(false);
      expect(onDisk('content/people/crew')).toBe(false);
      expect(await noteOnDisk()).toBe(NOTE);
      expect(await noteOnDisk('team-note.md')).toBe(TEAM_NOTE);
    }
  );

  it('renames and rewrites the note for a role with content:rename and content:save', async () => {
    const res = await content(mountBoth(), rename, 'renamesaver');
    expect(res.status).toBe(200);
    expect(res.body.referrers).toEqual(['content/notes/n.md']);
    expect(await noteOnDisk()).toContain('content/people/ada-l.md');
  });

  it('renames for content:rename only when every referrer is in the same collection', async () => {
    const res = await content(
      mountBoth(),
      {
        op: 'rename',
        collection: 'notes',
        from: 'content/notes/n.md',
        to: 'content/notes/n2.md',
      },
      'renamer'
    );
    expect(res.status).toBe(200);
    expect(res.body.referrers).toEqual(['content/notes/m.md']);
  });

  it('renames for content:rename only when nothing refers to the document', async () => {
    const res = await content(
      mountBoth(),
      {
        op: 'rename',
        collection: 'people',
        from: 'content/people/solo.md',
        to: 'content/people/solo2.md',
      },
      'renamer'
    );
    expect(res.status).toBe(200);
    expect(res.body.referrers).toEqual([]);
  });

  it('renames across collections with no auth plugin, as the server checks nothing', async () => {
    const res = await content(mount([], [PEOPLE, NOTES]), rename);
    expect(res.status).toBe(200);
    expect(await noteOnDisk()).toContain('content/people/ada-l.md');
  });
});

describe('Windows-safe names through the content endpoint', () => {
  const refused = [
    'what?',
    'a:b',
    'a*b',
    'a"b',
    'a<b',
    'a>b',
    'a|b',
    'CON',
    'con',
    'Nul',
    'aux',
    'COM1',
    'lpt9.tar',
    'COM²',
    'con .x',
    'aux .md',
  ];

  it('refuses each name with invalid-path on create, update, rename, createFolder and renameFolder', async () => {
    const routes = mount([]);
    await fs.mkdir(path.join(rootDir, 'content/posts/series'));
    await fs.writeFile(path.join(rootDir, 'content/posts/series/x.mdx'), '');
    for (const name of refused) {
      const file = `content/posts/${name}.mdx`;
      const bodies = [
        { op: 'create', collection: 'posts', path: file, value: {} },
        { op: 'update', collection: 'posts', path: file, value: {} },
        {
          op: 'rename',
          collection: 'posts',
          from: 'content/posts/a.mdx',
          to: file,
        },
        { op: 'createFolder', collection: 'posts', folder: name },
        { op: 'renameFolder', collection: 'posts', from: 'series', to: name },
        {
          op: 'create',
          collection: 'posts',
          path: `content/posts/${name}/n.mdx`,
          value: {},
        },
      ];
      for (const body of bodies) {
        const res = await content(routes, body);
        expect([name, body.op, res.status, res.body.error.code]).toEqual([
          name,
          body.op,
          422,
          'invalid-path',
        ]);
      }
    }
    expect(await fs.readdir(path.join(rootDir, 'content/posts'))).toEqual([
      'a.mdx',
      'series',
    ]);
  });

  it('accepts the names that only look reserved', async () => {
    const routes = mount([]);
    for (const name of ['console', 'com10', 'com0', 'nullable']) {
      const res = await content(routes, {
        op: 'create',
        collection: 'posts',
        path: `content/posts/${name}.mdx`,
        value: {},
      });
      expect(res.status).toBe(200);
    }
  });
});

describe('session/permissions', () => {
  const route = '/api/tina/session/permissions';
  const ask = (routes: Routes, token?: string) =>
    post(routes, route, {}, token);

  it('answers what the default role map grants, as the content check does', async () => {
    const routes = mount([authPlugin(false)]);
    expect((await ask(routes, 'editor')).body).toEqual([
      'content:save',
      'content:create',
      'content:rename',
      'content:delete',
    ]);
    expect((await ask(routes, 'admin')).body).toEqual(['*']);
    expect((await ask(routes, 'nobody')).body).toEqual([]);
  });

  it('answers what a custom rolePermissions grants a custom role', async () => {
    const routes = mount([authPlugin(true)]);
    expect((await ask(routes, 'creator')).body).toEqual([
      'content:save',
      'content:create',
    ]);
    expect((await ask(routes, 'viewer')).body).toEqual([]);
    const granted = (await ask(routes, 'deleter')).body as string[];
    const deleted = await content(
      routes,
      { op: 'delete', collection: 'posts', path: 'content/posts/a.mdx' },
      'deleter'
    );
    expect([granted.includes('content:delete'), deleted.status]).toEqual([
      true,
      200,
    ]);
  });

  it('answers 401 with no list when signed out', async () => {
    const res = await ask(mount([authPlugin(false)]));
    expect(res.status).toBe(401);
    expect(Array.isArray(res.body)).toBe(false);
    expect(res.body.error.code).toBe('unauthenticated');
  });

  it('answers the wildcard with no session where the server checks nothing', async () => {
    const res = await ask(mount([]));
    expect([res.status, res.body]).toEqual([200, ['*']]);
  });
});

describe('saves to a collection with templates', () => {
  const seen: unknown[] = [];
  const stripTemplate = defineHook('stripTemplate', {
    server: async () => ({
      default: defineServerHook(() => ({
        beforeSave: (document, scope) => {
          seen.push(scope.collection);
          const { _template: _dropped, ...rest } = document;
          return { ...rest, title: 'Hooked' };
        },
      })),
    }),
  });
  const DOCS: CollectionSchema = {
    name: 'docs',
    path: 'content/docs',
    format: 'mdx',
    hooks: [stripTemplate()],
    templates: [
      { name: 'article', fields: [{ type: 'string', name: 'title' }] },
      { name: 'note', fields: [{ type: 'string', name: 'text' }] },
    ],
  };
  const mountDocs = () =>
    mount([defineHooksPlugin('test:hooks', [stripTemplate])], [DOCS]);
  const create = (routes: Routes, value: Record<string, unknown>) =>
    post(routes, '/api/tina/content/create', {
      collection: 'docs',
      path: 'content/docs/new.mdx',
      value,
    });

  it.each([
    ['no _template', { title: 'N' }],
    ['an unknown _template', { _template: 'nope', title: 'N' }],
  ])(
    'answers 422 with the message for %s, before any hook',
    async (_label, value) => {
      seen.length = 0;
      const result = await create(mountDocs(), value);
      expect([result.status, result.body.error]).toEqual([
        422,
        {
          code: 'invalid-template',
          message: 'Choose a template of this collection.',
        },
      ]);
      expect(seen).toEqual([]);
      expect(onDisk('content/docs/new.mdx')).toBe(false);
    }
  );

  it('gives the hook the template shape and keeps _template when the hook drops it', async () => {
    seen.length = 0;
    const result = await create(mountDocs(), {
      _template: 'article',
      title: 'N',
    });
    expect(result.status).toBe(200);
    expect(seen).toEqual([
      expect.objectContaining({
        template: 'article',
        fields: [{ type: 'string', name: 'title' }],
      }),
    ]);
    expect(
      await fs.readFile(path.join(rootDir, 'content/docs/new.mdx'), 'utf8')
    ).toMatch(/^---\n_template: article\ntitle: Hooked\n---\n/);
  });
});
