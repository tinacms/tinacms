import {
  type Mock,
  type MockInstance,
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('fs-extra', () => {
  const mod = {
    ensureFile: vi.fn().mockResolvedValue(undefined),
    outputFile: vi.fn().mockResolvedValue(undefined),
    existsSync: vi.fn().mockReturnValue(false),
    unlinkSync: vi.fn(),
    stat: vi.fn().mockResolvedValue({ size: 0 }),
  };

  return {
    ...mod,
    default: mod,
  };
});
vi.mock(
  '@tinacms/graphql',
  () => ({ mapUserFields: vi.fn().mockReturnValue([]) }),
  { virtual: true }
);
vi.mock('./codegen', () => ({
  generateTypes: vi.fn().mockResolvedValue(''),
}));
vi.mock('esbuild', () => ({
  transform: vi.fn().mockResolvedValue({ code: '' }),
}));

import path from 'path';
import { Codegen } from './index';
import * as stripModule from './stripSearchTokenFromConfig';
import * as __mock_fsextra from 'fs-extra';
import * as __mock_esbuild from 'esbuild';

describe('Codegen.genClient', () => {
  function makeInstance(isTs: boolean): Codegen {
    const instance = Object.create(Codegen.prototype) as Codegen;
    instance.apiURL = 'https://example.com/graphql';
    instance.localContentBuild = false;
    instance.noClientBuildCache = true;
    instance.configManager = {
      config: { token: 'tok' },
      generatedCachePath: '/fake/cache',
      isUsingTs: () => isTs,
    } as any;
    return instance;
  }

  it('emits ./types.js import for TypeScript projects', async () => {
    // The .js extension satisfies Node native ESM at runtime. Modern TS
    // module resolution (bundler / node16 / nodenext) rewrites `./types.js`
    // back to `./types.ts` at compile time, so type checking still sees
    // the .ts source and `allowImportingTsExtensions` is not required.
    const { clientString } = await makeInstance(true).genClient();
    expect(clientString).toContain('from "./types.js"');
    expect(clientString).not.toMatch(/from ["']\.\/types\.ts["']/);
    expect(clientString).not.toMatch(/from ["']\.\/types["']/);
  });

  it('emits ./types.js import for non-TypeScript projects', async () => {
    // Node ESM strictly requires the extension on relative imports.
    const { clientString } = await makeInstance(false).genClient();
    expect(clientString).toContain('from "./types.js"');
    expect(clientString).not.toMatch(/from ["']\.\/types["']/);
  });
});

describe('Codegen.genDatabaseClient', () => {
  function makeInstance(isTs: boolean): Codegen {
    const instance = Object.create(Codegen.prototype) as Codegen;
    instance.configManager = {
      isUsingTs: () => isTs,
    } as any;
    instance.tinaSchema = {
      getCollections: () => [],
    } as any;
    return instance;
  }

  it('emits ./types.js import for TypeScript projects', async () => {
    const result = await makeInstance(true).genDatabaseClient();
    expect(result).toContain('from "./types.js"');
    expect(result).not.toMatch(/from ["']\.\/types\.ts["']/);
    expect(result).not.toMatch(/from ["']\.\/types["']/);
  });

  it('emits ./types.js import for non-TypeScript projects', async () => {
    const result = await makeInstance(false).genDatabaseClient();
    expect(result).toContain('from "./types.js"');
    expect(result).not.toMatch(/from ["']\.\/types["']/);
  });

  it('flags only the generated authenticate call as a sign-in', async () => {
    const result = await makeInstance(true).genDatabaseClient();
    const authenticateFn = result.slice(
      result.indexOf('export async function authenticate'),
      result.indexOf('export async function authorize')
    );
    expect(authenticateFn).toContain('isSignIn: true');
    expect(result.match(/isSignIn: true/g)).toHaveLength(1);
  });

  // graphql-js builds result objects with a null prototype, which React Server
  // Components refuse to serialise across the server/client boundary. The
  // generated databaseRequest() must hand back plain objects instead.
  it('routes every request result through the plain-object normaliser', async () => {
    const result = await makeInstance(true).genDatabaseClient();
    expect(result).toContain('return toPlain(result);');
    expect(result).not.toContain('return result;');
  });

  describe('generated toPlain helper', () => {
    // Pull the helper out of the emitted source so these assertions run against
    // the code users actually get, rather than a copy kept in this test file.
    async function loadToPlain(): Promise<(value: unknown) => unknown> {
      const result = await makeInstance(true).genDatabaseClient();
      const start = result.indexOf('function toPlain(');
      const end = result.indexOf('export async function databaseRequest');
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      const source = result.slice(start, end).trim();
      // eslint-disable-next-line no-new-func
      return new Function(`${source}; return toPlain;`)() as (
        value: unknown
      ) => unknown;
    }

    it('converts a null-prototype object into a plain one', async () => {
      const toPlain = await loadToPlain();
      const fromGraphql = Object.assign(Object.create(null), {
        getPost: { title: 'hello', views: 3 },
      });

      expect(Object.getPrototypeOf(fromGraphql)).toBeNull();
      const plain = toPlain(fromGraphql) as Record<string, any>;

      expect(Object.getPrototypeOf(plain)).toBe(Object.prototype);
      expect(Object.getPrototypeOf(plain.getPost)).toBe(Object.prototype);
      expect(plain).toEqual({ getPost: { title: 'hello', views: 3 } });
    });

    it('keeps undefined and does not stringify Date values', async () => {
      const toPlain = await loadToPlain();
      const when = new Date('2024-05-01T00:00:00.000Z');
      const plain = toPlain(
        Object.assign(Object.create(null), { when, missing: undefined })
      ) as Record<string, any>;

      expect(Object.getPrototypeOf(plain)).toBe(Object.prototype);
      expect(plain.missing).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(plain, 'missing')).toBe(true);
      expect(plain.when).toBe(when);
    });

    it('recurses through arrays and leaves non-objects alone', async () => {
      const toPlain = await loadToPlain();
      const nested = Object.assign(Object.create(null), {
        items: [Object.assign(Object.create(null), { id: 1 }), 'x', null, 7],
      });

      const plain = toPlain(nested) as Record<string, any>;

      expect(plain.items[0]).toEqual({ id: 1 });
      expect(Object.getPrototypeOf(plain.items[0])).toBe(Object.prototype);
      expect(plain.items.slice(1)).toEqual(['x', null, 7]);
    });

    it('normalises the data inside a graphql execution result', async () => {
      const toPlain = await loadToPlain();
      const result = {
        data: Object.assign(Object.create(null), {
          post: Object.assign(Object.create(null), { title: 'hello' }),
        }),
      };

      const plain = toPlain(result) as { data: { post: object } };

      expect(Object.getPrototypeOf(plain.data)).toBe(Object.prototype);
      expect(Object.getPrototypeOf(plain.data.post)).toBe(Object.prototype);
    });

    it('returns objects that already have a prototype untouched', async () => {
      const toPlain = await loadToPlain();
      class Post {
        constructor(public title: string) {}
      }
      const instance = new Post('kept');
      expect(toPlain(instance)).toBe(instance);
    });
  });
});

describe('Codegen.execute integration', () => {
  let spy: MockInstance;
  const SAFE_RESULT = { branch: 'main', token: 'tok' };

  beforeAll(() => {
    spy = vi
      .spyOn(stripModule, 'stripSearchTokenFromConfig')
      .mockReturnValue(SAFE_RESULT);
  });

  afterAll(() => {
    spy.mockRestore();
  });

  function stubCodegen(): Codegen {
    // Bypass the constructor's buildASTSchema call by creating a bare object
    // with just enough shape for execute() to run.
    const instance = Object.create(Codegen.prototype) as Codegen;

    instance.graphqlSchemaDoc = {} as any;
    instance.tinaSchema = {
      schema: {
        config: {
          branch: 'main',
          token: 'tok',
          clientId: 'cid',
          search: {
            tina: { indexerToken: 'secret-token' },
          },
        },
      },
      getCollections: () => [],
    } as any;
    instance.configManager = {
      generatedFolderPath: '/fake/tina/__generated__',
      generatedSchemaJSONPath: '/fake/tina/__generated__/_schema.json',
      generatedQueriesFilePath: '/fake/tina/__generated__/queries.gql',
      generatedFragmentsFilePath: '/fake/tina/__generated__/frags.gql',
      config: {
        branch: 'main',
        token: 'tok',
        clientId: 'cid',
      },
      shouldSkipSDK: () => true,
      getTinaGraphQLVersion: () => ({
        fullVersion: '1.0.0',
        major: '1',
        minor: '0',
        patch: '0',
      }),
    } as any;
    instance.isLocal = true;
    instance.port = 4001;
    instance.queryDoc = '';
    instance.fragDoc = '';
    instance.lookup = {};
    instance.noClientBuildCache = true;

    return instance;
  }

  it('calls stripSearchTokenFromConfig during execute', async () => {
    const codegen = stubCodegen();
    await codegen.execute();

    expect(spy).toHaveBeenCalled();
  });

  it('passes the schema config to stripSearchTokenFromConfig', async () => {
    const codegen = stubCodegen();
    const originalConfig = codegen.tinaSchema.schema.config;
    await codegen.execute();

    expect(spy).toHaveBeenCalledWith(originalConfig);
  });

  it('assigns the stripped result back to tinaSchema.schema.config', async () => {
    const codegen = stubCodegen();
    await codegen.execute();

    expect(codegen.tinaSchema.schema.config).toBe(SAFE_RESULT);
  });

  it('writes _schema.json with the stripped config', async () => {
    const codegen = stubCodegen();
    const fs = __mock_fsextra as any;
    (fs.outputFile as Mock).mockClear();

    await codegen.execute();

    const schemaWriteCall = (fs.outputFile as Mock).mock.calls.find(
      ([filePath]: [string]) => filePath.endsWith('_schema.json')
    );
    expect(schemaWriteCall).toBeDefined();

    const writtenData = JSON.parse(schemaWriteCall[1]);
    expect(writtenData.config).toEqual(SAFE_RESULT);
    expect(JSON.stringify(writtenData)).not.toContain('secret-token');
  });

  it('writes each generated config file exactly once (never duplicates to a content repo path)', async () => {
    const codegen = stubCodegen();
    const fs = __mock_fsextra as any;
    (fs.outputFile as Mock).mockClear();

    await codegen.execute();

    for (const fileName of ['_schema.json', '_graphql.json', '_lookup.json']) {
      const calls = (fs.outputFile as Mock).mock.calls.filter(
        ([filePath]: [string]) => filePath.endsWith(fileName)
      );
      expect(calls).toHaveLength(1);
      expect(calls[0][0]).toBe(
        path.join(codegen.configManager.generatedFolderPath, fileName)
      );
    }
  });

  it('emits types.js alongside types.ts in TS projects and does not unlink it', async () => {
    // Regression guard for #6829. Before this fix, the TS branch wrote
    // types.ts and then `unlinkIfExists(generatedTypesJSFilePath)`, leaving
    // Node native ESM users (#6062) with no `./types.js` to resolve. The
    // generated client now imports `"./types.js"` unconditionally, so
    // `types.js` must be co-resident with `types.ts` on disk in TS mode.
    const fs = __mock_fsextra as any;
    const esbuild = __mock_esbuild as any;
    (fs.outputFile as Mock).mockClear();
    (fs.unlinkSync as Mock).mockClear();
    (fs.existsSync as Mock).mockReturnValue(true);
    (esbuild.transform as Mock).mockClear();
    (esbuild.transform as Mock).mockResolvedValue({ code: '/*js*/' });

    const genTypesSpy = vi
      .spyOn(Codegen.prototype, 'genTypes')
      .mockResolvedValue({
        codeString: '/*ts source*/',
        schemaString: '/*gql schema*/',
      });

    try {
      const codegen = stubCodegen();
      const cm = codegen.configManager as any;
      cm.shouldSkipSDK = () => false;
      cm.isUsingTs = () => true;
      cm.hasSelfHostedConfig = () => false;
      cm.generatedGraphQLGQLPath = '/fake/tina/__generated__/schema.gql';
      cm.generatedTypesTSFilePath = '/fake/tina/__generated__/types.ts';
      cm.generatedTypesJSFilePath = '/fake/tina/__generated__/types.js';
      cm.generatedTypesDFilePath = '/fake/tina/__generated__/types.d.ts';
      cm.generatedClientTSFilePath = '/fake/tina/__generated__/client.ts';
      cm.generatedClientJSFilePath = '/fake/tina/__generated__/client.js';
      cm.generatedCachePath = '/fake/cache';

      await codegen.execute();

      const writtenPaths = (fs.outputFile as Mock).mock.calls.map(
        (c: any[]) => c[0]
      );
      expect(writtenPaths).toContain(cm.generatedTypesTSFilePath);
      expect(writtenPaths).toContain(cm.generatedTypesJSFilePath);
      expect(writtenPaths).toContain(cm.generatedClientTSFilePath);

      expect(esbuild.transform).toHaveBeenCalledWith('/*ts source*/', {
        loader: 'ts',
      });

      const unlinkedPaths = (fs.unlinkSync as Mock).mock.calls.map(
        (c: any[]) => c[0]
      );
      expect(unlinkedPaths).not.toContain(cm.generatedTypesJSFilePath);
      expect(unlinkedPaths).toContain(cm.generatedClientJSFilePath);
      expect(unlinkedPaths).toContain(cm.generatedTypesDFilePath);
    } finally {
      genTypesSpy.mockRestore();
      (fs.existsSync as Mock).mockReturnValue(false);
    }
  });

  it('still writes exactly once when the project has a separate content root', async () => {
    // Strengthens the previous test: even when hasSeparateContentRoot returns
    // true (the multi-repo flag the duplicate-write block used to gate on),
    // we should still see exactly one write per generated file. Pins that the
    // duplicate-write code is gone, not just unreachable in the default mock.
    const codegen = stubCodegen();
    (codegen.configManager as any).hasSeparateContentRoot = () => true;
    (codegen.configManager as any).contentRootPath = '/fake-content-root';

    const fs = __mock_fsextra as any;
    (fs.outputFile as Mock).mockClear();

    await codegen.execute();

    for (const fileName of ['_schema.json', '_graphql.json', '_lookup.json']) {
      const calls = (fs.outputFile as Mock).mock.calls.filter(
        ([filePath]: [string]) => filePath.endsWith(fileName)
      );
      expect(calls).toHaveLength(1);
      expect(calls[0][0]).toBe(
        path.join(codegen.configManager.generatedFolderPath, fileName)
      );
      // Specifically: no write under the content-root path.
      expect(calls[0][0]).not.toContain('fake-content-root');
    }
  });
});
