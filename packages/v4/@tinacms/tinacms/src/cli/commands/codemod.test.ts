import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  linkSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs';
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileSchema } from '../../codegen/compile-schema';
import { openProject } from '../../codemod/project';
import { rewrites, walkProject } from '../../codemod/run';
import { defineConfig, type TinaSchema } from '../../config';
import { localContentPlugin } from '../../plugins/content/local/local-content.plugin';
import { localMediaPlugin } from '../../plugins/media/local/local-media.plugin';
import { createLocalDataLayer } from '../../plugins/content/local/server/local-data-layer';
import { buildV4GraphQL } from '@tinacms/graphql';
import { corePlugins, t } from '../../plugins/fields';
import { asArrayFieldSchema } from '../../plugins/fields/array/array-field.schema';
import { min, required } from '../../plugins/validators/core-validators.schema';
import { coreValidatorFactories } from '../../plugins/validators/core-validators.factories';
import { validateField, validateFieldTree } from '../../core/validation';
import { resolveFieldPlugins } from '../../core/field/registry';
import type { FieldSchema, ValidatorRef } from '../../core/schema/types';
import { runCli } from '../index';

let root: string;

// The nth write of a source file fails, also for a privileged user.
const failWrite = (nth: number) => {
  const write = fsPromises.writeFile;
  let left = nth;
  fsPromises.writeFile = async (file, data, options) => {
    left -= 1;
    if (left === 0) throw new Error('ENOSPC');
    return write(file, data, options);
  };
  syncBuiltinESMExports();
  return () => {
    fsPromises.writeFile = write;
    syncBuiltinESMExports();
  };
};

const NOTE =
  'This list is not complete. It skips the settings of a `t.*` call. It checks the plain fields inside it. In a template, it lists only settings from v3. It lists v3 module names in quotes in .ts, .tsx, .js, .jsx, .mjs, .mts, .cts, .cjs, .astro, .vue and .svelte files. It also lists v3 scripts and dependencies in `package.json`. `tinacms codegen` and your type checker name most of what is left. `git grep tinacms` finds every other use of the package.';
const NOTHING = `Found nothing to change or list.\n\n${NOTE}`;
const MEDIA = 'media: v4 sets media on its plugins. Do these in order.';

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' });

const project = async (files: Record<string, string>, commit = true) => {
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(root, name);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content);
  }
  if (commit) {
    git('add', '-A');
    git(
      '-c',
      'user.email=t@t',
      '-c',
      'user.name=t',
      'commit',
      '-qm',
      'x',
      '--allow-empty'
    );
  }
};

const read = (name: string) => readFile(path.join(root, name), 'utf8');

const codemod = async (...args: string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(['codemod', ...args], {
    cwd: root,
    log: (message) => out.push(message),
    logError: (message) => err.push(message),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

const CONFIG = `import { defineConfig } from 'tinacms';
import { Post } from './collections/post';

const branch = process.env.BRANCH || 'main';

export default defineConfig({
  branch,
  clientId: process.env.CLIENT_ID,
  token: null,
  build: { publicFolder: 'public', outputFolder: 'admin' },
  // Images live in the repository.
  media: {
    tina: { mediaRoot: '/uploads/', publicFolder: 'public' },
  },
  schema: {
    collections: [Post],
  },
});
`;

const POST = `import type { Collection } from 'tinacms';

export const Post: Collection = {
  name: 'post',
  label: 'Posts',
  path: '/content/posts/', // where they live
  ui: {
    // Editors may not delete.
    allowedActions: {
      delete: false,
    },
    router: ({ document }) => document._sys.filename,
  },
  fields: [{ type: 'string', name: 'title', isTitle: true }],
};
`;

const PROJECT = {
  'tina/config.ts': CONFIG,
  'tina/collections/post.ts': POST,
};

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), 'tina-codemod-')));
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const commitAll = () => project({});

const clean = () => expect(git('status', '--porcelain')).toBe('');

const collection = (extra = '') =>
  `export const Post = { name: 'post', path: '/posts/', fields: [] ${extra}};\n`;

const configWith = (imports: string, schema: string, extra = '') =>
  `import { defineConfig } from 'tinacms';
${imports}
export default defineConfig({
  schema: ${schema},${extra}
});
`;

const SMALL = {
  'tina/config.ts': configWith(
    "import { Post } from './post';",
    '{ collections: [Post] }'
  ),
  'tina/post.ts': collection(),
};

// The command rewrites both files of this project.
const typed = (extra = '') =>
  `import type { Collection } from 'tinacms';
export const Post: Collection = { name: 'post', path: '/posts/', fields: [] ${extra}};
`;

const TYPED = { ...SMALL, 'tina/post.ts': typed() };

// `real` replaces a stub, for a test that compiles the schema.
const evaluate = async (entry: string, real = {}) => {
  const configs: unknown[] = [];
  const define = (config: unknown) => {
    configs.push(config);
    return config;
  };
  const tina = {
    defineConfig: define,
    defineStaticConfig: define,
    defineSchema: (schema: unknown) => schema,
    localContentPlugin: () => 'content',
    localMediaPlugin: () => 'media',
    required: () => 'required',
    t: new Proxy(
      {},
      {
        get: (_, builder) => (config: object) => ({ ...config, t: builder }),
      }
    ),
    ...real,
  };
  const load = (file: string): Record<string, unknown> => {
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    });
    const module = { exports: {} as Record<string, unknown> };
    const require = (specifier: string) =>
      specifier.startsWith('.')
        ? load(path.join(path.dirname(file), `${specifier}.ts`))
        : tina;
    new Function('require', 'module', 'exports', outputText)(
      require,
      module,
      module.exports
    );
    return module.exports;
  };
  const exported = load(path.join(root, entry));
  return { configs, exported };
};

const FORMAT_WARNING =
  'format: The local content plugin reads md, mdx and json by itself. Keep each of those names that `format` gives. The plugin reads `yaml` only from `.yaml` files, through your own adapter. For `yaml`, keep the name. If you have not already done so, give the adapter to `tinaLocalDataLayerVitePlugin` in `formatAdapters`. For any other name, convert only the documents of that format to md, mdx, json or yaml. Then change only that name. List each name once.\n';

const withFormat = (
  constants: string,
  property: string
) => `import { defineConfig } from '@tinacms/tinacms';
${constants}
export default defineConfig({
  plugins: [],
  schema: { collections: [{ name: 'a', path: 'a', ${property}, fields: [] }] },
});
`;

describe('runCli codemod', () => {
  it('rewrites only the files the schema uses and lists the rest', async () => {
    await project({ ...PROJECT, 'tina/unused.ts': collection() });

    const { code, out, err } = await codemod();

    expect(err).toBe('');
    expect(code).toBe(0);
    expect(git('status', '--porcelain')).toBe(
      ' M tina/collections/post.ts\n M tina/config.ts\n'
    );
    const posix = root.replaceAll('\\', '/');
    expect(out).toContain(`Wrote ${posix}/tina/config.ts`);
    expect(out).toContain(`Wrote ${posix}/tina/collections/post.ts`);
    expect(await read('tina/collections/post.ts')).toBe(
      POST.replace(
        "import type { Collection } from 'tinacms';",
        "import type { CollectionSchema } from '@tinacms/tinacms';"
      ).replace('Post: Collection =', 'Post: CollectionSchema =')
    );
    const config = await read('tina/config.ts');
    expect(config).toBe(
      CONFIG.replace("from 'tinacms';", "from '@tinacms/tinacms';")
        .replace(
          '{ defineConfig }',
          '{ localContentPlugin, localMediaPlugin, defineConfig }'
        )
        .replace(
          '    collections: [Post],\n  },\n',
          "    collections: [Post],\n  },\n  plugins: [localContentPlugin(), localMediaPlugin({ mediaRoot: 'uploads' })],\n"
        )
    );
    expect(out).toContain(
      'ui.router: Set `preview` on `<TinaAdmin>` in `tina/admin.tsx`.\n  tina/collections/post.ts:12  collection "post"'
    );
    expect(out).toContain('ui.allowedActions: Write `allowedActions` beside');
    expect(out).toContain('path: Remove the slash from each end.');
    expect(out).toContain(MEDIA);
    expect(out).toContain('isTitle: Delete it.');
    expect(out).toContain(
      '...(isLocal ? [<those calls>] : [tinaCloud({ clientId })])'
    );
    expect(out).not.toContain('localMediaPlugin()');
    expect(out).toContain('tina/config.ts:8  config');
    expect(out).toContain(
      'Other code can read an object that you change. Search your project for its name first.'
    );
  });

  it('writes nothing on a second run and reports the same items', async () => {
    await project(PROJECT);
    const first = await codemod();
    await commitAll();

    const second = await codemod();

    expect(second.code).toBe(0);
    clean();
    const items = (out: string) =>
      out.slice(out.indexOf('Left for you'), out.indexOf(NOTE));
    expect(second.out.slice(second.out.indexOf('Left for you'))).toBe(
      `${items(first.out)}The command changes no file.\n\n${NOTE}`
    );
  });

  it('prints a diff that git apply turns into the real run, from a subfolder', async () => {
    const crlf = (text: string) => `\uFEFF${text.replaceAll('\n', '\r\n')}`;
    await project({
      'site/tina/config.ts': crlf(SMALL['tina/config.ts']),
      'site/tina/post.ts': crlf(SMALL['tina/post.ts']),
    });
    await writeFile(
      path.join(root, 'site/tina/post.ts'),
      crlf(collection(','))
    );

    const dry = await codemod('--dry-run', '--root', 'site');

    expect(dry.code).toBe(0);
    expect(dry.out).toContain('Next steps');
    expect(git('status', '--porcelain')).toBe(' M site/tina/post.ts\n');

    await commitAll();
    const diff = dry.out.slice(0, dry.out.indexOf('\n\nLeft for you'));
    await writeFile(path.join(root, 'preview.patch'), `${diff}\n`);
    git('apply', 'preview.patch');
    const applied = [
      await read('site/tina/config.ts'),
      await read('site/tina/post.ts'),
    ];
    git('checkout', '-q', '--', 'site');
    expect((await codemod('--root', 'site')).code).toBe(0);

    expect([
      await read('site/tina/config.ts'),
      await read('site/tina/post.ts'),
    ]).toEqual(applied);
    expect(applied[0]).toMatch(/^\uFEFFimport .*\r\n/);
    expect(applied.join('')).not.toMatch(/[^\r]\n/);
  });

  it.each(['tsconfig.json', 'jsconfig.json'])(
    'follows %s aliases, barrels, default exports and spreads, and no decoys',
    async (tsconfig) => {
      await project({
        [tsconfig]: JSON.stringify({
          compilerOptions: { paths: { '@/*': ['./*'] } },
        }),
        'tina/config.ts': configWith(
          "import { lists } from '@/schema';\nimport Page from '../components/page';",
          '{ collections: [...lists, Page] }'
        ),
        'schema/index.ts': "export * from './lists';\n",
        'schema/lists.ts': `${collection()}export const lists = [Post];\n`,
        'components/page.ts':
          "const Page = { name: 'page', path: '/pages', fields: [] };\nexport default Page;\n",
        'components/decoy.ts': collection(),
      });

      const { code, out } = await codemod();

      expect(code).toBe(0);
      expect(out).toContain('schema/lists.ts:1  collection "post"');
      expect(out).toContain('components/page.ts:1  collection "page"');
      expect(out).not.toContain('decoy');
    }
  );

  it('does not edit ignored files, node_modules or files outside --root', async () => {
    await project({
      '.gitignore': 'node_modules\nsite/generated\n',
      'outside.ts': collection(),
      'site/generated/post.ts': collection(),
      'node_modules/pkg/index.js': collection(),
      'site/tina/config.ts': configWith(
        `import { Post as A } from '../../outside';
import { Post as B } from '../generated/post';
import { Post as C } from 'pkg';`,
        '{ collections: [A, B, C] }'
      ),
    });

    const { code, out } = await codemod('--root', 'site');

    expect(code).toBe(0);
    expect(await read('outside.ts')).toBe(collection());
    expect(await read('site/generated/post.ts')).toBe(collection());
    expect(out).toContain('tina/config.ts:2  import "A"');
    expect(out).toContain('tina/config.ts:3  import "B"');
    expect(out).toContain('tina/config.ts:4  import "C"');
  });

  it('imports under an alias when the file already uses the name', async () => {
    await project({
      'tina/config.js': `import { defineStaticConfig } from 'tinacms';
const defineConfig = 1;
const localContentPlugin = 2;
export default defineStaticConfig({ schema: { collections: [] } });
`,
    });

    expect((await codemod()).code).toBe(0);

    const config = await read('tina/config.js');
    expect(config).toContain('localContentPlugin as tinaLocalContentPlugin');
    expect(config).toContain('defineConfig as tinaDefineConfig');
    expect(config).toContain('export default tinaDefineConfig(');
    expect(config).toContain(
      'plugins: [tinaLocalContentPlugin(), localMediaPlugin()]'
    );
  });

  it('keeps a v3 import that is still used, and reports it', async () => {
    await project({
      'tina/config.ts': configWith(
        "import { type Collection, type TinaField } from 'tinacms';\nconst title: TinaField = { type: 'string', name: 't' };",
        '{ collections: [] }'
      ),
    });

    const { out } = await codemod();

    expect(await read('tina/config.ts')).toContain(
      "import { type Collection, type TinaField } from 'tinacms';"
    );
    expect(out).toContain('import "TinaField"');
  });

  it.each([
    ["media: { tina: { mediaRoot: '/uploads/' } }", "{ mediaRoot: 'uploads' }"],
    ["media: { tina: { mediaRoot: '//up//' } }", "{ mediaRoot: 'up' }"],
    ["media: { tina: { mediaRoot: '//' } }", ''],
    ['media: { tina: { mediaRoot: "/img/" } }', '{ mediaRoot: "img" }'],
    ['media: { tina: { mediaRoot: `img` } }', "{ mediaRoot: 'img' }"],
    ["media: { tina: { mediaRoot: '\\/img\\/' } }", "{ mediaRoot: 'img' }"],
    ["media: { tina: { mediaRoot: '' } }", ''],
    ["media: { tina: { mediaRoot: '/' } }", ''],
    ['media: { tina: { mediaRoot: dir } }', ''],
    ["media: { tina: { ...base, mediaRoot: 'img' } }", ''],
    ["media: { ...base, tina: { mediaRoot: 'img' } }", ''],
    [
      "media: { accept: [], tina: { static: true, mediaRoot: 'a' } }",
      "{ mediaRoot: 'a' }",
    ],
    ['media: { loadCustomStore: async () => null }', ''],
    ['media: shared', ''],
    ['media: makeMedia()', ''],
  ])('keeps %s and lists it once', async (media, options) => {
    await project({
      'tina/config.ts': configWith(
        "const dir = 'x';\nconst base = {};\nconst shared = { tina: { mediaRoot: 'img' } };",
        '{ collections: [] }',
        `\n  ${media},`
      ),
    });

    const { out } = await codemod();

    const config = await read('tina/config.ts');
    expect(config).toContain(media);
    expect(config).toContain(`localMediaPlugin(${options})]`);
    expect(out.match(/^media/gm)).toHaveLength(1);
    expect(out).toContain(MEDIA);
  });

  it('reports what it cannot read and names the setting', async () => {
    await project({
      'tina/config.ts': configWith(
        '',
        `{
    collections: [
      {
        name: 'a',
        path: PATH,
        format: 'toml',
        label: false,
        fields: [],
        defaultItem: () => ({}),
        ui: { global: true },
      },
      makeCollection(),
      { ...base, name: 'b' },
      { name: 'c', path: '', fields: [], ui: { allowedActions: { create: isProd } } },
    ],
  }`,
        '\n  plugins: [mine()],\n  search: { tina: {} },'
      ),
    });

    const { code, out } = await codemod();

    expect(code).toBe(0);
    for (const line of [
      'path: This command cannot read the value. v4 does not strip a slash',
      'path: v4 needs a folder.',
      'format: The local content plugin reads md, mdx and json by itself.',
      'label: v4 takes a string here.',
      'defaultItem: Set `defaultValue` on each field',
      'ui.global: Not in v4 yet.',
      'call "makeCollection"',
      'spread or computed key: Write the settings out',
      'ui.allowedActions: Write `allowedActions` beside `ui`',
      'search: Use `defineSearchPlugin`',
    ]) {
      expect(out).toContain(line);
    }
    expect(out).not.toContain('v4 does not take this here');
    expect(await read('tina/config.ts')).toContain('plugins: [mine()],');
  });

  it('says nothing about the settings of v4 code, valid or not', async () => {
    await project({
      'tina/config.ts': `import { defineCollection, defineConfig, t } from '@tinacms/tinacms';
const colours = ['red'];
const base = {};
export default defineConfig({
  plugins: [],
  schema: {
    collections: [
      defineCollection({
        name: 'a',
        path: 'a',
        format: ['md', 'mdx'],
        label: LABEL,
        hooks: [],
        unknown: 1,
        fields: [
          t.string({ ...base, name: 'x', required: true, ui: whole }),
          t.select({ name: 's', options: colours.map((value) => ({ value })) }),
          t.select({ name: 'o', options: ['draft'] }),
          t.object({ ...base, name: 'w', fields: [] }),
          t.string(makeOptions()),
          { type: 'rating', name: 'r', ui: {}, ...base },
        ],
      }),
    ],
  },
});
`,
    });

    const { out } = await codemod();

    expect(out).toBe(NOTHING);
  });

  it.each([
    ["const FORMAT = 'yaml';", 'format: FORMAT'],
    ["const format = 'yaml';", 'format'],
    ["const BASE: string = 'yaml';\nconst FORMAT = BASE;", 'format: FORMAT'],
    ["const OTHER = 'md';", "format: ['md', 'yaml']"],
    ["const FORMAT = 'yaml';", "format: ['md', FORMAT]"],
    ["const FORMATS = ['md', 'yaml'] as const;", 'format: FORMATS'],
    ["const OTHER = 'md';", "format: 'toml'"],
  ])('reads the `format` that `%s` holds', async (constants, property) => {
    await project({ 'tina/config.ts': withFormat(constants, property) });

    expect((await codemod()).out).toContain(FORMAT_WARNING);
  });

  it.each([
    ["const FORMATS = { posts: 'yaml' } as const;", 'format: FORMATS.posts'],
    ["const FORMATS = { posts: 'md' } as const;", 'format: FORMATS.posts'],
    [
      "const FORMATS = { posts: 'yaml' } as const;\nconst { posts } = FORMATS;",
      'format: posts',
    ],
    ["const MORE = ['yaml'] as const;", "format: ['md', ...MORE]"],
    ["const pick = () => 'yaml';", 'format: pick()'],
    ['', 'format: FORMAT'],
  ])(
    'warns about a `format` that it cannot read: `%s` with `%s`',
    async (constants, property) => {
      await project({ 'tina/config.ts': withFormat(constants, property) });

      expect((await codemod()).out).toContain(FORMAT_WARNING);
    }
  );

  it.each([
    ['', "format: 'md'"],
    ['', "format: ['md', 'mdx', 'json']"],
    ['', 'format: []'],
    ["const FORMAT = 'md';", 'format: FORMAT'],
    ["const FORMATS = ['md', 'mdx'] as const;", 'format: FORMATS'],
  ])(
    'gives no adapter warning for `%s` with `%s`',
    async (constants, property) => {
      await project({ 'tina/config.ts': withFormat(constants, property) });

      expect((await codemod()).out).toBe(NOTHING);
    }
  );

  it('lists a v3 setting of a v4 collection only when v3 had the name', async () => {
    await project({
      'tina/config.ts': `import { defineConfig } from '@tinacms/tinacms';
export default defineConfig({
  plugins: [],
  clientId: 'a',
  other: 1,
  schema: { collections: [{ name: 'a', path: 'a', format: 'md', match: {}, extra: 1, fields: [] }] },
});
`,
    });

    const { out } = await codemod();

    expect(out).toContain('match: Not in v4 yet.');
    expect(out).toContain('clientId: Add `const clientId');
    expect(out).not.toMatch(/extra|other:/);
  });

  it('lists a node whose children are out of sight, on every run', async () => {
    await project({
      'tina/config.ts': `import { defineConfig, t } from '@tinacms/tinacms';
const cta = { fields: [] };
export default defineConfig({
  plugins: [],
  schema: { collections: [{ name: 'a', path: 'a', format: 'md', fields: [
    t.object({ ...cta, name: 'one' }),
    t.array({ ...cta, name: 'two' }),
    t.object(makeOptions()),
    { type: 'array', ...cta, name: 'four' },
    t.array({ name: 'five', templates: [{ ...cta, name: 'six' }] }),
    t.array({ name: 'seven', of: t.object({ ...cta, fields: [{ type: 'string', name: 'inner' }] }) }),
  ] }] },
});
`,
    });

    const first = await codemod();
    const second = await codemod();

    for (const place of [
      ':6  field "one"',
      ':7  field "two"',
      ':8  field',
      ':10  template "six"',
    ]) {
      expect(first.out).toContain(`tina/config.ts${place}`);
    }
    expect(first.out).not.toMatch(/"five"|"seven"/);
    expect(first.out).toMatch(
      /spread or computed key: This command does not read a spread.*\n {2}tina\/config\.ts:9 {2}field "four"\n {2}tina\/config\.ts:10 {2}template "six"/
    );
    expect(await read('tina/config.ts')).toContain(
      "fields: [{ type: 'string', name: 'inner' }]"
    );
    const unseen = (out: string) =>
      out.slice(out.indexOf('fields out of sight'), out.indexOf('"six"'));
    expect(unseen(second.out)).toBe(unseen(first.out));
  });

  it.each([
    [
      'is changed',
      async () => writeFile(path.join(root, 'tina/post.ts'), typed(',')),
    ],
    [
      'is staged',
      async () => {
        await writeFile(path.join(root, 'tina/post.ts'), typed(','));
        git('add', 'tina/post.ts');
      },
    ],
    [
      'is untracked',
      async () => void git('rm', '-q', '--cached', 'tina/post.ts'),
    ],
    [
      'is hidden from git status',
      async () => {
        git('update-index', '--assume-unchanged', 'tina/post.ts');
        await writeFile(path.join(root, 'tina/post.ts'), typed(','));
      },
    ],
  ])('writes nothing when a file it would change %s', async (_, dirty) => {
    await project(TYPED);
    await dirty();

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain('Commit these files.');
    expect(err).toContain('tina/post.ts');
    expect(await read('tina/config.ts')).toBe(TYPED['tina/config.ts']);
  });

  it('sees a change in a file that an import spells in another case', async ({
    skip,
  }) => {
    await project({
      ...TYPED,
      'tina/config.ts': TYPED['tina/config.ts'].replace('./post', './Post'),
    });
    // Only a disk that ignores letter case resolves this spelling.
    skip(!existsSync(path.join(root, 'tina/Post.ts')));
    await writeFile(path.join(root, 'tina/post.ts'), typed(','));

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain('tina/post.ts');
    expect(await read('tina/post.ts')).toBe(typed(','));
  });

  it('writes no file when one has a second hard link', async () => {
    await project({
      'tina/config.ts': CONFIG,
      'tina/collections/post.ts': POST,
    });
    linkSync(
      path.join(root, 'tina/collections/post.ts'),
      path.join(root, 'second.ts')
    );

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain('more than one hard link');
    expect(err).toContain('Replace each file with a copy of it.');
    expect(err).toContain('tina/collections/post.ts');
    expect(await read('tina/config.ts')).toBe(CONFIG);
    expect(await read('second.ts')).toBe(POST);
  });

  it('runs when only other files have uncommitted changes', async () => {
    await project({ ...SMALL, 'other.ts': '' });
    await writeFile(path.join(root, 'other.ts'), 'export {};\n');

    expect((await codemod()).code).toBe(0);
  });

  it('writes no file when one does not parse', async () => {
    await project({
      ...SMALL,
      'tina/post.ts': `${collection()}const broken = {;\n`,
    });

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain('tina/post.ts does not parse');
    clean();
  });

  it('leaves a path with a slash, an empty one and a non-literal, on every run', async () => {
    await project({
      'tina/config.tsx': configWith(
        "import { Post } from './post.jsx';\nconst dir = 'c';",
        '{ collections: [Post, { name: "b", path: "//b//", fields: [] }, { name: "c", path: dir, fields: [] }, { name: "d", path: "", fields: [] }] }'
      ),
      'tina/post.jsx': `// <A/>\nexport const Post = { name: 'post', path: '/posts/', fields: [], x: <A /> };\n`,
    });
    const actions = [
      'Remove the slash from each end.',
      'v4 needs a folder. Move the documents into one. Then update the references',
      'path: This command cannot read the value.',
    ];

    const first = await codemod();
    await commitAll();
    const second = await codemod();

    for (const action of actions) {
      expect(first.out).toContain(action);
      expect(second.out).toContain(action);
    }
    clean();
    expect(await read('tina/config.tsx')).toContain('path: "//b//"');
    expect(await read('tina/post.jsx')).toContain("path: '/posts/'");
  });

  it.each([
    ['the config is missing', {}, 'Pass the config with `--config <path>`'],
    [
      'there is no defineConfig',
      { 'tina/config.ts': 'export default {};\n' },
      'finds no `defineConfig`',
    ],
    [
      'the argument cannot be read',
      {
        'tina/config.ts':
          "import { defineConfig } from 'tinacms';\nexport default defineConfig(build());\n",
      },
      'cannot read the argument of `defineConfig`',
    ],
    [
      'the collections cannot be read',
      { 'tina/config.ts': configWith('', '{ collections: all() }') },
      'cannot read `schema.collections`',
    ],
    [
      'only a helper calls defineConfig',
      {
        'tina/config.ts':
          "import { defineConfig } from 'tinacms';\nimport live from './live';\nexport const helper = defineConfig({ schema: { collections: [] } });\nexport default live;\n",
        'tina/live.ts': 'export default { schema: { collections: [] } };\n',
      },
      'behind the default export',
    ],
    [
      'the default export is a call in node_modules',
      {
        'tina/config.ts': "export { default } from 'pkg';\n",
        'node_modules/pkg/index.js':
          "import { defineConfig } from 'tinacms';\nexport default defineConfig({});\n",
      },
      'behind the default export',
    ],
    [
      'two consts name each other',
      {
        'tina/config.ts':
          'const a: any = b;\nconst b: any = a;\nexport default a;\n',
      },
      'behind the default export',
    ],
  ])('exits 1 and says what to do when %s', async (_, files, message) => {
    await project({ 'keep.txt': '', ...files });

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain(message);
    clean();
  });

  it('exits 1 outside a git repository', async () => {
    await project(SMALL, false);
    await rm(path.join(root, '.git'), { recursive: true });

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain('not a git repository');
  });

  it.each([
    [['codemod', '--check'], '`--check` is not an option of `codemod`'],
    [['codemod', 'extra'], 'Unexpected argument "extra"'],
    [['codegen', '--dry-run'], '`--dry-run` is only an option of `codemod`'],
    [['init', '--dry-run'], '`--dry-run` is only an option of `codemod`'],
    [['search', 'reindex', '--dry-run'], '`--dry-run` is only an option'],
  ])('refuses %j and writes nothing', async (argv, message) => {
    await project(SMALL);
    const err: string[] = [];

    const code = await runCli(argv, {
      cwd: root,
      log: () => {},
      logError: (line) => err.push(line),
    });

    expect(code).toBe(1);
    expect(err.join('\n')).toContain(message);
    clean();
    expect(git('status', '--porcelain', '--ignored')).toBe('');
  });

  it('lists codemod and --dry-run in the help', async () => {
    const out: string[] = [];
    await runCli(['--help'], { log: (line) => out.push(line) });
    expect(out.join('\n')).toContain('codemod');
    expect(out.join('\n')).toContain('--dry-run');
  });
});

describe('runCli codemod on unusual projects', () => {
  const build = "build: { publicFolder: 'public', outputFolder: 'admin' }";
  const media = "media: { tina: { mediaRoot: 'img', publicFolder: 'public' } }";
  const run = async (files: Record<string, string>) => {
    await project(files);
    const result = await codemod();
    expect(result.err).toBe('');
    return result;
  };
  const collectionsOnly = (imports: string, list: string) =>
    configWith(imports, `{ collections: ${list} }`);

  it('adds plugins after a media that is the last setting', async () => {
    await run({
      'tina/config.ts': `import { defineConfig } from 'tinacms';
export default defineConfig({ ${build}, schema: { collections: [] }, ${media} });
`,
    });

    expect(await read('tina/config.ts')).toContain(
      `${media}, plugins: [localContentPlugin(), localMediaPlugin({ mediaRoot: 'img' })] });`
    );
  });

  it('reports a name that is not there', async () => {
    const { out } = await run({
      'tina/config.ts': configWith(
        "import { gone } from './gone';",
        '{ collections: [gone] }'
      ),
    });

    expect(out).toContain(
      'The command cannot resolve the name. Check the import.'
    );
  });

  it('rewrites a collection that is listed twice once', async () => {
    await run({
      'tina/config.ts': collectionsOnly(
        "import { Post } from './post';\nconst all = [Post];",
        '[...all, ...all, Post]'
      ),
      'tina/post.ts': `import type { Collection } from 'tinacms';
export const Post: Collection<true> = { name: 'post', path: '/p/', fields: [] };
`,
    });

    expect(await read('tina/post.ts')).toContain(
      "const Post: CollectionSchema = { name: 'post', path: '/p/', fields: [] };"
    );
  });

  it('keeps and reports an empty ui', async () => {
    const list = "[{ name: 'a', fields: [], path: 'p', ui: {} }]";
    const { out } = await run({
      'tina/config.ts': collectionsOnly('', list),
    });

    expect(await read('tina/config.ts')).toContain(list);
    expect(out).toContain('ui: Delete it.');
  });

  it('keeps each comment once, around defineSchema and allowedActions', async () => {
    await run({
      'tina/config.ts': `import { defineConfig, defineSchema } from 'tinacms';
export default defineConfig({
  schema: defineSchema(
    // one
    {
      collections: [
        {
          name: 'a',
          path: 'a',
          ui: {
            allowedActions: {
              // two
              delete: false, // three
            },
            router: () => 'x',
          },
          fields: [],
        },
      ],
    } // four
  ),
});
`,
    });

    const config = await read('tina/config.ts');
    for (const comment of ['// one', '// two', '// three', '// four']) {
      expect(config.split(comment)).toHaveLength(2);
    }
  });

  it('leaves a `defineSchema` call with a second argument as it is', async () => {
    const config = `import { defineConfig, defineSchema } from 'tinacms';
const collections = [];
const post = { name: 'post', path: 'posts', fields: [] };
export default defineConfig({
  schema: defineSchema({ collections }, collections.push(post)),
});
`;
    await project({ 'tina/config.js': config });

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain('tinacms codemod cannot read `schema`.');
    expect(err).toContain('tina/config.js:5');
    expect(await read('tina/config.js')).toBe(config);
  });

  it('keeps a default import beside the named ones it removes', async () => {
    const { out } = await run({
      'tina/config.ts': `import tina, { defineConfig } from 'tinacms';
export default defineConfig({ schema: { collections: [] } });
`,
    });

    expect(await read('tina/config.ts')).toContain(
      "import tina from 'tinacms';"
    );
    expect(out).toContain('import "default"');
  });

  it.each([
    'schema: { collections: [] } /* c */,',
    'schema: { collections: [] }, // c',
    'schema: { collections: [] }\n  /* c */',
    'schema: { collections: [] } /* c */',
  ])('adds plugins beside the comment of %j', async (last) => {
    await run({
      'tina/config.ts': `import { defineConfig } from 'tinacms';
export default defineConfig({
  ${last}
});
export const labels = ['x' /* y */];
`,
    });

    const config = await read('tina/config.ts');
    expect(config.split(last.includes('//') ? '// c' : '/* c */')).toHaveLength(
      2
    );
    expect(config).toContain('plugins: [localContentPlugin()');
    expect(config).toContain("export const labels = ['x' /* y */];");
  });

  it('keeps the comments of a v3 import that goes', async () => {
    await run({
      'tina/config.ts': `import { defineConfig } from 'tinacms';
import {
  // why
  type Collection,
} from 'tinacms';
export const a: Collection = { name: 'a', fields: [] };
export default defineConfig({ schema: { collections: [a] } });
`,
    });

    expect(await read('tina/config.ts')).toContain('// why');
  });
});

describe('runCli codemod keeps what it must', () => {
  const run = async (files: Record<string, string>, ...args: string[]) => {
    await project(files);
    const result = await codemod(...args);
    expect(result.err).toBe('');
    return result;
  };
  const rerun = async () => {
    await commitAll();
    const result = await codemod();
    expect(result.err).toBe('');
    clean();
    return result;
  };
  const config = (imports: string, list: string, extra = '') =>
    configWith(imports, `{ collections: ${list} }`, extra);
  const build = "\n  build: { publicFolder: 'public', outputFolder: 'admin' },";
  const media =
    "\n  media: { tina: { mediaRoot: 'img', publicFolder: 'public' } },";

  it('lists a label and media on each run until a person fixes it', async () => {
    const collections = "[{ name: 'a', path: 'a', label: false, fields: [] }]";
    await run({
      'tina/config.ts': config('', collections, `${build}${media}`),
    });

    const second = await rerun();
    expect(second.out).toContain('label: v4 takes a string here.');
    expect(second.out).toContain(MEDIA);

    const written = await read('tina/config.ts');
    await project({
      'tina/config.ts': written.replace('label: false', "label: 'A'"),
    });
    const third = await rerun();
    expect(third.out).not.toContain('label:');
    expect(third.out).toContain(MEDIA);
  });

  it('accepts the fields of a template that come from a default export', async () => {
    const { out } = await run({
      'tina/config.ts': `import { defineConfig, t } from '@tinacms/tinacms';
import fields from './fields';
export default defineConfig({
  plugins: [],
  schema: { collections: [{ name: 'a', path: 'a', format: 'md', templates: [{ name: 't', fields }] }] },
});
`,
      'tina/fields.ts': `import { t } from '@tinacms/tinacms';
export default [t.string({ name: 'title' })];
`,
    });

    expect(out).toBe(NOTHING);
  });

  it.each([
    ['.', []],
    [undefined, []],
    ['admin', ['--root', 'site']],
    ['admin', ['--config', 'site/tina/config.ts']],
    ['admin', ['--root', 'site', '--config', 'site/tina/config.ts']],
  ])(
    'never says to delete a folder, with outputFolder %j and %j',
    async (outputFolder, flags) => {
      const setting = outputFolder
        ? `\n  build: { publicFolder: 'public', outputFolder: '${outputFolder}' },`
        : '';
      const prefix = flags.length ? 'site/' : '';
      const { out } = await run(
        {
          [`${prefix}tina/config.ts`]: config(
            '',
            "[{ name: 'a', fields: [] }]",
            setting
          ),
        },
        ...flags
      );

      expect(out).not.toMatch(
        /[Dd]elete (the |that )?(folder|public|admin|site)/
      );
      expect(out).toContain('delete that one file. Then run `codegen` again.');
      expect(out).toContain('remove the line');
      expect(out).toContain('returns only `plugins`, `schema`, `build`');
      expect(out).toContain('without the `paths` of your tsconfig');
      const same = flags.filter((flag) => flag.startsWith('--'));
      expect(out).toContain(
        same.length
          ? `start this command, with the same ${same.map((flag) => `\`${flag}\``).join(' and ')}.`
          : 'start this command.'
      );
    }
  );

  it('ends with the note that the list is not complete when it lists nothing', async () => {
    await run({
      'tina/config.ts': `import { defineConfig, t } from '@tinacms/tinacms';
export default defineConfig({
  plugins: [],
  schema: { collections: [{ name: 'a', path: 'a', format: 'md', fields: [t.string({ name: 's', required: true })] }] },
});
`,
    });

    expect((await codemod()).out).toBe(NOTHING);
    expect((await codemod('--dry-run')).out).toBe(NOTHING);
  });

  it('says in a dry run that the next steps come after a real run', async () => {
    const dry = await run(SMALL, '--dry-run');
    const note = 'Dry run: the command writes nothing.';
    const real = await codemod();

    expect(dry.out).toContain(note);
    expect(real.out).not.toContain(note);
    for (const { out } of [dry, real]) {
      expect(out).toContain(
        '6. v4 checks each required field on each save. The v3 editor checks a field inside an object or a block only while that object or block is open. Before you deploy, check the stored documents. Fill in the empty values, or delete `required()`.'
      );
    }
  });

  it('does not edit a committed node_modules', async () => {
    const { out } = await run({
      'tina/config.ts': config("import { Post } from 'pkg';", '[Post]'),
      'node_modules/pkg/index.js': collection(),
    });

    expect(await read('node_modules/pkg/index.js')).toBe(collection());
    expect(out).toContain('outside the project');
  });

  it.each(['mts', 'cts', 'cjs'])(
    'refuses a .%s config and writes nothing',
    async (extension) => {
      const file = `tina/config.${extension}`;
      await project({ [file]: config('', '[]') });

      const { code, err } = await codemod('--config', file);

      expect(code).toBe(1);
      expect(err).toContain('The command writes no file.');
      clean();
    }
  );

  const two = (exported: string) =>
    `import { defineConfig } from 'tinacms';
export const helper = defineConfig({ schema: { collections: [] } });
const main = defineConfig({ branch: 'x', schema: { collections: [] } });
${exported}
`;

  it('converts the defineConfig call that the file exports', async () => {
    await run({ 'tina/config.ts': two('export default main;') });

    const written = await read('tina/config.ts');
    expect(written).toContain(
      'const helper = defineConfig({ schema: { collections: [] } });'
    );
    expect(written).toContain(
      "const main = tinaDefineConfig({ branch: 'x', schema: { collections: [] }, plugins:"
    );
  });

  it.each([
    ['export default main;', 'export { main as default };'],
    ['export default main;', 'const alias = main;\nexport default alias;'],
  ])('also converts it when written as %s', async (_, exported) => {
    await run({ 'tina/config.ts': two(exported) });

    expect(await read('tina/config.ts')).toContain('tinaDefineConfig({ branch');
  });

  it('converts a default export from another file, and not the helper', async () => {
    await run({
      'tina/config.ts': `import { defineConfig } from 'tinacms';
import live from './live';
export const helper = defineConfig({ schema: { collections: [] } });
export default live;
`,
      'tina/live.ts': config('', '[]'),
    });

    expect(await read('tina/config.ts')).toContain(
      'helper = defineConfig({ schema: { collections: [] } });'
    );
    expect(await read('tina/live.ts')).toContain("from '@tinacms/tinacms'");
  });

  it('leaves a config argument with a spread whole', async () => {
    const text = `import { defineConfig } from 'tinacms';
const base = {};
export default defineConfig({ ...base });
`;

    const { out } = await run({ 'tina/config.ts': text });

    expect(await read('tina/config.ts')).toBe(text);
    expect(out).toContain('spread or computed key: Write the settings out');
  });

  it('refuses two defineConfig calls with no default export', async () => {
    await project({ 'tina/config.ts': two('') });

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain('behind the default export');
    clean();
  });

  it.each(['import type { X }', 'import { type X }'])(
    'does not call a name from `%s`',
    async (form) => {
      const statement = `${form.replace(
        'X',
        'defineConfig as DC, localMediaPlugin as LM'
      )} from '@tinacms/tinacms';`.replace(
        'type defineConfig as DC, localMediaPlugin',
        'type defineConfig as DC, type localMediaPlugin'
      );
      await run({
        'tina/config.ts': config(statement, '[]'),
      });

      const written = await read('tina/config.ts');
      expect(written).not.toMatch(/(DC|LM)\(/);
      expect(written).toContain('localMediaPlugin()');
    }
  );

  it.each(["import 'tinacms';", "import {} from 'tinacms';"])(
    'reports %s on each run',
    async (statement) => {
      await run({ 'tina/config.ts': config(statement, '[]') });

      expect((await rerun()).out).toContain(
        'tina/config.ts:2  names "tinacms"'
      );
    }
  );

  it('lists what a spread hid, once a person writes it out', async () => {
    const spread = "[{ name: 'a', path: 'a', ...extra, fields: [] }]";
    const first = await run({
      'tina/config.ts': config('const extra = {};', spread),
    });
    expect(first.out).not.toContain('no `format`');
    const written = await read('tina/config.ts');
    await project({ 'tina/config.ts': written.replace('...extra, ', '') });

    expect((await codemod()).out).toContain(
      'no `format`: The v3 default is `md`.'
    );
  });

  it('keeps a save that happens while it writes', async () => {
    await project(PROJECT);
    const err: string[] = [];
    let first: string | undefined;

    const code = await runCli(['codemod'], {
      cwd: root,
      log: (message) => {
        const written = /^Wrote (.*)$/.exec(message)?.[1];
        if (!written || first) return;
        first = written;
        const other = written.endsWith('post.ts')
          ? ['tina/config.ts', `${CONFIG}// saved by an editor\n`]
          : ['tina/collections/post.ts', `${POST}// saved by an editor\n`];
        writeFileSync(path.join(root, other[0]!), other[1]!);
        writeFileSync(written, `${readFileSync(written, 'utf8')}// also\n`);
      },
      logError: (line) => err.push(line),
    });

    expect(code).toBe(1);
    expect(err.join('\n')).toContain('changes during the run.');
    expect(err.join('\n')).toContain(
      `Before it stops, the command writes these files:\n  ${first}\nAn editor can save over them. Check them with \`git diff\`. Search now for each changed \`const\`. The next list can leave it out.`
    );
    expect(err.join('\n')).toContain('Commit your work. Then run the same');
    expect(err.join('\n')).not.toMatch(/restore|revert|discard|checkout/i);
    const files =
      (await read('tina/config.ts')) + (await read('tina/collections/post.ts'));
    expect(files).toContain('// saved by an editor');
    expect(files).toContain('// also');

    await commitAll();
    expect((await codemod()).code).toBe(0);
  });

  it.each([
    ['a dry run', ['--dry-run']],
    ['a real run', []],
  ])('runs the git that PATH names in %s', async (_, args) => {
    await project(SMALL);
    const ran = path.join(root, 'ran');
    if (process.platform === 'win32') {
      // Node refuses the arguments of git, so a run of this copy fails.
      copyFileSync(process.execPath, path.join(root, 'git.exe'));
    } else {
      writeFileSync(path.join(root, 'git'), `#!/bin/sh\n: > '${ran}'\n`, {
        mode: 0o755,
      });
      vi.stubEnv('PATH', `.${path.delimiter}${process.env.PATH}`);
    }

    const { code, err } = await codemod(...args);
    vi.unstubAllEnvs();

    expect(err).toBe('');
    expect(code).toBe(0);
    expect(existsSync(ran)).toBe(false);
  });

  it.each([
    ['git is not installed', { PATH: '' }, 'git is not on your PATH.'],
    [
      'git refuses the folder',
      {
        GIT_TEST_ASSUME_DIFFERENT_OWNER: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_SYSTEM: '/dev/null',
      },
      'dubious ownership',
    ],
  ])('says so when %s', async (_, env, message) => {
    await project(SMALL);
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);

    const { code, err } = await codemod();
    vi.unstubAllEnvs();

    expect(code).toBe(1);
    expect(err).toContain(message);
    expect(err).not.toContain('not a git repository');
  });
});

describe('runCli codemod reads what a project really writes', () => {
  const v4Config = (imports: string, collections: string) =>
    `import { defineConfig, localContentPlugin, t } from '@tinacms/tinacms';
${imports}
export default defineConfig({
  plugins: [localContentPlugin()],
  schema: { collections: ${collections} },
});
`;
  const fieldsOf = (...fields: string[]) =>
    v4Config(
      '',
      `[{ name: 'a', path: 'a', format: 'md', fields: [
    ${fields.join(',\n    ')},
  ] }]`
    );
  const output = async (files: Record<string, string>, ...args: string[]) => {
    await project(files);
    const { out, err } = await codemod(...args);
    expect(err).toBe('');
    return out;
  };

  it('lists a `ui` of a collection whole when it cannot read it', async () => {
    const out = await output({
      'tina/config.ts': v4Config(
        'const shared = {}; const whole = make();',
        `[{ name: 'a', path: 'a', format: 'md', ui: { ...shared }, fields: [] },
  { name: 'b', path: 'b', format: 'md', ui: whole, fields: [] }]`
      ),
    });

    expect(out).toContain('ui: Write the settings out. Then run again.');
    expect(out).toContain('ui: Write it as a plain object. Then run again.');
  });

  it('lists what is inside a literal array', async () => {
    const out = await output({
      'tina/config.ts': fieldsOf(
        "{ type: 'array', name: 'l', fields: [{ type: 'string', name: 'inner', required: true }] }"
      ),
    });

    expect(await read('tina/config.ts')).toContain(
      "{ type: 'string', name: 'inner', validators: [required()] }"
    );
    expect(out).toContain('default export');
  });

  it('keeps two entries that share a line apart', async () => {
    const out = await output({
      'tina/config.ts': v4Config(
        '',
        "[{ name: 'a', path: 'a', format: 'md', fields: [{ type: 'string', name: 'x', list: true, isTitle: true }] }, { name: 'b', path: 'b', format: 'md', fields: [{ type: 'string', name: 'x', list: true, isTitle: true }] }]"
      ),
    });

    expect(out.match(/tina\/config\.ts:5:\d+ {2}field "x"/g)).toHaveLength(2);
  });

  it('prints paths from the folder of the command', async () => {
    const out = await output(
      {
        'site/tina/config.ts': v4Config(
          '',
          "[{ name: 'a', path: 'a', format: 'md', fields: [{ type: 'string', name: 'x', list: true, isTitle: true }] }]"
        ),
      },
      '--root',
      'site'
    );

    expect(out).toContain('site/tina/config.ts:5  field "x"');
  });

  it('adds plugins to a config that has only the v4 import', async () => {
    await output({
      'tina/config.ts': `import { defineConfig } from '@tinacms/tinacms';
export default defineConfig({ schema: { collections: [] } });
`,
    });

    expect(await read('tina/config.ts')).toContain(
      'plugins: [localContentPlugin(), localMediaPlugin()]'
    );
  });

  it('reads `process.env` in an options object from another file', async () => {
    const out = await output({
      'tina/config.ts': `import { defineConfig } from 'tinacms';
import { options } from './options';
export default defineConfig(options);
`,
      'tina/options.ts': `export const options = {
  build: { publicFolder: process.env.STATIC || 'public' },
  schema: { collections: [] },
};
`,
    });

    expect(out).toContain('process.env.STATIC: v4 also loads the config');
    expect(out).toContain(
      'Only expose public values in the browser. Keep tokens and other secrets on the server.'
    );
  });

  it('keeps a comment inside a type argument that goes', async () => {
    await output({
      ...SMALL,
      'tina/post.ts': `import type { Collection } from 'tinacms';
export const Post: Collection</* why */ false> = { name: 'a', path: 'a', format: 'md', fields: [] };
`,
    });

    expect(await read('tina/post.ts')).toContain('/* why */');
  });

  it('says that no file changed when only items are left', async () => {
    const out = await output({
      'tina/config.ts': fieldsOf(
        "{ type: 'string', name: 'x', list: true, isTitle: true }"
      ),
    });

    expect(out).toContain('The command changes no file.');
  });
});

describe('runCli codemod and formats', () => {
  const post = "export const Post = { name: 'post', path: 'p', fields: [] };\n";
  const config = (page: string) =>
    configWith(
      "import { Post } from './post';",
      `{ collections: [Post, ${page}] }`
    );

  it('adds no format, and the action keeps a copy of a collection as it was', async () => {
    const page = "{ format: 'mdx', ...Post, name: 'page', path: 'g' }";
    await project({ 'tina/config.ts': config(page), 'tina/post.ts': post });

    const { out } = await codemod();

    expect(await read('tina/config.ts')).toContain(page);
    expect(await read('tina/post.ts')).toBe(post);
    expect(out).toContain('no `format`: The v3 default is `md`.');
    expect(out).toContain('tina/post.ts:1  collection "post"');
    expect(out).toContain('spread or computed key');

    await project({
      'tina/config.ts': (await read('tina/config.ts')).replace(
        page,
        "{ ...Post, format: 'mdx', name: 'page', path: 'g' }"
      ),
      'tina/post.ts': post.replace('name:', "format: 'md', name:"),
    });
    expect((await codemod()).out).not.toContain('no `format`');
  });
});

describe('runCli codemod and the file that codegen loads', () => {
  it('runs with two files for one import, and says to check them', async () => {
    await project({
      'site/tina/config.ts': configWith(
        "import { Post } from './post';\nimport { Tag } from '../../shared/tag';",
        '{ collections: [Post, Tag] }'
      ),
      'site/tina/post.ts': collection(),
      'site/tina/post.js': collection(),
      'shared/tag.ts': collection().replace('Post', 'Tag'),
      'shared/tag.js': collection().replace('Post', 'Tag'),
    });

    const { code, out } = await codemod('--root', 'site');

    expect(code).toBe(0);
    expect(out).toContain('import "Tag"');
    expect(out).toContain(
      'Check that the changed file is the one that you use.'
    );
  });
});

describe('runCli codemod and a name that it cannot read', () => {
  const template = (imports: string, entries: string) => ({
    'site/tina/config.ts': `import { defineConfig, t } from '@tinacms/tinacms';
${imports}
export default defineConfig({
  plugins: [],
  schema: { collections: [{ name: 'a', path: 'a', format: 'md', fields: [
    t.array({ name: 'b', templates: [{ name: 'hero', fields: ${entries} }] }),
  ] }] },
});
`,
    'shared/list.ts': "export const list = [{ type: 'string', name: 'x' }];\n",
  });

  it.each([
    ['an unresolved alias', "import { seo } from '@/seo';", 'check the import'],
    [
      'a list outside the root',
      "import { list } from '../../shared/list';",
      'does not edit',
    ],
    ['a `let`', "let seo = t.string({ name: 's' });", 'check by hand'],
  ])(
    'lists %s in a template, not the `t.*` builders',
    async (_, line, said) => {
      const name = line.includes('list') ? 'list' : 'seo';
      for (const entries of [name, `[t.string({ name: 't' }), ${name}]`]) {
        await project(template(line, entries === 'list' ? 'list' : entries));

        const { out } = await codemod('--root', 'site');

        expect(out.toLowerCase()).toContain(said);
        expect(out).not.toContain('Write it with the `t.*` builders');
      }
    }
  );

  it('converts a v3 field of a template beside a name that it cannot read', async () => {
    await project(
      template(
        "import { seo } from '@/seo';",
        "[{ type: 'string', name: 'x' }, seo]"
      )
    );

    const { out } = await codemod('--root', 'site');

    expect(out).toContain('import "seo"');
    expect(out).not.toContain('template "hero"');
    expect(await read('site/tina/config.ts')).toContain(
      "[{ type: 'string', name: 'x' }, seo]"
    );
  });

  it.each([
    ['schema.collections', '{ collections }'],
    ['`schema`', 'collections'],
  ])('says why it cannot read %s', async (what, schema) => {
    for (const [specifier, said] of [
      ['../../shared/list', 'The command does not edit this code.'],
      ['@/list', 'Check the import.'],
    ]) {
      await project({
        'site/tina/config.ts': configWith(
          `import { list as collections } from '${specifier}';`,
          schema
        ),
        'shared/list.ts': 'export const list = [];\n',
      });

      const { code, err } = await codemod('--root', 'site');

      expect(code).toBe(1);
      expect(err).toContain(said);
      expect(err).toContain('site/tina/config.ts:2  import "collections"');
      expect(err).not.toContain('`const`');
      expect(err).toContain(what.replaceAll('`', ''));
    }
  });
});

describe('runCli codemod and an imported value that it cannot read', () => {
  it.each(['schema', 'collections'])('points at the `%s` call', async (key) => {
    const schema = key === 'schema' ? 'schema' : '{ collections }';
    await project({
      'tina/config.ts': configWith(`import { ${key} } from './lib';`, schema),
      'tina/lib.ts': `export const ${key} = build();\n`,
    });

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain('tina/lib.ts:1  ');
  });
});

describe('runCli codemod and a config object with a name', () => {
  const second = `import { defineConfig } from 'tinacms';
import { options } from './options';
const custom = () => 'custom';
export default defineConfig({ plugins: [custom()], ...options });
`;
  const files = {
    'tina/config.ts': `import { defineConfig } from 'tinacms';
import { options } from './options';
export default defineConfig(options);
`,
    'tina/options.ts':
      'export const options = { schema: { collections: [] } };\n',
    'tina/other.ts': second,
  };

  it('adds no `plugins`, and lists it until the object has them', async () => {
    await project(files);
    const provider = async () =>
      (await evaluate('tina/other.ts')).configs.at(-1);
    const before = await provider();

    const { out } = await codemod();

    expect(await read('tina/options.ts')).toBe(files['tina/options.ts']);
    expect(await read('tina/config.ts')).not.toContain('Plugin');
    expect(out).toContain('no `plugins`: v4 needs `plugins`.');
    expect(out).toContain('tina/options.ts:1  config');
    expect(await provider()).toEqual(before);

    await commitAll();
    expect((await codemod()).out).toContain('no `plugins`');

    // The action: the other config's own `plugins` go after its spread.
    await project({
      'tina/other.ts': (await read('tina/other.ts')).replace(
        'plugins: [custom()], ...options',
        '...options, plugins: [custom()]'
      ),
      'tina/options.ts': (await read('tina/options.ts')).replace(
        '{ schema:',
        "{ plugins: ['content'], schema:"
      ),
    });
    expect(await provider()).toEqual(before);
    expect((await codemod()).out).not.toContain('no `plugins`');
  });

  it('lists a missing `plugins` in a v4 config too', async () => {
    await project({
      'tina/config.ts': `import { defineConfig } from '@tinacms/tinacms';
const options = { schema: { collections: [] } };
export default defineConfig(options);
`,
    });

    expect((await codemod()).out).toContain('tina/config.ts:2  config');
  });
});

describe('runCli codemod and YAML', () => {
  const yaml = { name: 'a', path: 'a', format: 'yaml' as const, fields: [] };
  const adapter = {
    extension: '.yaml',
    parse: () => ({}),
    serialize: () => '',
  };

  it('lists `yaml` in a v4 config, with what makes it load', async () => {
    await project({
      'tina/config.ts': `import { defineConfig } from '@tinacms/tinacms';
export default defineConfig({
  plugins: [],
  schema: { collections: [{ name: 'a', path: 'a', format: 'yaml', fields: [] }] },
});
`,
    });

    const { out } = await codemod();

    expect(out).toContain('give the adapter to `tinaLocalDataLayerVitePlugin`');
    expect(() =>
      createLocalDataLayer({ rootDir: root, collections: [yaml] })
    ).toThrow('No format adapter for "yaml"');
    expect(() =>
      createLocalDataLayer({
        rootDir: root,
        collections: [yaml],
        formatAdapters: { yaml: adapter },
      })
    ).not.toThrow();
  });
});

describe('runCli codemod and what else it reads', () => {
  it.each(['--root', '--config'])('refuses an empty %s', async (flag) => {
    await project(SMALL);

    const { code, err } = await codemod(flag, '');

    expect(code).toBe(1);
    expect(err).toContain(`\`${flag}\` needs a value.`);
    clean();
  });

  const saveDuringRun = async (args: string[], post: string) => {
    await project({ ...SMALL, 'tina/post.ts': post });
    const out: string[] = [];
    const err: string[] = [];
    let saved = false;
    const code = await runCli(['codemod', ...args], {
      cwd: root,
      log: (message) => {
        out.push(message);
        // `post.ts` is the last file that a run writes.
        if (!saved && /^(Wrote .*post\.ts$|--- )/.test(message)) {
          saved = true;
          writeFileSync(path.join(root, 'tina/post.ts'), `// new\n${post}`);
        }
      },
      logError: (line) => err.push(line),
    });
    return { code, out: out.join('\n'), err: err.join('\n') };
  };
  const fieldPost =
    "export const Post = { name: 'post', path: '/p/', fields: [{ type: 'string', name: 'a', required: false, ui: { validate: () => 'x' } }] };\n";

  it('prints the whole list after an editor saves a file that it wrote', async () => {
    const { code, out, err } = await saveDuringRun([], fieldPost);

    expect(code).toBe(1);
    expect(err).toContain(
      'tina/post.ts changes during the run. Its lines in the list can be wrong. Check the file. Commit your work. Then run the same command again for a new list.'
    );
    for (const part of ['ui.validate:', 'Next steps:', 'const "Post"']) {
      expect(out).toContain(part);
    }
    expect(await read('tina/post.ts')).toBe(`// new\n${fieldPost}`);

    await commitAll();
    const next = await codemod();
    expect([next.code, next.err]).toEqual([0, '']);
    expect(next.out).toContain('ui.validate:');
    expect(await read('tina/post.ts')).toMatch(/^\/\/ new\n/);
    expect(await read('tina/post.ts')).not.toContain('required');
  });

  it('asks for a new run after an editor saves a file in a dry run', async () => {
    const { code, err } = await saveDuringRun(['--dry-run'], fieldPost);

    expect(code).toBe(1);
    expect(err).toContain('tina/post.ts changes during the run.');
    expect(err).toContain('Run the same command again, with the same options');
  });

  it.each([
    ['the first file', 1],
    ['a later file', 2],
  ])('names what to check when the write of %s fails', async (_, nth) => {
    await project(TYPED);
    const restore = failWrite(nth);
    // A loaded command keeps the real `writeFile`.
    vi.resetModules();
    const { runCli: fresh } = await import('../index');
    const lines: string[] = [];
    const code = await fresh(['codemod'], {
      cwd: root,
      log: () => {},
      logError: (line) => lines.push(line),
    }).finally(restore);
    const err = lines.join('\n');

    expect(code).toBe(1);
    expect(err).toMatch(
      /Cannot write .*tina\/(post|config)\.ts\. ENOSPC[\s\S]*can be half-written\. Open it\. Check it\. Then commit\. `git show HEAD:\.\/tina\/(post|config)\.ts` prints/
    );
    expect(err.includes('the command writes these files:')).toBe(nth === 2);
    expect(err.includes('The next list can leave it out')).toBe(nth === 2);
    expect(err.includes('git diff')).toBe(nth === 2);
    expect(err).toContain('Commit your work.');
    expect(err).not.toMatch(/restore|revert|discard|checkout/i);
  });

  const OPTIONS_FILE = (name: string) =>
    `export const ${name} = { type: 'string', name: '${name}', options: ['a'] };\n`;
  const TWO_SELECTS = {
    'tina/config.ts': configWith(
      "import { one } from './one';\nimport { two } from './two';",
      "{ collections: [{ name: 'a', path: 'a', format: 'md', fields: [one, two] }] }"
    ),
    'tina/one.ts': OPTIONS_FILE('one'),
    'tina/two.ts': OPTIONS_FILE('two'),
  };

  it('lists what it did in the written files when a later write fails', async () => {
    await project(TWO_SELECTS);
    const restore = failWrite(3);
    vi.resetModules();
    const { runCli: fresh } = await import('../index');
    const lines: string[] = [];
    const errors: string[] = [];
    const code = await fresh(['codemod'], {
      cwd: root,
      log: (line) => lines.push(line),
      logError: (line) => errors.push(line),
    }).finally(restore);
    const out = lines.join('\n');
    const [written, failed] = (await read('tina/one.ts')).includes("'select'")
      ? ['one', 'two']
      : ['two', 'one'];

    expect(code).toBe(1);
    expect(errors.join('\n')).toContain('Cannot write');
    expect(out).toMatch(
      new RegExp(
        `now a \\\`select\\\`:.*\\n  tina/${written}\\.ts:1  field "${written}"`
      )
    );
    expect(out).toContain(`const "${written}"`);
    expect(out).not.toContain(`field "${failed}"`);
    expect(out).not.toContain('Next steps');
    expect(out).not.toContain('This list is not complete');
  });

  it('writes no file after a save in a file that it only reads', async () => {
    await project({
      ...TWO_SELECTS,
      'tina/two.ts':
        "export const two = { type: 'select', name: 'two', options: [] };\n",
    });
    const access = fsPromises.access;
    const saved = path.join(root, 'tina/two.ts');
    fsPromises.access = async (file, mode) => {
      appendFileSync(saved, '// new\n');
      return access(file, mode);
    };
    syncBuiltinESMExports();
    vi.resetModules();
    const { runCli: fresh } = await import('../index');
    const errors: string[] = [];
    const code = await fresh(['codemod'], {
      cwd: root,
      log: () => {},
      logError: (line) => errors.push(line),
    }).finally(() => {
      fsPromises.access = access;
      syncBuiltinESMExports();
    });

    expect(code).toBe(1);
    expect(errors.join('\n')).toMatch(
      /two\.ts changes during the run\. The command writes no file\./
    );
    expect(await read('tina/one.ts')).toBe(OPTIONS_FILE('one'));
    expect(await read('tina/two.ts')).toContain('// new');
  });

  // The editor saves immediately before the command reads a file to write it.
  const saveBeforeWrite = () => {
    const readAsync = fsPromises.readFile;
    let saved = false;
    fsPromises.readFile = (async (file, options) => {
      if (!saved && options === 'utf8' && /tina.\w+\.ts$/.test(String(file))) {
        saved = true;
        writeFileSync(String(file), `${readFileSync(String(file))}// new\n`);
      }
      return readAsync(file, options);
    }) as typeof readAsync;
    syncBuiltinESMExports();
    return () => {
      fsPromises.readFile = readAsync;
      syncBuiltinESMExports();
    };
  };

  it('gives the next steps when a save stops the run before a write', async () => {
    await project(TYPED);
    const restore = saveBeforeWrite();
    vi.resetModules();
    const { runCli: fresh } = await import('../index');
    const lines: string[] = [];
    const code = await fresh(['codemod'], {
      cwd: root,
      log: () => {},
      logError: (line) => lines.push(line),
    }).finally(restore);

    expect(code).toBe(1);
    expect(lines.join('\n')).toMatch(
      /changes during the run\. The command writes no file\. Check the file\. Commit your work\. Then run the same command again\./
    );
  });

  it('prints git commands that work from a folder outside the project', async () => {
    await project({
      'my site/tina/config.ts': TYPED['tina/config.ts'],
      'my site/tina/post.ts': TYPED['tina/post.ts'],
    });
    const elsewhere = await mkdtemp(path.join(tmpdir(), 'tina-elsewhere-'));
    const restore = failWrite(2);
    vi.resetModules();
    const { runCli: fresh } = await import('../index');
    const lines: string[] = [];
    await fresh(['codemod', '--root', path.join(root, 'my site')], {
      cwd: elsewhere,
      log: () => {},
      logError: (line) => lines.push(line),
    }).finally(restore);
    const commands = [...lines.join('\n').matchAll(/`(git [^`]+)`/g)].map(
      ([, command]) => command!
    );

    expect(commands).toHaveLength(2);
    for (const command of commands) {
      expect(command).toMatch(/^git -C '.*my site' (show|diff)/);
      // `sh` reads the quotes. Windows has another shell.
      if (process.platform !== 'win32') {
        execFileSync('sh', ['-c', command], { cwd: elsewhere, stdio: 'pipe' });
      }
    }
    await rm(elsewhere, { recursive: true, force: true });
  });

  it.each([
    [
      'only a type changes',
      "import type { TinaField } from 'tinacms';\nexport const fields: TinaField[] = [{ type: 'string', name: 'a' }];\n",
    ],
    [
      'nothing changes',
      "export const fields = [{ type: 'string', name: 'a' }];\n",
    ],
  ])(
    'asks for a new dry run after a save of a file in which %s',
    async (_, fields) => {
      await project({
        'tina/config.ts': configWith(
          "import { fields } from './fields';",
          "{ collections: [{ name: 'a', path: 'a', format: 'md', fields }] }"
        ),
        'tina/fields.ts': fields,
      });
      const err: string[] = [];

      const code = await runCli(['codemod', '--dry-run'], {
        cwd: root,
        log: (message) => {
          if (message.startsWith('--- ')) {
            writeFileSync(path.join(root, 'tina/fields.ts'), `// new\n`);
          }
        },
        logError: (line) => err.push(line),
      });

      expect(code).toBe(1);
      expect(err.join('\n')).toContain(
        'tina/fields.ts changes during the run.'
      );
    }
  );

  it.each([
    ['exports from', "export { Post } from './post';\n"],
    ['exports all of', "export * from './post';\n"],
    [
      'imports and exports',
      "import { Post } from './post';\nexport { Post };\n",
    ],
  ])(
    'asks for a new dry run after a save of a barrel that %s',
    async (_, barrel) => {
      await project({
        'tina/config.ts': configWith(
          "import { Post } from './collections';",
          '{ collections: [Post] }'
        ),
        'tina/collections/index.ts': barrel,
        'tina/collections/post.ts': collection(),
      });
      const err: string[] = [];

      const code = await runCli(['codemod', '--dry-run'], {
        cwd: root,
        log: (message) => {
          if (message.startsWith('--- ')) {
            writeFileSync(path.join(root, 'tina/collections/index.ts'), '\n');
          }
        },
        logError: (line) => err.push(line),
      });

      expect(code).toBe(1);
      expect(err.join('\n')).toContain(
        'tina/collections/index.ts changes during the run.'
      );
    }
  );

  // Saves `file` after the diff of a dry run prints.
  const dryRunWithSave = async (
    imports: string,
    collections: string,
    files: Record<string, string>,
    file: string,
    text?: string
  ) => {
    await project({
      'tina/config.ts': configWith(imports, `{ collections: ${collections} }`),
      'tina/collections/post.ts': collection(),
      'tina/collections/other.ts': collection(),
      ...files,
    });
    const err: string[] = [];
    const code = await runCli(['codemod', '--dry-run'], {
      cwd: root,
      log: (message) => {
        if (!message.startsWith('--- ')) return;
        const full = path.join(root, file);
        writeFileSync(full, text ?? readFileSync(full));
      },
      logError: (line) => err.push(line),
    });
    return { code, err: err.join('\n') };
  };

  const FROM_POST = "export { Post } from './post';\n";
  const FROM_OTHER = "export { Post } from './other';\n";

  it.each([
    [
      '`import * as all`',
      "import * as all from './collections/index';",
      '[all.Post]',
      { 'tina/collections/index.ts': FROM_POST },
      'tina/collections/index.ts',
    ],
    [
      'a file that also holds a `const`',
      "import { Post } from './collections/index';",
      '[Post]',
      {
        'tina/collections/index.ts':
          "import { Post } from './middle';\nconst version = 1;\nexport { Post };\n",
        'tina/collections/middle.ts': FROM_POST,
      },
      'tina/collections/middle.ts',
    ],
    [
      'a chain of default exports',
      "import Post from './collections/index';",
      '[Post]',
      {
        'tina/collections/index.ts':
          "import Post from './middle';\nexport default Post;\n",
        'tina/collections/middle.ts':
          "import { Post } from './post';\nexport default Post;\n",
      },
      'tina/collections/middle.ts',
    ],
    [
      'a file that ends in `.mts`',
      "import { Post } from './collections/index.mjs';",
      '[Post]',
      { 'tina/collections/index.mts': FROM_POST },
      'tina/collections/index.mts',
    ],
    ...(
      [
        ['theme.css', undefined],
        ['Hero.vue', 'bundler'],
        ['logo.svg', 'nodenext'],
      ] as const
    ).map(
      ([name, moduleResolution]): [
        string,
        string,
        string,
        Record<string, string>,
        string,
      ] => [
        `a \`paths\` alias to \`${name}\``,
        `import { Post } from './collections/post';\nimport asset from '@/${name}';`,
        '[Post]',
        {
          'tsconfig.json': JSON.stringify({
            compilerOptions: {
              moduleResolution,
              module: moduleResolution === 'nodenext' ? 'nodenext' : 'esnext',
              paths: { '@/*': ['./tina/alias/*'] },
            },
          }),
          [`tina/alias/${name}`]: 'a\n',
        },
        `tina/alias/${name}`,
      ]
    ),
  ])(
    'asks for a new dry run after a save behind %s',
    async (_, imports, collections, files, file) => {
      const { code, err } = await dryRunWithSave(
        imports,
        collections,
        files,
        file,
        FROM_OTHER
      );

      expect(code).toBe(1);
      expect(err).toContain(`${file} changes during the run.`);
    }
  );

  it.each([
    ['a file that the config does not reach', 'tina/unused.ts', '// new\n'],
    ['the same text', 'tina/collections/index.ts', undefined],
  ])('ends a dry run after a save of %s', async (_, file, text) => {
    const { code } = await dryRunWithSave(
      "import { Post } from './collections/index';",
      '[Post]',
      { 'tina/collections/index.ts': FROM_POST, 'tina/unused.ts': '' },
      file,
      text
    );

    expect(code).toBe(0);
  });

  it.each([
    [
      'a real run',
      [],
      /changes during the run\. The command writes no file\. Check the file\. Commit your work\. Then run the same command again\./,
    ],
    [
      'a dry run',
      ['--dry-run'],
      /changes during the run\. Run the same command again, with the same options/,
    ],
  ])(
    'calls a save before the first byte check a save, in %s',
    async (_, args, message) => {
      await project(TYPED);
      const readAsync = fsPromises.readFile;
      // The command reads the bytes without an encoding. A module that loads
      // here keeps this function, so it saves only once.
      let saved = false;
      fsPromises.readFile = (async (file, options) => {
        if (!saved && !options && /tina.\w+\.ts$/.test(String(file))) {
          saved = true;
          writeFileSync(String(file), `${readFileSync(String(file))}// new\n`);
        }
        return readAsync(file, options);
      }) as typeof readAsync;
      syncBuiltinESMExports();
      vi.resetModules();
      const { runCli: fresh } = await import('../index');
      const err: string[] = [];
      const code = await fresh(['codemod', ...args], {
        cwd: root,
        log: () => {},
        logError: (line) => err.push(line),
      }).finally(() => {
        fsPromises.readFile = readAsync;
        syncBuiltinESMExports();
      });

      expect(code).toBe(1);
      expect(err.join('\n')).toMatch(message);
      expect(err.join('\n')).not.toContain('UTF-8');
    }
  );

  it('does not take the name of a namespace for a plugin', async () => {
    await project({
      'tina/config.ts': configWith(
        "namespace localMediaPlugin { export const dir = 'img'; }",
        '{ collections: [] }'
      ),
    });

    await codemod();

    expect(await read('tina/config.ts')).toContain('tinaLocalMediaPlugin()');
  });

  it('takes a type from a file with a `.js` twin', async () => {
    await project({
      'tina/config.ts': configWith(
        "import { Post } from './post';",
        '{ collections: [Post] }'
      ),
      'tina/post.ts': `import type { PostType } from './types.js';
export const Post: PostType = { name: 'post', path: '/posts/', fields: [] };
`,
      'tina/types.ts': 'export type PostType = object;\n',
      'tina/types.js': 'throw new Error();\n',
    });

    const { code } = await codemod();

    expect(code).toBe(0);
    expect(await read('tina/config.ts')).toContain('localContentPlugin()');
  });

  it.each([
    [
      'a new import',
      "import { Post } from './post'; // the blog\nexport const helper = () => defineConfig({});",
      '// the blog\nimport { ',
    ],
    [
      'a block comment that runs on',
      "import { Post } from './post'; /* the\nblog */\nexport const helper = () => defineConfig({});",
      "import { Post } from './post'; /* the\nblog */\nimport { ",
    ],
  ])('keeps a comment on its line beside %s', async (_, imports, kept) => {
    await project({
      'tina/config.ts': configWith(imports, '{ collections: [Post] }'),
      'tina/post.ts': collection(),
    });

    await codemod();

    expect(await read('tina/config.ts')).toContain(kept);
  });

  it.each([
    [
      'a partial import',
      'import { defineConfig, wrapFieldsWithMeta }',
      'import { wrapFieldsWithMeta }',
    ],
    ['a default import', 'import tina, { defineConfig }', 'import tina'],
  ])(
    'keeps a comment on its line beside %s of `tinacms`',
    async (_, v3, v4) => {
      await project({
        ...SMALL,
        'tina/config.ts': SMALL['tina/config.ts'].replace(
          "import { defineConfig } from 'tinacms';",
          `${v3} from 'tinacms'; // tina`
        ),
      });

      await codemod();

      expect(await read('tina/config.ts')).toContain(
        `${v4} from 'tinacms'; // tina\nimport { `
      );
    }
  );

  it('points `contentApiUrlOverride` to the content plugin', async () => {
    await project({
      'tina/config.ts': configWith(
        '',
        '{ collections: [] }',
        "\n  contentApiUrlOverride: 'x',"
      ),
    });

    expect((await codemod()).out).toContain(
      '`localContentPlugin({ url })` takes the address of a v4 content API.'
    );
  });

  it('gives the media steps in order, with the delete last', async () => {
    await project({
      'tina/config.ts': configWith(
        '',
        '{ collections: [] }',
        '\n  media: shared,'
      ),
    });

    const { out } = await codemod();

    const steps = [
      '`mediaRoot` from here',
      'under `build.publicFolder`',
      'Update the image paths',
      '`static`, `accept` or `loadCustomStore`',
      'Delete `media` last.',
    ].map((step) => out.indexOf(step));
    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });
});

describe('runCli codemod changes no value', () => {
  // Text, so that two loads of one function compare as equal.
  const written = (value: unknown) =>
    JSON.parse(
      JSON.stringify(value, (_, inner) =>
        typeof inner === 'function' ? `${inner}` : inner
      )
    );

  const shared = `import type { Collection } from 'tinacms';
export const tags = { type: 'string', name: 'tags', list: true, ui: { defaultValue: ['a'] } };
export const Post: Collection = {
  name: 'post',
  path: '/content/posts/',
  ui: { allowedActions: { delete: false }, router: () => 'x' },
  fields: [tags],
  templates: undefined,
};
export const Page = { name: 'page', path: 'pages', format: 'mdx', fields: [tags] };
`;

  it('keeps every value of the config, its collections and a reader', async () => {
    await project({
      'tina/config.ts': `import { defineConfig, defineSchema } from 'tinacms';
import { Page, Post } from './post';
export default defineConfig({
  clientId: 'abc',
  media: { tina: { mediaRoot: '/img/', publicFolder: 'public' } },
  schema: defineSchema({ collections: [Post, Page] }),
});
`,
      'tina/post.ts': shared,
      'tina/reader.ts': `import { Post } from './post';
export const read = [Post.path, Post.ui?.allowedActions, Post.fields];
`,
    });
    const load = async () => {
      const config = await evaluate('tina/config.ts');
      const reader = await evaluate('tina/reader.ts');
      const collections = await evaluate('tina/post.ts');
      return written({
        config: config.configs[0],
        collections: collections.exported,
        reader: reader.exported,
      });
    };
    const before = await load();

    expect((await codemod()).code).toBe(0);

    const after = await load();
    expect(after.config.plugins).toEqual(['content', 'media']);
    delete after.config.plugins;
    expect(after).toEqual(before);
  });
});

describe('codemod engine with Windows paths', () => {
  const backslashes = (value: string) => value.replaceAll('/', '\\');

  it('gives the same edits and report as with slashes', async () => {
    await project(PROJECT);
    const run = (spell: (value: string) => string) => {
      const files = Object.keys(PROJECT).map((name) =>
        spell(path.join(root, name))
      );
      const configPath = spell(path.join(root, 'tina/config.ts'));
      const pass = walkProject(
        openProject(root, files, configPath),
        configPath
      );
      return {
        written: rewrites(pass).map(({ file, text }) => ({ file, text })),
        items: pass.items,
      };
    };

    const slashed = run((value) => value);

    expect(slashed.written).toHaveLength(2);
    expect(run(backslashes)).toEqual(slashed);
  });
});

const GENERAL =
  'v4 has no `tinacms` package. Replace this. Admin code, such as a custom field, becomes a v4 plugin (`_docs/plugins.md`).';

const V4_CONFIG = `import { defineConfig } from '@tinacms/tinacms';
export default defineConfig({ plugins: [], schema: { collections: [] } });
`;

// The entries of the site section, as `path:line  text` under each heading.
const siteSection = (out: string) => {
  const section = out
    .split('The command does not change what this section lists.\n\n')[1]
    ?.split(
      /\n\nThe command changes no file\.|\n\nThis list is not complete/
    )[0];
  return Object.fromEntries(
    (section?.split('\n\n') ?? []).map((group) => {
      const [heading, ...places] = group.split('\n');
      return [heading!, places.map((place) => place.trim())];
    })
  );
};

const placesOf = (out: string) => Object.values(siteSection(out)).flat().sort();

const listed = async (files: Record<string, string>, ...args: string[]) => {
  await project({ 'tina/config.ts': V4_CONFIG, ...files });
  const { out, err } = await codemod(...args);
  expect(err).toBe('');
  return out;
};

describe('runCli codemod and the site code', () => {
  it('lists each form that holds a v3 module name in quotes', async () => {
    const files = {
      'site/a.tsx': `// don't remove
import {
  useTina,
  tinaField as field,
} from 'tinacms/dist/react';
const lazy = () => import("tinacms/dist/rich-text");
export * from 'tinacms/dist/client';
`,
      'site/b.cjs': "const { x } = require('tinacms');\n",
      'site/c.mts': 'vi.mock(`tinacms/react`);\n',
      'site/d.cts': "/** @type {import('tinacms').Template} */\n",
      'site/e.js': "export default { exclude: ['tinacms'] };\n",
      'site/f.ts': `import type { Template } from 'tinacms';
export { Collection as C, wrapFieldsWithMeta } from 'tinacms';
`,
      'site/kept.ts': `import '@tinacms/mdx';
import '@tinacms/tinacms';
import '@tinacms/bridge/tina-field';
const prose = 'tinacms is great';
`,
    };

    const out = await listed(files);

    expect(placesOf(out)).toEqual(
      [
        'site/a.tsx:5  import "useTina"',
        'site/a.tsx:5  import "tinaField"',
        'site/a.tsx:6  names "tinacms/dist/rich-text"',
        'site/a.tsx:7  names "tinacms/dist/client"',
        'site/b.cjs:1  names "tinacms"',
        'site/c.mts:1  names "tinacms/react"',
        'site/d.cts:1  names "tinacms"',
        'site/e.js:1  names "tinacms"',
        'site/f.ts:1  import "Template"',
        'site/f.ts:2  import "Collection"',
        'site/f.ts:2  import "wrapFieldsWithMeta"',
      ].sort()
    );
    const headings = Object.keys(siteSection(out)).join('\n');
    expect(headings).toContain(
      'tinacms: From `@tinacms/tinacms`, use `ArrayTemplateSchema`'
    );
    expect(headings).toContain('tinacms: Use `CollectionSchema`');
    expect(headings).toContain(`tinacms: ${GENERAL}`);
    for (const [name, content] of Object.entries(files)) {
      expect(await read(name)).toBe(content);
    }
    clean();
  });

  it('names the v4 types that an author writes for `TinaField` and `Collection`', async () => {
    const out = await listed({
      'site/a.ts': "import type { Collection, TinaField } from 'tinacms';\n",
    });

    const headings = Object.keys(siteSection(out)).join('\n');
    expect(headings).toContain('tinacms: Use `FieldDefinition` from');
    expect(headings).toContain('tinacms: Use `CollectionSchema` from');
  });

  it('says how the v4 calls differ', async () => {
    const out = await listed({
      'site/a.tsx': `import { useTina, tinaField, useEditState } from 'tinacms/dist/react';
import { TinaMarkdown, type Components } from 'tinacms/dist/rich-text';
import { StaticTinaMarkdown } from 'tinacms/dist/rich-text/static';
import { tinaField as other, helper } from 'tinacms/dist/tina-field';
`,
    });

    const entry = (place: string) =>
      Object.entries(siteSection(out)).find(([, places]) =>
        places.includes(place)
      )?.[0];
    expect(entry('site/a.tsx:1  import "useTina"')).toContain(
      'takes `{ data, document }`. v3 takes `{ query, variables, data }`'
    );
    expect(entry('site/a.tsx:1  import "tinaField"')).toContain(
      'takes `(address, document)`. v3 takes `(object, property)`'
    );
    expect(entry('site/a.tsx:1  import "useEditState"')).toBe(
      'tinacms/dist/react: No v4 replacement yet.'
    );
    expect(entry('site/a.tsx:4  import "helper"')).toBe(
      'tinacms/dist/tina-field: No v4 replacement yet.'
    );
    expect(entry('site/a.tsx:1  import "useTina"')).toContain(
      'v4 returns `data`'
    );
    expect(entry('site/a.tsx:1  import "tinaField"')).toContain(
      'v4 returns attributes'
    );
    for (const place of [
      'site/a.tsx:2  import "TinaMarkdown"',
      'site/a.tsx:2  import "Components"',
      'site/a.tsx:3  import "StaticTinaMarkdown"',
    ]) {
      expect(entry(place)).toContain('`@tinacms/tinacms/adapters/react`');
      expect(entry(place)).toContain('does not take `null`');
    }
  });

  it('lists the generated folder from the path of the file, and v3 packages', async () => {
    const out = await listed({
      'tina/pages/a.ts': "import client from '../__generated__/client';\n",
      'site/c.ts':
        "import client from './my site/tina/__generated__/client';\n",
      'site/b.ts': `import q from '@/tina/__generated__/types';
import s from '@tinacms/schema-tools/dist/x';
import c from 'next-tinacms-cloudinary';
import u from './__generated__/client';
`,
    });

    expect(placesOf(out)).toEqual(
      [
        'tina/pages/a.ts:1  import "default"',
        'site/c.ts:1  import "default"',
        'site/b.ts:1  import "default"',
        'site/b.ts:2  import "default"',
        'site/b.ts:3  import "default"',
      ].sort()
    );
    expect(out).toContain('tina/__generated__: No v4 replacement yet.');
    expect(out).toContain(
      '@tinacms/schema-tools: `@tinacms/tinacms` has the v4 schema types. Some names differ.'
    );
    expect(out).toContain(
      'No v4 package yet. The plan names it `@tinacms/cloudinary`.'
    );
  });

  it('searches .astro, .vue and .svelte files without names, and no other type', async () => {
    const page = "---\nimport { useTina } from 'tinacms/dist/react';\n---\n";
    await project({ '.gitignore': 'ignored.ts\n' }, false);
    const out = await listed({
      'site/a.astro': page,
      'site/b.vue': page,
      'site/c.svelte': page,
      'site/d.mdx': page,
      'site/e.json': '{ "a": "tinacms" }\n',
      'node_modules/x/index.js': page,
      'site/__generated__/x.ts': page,
      'ignored.ts': page,
    });

    expect(placesOf(out)).toEqual([
      'site/a.astro:2  names "tinacms/dist/react"',
      'site/b.vue:2  names "tinacms/dist/react"',
      'site/c.svelte:2  names "tinacms/dist/react"',
    ]);
  });

  it('lists no import that the run takes away, in a dry run too', async () => {
    await project({
      'tina/config.ts': `import { defineConfig } from 'tinacms';
import type { Collection, Template } from 'tinacms';
const hero: Template | null = null;
const posts: Collection[] = [];
export default defineConfig({ schema: { collections: posts } });
`,
    });

    for (const args of [['--dry-run'], []]) {
      const { out } = await codemod(...args);

      expect(placesOf(out)).toEqual(['tina/config.ts:2  import "Template"']);
    }
  });

  it('keeps and lists an import that a JSDoc type in a JavaScript file names', async () => {
    const config = (doc: string) => `// @ts-check
import { defineStaticConfig } from 'tinacms';
${doc}const config = defineStaticConfig({ schema: { collections: [] } });
export default config;
`;
    const doc = '/** @type {ReturnType<typeof defineStaticConfig>} */\n';
    await project({ 'tina/config.js': config(doc) });

    const { out } = await codemod();
    const written = await read('tina/config.js');

    expect(written).toContain("import { defineStaticConfig } from 'tinacms';");
    expect(written).toContain(`${doc}const config = defineConfig(`);
    expect(placesOf(out)).toEqual([
      'tina/config.js:2  import "defineStaticConfig"',
    ]);

    await project({ 'tina/config.js': config('') });
    const second = await codemod();

    expect(await read('tina/config.js')).not.toContain("'tinacms'");
    expect(placesOf(second.out)).toEqual([]);
  });

  it('keeps and lists an import that only a JSDoc type above it names', async () => {
    await project({
      'tina/config.js': `// @ts-check
/** @typedef {ReturnType<typeof defineStaticConfig>} Cfg */
import { defineStaticConfig } from 'tinacms';
/** @type {Cfg | undefined} */
let kept;
export default defineStaticConfig({ schema: { collections: [] } });
export { kept };
`,
    });

    const { out } = await codemod();

    expect(await read('tina/config.js')).toContain(
      "import { defineStaticConfig } from 'tinacms';"
    );
    expect(placesOf(out)).toContain(
      'tina/config.js:3  import "defineStaticConfig"'
    );
  });

  const nodeNext = {
    'package.json': JSON.stringify({
      type: 'module',
      imports: { '#posts': { import: './lib/posts.ts' } },
    }),
    'tsconfig.json': JSON.stringify({
      compilerOptions: { module: 'NodeNext', moduleResolution: 'NodeNext' },
    }),
    'tina/config.ts': `import { defineConfig } from 'tinacms';
import { Post } from '#posts';
export default defineConfig({ schema: { collections: [Post] } });
`,
  };

  it('follows a package mapping that has only an `import` condition', async () => {
    await project({
      ...nodeNext,
      'lib/posts.ts': `import type { Collection } from 'tinacms';
export const Post: Collection = { name: 'post', path: 'posts', format: 'md', fields: [] };
`,
    });

    const { err } = await codemod();

    expect(err).toBe('');
    expect(await read('lib/posts.ts')).toContain(
      'export const Post: CollectionSchema ='
    );
  });

  it('says when such a mapping leads outside the project', async () => {
    await project({
      ...nodeNext,
      'package.json': JSON.stringify({
        type: 'module',
        imports: { '#posts': { import: './lib/posts.ts' } },
      }),
      '.gitignore': 'lib/\n',
      'lib/posts.ts': "export const Post = { name: 'post' };\n",
    });
    const { out } = await codemod();

    expect(out).toContain('outside the project');
    expect(out).toContain('tina/config.ts:2  import "Post"');
  });

  it('lists each script that names tinacms, and each v3 dependency', async () => {
    const scripts = {
      dev: 'tinacms dev -c "next dev"',
      npx: 'npx tinacms dev',
      env: 'cross-env X=1 tinacms dev',
      both: 'concurrently "tinacms dev"',
      chain: 'tinacms codegen && tinacms build',
      path: 'node_modules/.bin/tinacms server:start',
      index: 'tinacms search-index',
      codegen: 'tinacms codegen',
      quoted: 'concurrently "tinacms codegen" "next dev"',
      scoped: 'npm exec --package=@tinacms/tinacms -- next dev',
      other:
        'tinacms init && tinacms codemod --dry-run && tinacms search reindex',
      unrelated: 'mytinacms dev && tinacms-x',
    };
    const manifest = `${JSON.stringify(
      {
        name: 'site',
        scripts,
        dependencies: { tinacms: '^2', '@tinacms/mdx': '^1' },
        devDependencies: { '@tinacms/cli': '^1' },
        peerDependencies: { 'next-tinacms-s3': '^1' },
        optionalDependencies: { '@tinacms/datalayer': '^1' },
      },
      null,
      2
    )}\n`;

    const out = await listed({
      'package.json': manifest,
      'apps/broken/package.json': '{ "scripts": \n',
    });

    const lineOf = (key: string) =>
      manifest
        .split('\n')
        .findIndex((line) => line.trim().startsWith(`"${key}":`)) + 1;
    const script = (name: string) =>
      `package.json:${lineOf(name)}  script "${name}"`;
    const dependency = (name: string) =>
      `package.json:${lineOf(name)}  dependency "${name}"`;
    expect(placesOf(out)).toEqual(
      [
        'apps/broken/package.json:1  file',
        ...['dev', 'npx', 'env', 'both', 'chain', 'path', 'index'].map(script),
        ...[
          'tinacms',
          '@tinacms/cli',
          'next-tinacms-s3',
          '@tinacms/datalayer',
        ].map(dependency),
      ].sort()
    );
    expect(out).toContain(
      'It has no `dev` or `build`. Run `tinacms codegen` when the schema changes.'
    );
    expect(out).toContain(
      'tinacms: Replace it with `@tinacms/tinacms` when no import needs it.'
    );
    expect(out).toContain('invalid `package.json`');
    expect(out).not.toContain('README');
    expect(await read('package.json')).toBe(manifest);
  });
});

describe('runCli codemod, import resolution and unreadable files', () => {
  const posts = (dir: string) => ({
    'tina/config.ts': configWith(
      `import { Post } from '${dir}';`,
      '{ collections: [Post] }'
    ),
  });
  const typedPost = `import type { Collection } from 'tinacms';
export const Post: Collection = { name: 'post', path: 'posts', format: 'md', fields: [] };
`;
  const converted = 'export const Post: CollectionSchema =';

  it.each([
    ['without an extension', './post', 'tina/post.ts'],
    ['of a folder', './post', 'tina/post/index.ts'],
    ['through a `paths` alias', '@tina/post', 'tina/post.ts'],
  ])('follows an import %s in a NodeNext project', async (_, from, file) => {
    await project({
      ...posts(from),
      'package.json': '{ "type": "module" }\n',
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          paths: { '@tina/*': ['./tina/*'] },
        },
      }),
      [file]: typedPost,
    });

    const { err } = await codemod();

    expect(err).toBe('');
    expect(await read(file)).toContain(converted);
  });

  it('edits the `import` file of a mapping under `module: commonjs`', async () => {
    const mapping = { import: './lib/esm.ts', require: './lib/cjs.ts' };
    await project({
      ...posts('#post'),
      'package.json': JSON.stringify({ imports: { '#post': mapping } }),
      'tsconfig.json': JSON.stringify({
        compilerOptions: { module: 'commonjs', moduleResolution: 'bundler' },
      }),
      'lib/esm.ts': typedPost,
      'lib/cjs.ts': typedPost,
    });

    await codemod();

    expect(await read('lib/esm.ts')).toContain(converted);
    expect(await read('lib/cjs.ts')).toBe(typedPost);
  });

  const cjsPost = `import type { Collection } from 'tinacms';
const Post: Collection = { name: 'post', path: 'posts', format: 'md', fields: [] };
export = Post;
`;

  it.each([
    ['edits only the `require` file', '', true],
    [
      'leaves both files whole',
      "import { Post as Other } from '#post';",
      false,
    ],
  ])('%s of an `import = require`', async (_, other, edits) => {
    const mapping = { import: './lib/esm.ts', require: './lib/cjs.ts' };
    await project({
      'tina/config.ts': configWith(
        `import Post = require('#post');\n${other}`,
        `{ collections: [Post${other && ', Other'}] }`
      ),
      'package.json': JSON.stringify({ imports: { '#post': mapping } }),
      'tsconfig.json': JSON.stringify({
        compilerOptions: { module: 'commonjs', moduleResolution: 'bundler' },
      }),
      'lib/esm.ts': typedPost,
      'lib/cjs.ts': cjsPost,
    });

    const { out, err } = await codemod();

    expect(err).toBe('');
    expect(await read('lib/esm.ts')).toBe(typedPost);
    if (edits) {
      expect(await read('lib/cjs.ts')).toContain('Post: CollectionSchema =');
    } else {
      expect(await read('lib/cjs.ts')).toBe(cjsPost);
      expect(out).toContain('tina/config.ts:2  import "Post"');
      expect(out).toContain('tina/config.ts:3  import "Other"');
    }
  });

  const onlyScript = async (script: string) => {
    const out = await listed({
      'package.json': JSON.stringify({ scripts: { a: script } }),
    });
    return Object.keys(siteSection(out)).join();
  };

  it.each([
    ['tinacms codemod move-tina-folder', 'v4 has no `move-tina-folder`.'],
    ['tinacms init --rootPath ./site', 'Use `--root`.'],
    ['tinacms init --rootPath=./site', 'Use `--root`.'],
    ['tinacms init --root ./site && tinacms codemod --dry-run', ''],
  ])('reads the arguments of `%s`', async (script, said) => {
    const heading = await onlyScript(script);

    if (said) expect(heading).toContain(said);
    else expect(heading).toBe('');
  });

  it.each([
    ['"tinacms" codegen', ''],
    ['tinacms "search-index"', 'run `tinacms search reindex`'],
  ])('reads the quoted words of `%s`', async (script, said) => {
    const heading = await onlyScript(script);

    if (said) expect(heading).toContain(said);
    else expect(heading).toBe('');
  });

  it.each([
    'npx @tinacms/cli dev',
    'npx -y @tinacms/cli codegen',
    'npx @tinacms/cli@latest dev',
  ])('lists the v3 CLI in `%s`', async (script) => {
    expect(await onlyScript(script)).toContain('is the v3 CLI');
  });

  it.each([
    ['npx @tinacms/cli dev', 'Start the site with its own command.'],
    ['npx -y @tinacms/cli@latest dev -c "next dev"', 'no `dev` or `build`'],
    ['pnpm dlx @tinacms/cli@1.2.3 search-index', '`tinacms search reindex`'],
    ['npx @tinacms/cli init backend', 'v4 has no `init backend`.'],
  ])('also says what to do for the command in `%s`', async (script, said) => {
    expect(await onlyScript(script)).toContain(said);
  });

  it.each([
    'npx @tinacms/cli codegen',
    'npx @tinacms/cli@latest init && next dev',
    'npx @tinacms/cli',
    'pnpm --filter @tinacms/cli build',
  ])('gives no `dev` advice for `%s`', async (script) => {
    const heading = await onlyScript(script);

    expect(heading).toContain('is the v3 CLI');
    expect(heading).not.toContain('no `dev` or `build`');
  });

  const dependencies = async (list: Record<string, string>) =>
    listed({ 'package.json': JSON.stringify({ dependencies: list }) });

  it.each([
    ['tinacms', 'npm:^3.1.0'],
    ['@tinacms/cli', 'npm:2.x'],
    ['tinacms', 'npm:latest'],
  ])('lists `%s` with the value `%s` by its key', async (name, value) => {
    const out = await dependencies({ [name]: value });

    expect(placesOf(out)).toEqual([`package.json:1  dependency "${name}"`]);
    expect(out).not.toContain('alias');
  });

  it('leaves out the workspace `@tinacms/ui` of v4', async () => {
    const v4 = await dependencies({ '@tinacms/ui': 'workspace:*' });

    expect(placesOf(v4)).toEqual([]);
  });

  it('classes an npm alias by its target', async () => {
    const out = await dependencies({ cms: 'npm:tinacms@^3' });

    expect(out).toContain('cms: It is an alias of `tinacms`.');
    expect(placesOf(out)).toEqual(['package.json:1  dependency "cms"']);
  });

  it('lists no dependency for a name that the map only inherits', async () => {
    const out = await dependencies({ constructor: '^1' });

    expect(placesOf(out)).toEqual([]);
  });

  it('names each v4 schema helper and the packages with no replacement', async () => {
    const out = await listed({
      'site/a.ts': `import { defineSchema } from 'tinacms';
import '@tinacms/vercel-previews';
`,
    });

    expect(out).toContain('tinacms: Replace the call with its argument.');
    expect(out).toContain('@tinacms/vercel-previews: No v4 replacement yet.');
  });

  it.each([
    ['next build&&tinacms build', ['dev or build']],
    ['(tinacms dev)', ['dev or build']],
    ['tinacms&& next dev', ['dev or build']],
    ['tinacms codegen; next dev', []],
    ['x&&tinacms codegen&&y', []],
    ['TINA=1 tinacms codegen|cat', []],
    ['tinacms init;next dev', []],
    ['tinacms init backend', ['init backend']],
    ['tinacms search-index', ['search reindex']],
    [
      'tinacms search-index && tinacms build',
      ['search reindex', 'dev or build'],
    ],
  ])('reads the script `%s`', async (script, expected) => {
    const out = await listed({
      'package.json': JSON.stringify({ scripts: { a: script } }),
    });

    const [heading = ''] = Object.keys(siteSection(out));
    const said = {
      'dev or build': 'It has no `dev` or `build`.',
      'init backend': 'v4 has no `init backend`.',
      'search reindex': 'run `tinacms search reindex`',
    };
    for (const [key, text] of Object.entries(said)) {
      expect(heading.includes(text)).toBe(expected.includes(key));
    }
    expect(placesOf(out)).toHaveLength(expected.length ? 1 : 0);
  });

  // Windows and root ignore these permissions.
  const canDeny = process.platform !== 'win32' && process.getuid?.() !== 0;

  it.skipIf(!canDeny).each([
    ['with --dry-run', ['--dry-run']],
    ['in a real run', []],
  ])('names a file that it cannot read %s', async (_, args) => {
    await project({
      'tina/config.ts': V4_CONFIG,
      'site/a.vue': "import 'tinacms';\n",
      'closed/b.ts': '',
      'closed/package.json': '{}\n',
      'gone.ts': "import 'tinacms';\n",
    });
    await rm(path.join(root, 'gone.ts'));
    await chmod(path.join(root, 'site/a.vue'), 0o000);
    await chmod(path.join(root, 'closed'), 0o000);
    try {
      const { code, out, err } = await codemod(...args);

      expect({ code, err }).toEqual({ code: 0, err: '' });
      expect(siteSection(out)).toEqual({
        'unreadable file: The command cannot read it. Restore read access. Then run the same command again.':
          [
            'closed/b.ts:1  file',
            'closed/package.json:1  file',
            'site/a.vue:1  file',
          ],
      });
      expect(out).not.toContain('Found nothing to change or list.');
    } finally {
      await chmod(path.join(root, 'closed'), 0o755);
    }
  });

  it.skipIf(!canDeny)('stops on a config that it cannot read', async () => {
    await project({ 'tina/config.ts': V4_CONFIG });
    await chmod(path.join(root, 'tina/config.ts'), 0o000);

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain('config.ts');
  });
});

const titlesAndPlaces = (out: string) =>
  out
    .slice(out.indexOf('Left for you'), out.indexOf('This list is not'))
    .split('\n')
    .map((line) => (line.startsWith('  ') ? line : line.split(': ')[0]))
    .join('\n');

const KITCHEN_SINK = path.resolve(
  __dirname,
  '../../../../../../../examples/next/kitchen-sink'
);

// What v3's `tinacms init` writes for Next.js. The fixture adds lists, blocks
// and an embed.
const INIT_CONFIG = `import { defineConfig } from 'tinacms';
import { blocksField } from '@/components/blocks';

// Your hosting provider likely exposes this as an environment variable
const branch =
  process.env.GITHUB_BRANCH ||
  process.env.VERCEL_GIT_COMMIT_REF ||
  process.env.HEAD ||
  'main';

export default defineConfig({
  branch,
  // Get this from tina.io
  clientId: process.env.NEXT_PUBLIC_TINA_CLIENT_ID,
  // Get this from tina.io
  token: process.env.TINA_TOKEN,
  build: {
    outputFolder: 'admin',
    publicFolder: 'public',
  },
  // Uncomment to allow cross-origin requests from non-localhost origins
  // during local development (e.g. GitHub Codespaces, Gitpod, Docker).
  // Use 'private' to allow all private-network IPs (WSL2, Docker, etc.)
  // server: {
  //   allowedOrigins: ['https://your-codespace.github.dev'],
  // },
  media: {
    tina: {
      mediaRoot: '',
      publicFolder: 'public',
    },
  },
  // See docs on content modeling for more info on how to setup new content models: https://tina.io/docs/r/content-modelling-collections/
  schema: {
    collections: [
      {
        name: 'post',
        label: 'Posts',
        path: 'content/posts/',
        fields: [
          {
            type: 'string',
            name: 'title',
            label: 'Title',
            isTitle: true,
            required: true,
          },
          {
            type: 'rich-text',
            name: 'body',
            label: 'Body',
            isBody: true,
            templates: [
              {
                name: 'Quote',
                fields: [{ type: 'string', name: 'text' }],
              },
            ],
          },
          { type: 'string', name: 'tags', list: true },
          { type: 'string', name: 'topics', options: ['a', 'b'], list: true },
          {
            type: 'object',
            name: 'links',
            list: true,
            ui: { itemProps: (item) => ({ label: item?.title }) },
            fields: [{ type: 'string', name: 'title' }],
          },
          {
            type: 'object',
            name: 'people',
            list: true,
            ui: {
              itemProps: (item: { name: string }) => ({ label: item.name }),
            },
            fields: [{ type: 'string', name: 'name' }],
          },
          blocksField,
        ],
        ui: {
          allowedActions: { delete: false },
          // This is an DEMO router. You can remove this to fit your site
          router: ({ document }) => \`/demo/blog/\${document._sys.filename}\`,
        },
      },
    ],
  },
});
`;

const INIT_BLOCKS = `export const hero = {
  name: 'hero',
  label: 'Hero',
  fields: [{ type: 'string', name: 'headline' }],
};

export const blocksField = {
  type: 'object',
  name: 'blocks',
  list: true,
  ui: { visualSelector: true },
  templates: [hero],
};
`;

const INIT_PAGE = `import { useTina } from 'tinacms/dist/react';
import client from '../../../tina/__generated__/client';

export default function BlogPage(props) {
  const { data } = useTina(props);
  return <h1>{data.post.title}</h1>;
}

export const getStaticPaths = async () => client.queries.postConnection();
`;

const INIT_PACKAGE_JSON = `{
  "name": "site",
  "scripts": {
    "dev": "tinacms dev -c \\"next dev\\"",
    "build": "tinacms build && next build"
  },
  "dependencies": { "next": "15.0.0", "tinacms": "^3.0.0" }
}
`;

const INIT_PROJECT = {
  'package.json': INIT_PACKAGE_JSON,
  'tsconfig.json': `{ "compilerOptions": { "paths": { "@/*": ["./*"] } } }\n`,
  '.gitignore': 'node_modules\n',
  'tina/config.ts': INIT_CONFIG,
  'components/blocks.tsx': INIT_BLOCKS,
  'pages/demo/blog/[filename].tsx': INIT_PAGE,
  'content/posts/hello-world.md': '---\ntitle: Hello, World!\n---\n',
};

const applyManualMigrationSteps = async () => {
  const edit = async (file: string, changes: [string, string][]) => {
    let text = await read(file);
    for (const [from, to] of changes) {
      expect(text).toContain(from);
      text = text.replace(from, to);
    }
    await writeFile(path.join(root, file), text);
  };
  const config = await read('tina/config.ts');
  const media = config.slice(
    config.indexOf('  media: {'),
    config.indexOf('  // See docs on content')
  );
  const branch = config.slice(
    config.indexOf('// Your hosting'),
    config.indexOf('export default')
  );
  await edit('tina/config.ts', [
    [branch, "const clientId = '';\nconst isLocal = !clientId;\n\n"],
    ['  branch,\n', ''],
    [
      '  // Get this from tina.io\n  clientId: process.env.NEXT_PUBLIC_TINA_CLIENT_ID,\n',
      '',
    ],
    ['  // Get this from tina.io\n  token: process.env.TINA_TOKEN,\n', ''],
    [media, ''],
    [
      'localContentPlugin(), localMediaPlugin()',
      "...(isLocal\n      ? [localContentPlugin(), localMediaPlugin({ mediaRoot: 'uploads' })]\n      : [tinaCloud({ clientId })])",
    ],
    ['import { ', 'import { tinaCloud, '],
    ["'@/components/blocks'", "'../components/blocks'"],
    [
      "path: 'content/posts/',",
      "path: 'content/posts',\n        format: 'md',\n        allowedActions: { canDelete: false },",
    ],
    ['            isTitle: true,\n', ''],
    [
      "name: 'Quote',",
      "name: 'Quote',\n                key: 'Quote',\n                label: 'Quote',",
    ],
    [
      "{ type: 'string', name: 'topics', options: ['a', 'b'], list: true }",
      "{ type: 'array', name: 'topics', of: { type: 'select', name: 'topics', options: [{ value: 'a' }, { value: 'b' }] } }",
    ],
    [
      'ui: {\n              itemProps: (item: { name: string }) => ({ label: item.name }),\n            },',
      'itemLabel: (item) => String(item.name),',
    ],
    [
      'ui: { itemProps: (item) => ({ label: item?.title }) },',
      'itemLabel: (item) => String(item?.title),',
    ],
  ]);
  // `ui` holds only `allowedActions` and `router`. v4 has no `ui` here.
  const after = await read('tina/config.ts');
  const ui = after.slice(
    after.indexOf('        ui: {'),
    after.indexOf('      },\n    ],')
  );
  await edit('tina/config.ts', [[ui, '']]);
  await edit('components/blocks.tsx', [
    [
      'export const hero = {',
      "import type { ArrayTemplateSchema, FieldDefinition } from '@tinacms/tinacms';\n\nexport const hero: ArrayTemplateSchema = {",
    ],
    [
      'export const blocksField = {',
      'export const blocksField: FieldDefinition = {',
    ],
    ['ui: { visualSelector: true },', "picker: 'grid',"],
  ]);
  await edit('package.json', [
    ['"tinacms dev -c \\"next dev\\""', '"next dev"'],
    ['"tinacms build && next build"', '"next build"'],
    [', "tinacms": "^3.0.0"', ''],
  ]);
  await rm(path.join(root, 'pages'), { recursive: true });
};

const fieldTypes = (text: string): [string, string][] => {
  const found: [string, string][] = [];
  const source = ts.createSourceFile(
    'a.tsx',
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const literal = (key: string) => {
        const property = node.properties.find((p) => p.name?.getText() === key);
        return property &&
          ts.isPropertyAssignment(property) &&
          ts.isStringLiteralLike(property.initializer)
          ? property.initializer.text
          : undefined;
      };
      const name = literal('name');
      const type = literal('type');
      if (name && type) found.push([name, type]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

describe('runCli codemod and fields', () => {
  const withFields = (fields: string, above = '') => ({
    'tina/config.ts': configWith(
      above,
      `{ collections: [{ name: 'a', path: 'a', format: 'md', fields: ${fields} }] }`
    ),
  });
  const run = async (files: Record<string, string>, ...args: string[]) => {
    await project(files);
    const result = await codemod(...args);
    expect(result.err).toBe('');
    return result;
  };
  const config = () => read('tina/config.ts');
  const squash = (text: string) =>
    text.replaceAll(/\s+/g, ' ').replaceAll(/,? ?([}\]])/g, '$1');
  const write = (name: string, text: string) =>
    writeFile(path.join(root, name), text);
  const rerun = async () => {
    await commitAll();
    const result = await codemod();
    expect(result.err).toBe('');
    return result;
  };
  const count = (text: string, part: string) => text.split(part).length - 1;

  // The `tsc` errors of the files of the project, with v4's own types.
  const typeErrors = (...files: string[]) => {
    const packageRoot = path.resolve(__dirname, '../../..');
    const parsed = ts.getParsedCommandLineOfConfigFile(
      path.join(packageRoot, 'tsconfig.json'),
      {},
      { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} }
    )!;
    const program = ts.createProgram(
      files.map((file) => path.join(root, file)),
      {
        ...parsed.options,
        noEmit: true,
        strict: true,
        skipLibCheck: true,
        rootDir: undefined,
        types: [],
        paths: {
          ...parsed.options.paths,
          '@tinacms/tinacms': [path.join(packageRoot, 'src/index.ts')],
        },
      }
    );
    return files.flatMap((file) => {
      const source = program.getSourceFile(path.join(root, file));
      return [
        ...program.getSyntacticDiagnostics(source),
        ...program.getSemanticDiagnostics(source),
      ].map((found) => ts.flattenDiagnosticMessageText(found.messageText, ' '));
    });
  };

  const EVERY_TYPE = `import { defineConfig, type Collection, type TinaField } from 'tinacms';

const title: TinaField = {
  // The page title.
  type: 'string' as const,
  name: 'title',
  required: true as const,
};

const kinds: Extract<TinaField, { type: 'object' }> = { type: 'object', name: 'kinds', fields: [] };

const fields: TinaField<false>[] = [
  title,
  kinds,
  { type: 'string', name: 'excerpt', required: false, list: false, ui: { component: 'textarea', description: 'Short' } },
  { type: 'string' as const, name: 'mood', options: ['happy', { value: 'sad', label: 'Sad' }], ui: { component: 'select' } },
  { type: 'number', name: 'views', ui: { component: 'number', label: 'Views' } },
  { type: 'boolean', name: 'draft', ui: { component: 'toggle' } },
  { type: 'datetime', name: 'date', ui: { component: 'date' } },
  { type: 'image', name: 'logo', ui: { component: 'image' } },
  { type: 'reference', name: 'author', collections: ['author'], ui: { component: 'reference' } },
  { type: 'string', name: 'secret', ui: { component: 'hidden' } },
  { type: 'string', name: 'none', ui: { component: null } },
  { type: 'string', name: 'plain', ui: { component: 'text' } },
  {
    type: 'rich-text',
    name: 'body',
    isBody: true,
    ui: { component: 'rich-text' },
    templates: [{ name: 'Quote', label: 'Quote', key: 'quote', fields: [{ type: 'string', name: 'said', required: true }] }],
  },
  {
    type: 'object',
    name: 'seo',
    ui: { component: 'group' },
    fields: [{ type: 'object', name: 'og', fields: [{ type: 'string', name: 'card', required: true }] }],
  },
];

const Post: Collection = { name: 'post', path: 'posts', format: 'md', fields };
export default defineConfig({ schema: { collections: [Post] } });
`;

  it('changes only the v3 settings of each field type, and the result type-checks', async () => {
    await run({ 'tina/config.ts': EVERY_TYPE });

    const written = await config();
    for (const part of [
      "const title: FieldDefinition = {\n  // The page title.\n  type: 'string' as const,\n  name: 'title',\n  validators: [required()],\n};",
      "const kinds: Extract<FieldDefinition, { type: 'object' }> = ",
      'const fields: FieldDefinition[] = [',
      "{ type: 'string', name: 'excerpt', multiline: true, description: 'Short' }",
      "{ type: 'select' as const, name: 'mood', options: [{ value: 'happy' }, { value: 'sad', label: 'Sad' }] }",
      "{ type: 'number', name: 'views', label: 'Views' }",
      "{ type: 'string', name: 'secret', hidden: true }",
      "{ type: 'string', name: 'plain' }",
    ]) {
      expect(squash(written)).toContain(squash(part));
    }
    expect(written).not.toMatch(/TinaField|component|\bt\b\.|\{ t \}/);
    expect(typeErrors('tina/config.ts')).toEqual([]);
  }, 120_000);

  it('leaves a field that is valid in both versions as it is', async () => {
    const source = configWith(
      '',
      `{ collections: [{ name: 'a', path: 'a', format: 'md', fields: [
    { type: 'string', name: 's', label: 'S', description: 'd' },
    { type: 'select', name: 'o', options: [{ value: 'a' }] },
    { type: 'number', name: 'n' },
    { type: 'boolean', name: 'b' },
    { type: 'datetime', name: 'd' },
    { type: 'reference', name: 'r', collections: ['a'] },
    { type: 'rich-text', name: 't', isBody: true },
    { type: 'object', name: 'x', fields: [{ type: 'string', name: 'y' }] },
  ] }] }`
    ).replace("'tinacms'", "'@tinacms/tinacms'");

    const { out } = await run({ 'tina/config.ts': source });

    expect(await config()).toContain(
      source.slice(source.indexOf('{ collections'), source.indexOf(' ] }] }'))
    );
    expect(out).not.toMatch(/field "|Other code can read this/);
  });

  it('converts a plain field inside a `t.*` call', async () => {
    await run(
      withFields(
        "[t.array({ name: 'b', templates: [{ name: 'x', fields: [{ type: 'string', name: 'h', list: false, required: true }] }] })]",
        "import { t } from '@tinacms/tinacms';"
      )
    );

    expect(squash(await config())).toContain(
      "{ type: 'string', name: 'h', validators: [required()]}"
    );
  });

  it('writes no file and no import for fields that are valid in both', async () => {
    const fields = `export const fields = [
  { type: 'string', name: 's' },
  { type: 'object', name: 'o', fields: [{ type: 'image', name: 'i' }] },
];
`;
    await run({
      'tina/config.ts': configWith(
        "import { fields } from './fields';",
        "{ collections: [{ name: 'a', path: 'a', format: 'md', fields }] }"
      ),
      'tina/fields.ts': fields,
    });

    expect(await read('tina/fields.ts')).toBe(fields);
  });

  it.each([
    [
      'a spread',
      '{ ...base, type: "string", name: "f", required: true }',
      'spread or computed key: This command does not read a spread.',
    ],
    [
      'a computed key',
      '{ [key]: 1, type: "string", name: "f" }',
      'spread or computed key:',
    ],
    [
      'a name twice',
      '{ type: "string", name: "f", list: false, list: true }',
      'a name twice: Keep one.',
    ],
    [
      'a name twice in `ui`',
      '{ type: "string", name: "f", ui: { label: "a", label: "b" } }',
      'a name twice: Keep one.',
    ],
    ['no `type`', '{ name: "f" }', 'field: Write `type` and `list` as plain'],
    ['a `type` that is a name', '{ type: kind, name: "f" }', 'field: Write'],
    [
      'a `list` that is a name',
      '{ type: "string", name: "f", list: flag }',
      'field: Write',
    ],
    [
      'a cast on a `type` with options',
      '{ type: "string" as any, name: "f", options: ["a"] }',
      'field: Write',
    ],
    [
      '`list: true`',
      '{ type: "string", name: "f", list: true, required: true, ui: { component: "tags" } }',
      'list: v4 has no `list` setting.',
    ],
    ['`password`', '{ type: "password", name: "f" }', 'password: Register'],
    [
      '`displayOnly`',
      '{ type: "displayOnly", name: "f" }',
      'displayOnly: Register',
    ],
    [
      'templates and no `list`',
      '{ type: "object", name: "f", templates: [{ name: "x", fields: [{ type: "string", name: "y", required: true }] }] }',
      'templates: v4 has blocks only in a list.',
    ],
    [
      'templates and `list: false`',
      '{ type: "object", name: "f", list: false, templates: [] }',
      'templates: v4 has blocks only in a list.',
    ],
    ['empty options', '{ type: "string", name: "f", options: [] }', 'options:'],
    ...[
      ['an empty string option', '["", "a"]'],
      [
        'an option with an empty value',
        '[{ value: "", label: "Inherit" }, "a"]',
      ],
      ['only an empty option behind a cast', '["" as const] as string[]'],
      [
        'an empty option beside one with an icon',
        '[{ value: "a", icon: base }, ``]',
      ],
    ].map(([name, options]): [string, string, string] => [
      name!,
      `{ type: "string", name: "f", options: ${options} }`,
      'empty option value: v4 reads an empty value as no value. An optional select has its own "None". If this option means "no choice", delete it. If not, give it another value. Then change that value in your documents. Check your site code. Then run again.',
    ]),
    [
      'options in a const',
      '{ type: "string", name: "f", options: base }',
      'options:',
    ],
    [
      'options from a call',
      '{ type: "string", name: "f", options: make() }',
      'options:',
    ],
    [
      'a cast on the options',
      '{ type: "string", name: "f", options: ["a"] as string[] }',
      'options:',
    ],
    [
      'a cast on an option',
      '{ type: "string", name: "f", options: ["a" as const] }',
      'options:',
    ],
    [
      'a spread option',
      '{ type: "string", name: "f", options: [...base] }',
      'options:',
    ],
    [
      'an option with an icon',
      '{ type: "string", name: "f", options: [{ value: "a", icon: base }] }',
      'options:',
    ],
    [
      'an option without a `value`',
      '{ type: "string", name: "f", options: [{ label: "a" }] }',
      'options:',
    ],
    [
      'a `ui` in a const',
      '{ type: "string", name: "f", ui: base }',
      'ui: Write it as a plain object.',
    ],
    [
      'a spread in `ui`',
      '{ type: "string", name: "f", ui: { ...base, component: "textarea" } }',
      'ui: Write the settings out.',
    ],
    [
      '`required: true` inside `as const`',
      '{ type: "string", name: "f", required: true } as const',
      'read-only: v4 takes no read-only array.',
    ],
    [
      'options inside `<const>`',
      '<const>{ type: "string", name: "f", options: ["a"] }',
      'read-only: v4 takes no read-only array.',
    ],
  ])(
    'leaves a field with %s whole, and lists it once',
    async (_, field, item) => {
      const above = [
        "import { type TinaField } from 'tinacms';",
        "const base: any = {};\nconst key = 'k';\nconst kind = 'string';\nconst flag = true;\nconst make = () => [];",
        `const left: TinaField = ${field};`,
      ].join('\n');

      const { out } = await run(withFields('[left]', above));

      expect(await config()).toContain(`const left: TinaField = ${field};`);
      expect(out).toContain(item);
      expect(count(out, 'field "f"') || count(out, '  field\n')).toBe(1);
      expect(out).not.toContain('Other code can read this');
    }
  );

  it('writes no name twice, and keeps `required: true` beside `validators`', async () => {
    const { out } = await run(
      withFields(`[
    { type: 'string', name: 'a', label: 'A', description: 'd', multiline: false, required: true, validators: [], ui: { component: 'textarea', label: 'B', description: 'e' } },
    { type: 'string', name: 'b', hidden: false, required: false, validators: [], ui: { component: 'hidden' } },
    { type: 'string', name: 'c', required: isRequired, ui: { label: true, hidden: true } },
  ]`)
    );

    const written = await config();
    expect(written).toContain(
      "{ type: 'string', name: 'a', label: 'A', description: 'd', multiline: false, required: true, validators: [], ui: { component: 'textarea', label: 'B', description: 'e' } }"
    );
    expect(written).toContain(
      "{ type: 'string', name: 'b', hidden: false, validators: [], ui: { component: 'hidden' } }"
    );
    expect(written).toContain(
      "{ type: 'string', name: 'c', required: isRequired, ui: { label: true, hidden: true } }"
    );
    for (const part of [
      'ui.component: v4 reads the one at the top level.',
      'ui.label: v3 shows this text, not the one at the top level.',
      'ui.description: v3 shows this text',
      'required: Check that `validators` has `required()`.',
      'required: Use the `required()` validator in `validators`',
      'ui.label: v4 takes a string here.',
      'ui.hidden: Write it as `hidden` at the top level.',
    ]) {
      expect(out).toContain(part);
    }
  });

  const IN_OF =
    'in an `of`: An `of` names this object, or an object that holds it.';

  it.each([
    ['`required`', 'required: true'],
    ['`list`', 'list: false'],
    ['`ui`', "ui: { component: 'hidden', description: 'd', hidden: true }"],
    ['string `options`', "options: ['a']"],
    ['a v3 setting', 'isTitle: true'],
    ['`isBody` on a string', 'isBody: true'],
    ['a `description`', "description: 'd'"],
    ['a `label` of `false`', 'label: false'],
    ['a spread', '...base'],
  ])('lists an `of` with %s once, and changes nothing', async (_, setting) => {
    const of = `{ type: 'string', name: 'i', ${setting} }`;

    const first = await run(
      withFields(
        `[{ type: 'array', name: 'l', of: ${of} }]`,
        'const base = {};'
      )
    );
    const second = await rerun();

    expect(await config()).toContain(of);
    for (const { out } of [first, second]) {
      expect(count(out, IN_OF)).toBe(1);
      expect(count(out, 'field "i"')).toBe(1);
      expect(out).not.toContain('Other code can read this');
    }
  });

  it('has no item for an `of` with only names that v4 takes there', async () => {
    const of =
      "{ type: 'string', name: 'i', label: 'I', multiline: true, validators: [] }";

    const { out } = await run(
      withFields(
        `list`,
        `import type { TinaField } from 'tinacms';\nconst list: TinaField[] = [{ type: 'array', name: 'l', of: ${of} }];`
      )
    );

    expect(await config()).toContain(of);
    expect(out).not.toMatch(/field "i"/);
  });

  it.each([
    ['an object', "{ type: 'object', name: 'i', fields: [] }"],
    ['an array', "{ type: 'array', name: 'i' }"],
    ['`hidden`', "{ type: 'string', name: 'i', hidden: true }"],
    ['`templates`', "{ type: 'rich-text', name: 'i', templates: [] }"],
    [
      'a name of another type',
      "{ type: 'number', name: 'i', multiline: true }",
    ],
    ['the type `password`', "{ type: 'password', name: 'i' }"],
  ])('lists an `of` with %s once, and changes nothing', async (_, of) => {
    const { out } = await run(
      withFields(`[{ type: 'array', name: 'l', of: ${of} }]`)
    );

    expect(await config()).toContain(of);
    expect(count(out, IN_OF)).toBe(1);
    expect(count(out, 'field "i"')).toBe(1);
    expect(out).toContain('only settings that v4 takes there.');
  });

  it.each([
    ['a custom type', "{ type: 'color', name: 'i', ui: 1 }"],
    ['a `t.*` call', "t.string({ name: 'i' })"],
  ])('has no item for an `of` with %s', async (_, of) => {
    const { out } = await run(
      withFields(
        `[{ type: 'array', name: 'l', of: ${of} }]`,
        "import { t } from '@tinacms/tinacms';"
      )
    );

    expect(await config()).toContain(of);
    expect(out).not.toContain(IN_OF);
  });

  const ITEM = "const item = { type: 'string', name: 'i', required: true };";

  it.each([
    [
      'the array `type` is a constant',
      "[item, { type: kind, name: 'l', of: item }]",
      "const kind = 'array' as const;",
    ],
    [
      'the `of` spreads it',
      "[item, { type: 'array', name: 'l', of: { ...item } }]",
      '',
    ],
    [
      'the `of` picks it with a condition',
      "[item, { type: 'array', name: 'l', of: flag ? item : other }]",
      'const flag = true;\nconst other = item;',
    ],
    [
      'the `of` takes it from an object',
      "[item, { type: 'array', name: 'l', of: all.item }]",
      'const all = { item };',
    ],
    [
      'the `of` is a call',
      "[item, { type: 'array', name: 'l', of: make() }]",
      'function make() {\n  return item;\n}',
    ],
  ])('keeps a `const` whole when %s', async (_, fields, extra) => {
    await run(withFields(fields, `${ITEM}\n${extra}`));

    expect(await config()).toContain(ITEM);
  });

  it('keeps what an `of` names in a collection with a spread', async () => {
    await run({
      'tina/config.ts': configWith(
        "import { item } from './item';\nconst base = {};",
        "{ collections: [{ name: 'a', path: 'a', format: 'md', fields: [item] }, { ...base, fields: [{ type: 'array', name: 'l', of: item }] }] }"
      ),
      'tina/item.ts': `export ${ITEM}\n`,
    });

    expect(await read('tina/item.ts')).toContain(ITEM);
  });

  it('takes `item` and not the whole module for `all.item`', async () => {
    await run({
      'tina/config.ts': configWith(
        "import * as all from './item';",
        "{ collections: [{ name: 'a', path: 'a', format: 'md', fields: [all.item, all.other, { type: 'array', name: 'l', of: all.item }] }] }"
      ),
      'tina/item.ts': `export ${ITEM}\nexport const other = { type: 'string', name: 'o', required: true };\n`,
    });

    const written = await read('tina/item.ts');
    expect(written).toContain(ITEM);
    expect(written).toContain("name: 'o', validators: [required()]");
  });

  it('keeps the fields of an object that is an `of` and a list field', async () => {
    const above =
      "const item = { type: 'object', name: 'o', list: false, fields: [{ type: 'string', name: 'y', required: false }] };";

    const { out } = await run(
      withFields("[{ type: 'array', name: 'l', of: item }, item]", above)
    );

    expect(await config()).toContain(above);
    expect(count(out, IN_OF)).toBe(1);
    expect(out).not.toContain('field "y"');
  });

  const COPY =
    'A list of fields can use the same single value. Then first write a copy in its own `const`. Use the copy as the `of`. Change only the copy.';
  const COPY_TYPE =
    'Give a `const` that is an `of` no type. End it with `satisfies FieldDefinition`. Do not write `FieldDefinition` as its type';
  const MOVE =
    'An array of objects has `fields`. An array of blocks has `templates`. Neither has an `of`. `_docs/array-field.md` has both forms. `_docs/codemod.md` has the tables of v3 settings.';

  // Also reads each array as the editor does.
  const compiled = async () => {
    const { configs } = await evaluate('tina/config.ts', { required, t });
    const { schema } = configs[0] as { schema: TinaSchema };
    compileSchema(
      defineConfig({
        plugins: [localContentPlugin(), localMediaPlugin()],
        schema,
      })
    );
    for (const node of schema.collections[0]!.fields ?? []) {
      if (node.type === 'array') asArrayFieldSchema(node);
    }
  };

  it('converts after a person moves an object in an `of` to its array', async () => {
    const item =
      "{ type: 'object', name: 'o', required: true, ui: { itemProps: (v: any) => ({ label: v.y }), defaultItem: { y: 'a' } }, fields: [{ type: 'string', name: 'y', required: true }] }";
    const first = await run(
      withFields(`[{ type: 'array', name: 'l', of: ${item} }]`)
    );
    expect(first.out).toContain(MOVE);

    const followed = (await config())
      .replace(
        `of: ${item}`,
        "validators: [required()], itemLabel: (v) => String(v.y), defaultItem: { y: 'a' }, fields: [{ type: 'string', name: 'y', required: true }]"
      )
      .replace('import { ', 'import { required, ');
    await write('tina/config.ts', followed);
    const next = await rerun();

    expect(await config()).toContain(
      "fields: [{ type: 'string', name: 'y', validators: [required()] }]"
    );
    expect(next.out).not.toContain(IN_OF);
    expect(typeErrors('tina/config.ts')).toEqual([]);
    await expect(compiled()).resolves.toBeUndefined();
  }, 120_000);

  it.each([
    ['[item, list]', "{ type: 'array', name: 'l', of: item }", true],
    ['[list, item]', "{ type: 'array', name: 'l', of: item }", false],
    ['[item, list]', "t.array({ name: 'l', of: item })", true],
    ['[list, item]', "t.array({ name: 'l', of: item })", false],
  ])(
    'keeps a `const` that is also an `of` whole until a person copies it: %s, %s',
    async (order, list, itemFirst) => {
      const item =
        "const item: TinaField = { type: 'string', name: 'i', required: true, ui: { component: 'hidden', description: 'd' } };";
      const fields = itemFirst ? `[item, ${list}]` : `[${list}, item]`;
      const above = `import type { TinaField } from 'tinacms';\nimport { t } from '@tinacms/tinacms';\n${item}`;

      const first = await run(withFields(fields, above));

      expect(await config()).toContain(item);
      expect(count(first.out, IN_OF)).toBe(1);

      expect(first.out).toContain(COPY);
      expect(first.out).toContain(COPY_TYPE);
      const followed = (await config())
        .replace(
          'export default',
          "const copy = { type: 'string', name: 'i', validators: [required()] } satisfies FieldDefinition;\nexport default"
        )
        .replace('of: item', "of: copy, description: 'd', hidden: true")
        .replace('import { t }', 'import { required, t }')
        .replace(
          'import type { TinaField }',
          "import type { FieldDefinition } from '@tinacms/tinacms';\nimport type { TinaField }"
        );
      await write('tina/config.ts', followed);
      const next = await rerun();

      expect(await config()).toContain(
        "const item: FieldDefinition = { type: 'string', name: 'i', validators: [required()], hidden: true, description: 'd' };"
      );
      expect(next.out).not.toContain(IN_OF);
      expect(typeErrors('tina/config.ts')).toEqual([]);
      await expect(compiled()).resolves.toBeUndefined();
    },
    120_000
  );

  it('gives one `isBody` text on each run, and its advice type-checks', async () => {
    const text =
      "isBody: Keep it. v4 reads it. Only the type for rich-text has it. Use `type: 'rich-text'`, or a cast to `FieldDefinition`.";

    const first = await run(
      withFields(
        "[{ type: 'string', name: 'b', isBody: true, options: ['a'] }]"
      )
    );
    const second = await rerun();

    expect(first.out).toContain(text);
    expect(second.out).toContain(text);
    await write(
      'tina/check.ts',
      "import type { FieldDefinition } from '@tinacms/tinacms';\nexport const b = { type: 'select', name: 'b', isBody: true, options: [{ value: 'a' }] } as FieldDefinition;\n"
    );
    expect(typeErrors('tina/check.ts')).toEqual([]);
  }, 120_000);

  it('lists each v3 setting that stays, and no name that v3 lacks', async () => {
    const left = `isTitle: true, searchable: false, uid: true, indexed: true, nameOverride: 'n', uploadDir: dir, accept: 'pdf', parser: p, templateKey: 'k', width: 'half', collections: [], label: false`;
    const v4 = `validators: [], multiline: true, hidden: true, defaultValue: 'x', placeholder: 'p', madeUp: 1, constructor: 2, toString: 3`;
    const { out } = await run(
      withFields(`[
    { type: 'string', name: 's', ${left}, ${v4} },
    { type: 'rich-text', name: 'r', toolbarOverride: ['bold'] },
    { type: 'string', name: 'u', isBody: true, ui: { validate: check, parse: p, format: p, dateFormat: 'x', colors: [], min: 1, itemProps: p, component: 'color', constructor: 1 } },
  ]`)
    );

    expect(await config()).toContain(
      `{ type: 'string', name: 's', ${left}, ${v4} }`
    );
    for (const part of [
      'isTitle: Delete it. v4 titles a document',
      'searchable: Use `defineSearchPlugin`',
      'uid: Not in v4 yet.',
      'indexed: Delete it.',
      'nameOverride: Not in v4 yet.',
      'uploadDir: Not in v4 yet.',
      'accept: Not in v4 yet.',
      'parser: Not in v4 yet.',
      "templateKey: v4 always stores the block's name under `_template`. Existing blocks need that key.",
      'width: v4 does not take this here.',
      'collections: v4 does not take this here.',
      'label: v4 takes a string here.',
      'toolbarOverride: Use `overrides: { toolbar: [ … ] }`.',
      'isBody: Keep it. v4 reads it. Only the type for rich-text has it.',
      'ui.validate: Use `required`',
      'ui.parse: On a field plugin, `parse` turns the stored value into the form value. `serialize` turns',
      'ui.format: On a field plugin, `parse`',
      'ui.dateFormat: Not in v4 yet.',
      'ui.colors: Not in v4 yet.',
      'ui.min: Delete it.',
      'ui.itemProps: Delete it.',
      'ui.component: Register a field plugin',
      'ui.constructor: v4 does not take this here.',
    ]) {
      expect(out).toContain(part);
    }
    expect(out).not.toMatch(
      /^(validators|multiline|hidden|defaultValue|placeholder|madeUp|constructor|toString):/m
    );
    expect(out).not.toContain('native code');
  });

  it('names the two hooks of a field plugin, and no `format`', async () => {
    const contract = path.resolve(__dirname, '../../core/field/contract');
    const hooks = (names: string) =>
      `import type { FieldDescriptor } from ${JSON.stringify(contract)};\nexport const hooks: Pick<FieldDescriptor, 'parse' | 'serialize'> = { ${names} };\n`;
    await project({
      'tina/right.ts': hooks('parse: (stored) => stored, serialize: (v) => v'),
      'tina/wrong.ts': hooks('format: (v: unknown) => v'),
    });

    expect(typeErrors('tina/right.ts')).toEqual([]);
    expect(typeErrors('tina/wrong.ts').join()).toContain("'format'");
  }, 120_000);

  it('lists the v3 names that only its GraphQL build writes, on every run', async () => {
    const fields = `[
    { type: 'rich-text', name: 'r', filterable: false, itemRequired: true },
    { type: 'reference', name: 'f', collections: ['a'], sortable: false, partialUpdates: true },
    { type: 'string', name: 's', isSelect: true },
  ]`;

    const first = await run(withFields(fields));
    const second = await rerun();

    for (const { out } of [first, second]) {
      for (const name of [
        'filterable',
        'itemRequired',
        'sortable',
        'partialUpdates',
        'isSelect',
      ]) {
        expect(out).toContain(`${name}: v4 does not take this here.`);
      }
    }
  });

  const MOOD = "{ type: 'string', name: 'mood', options: ['a'] }";
  const SELECT = "{ type: 'select', name: 'mood', options: [{ value: 'a' }] }";

  const UNKNOWN = 'unknown type: v4 needs other settings here.';

  const inConfig = (schema: string, above: string) => ({
    'tina/config.ts': configWith(
      above.replaceAll('MOOD', MOOD),
      schema.replaceAll('MOOD', MOOD)
    ),
  });
  const inCollection = (fields: string, above = '') =>
    inConfig(
      `{ collections: [{ name: 'a', path: 'a', format: 'md', fields: ${fields} }] }`,
      above
    );
  const V3 = "import type { TinaField, Template, Collection } from 'tinacms';";

  it.each([
    ['`TinaField`', inCollection('[f]', `${V3}\nconst f: TinaField = MOOD;`)],
    [
      '`TinaField[]`',
      inCollection('l', `${V3}\nconst l: TinaField[] = [MOOD];`),
    ],
    [
      'another local name',
      inCollection(
        '[f]',
        "import type { TinaField as Field } from 'tinacms';\nconst f: Field<false> = MOOD;"
      ),
    ],
    [
      '`Collection`',
      inConfig(
        '{ collections: [post] }',
        `${V3}\nconst post: Collection = { name: 'a', path: 'a', format: 'md', fields: [MOOD] };`
      ),
    ],
    [
      'v4 types',
      inConfig(
        '{ collections: [post] }',
        "import type { CollectionSchema, TemplateSchema, FieldDefinition as F } from '@tinacms/tinacms';\nconst f: F = MOOD;\nconst hero = { name: 'hero', label: 'H', fields: [f] } satisfies TemplateSchema;\nconst post: CollectionSchema = { name: 'a', path: 'a', format: 'md', templates: [hero] };"
      ),
    ],
    [
      '`as FieldDefinition`',
      inCollection(
        '[MOOD as FieldDefinition]',
        "import type { FieldDefinition } from '@tinacms/tinacms';"
      ),
    ],
  ])('converts a string with options under %s', async (_, files) => {
    const { out } = await run(files);

    expect(await config()).toContain(SELECT);
    expect(out).not.toContain(UNKNOWN);
  });

  it('lists a string that became a `select`, once for the converting run', async () => {
    const first = await run(withFields(`[${MOOD}]`));
    const second = await rerun();

    expect(first.out).toContain(
      'now a `select`: v4 saves only a value that is in `options`.'
    );
    expect(first.out).toContain('field "mood"');
    expect(second.out).not.toContain('now a `select`');
  });

  it.each(['label', 'description'])(
    'leaves a getter `ui.%s` under `ui` and lists it',
    async (key) => {
      const getter = `get ${key}() { return this.component; }`;
      const { out } = await run(
        withFields(`[{ type: 'string', name: 's', ui: { ${getter} } }]`)
      );

      expect(await config()).toContain(`ui: { ${getter} }`);
      expect(out).toContain(
        `ui.${key}: A method or a getter can read \`this\``
      );
    }
  );

  const NARROW = "Extract<TinaField, { type: 'string' }>";

  it.each([
    ['on the field', inCollection('[f]', `${V3}\nconst f: ${NARROW} = MOOD;`)],
    [
      'on an alias',
      inCollection('[g]', `${V3}\nconst f = MOOD;\nconst g: ${NARROW} = f;`),
    ],
    ['on its list', inCollection('l', `${V3}\nconst l: ${NARROW}[] = [MOOD];`)],
    [
      'on a list that is spread',
      inCollection('[...l]', `${V3}\nconst l: ${NARROW}[] = [MOOD];`),
    ],
    ['`any`', inCollection('[MOOD as any]')],
    [
      '`Array<TinaField>`',
      inCollection('l', `${V3}\nconst l: Array<TinaField> = [MOOD];`),
    ],
    [
      'a type of the project',
      inCollection(
        '[f]',
        `${V3}\ntype FieldDefinition = ${NARROW};\nconst f: FieldDefinition = MOOD;`
      ),
    ],
    [
      'on a parent object',
      inCollection(
        '[o]',
        "const o: any = { type: 'object', name: 'o', fields: [MOOD] };"
      ),
    ],
    [
      'on a template',
      inConfig(
        "{ collections: [{ name: 'a', path: 'a', format: 'md', templates: [hero] }] }",
        "const hero: any = { name: 'hero', label: 'H', fields: [MOOD] };"
      ),
    ],
    [
      'on a list of templates',
      inConfig(
        "{ collections: [{ name: 'a', path: 'a', format: 'md', templates: all }] }",
        "const all: any[] = [{ name: 'hero', label: 'H', fields: [MOOD] }];"
      ),
    ],
    [
      'on a collection',
      inConfig(
        '{ collections: [post] }',
        "const post: any = { name: 'a', path: 'a', format: 'md', fields: [MOOD] };"
      ),
    ],
    [
      'the v3 `Template` type',
      inConfig(
        "{ collections: [{ name: 'a', path: 'a', format: 'md', templates: [hero] }] }",
        `${V3}\nconst hero: Template = { name: 'hero', label: 'H', fields: [MOOD] };`
      ),
    ],
    [
      '`as unknown as Template`',
      inConfig(
        "{ collections: [{ name: 'a', path: 'a', format: 'md', templates: [hero as unknown as Template] }] }",
        `${V3}\nconst hero = { name: 'hero', label: 'H', fields: [MOOD] };`
      ),
    ],
    [
      'on the second of two places',
      inCollection('[f, g]', `${V3}\nconst f = MOOD;\nconst g: any = f;`),
    ],
    [
      'on the first of two places',
      inCollection('[g, f]', `${V3}\nconst f = MOOD;\nconst g: any = f;`),
    ],
    [
      'on the schema',
      inConfig(
        'schema',
        "type SiteSchema = any;\nconst schema: SiteSchema = { collections: [{ name: 'a', path: 'a', format: 'md', fields: [MOOD] }] };"
      ),
    ],
    [
      'on the schema behind `defineSchema`',
      inConfig(
        'defineSchema(schema)',
        "import { defineSchema } from 'tinacms';\nconst schema: any = { collections: [{ name: 'a', path: 'a', format: 'md', fields: [MOOD] }] };"
      ),
    ],
    [
      'on the `defineSchema` call',
      inConfig(
        "defineSchema({ collections: [{ name: 'a', path: 'a', format: 'md', fields: [MOOD] }] }) as any",
        "import { defineSchema } from 'tinacms';"
      ),
    ],
    [
      'on the config object',
      {
        'tina/config.ts': `import { defineConfig } from 'tinacms';\nconst config: any = { schema: { collections: [{ name: 'a', path: 'a', format: 'md', fields: [${MOOD}] }] } };\nexport default defineConfig(config);\n`,
      },
    ],
    [
      'on the default export',
      {
        'tina/config.ts': `import { defineConfig } from 'tinacms';\nexport default defineConfig({ schema: { collections: [{ name: 'a', path: 'a', format: 'md', fields: [${MOOD}] }] } }) as any;\n`,
      },
    ],
    [
      'on the `const` that the config exports',
      {
        'tina/config.ts': `import { defineConfig } from 'tinacms';\nconst config: any = defineConfig({ schema: { collections: [{ name: 'a', path: 'a', format: 'md', fields: [${MOOD}] }] } });\nexport default config;\n`,
      },
    ],
    [
      'the v3 `Schema` type',
      inConfig(
        'schema',
        "import type { Schema } from 'tinacms';\nconst schema: Schema = { collections: [{ name: 'a', path: 'a', format: 'md', fields: [MOOD] }] };"
      ),
    ],
  ])('leaves a string with options whole: %s', async (_, files) => {
    const { out } = await run(files);

    expect(await config()).toContain(MOOD);
    expect(count(out, UNKNOWN)).toBe(1);
    expect(count(out, 'field "mood"')).toBe(1);
  });

  it.each([
    ['required', "{ type: 'number', name: 'n', required: true }"],
    ['list', "{ type: 'number', name: 'n', list: false }"],
    [
      'textarea',
      "{ type: 'string', name: 'n', ui: { component: 'textarea' } }",
    ],
    ['hidden', "{ type: 'number', name: 'n', ui: { component: 'hidden' } }"],
  ])(
    'leaves a field with `%s` whole under an unknown type',
    async (_, field) => {
      const { out } = await run(
        inCollection('l', `const l: any[] = [${field}];`)
      );

      expect(await config()).toContain(field);
      expect(await config()).not.toMatch(/import \{[^}]*required/);
      expect(count(out, UNKNOWN)).toBe(1);
      expect(count(out, 'field "n"')).toBe(1);
    }
  );

  it('keeps the items of a field that needs no edit under an unknown type', async () => {
    const { out } = await run(
      inCollection(
        'l',
        "const l: any[] = [{ type: 'string', name: 'a', isTitle: true }, { type: 'string', name: 'b' }];"
      )
    );

    expect(out).toContain('isTitle: Delete it.');
    expect(out).not.toContain(UNKNOWN);
  });

  it.each(['TinaSchema', 'TinaConfig'])(
    'converts under v4 `%s`',
    async (type) => {
      const schema = `{ collections: [{ name: 'a', path: 'a', format: 'md', fields: [${MOOD}] }] }`;
      const value = type === 'TinaSchema' ? schema : `{ schema: ${schema} }`;
      const use = type === 'TinaSchema' ? '{ schema: typed }' : 'typed';

      await run({
        'tina/config.ts': `import { defineConfig } from 'tinacms';\nimport type { ${type} } from '@tinacms/tinacms';\nconst typed: ${type} = ${value};\nexport default defineConfig(${use});\n`,
      });

      expect(await config()).toContain(SELECT);
    }
  );

  it('converts after a person writes the v4 type in each place', async () => {
    await run(
      inConfig(
        '{ collections: [post] }',
        "const f: any = MOOD;\nconst hero: any = { name: 'hero', label: 'H', fields: [f] };\nconst post: any = { name: 'a', path: 'a', format: 'md', templates: [hero] };"
      )
    );
    const followed = (await config())
      .replace('const f: any', 'const f: FieldDefinition')
      .replace('const hero: any', 'const hero: TemplateSchema')
      .replace('const post: any', 'const post: CollectionSchema');
    await write(
      'tina/config.ts',
      `import type { CollectionSchema, FieldDefinition, TemplateSchema } from '@tinacms/tinacms';\n${followed}`
    );

    await rerun();

    expect(await config()).toContain(SELECT);
    expect(typeErrors('tina/config.ts')).toEqual([]);
  }, 120_000);

  it('lists default values, and the advice for an object type-checks', async () => {
    const { out } = await run(
      withFields(`[
    { type: 'datetime', name: 'd', ui: { defaultValue: new Date(), label: 'D' } },
    { type: 'object', name: 'o', ui: { defaultItem: { t: 'x' } }, fields: [{ type: 'string', name: 't' }] },
  ]`)
    );

    expect(squash(await config())).toContain(
      squash(
        "{ type: 'datetime', name: 'd', ui: { defaultValue: new Date() }, label: 'D' }"
      )
    );
    expect(out).toContain('ui.defaultValue: Write it as `defaultValue`');
    expect(out).toContain('ui.defaultItem: Write it as `defaultValue`');
    expect(out).toContain(
      'v4 does not call a function. Write the value that it returns.'
    );
    await write(
      'tina/check.ts',
      "import type { FieldDefinition } from '@tinacms/tinacms';\nexport const o: FieldDefinition = { type: 'object', name: 'o', defaultValue: { t: 'x' }, fields: [] };\n"
    );
    expect(typeErrors('tina/check.ts')).toEqual([]);
  }, 120_000);

  it.each([
    ["{ type: 'image', name: 'i' }", 1],
    ["{ type: 'image', name: 'i', list: true }", 1],
    ["{ type: 'array', name: 'l', of: { type: 'image', name: 'i' } }", 1],
    ["{ type: 'string', name: 's' }", 0],
  ])('names v4 media paths for %s', async (field, times) => {
    const note = 'A v4 media path has no `/` at the start';
    const source = configWith(
      '',
      `{ collections: [{ name: 'a', path: 'a', format: 'md', fields: [${field}] }] }`
    ).replace("'tinacms'", "'@tinacms/tinacms'");

    const first = await run({ 'tina/config.ts': source });
    const second = await rerun();

    expect(count(first.out, note)).toBe(times);
    expect(count(second.out, note)).toBe(times);
  });

  it.each([
    [
      'a comment above, behind and inside each setting',
      `{
      // on type
      type: 'string', // type end
      /* between */
      name: 'a',
      required: /* r */ true, // req end
      list: false, // list end
      ui: {
        // above label
        label: 'A', // label end
        component: /* why */ 'textarea',
      },
    }`,
    ],
    [
      'a `ui` that stays',
      `{
      type: 'string',
      name: 'a',
      // above ui
      ui: { // opening
        // above label
        label: 'A', // label end
        // above validate
        validate: () => 'x', // v end

        // above description
        description: 'd', // d end
        // after the last
      }, // ui end
      required: false,
    }`,
    ],
    [
      'a one-line field',
      "{ type: 'string', name: 'a', /* u */ ui: { /* a */ label: 'A' /* b */, validate: f /* c */ } }",
    ],
    [
      'a comment behind a removed `ui`',
      "{ type: 'string', name: 'a', ui: { component: /* why */ 'text' } /* z */ }",
    ],
    [
      'template strings, JSX and patterns beside moved settings',
      `{
      type: 'string',
      name: 'a',
      ui: {
        label: \`Pick \${dir}/*.png\`, // keep me
        validate: (v) => /https:\\/\\//.test(v) /* keep */,
        description: \`https://\${dir} chars\`,
        parse: (v) => <b>/* not a comment */</b>,
      },
    }`,
    ],
  ])('keeps the text and comments of %s', async (_, field) => {
    const files = {
      'tina/config.tsx': configWith(
        '',
        `{ collections: [{ name: 'a', path: 'a', format: 'md', fields: [${field}] }] }`
      ),
    };

    await run(files);

    const written = await read('tina/config.tsx');
    const comments =
      field.match(/\/\*.*?\*\/|(?<![:\\/])\/\/ [^\n]*/g) ?? ([] as string[]);
    expect(comments.length).toBeGreaterThan(0);
    for (const comment of comments) expect(count(written, comment)).toBe(1);
    for (const setting of field.match(/`[^`]*`|\(v\) => .*?(?=,| \/\*)/g) ??
      []) {
      expect(written).toContain(setting);
    }
    for (const line of written.split('\n')) {
      // A line comment never hides code.
      expect(line).not.toMatch(/\/\/ [a-z ]+[,}{:]/);
    }
  });

  it.each([
    [
      'a `ui` that stays on a shared line',
      "{ type: 'string', name: 'a', ui: { validate: v, description: 'd' }, // n\n    }",
      "{ type: 'string', name: 'a', ui: { validate: v, }, // n\n    description: 'd',\n    }",
    ],
    [
      'the same without a comma',
      "{ type: 'string', name: 'a', ui: { validate: v, component: 'textarea' } // n\n    }",
      "{ type: 'string', name: 'a', ui: { validate: v, }, // n\n    multiline: true\n    }",
    ],
    [
      'a comment between `ui` and its comma',
      "{ type: 'string', name: 'a', ui: { description: 'd' } /* k */, }",
      "{ type: 'string', name: 'a', description: 'd', /* k */ }",
    ],
    [
      'a comment alone in a `ui` that goes',
      "{ type: 'string', name: 'a', ui: {\n      /* a */\n    } // b\n    }",
      "{ type: 'string', name: 'a', \n    /* a */",
    ],
    [
      'a comment above the end of a `ui` on a shared line',
      "{ type: 'string', name: 'a', ui: {\n      component: null,\n      // c\n    } }",
      "{ type: 'string', name: 'a', hidden: true\n    // c\n     }",
    ],
    [
      'a comment first in a `ui` on a shared line',
      "{ type: 'string', name: 'a', ui: {\n      // c\n      description: 'd',\n    } }",
      "{ type: 'string', name: 'a', \n    // c\n    description: 'd' }",
    ],
  ])('keeps each comment off the code with %s', async (_, field, expected) => {
    await run(withFields(`[\n    ${field},\n  ]`));

    expect(await config()).toContain(expected);
  });

  it('keeps each comment with its setting when `ui` stays', async () => {
    await run(
      withFields(`[
    {
      type: 'string',
      name: 'a',
      // above ui
      ui: {
        // above label
        label: 'A', // label end
        validate: check, // v end
      },
    },
  ]`)
    );

    expect(await config()).toContain(`    {
      type: 'string',
      name: 'a',
      // above ui
      ui: {
        validate: check, // v end
      },
      // above label
      label: 'A', // label end
    },`);
  });

  it('keeps a comment on its own line when the setting beside it goes', async () => {
    await run(
      withFields(`[
    {
      type: 'object',
      name: 'o',
      list: false,
      /* between */
      fields: [],
    },
  ]`)
    );

    expect(await config()).toContain(
      "name: 'o',\n      /* between */\n      fields: [],"
    );
  });

  it('converts the fields of a template, and lists its v3 settings on every run', async () => {
    const files = {
      'tina/config.ts': configWith(
        "import { hero } from './hero';",
        "{ collections: [{ name: 'a', path: 'a', format: 'md', templates: [hero] }] }"
      ),
      'tina/hero.ts': `import type { TemplateSchema } from '@tinacms/tinacms';
export const hero: TemplateSchema = {
  name: 'hero',
  label: false,
  nameOverride: 'Hero',
  other: 1,
  ui: { itemProps: (item) => ({ label: item.h }), previewSrc: '/a.png', defaultItem: {}, router: 1 },
  fields: [{ type: 'string', name: 'h', required: true }],
};
`,
    };
    const items = [
      'label: v4 takes a string here.',
      'nameOverride: Not in v4 yet.',
      'ui.itemProps: On a block, write `itemLabel`',
      'ui.previewSrc: On a block, move the image',
      'ui.defaultItem: Move it to the top level of the template',
      'ui.router: v4 does not take this here.',
    ];

    const first = await run(files);

    const written = await read('tina/hero.ts');
    expect(written).toContain(
      files['tina/hero.ts']
        .slice(files['tina/hero.ts'].indexOf('export'))
        .replace('required: true', 'validators: [required()]')
    );
    const second = await rerun();
    for (const item of items) {
      expect(first.out).toContain(item);
      expect(second.out).toContain(item);
    }
    expect(first.out).not.toMatch(/^other:/m);
  });

  const SPREAD = 'spread or computed key: This command does not read a spread.';
  const DEFAULT =
    'ui.defaultItem: Move it to the top level of the template, as a plain object in the form v4 stores. v4 fills a new document or block from it. v4 does not call a function. Write the object that it returns.';
  const HERO =
    "name: 'hero', label: 'Hero', fields: [{ type: 'string', name: 'x', required: true }] }";

  it.each([
    ['a collection', `templates: [{ ...base, ${HERO}]`],
    [
      'rich-text',
      `fields: [{ type: 'rich-text', name: 'body', templates: [{ ...base, key: 'hero', ${HERO}] }]`,
    ],
  ])(
    'lists a template with a spread in %s on every run',
    async (_, place) => {
      const files = {
        'tina/config.ts': configWith(
          "const base = { ui: { defaultItem: () => ({ x: 'Draft' }) } };",
          `{ collections: [{ name: 'a', path: 'a', format: 'md', ${place} }] }`
        ).replace("'tinacms'", "'@tinacms/tinacms'"),
      };

      const first = await run(files);

      expect(await config()).toContain("name: 'x', validators: [required()]");
      const second = await rerun();
      for (const { out } of [first, second]) {
        expect(count(out, SPREAD)).toBe(1);
      }

      await write(
        'tina/config.ts',
        (await config()).replace('...base', 'ui: base.ui')
      );
      await write(
        'tina/config.ts',
        (await config()).replace(
          'ui: base.ui',
          "ui: { defaultItem: () => ({ x: 'Draft' }) }"
        )
      );
      const third = await rerun();
      expect(third.out).toContain(DEFAULT);
      expect(third.out).not.toContain(SPREAD);

      await write(
        'tina/config.ts',
        (await config()).replace(
          "ui: { defaultItem: () => ({ x: 'Draft' }) }, ",
          "defaultItem: { x: 'Draft' }, "
        )
      );
      expect((await rerun()).out).not.toContain('template "hero"');
      expect(typeErrors('tina/config.ts')).toEqual([]);
      const { configs } = await evaluate('tina/config.ts', { required });
      expect(JSON.stringify(configs[0])).toContain(
        '"defaultItem":{"x":"Draft"}'
      );
    },
    120_000
  );

  it('converts after a person deletes or renames an empty option', async () => {
    await run(
      withFields("[{ type: 'string', name: 'f', options: ['', 'a'] }]")
    );
    await write('tina/config.ts', (await config()).replace("'', ", ''));
    await rerun();

    expect(await config()).toContain(
      "{ type: 'select', name: 'f', options: [{ value: 'a' }] }"
    );
  });

  it('changes only what the field rules name', async () => {
    const files = {
      'tina/config.ts': `import { defineConfig } from 'tinacms';
import { Post } from './post';
export default defineConfig({ clientId: 'c', schema: { collections: [Post] } });
`,
      'tina/post.ts': `const x = 'y';
export const Post = {
  name: 'post',
  path: 'p',
  ui: { router: () => 'x' },
  templates: [{ name: 't', label: 'T', ui: { defaultItem: { s: 1 } }, fields: [
    { type: 'string', name: 's', label: 'S', required: true, searchable: false, ui: { validate: () => /a/.test(\`\${x}\`), description: \`D \${x}\` } },
    { type: 'object', name: 'o', fields: [{ type: 'string', name: 'c', options: ['x'] }] },
  ] }],
};
`,
    };
    await project(files);
    const load = async () => {
      const { configs } = await evaluate('tina/config.ts');
      const post = await evaluate('tina/post.ts');
      return { config: configs[0], post: post.exported.Post };
    };
    const before = await load();

    expect((await codemod()).code).toBe(0);

    const after = await load();
    interface Fields {
      fields: [{ ui: { validate: () => boolean } }];
    }
    const template = (loaded: typeof before) =>
      (loaded.post as { templates: Fields[] }).templates[0]!;
    const [first] = template(before).fields;
    const plain = (value: unknown) =>
      JSON.stringify(value, (_, inner) =>
        typeof inner === 'function' ? `${inner}` : inner
      );
    expect(plain(template(after).fields)).toBe(
      plain([
        {
          type: 'string',
          name: 's',
          label: 'S',
          validators: ['required'],
          searchable: false,
          ui: { validate: first.ui.validate },
          description: 'D y',
        },
        {
          type: 'object',
          name: 'o',
          fields: [{ type: 'select', name: 'c', options: [{ value: 'x' }] }],
        },
      ])
    );
    const rest = (loaded: typeof before) =>
      JSON.stringify(loaded, (key, value) => {
        if (key === 'fields' || key === 'plugins') return undefined;
        return typeof value === 'function' ? `${value}` : value;
      });
    expect(rest(after)).toBe(rest(before));
  });

  const CONST_HEADING =
    'Other code can read this. Search for its name. Then search for the name of each object that holds it.\n';

  it('lists each changed `const` once, in a dry run too', async () => {
    await project({
      'tina/config.ts': configWith(
        "import { all, one } from './fields';\nimport two from './two';",
        "{ collections: [{ name: 'a', path: 'a', format: 'md', fields: all }, { name: 'b', path: 'b', format: 'md', fields: [one, ...all, two] }] }"
      ),
      'tina/fields.ts': `export const one = { type: 'string', name: 'one', required: false };
export const all = [one, { type: 'string', name: 'x', required: false }, { type: 'string', name: 'same' }];
export const untouched = { type: 'string', name: 'u' };
`,
      'tina/two.ts':
        "export default { type: 'string', name: 'two', list: false };\n",
    });
    const listed = (out: string) =>
      out.split(CONST_HEADING)[1]?.split('\n\n')[0];
    const at =
      '  tina/fields.ts:1  const "one"\n  tina/fields.ts:2  const "all"';

    const dry = await codemod('--dry-run');
    const real = await codemod();

    for (const { out } of [dry, real]) {
      expect(listed(out)).toBe(at);
      expect(out).toContain(
        'Other code can read this. Find the files that import this file. Check how they use its default export.\n  tina/two.ts:1  default export'
      );
    }
    expect(dry.out).not.toContain('A later run can leave these out.');
    expect(real.out).toContain('A later run can leave these out.');
    expect((await rerun()).out).not.toContain('Other code can read this');
  });

  it('leaves a field that spreads a `const`, then follows what a person writes', async () => {
    const above =
      "const tags = { type: 'string', name: 'tags', required: false };";
    const spread = "{ ...tags, name: 'more', ui: { component: 'x' } }";

    const first = await run(withFields(`[tags, ${spread}]`, above));

    expect(squash(await config())).toContain(
      "const tags = { type: 'string', name: 'tags'};"
    );
    expect(await config()).toContain(spread);
    expect(first.out).toContain('spread or computed key:');
    expect(first.out).toContain('const "tags"');

    const before = await config();
    await project({
      'tina/config.ts': before.replace(
        spread,
        "{ type: 'string', name: 'more', ui: { component: 'text' } }"
      ),
    });
    await codemod();
    expect(squash(await config())).toContain("{ type: 'string', name: 'more'}");
  });

  it('lists the same settings on a second run, and writes nothing', async () => {
    const first = await run(
      withFields(
        `[
    { type: 'string', name: 'a', isTitle: true, ui: { validate: check } },
    { type: 'string', name: 'b', list: true, options: ['a'] },
    { type: 'object', name: 'o' },
    t.string({ name: 'c', ui: {}, required: true }),
  ]`,
        "import { t } from '@tinacms/tinacms';"
      )
    );
    const written = await config();

    const second = await rerun();

    expect(await config()).toBe(written);
    clean();
    for (const { out } of [first, second]) {
      for (const part of [
        'isTitle:',
        'ui.validate:',
        'field "b"',
        'fields out of sight',
        'It skips the settings of a `t.*` call.',
      ]) {
        expect(out).toContain(part);
      }
      expect(out).not.toMatch(/field "c"|Keep this list/);
    }
  });

  it('adds the import below the directives and top comments of a file that has none', async () => {
    await run({
      'tina/config.ts': configWith(
        "import { title } from './title';\nimport { body } from './body';",
        "{ collections: [{ name: 'a', path: 'a', format: 'md', fields: [title, body] }] }"
      ),
      'tina/title.ts': `'use client';
// @ts-check
export const title = { type: 'string', name: 'title', required: true };
`,
      'tina/body.ts': `#!/usr/bin/env node
// Header.

/** The body. */
export const body = { type: 'rich-text', name: 'body', required: true };
`,
    });

    expect(await read('tina/title.ts')).toBe(
      "'use client';\n// @ts-check\nimport { required } from '@tinacms/tinacms';\nexport const title = { type: 'string', name: 'title', validators: [required()] };\n"
    );
    expect(await read('tina/body.ts')).toBe(
      "#!/usr/bin/env node\n// Header.\n\nimport { required } from '@tinacms/tinacms';\n/** The body. */\nexport const body = { type: 'rich-text', name: 'body', validators: [required()] };\n"
    );
  });

  describe('lists', () => {
    const VALIDATORS =
      'On an array, `validators` check the list. In its `of`, they check each item.';
    const LIST_STAYS = `list: v4 has no \`list\` setting. It reads this as a single value. The command does not convert this list. It does not check its settings. Write it as a v4 array. \`_docs/array-field.md\` has the forms. \`_docs/codemod.md\` has an example. ${VALIDATORS} Then run again.`;
    const v4 = "import { t } from '@tinacms/tinacms';";
    const convert = async (fields: string, above = '') =>
      run(withFields(fields, above));
    const listed = (out: string) =>
      out
        .slice(out.indexOf('Left for you'), out.indexOf('This list is not'))
        .replaceAll(/:\d+(:\d+)?  /g, ':  ')
        .replace(/A later run.*\n/, '');

    it('converts each everyday list, and the result compiles', async () => {
      const first = await convert(
        `[
    { type: 'string', name: 'h', label: 'H', description: 'd', required: true, list: true },
    { type: 'number', name: 'n', list: true },
    { type: 'boolean', name: 'b', list: true },
    { type: 'datetime', name: 'd', list: true },
    { type: 'image', name: 'i', list: true },
    { type: 'string' as const, name: 's', list: true },
    { type: 'object', name: 'o', list: true, required: true, ui: { label: 'O', description: 'D', component: 'hidden' }, fields: [{ type: 'string', name: 'y' }] },
    { type: 'object', name: 'k', list: true, templates: [{ name: 'x', fields: [] }] },
    tags,
    t.object({ name: 'w', fields: [{ type: 'string', name: 'z', list: true }] }),
  ]`,
        `${v4}\nconst tags = { type: 'string', name: 'tags', list: true } as const;`
      );

      const text = squash(await config());
      for (const part of [
        "{ type: 'array', name: 'h', label: 'H', description: 'd', validators: [required()], of: { type: 'string', name: 'h', validators: [required()] }}",
        "{ type: 'array', name: 'n', of: { type: 'number', name: 'n' }}",
        "{ type: 'array', name: 'b', of: { type: 'boolean', name: 'b' }}",
        "{ type: 'array', name: 'd', of: { type: 'datetime', name: 'd' }}",
        "{ type: 'array', name: 'i', of: { type: 'image', name: 'i' }}",
        "{ type: 'array' as const, name: 's', of: { type: 'string' as const, name: 's' }}",
        "{ type: 'array', name: 'o', validators: [required()], label: 'O', description: 'D', hidden: true, fields: [{ type: 'string', name: 'y' }]}",
        "{ type: 'array', name: 'k', templates: [{ name: 'x', fields: []}]}",
        "const tags = { type: 'array', name: 'tags', of: { type: 'string', name: 'tags'}} as const;",
        "of: { type: 'string', name: 'z'}",
      ]) {
        expect(text).toContain(squash(part));
      }
      expect(text).not.toContain('import { t, t');
      // Only the required lists have an item.
      expect(first.out.match(/field "[^"]+"/g)).toEqual([
        'field "h"',
        'field "o"',
      ]);
      expect(typeErrors('tina/config.ts')).toEqual([]);
      await expect(compiled()).resolves.toBeUndefined();
    }, 120_000);

    const graphqlTypes = async () => {
      const { configs } = await evaluate('tina/config.ts', { required, t });
      const { schema } = configs[0] as { schema: TinaSchema };
      const { graphQLSchema } = await buildV4GraphQL(schema.collections);
      type TypeNode = { kind: string; type?: TypeNode; name?: Named };
      type Named = { value: string };
      const written = (node: TypeNode): string => {
        if (node.kind === 'NonNullType') return `${written(node.type!)}!`;
        if (node.kind === 'ListType') return `[${written(node.type!)}]`;
        return node.name!.value;
      };
      const { definitions } = graphQLSchema as {
        definitions: {
          kind: string;
          name?: Named;
          fields?: { name: Named; type: TypeNode }[];
        }[];
      };
      const { fields } = definitions.find(
        ({ kind, name }) =>
          kind === 'ObjectTypeDefinition' && name?.value === 'A'
      )!;
      return Object.fromEntries(
        fields!.map(({ name, type }) => [name.value, written(type)])
      );
    };

    it('keeps the GraphQL type of v3 for each list of single values', async () => {
      const scalars = {
        string: 'String',
        number: 'Float',
        boolean: 'Boolean',
        datetime: 'String',
        image: 'String',
      };
      const fields = Object.keys(scalars).flatMap((type) => [
        `{ type: '${type}', name: '${type}Required', list: true, required: true }`,
        `{ type: '${type}', name: '${type}Optional', list: true, required: false }`,
        `{ type: '${type}', name: '${type}Unset', list: true }`,
      ]);

      await convert(`[${fields.join(', ')}]`);

      const types = await graphqlTypes();
      for (const [type, scalar] of Object.entries(scalars)) {
        expect(types).toMatchObject({
          [`${type}Required`]: `[${scalar}!]!`,
          [`${type}Optional`]: `[${scalar}]`,
          [`${type}Unset`]: `[${scalar}]`,
        });
      }
      const second = await rerun();
      expect(second.out).not.toContain('Left for you');
    });

    it('names the `of` for a `required` that it cannot read', async () => {
      const { out } = await convert(
        "[{ type: 'string', name: 's', list: true, required: flag }]",
        'const flag = true;'
      );

      expect(squash(await config())).toContain(
        "of: { type: 'string', name: 's'}, required: flag"
      );
      expect(out).toContain(VALIDATORS);
    });

    it('keeps the `of` that a person writes for a required list', async () => {
      const before =
        "{ type: 'string', name: 's', options: ['a'], list: true, required: true }";
      const of =
        "of: { type: 'select', name: 's', options: [{ value: 'a' }], validators: [required()] }";
      await convert(
        `[${before}]`,
        "import { required } from '@tinacms/tinacms';"
      );

      await write(
        'tina/config.ts',
        (await config()).replace(
          before,
          `{ type: 'array', name: 's', required: true, ${of} }`
        )
      );
      const next = await rerun();

      expect(await config()).toContain(
        `{ type: 'array', name: 's', validators: [required()], ${of} }`
      );
      expect(next.out).toContain('now `required()`');
      expect(next.out.match(/field "[^"]+"/g)).toEqual(['field "s"']);
      await expect(graphqlTypes()).resolves.toMatchObject({ s: '[String!]!' });
    });

    it('writes no `picker` in an untyped `const` of blocks', async () => {
      const { out } = await convert(
        '[blocks]',
        "const blocks = { type: 'object' as const, name: 'b', list: true, ui: { visualSelector: true }, templates: [{ name: 'x', fields: [] }] };"
      );

      expect(await config()).toContain(
        "{ type: 'array' as const, name: 'b', ui: { visualSelector: true }, templates:"
      );
      expect(await config()).not.toContain('picker');
      expect(out).toContain('ui.visualSelector: The v4 setting is `picker`.');
    });

    const OBJECTS = "{ type: 'object', name: 'o', list: true, fields: [] }";
    const BLOCK_LIST =
      "{ type: 'object', name: 'b', list: true, templates: [{ name: 'x', fields: [] }] }";

    it.each([
      ['on a list of objects', `${OBJECTS} as const`, OBJECTS],
      ['on a list of blocks', `${BLOCK_LIST} as const`, BLOCK_LIST],
      [
        'on an object around the list',
        `{ type: 'object', name: 'w', fields: [${OBJECTS}] } as const`,
        OBJECTS,
      ],
      ['on a list around the list', `[${BLOCK_LIST}] as const`, BLOCK_LIST],
    ])('keeps a list whole with `as const` %s', async (_, written, list) => {
      const isArray = written.startsWith('[');
      const { out } = await convert(
        isArray ? '[...held]' : '[held]',
        `const held = ${written};`
      );

      expect(await config()).toContain(list);
      expect(out).toContain('read-only: v4 takes no read-only array.');
      expect(out).toContain(
        'On a block, write `satisfies ArrayTemplateSchema`.'
      );
    });

    it('converts a list after a person replaces `as const` as the item says', async () => {
      await convert(
        '[objects, blocks]',
        `const objects = ${OBJECTS} as const;\nconst blocks = ${BLOCK_LIST} as const;`
      );

      await write(
        'tina/config.ts',
        (await config())
          .replaceAll('} as const;', '} satisfies FieldDefinition;')
          .replace(
            'const objects',
            "import type { FieldDefinition } from '@tinacms/tinacms';\nconst objects"
          )
      );
      const next = await rerun();

      expect(next.out).not.toContain('Left for you');
      expect(count(await config(), "type: 'array'")).toBe(2);
      expect(typeErrors('tina/config.ts')).toEqual([]);
      await expect(compiled()).resolves.toBeUndefined();
    }, 120_000);

    it('lists each field that v4 checks more strictly with `required()`, only in the converting run', async () => {
      const NEW_REQUIRED =
        'now `required()`: The v3 editor does not refuse a blank rich-text, a missing object or an empty list. It does not refuse an empty text, image, date or number in a list. In a required field, v4 refuses to save a document with one of these. It refuses it also after an edit to another field. Before you deploy, check the stored documents. Fill in the empty values, or delete `required()`.';
      const stricter = [
        "type: 'rich-text', name: 'body'",
        "type: 'object', name: 'seo', fields: []",
        "type: 'string', name: 'tags', list: true",
        "type: 'object', name: 'links', list: true, fields: []",
        "type: 'object', name: 'blocks', list: true, templates: []",
        "type: 'array', name: 'plain', of: { type: 'string', name: 'plain' }",
      ].map((rest) => `{ ${rest}, required: true }`);
      const same = [
        "type: 'string', name: 'title', required: true",
        "type: 'string', name: 'mood', options: ['a'], required: true",
        "type: 'number', name: 'n', required: true",
        "type: 'boolean', name: 'b', required: true",
        "type: 'datetime', name: 'd', required: true",
        "type: 'image', name: 'i', required: true",
        "type: 'reference', name: 'r', collections: ['a'], required: true",
        "type: 'rich-text', name: 'unset'",
        "type: 'object', name: 'off', fields: [], required: false",
        "type: 'rich-text', name: 'own', required: true, validators: []",
        "type: 'object', name: 'whole', list: true, required: true, ...rest, fields: []",
        "type: 'object', name: 'holds', fields: [{ type: 'string', name: 'a', required: true }]",
        "type: 'object', name: 'held', list: true, templates: [{ name: 'x', fields: [{ type: 'string', name: 'a', required: true }] }]",
      ].map((rest) => `{ ${rest} }`);
      const fields = `[${[...stricter, ...same].join(', ')}]`;
      await project(withFields(fields, 'const rest = {};'));
      const items = (out: string) =>
        out.split('\n').filter((line) => line === NEW_REQUIRED);
      const names = (out: string) =>
        out
          .slice(out.indexOf(NEW_REQUIRED) + NEW_REQUIRED.length + 1)
          .split(/\n(?! {2})/)[0]!
          .match(/(?<=field ")[^"]+/g);

      const dry = await codemod('--dry-run');
      const first = await codemod();
      const second = await rerun();

      for (const { out } of [dry, first]) {
        expect(items(out)).toHaveLength(1);
        expect(names(out)).toEqual([
          'body',
          'seo',
          'tags',
          'links',
          'blocks',
          'plain',
        ]);
      }
      expect(items(second.out)).toEqual([]);

      const registry = await resolveFieldPlugins(corePlugins);
      const errors = (type: string, value: unknown) => {
        const node = {
          type,
          name: 'f',
          fields: type === 'object' ? [] : undefined,
          of: type === 'array' ? { type: 'string', name: 'f' } : undefined,
          validators: [required()],
        } as FieldSchema;
        return Object.keys(
          validateFieldTree(node, registry.get(type), value, 'f', registry, {
            validators: new Map(Object.entries(coreValidatorFactories)),
          })
        );
      };
      expect(errors('rich-text', { type: 'root', children: [] })).toEqual([
        'f',
      ]);
      expect(errors('object', undefined)).toEqual(['f']);
      expect(errors('array', [])).toEqual(['f']);
      expect(errors('object', {})).toEqual([]);

      // A stored block with no value for a required string.
      const blocks = {
        type: 'array',
        name: 'f',
        templates: [
          {
            name: 'x',
            label: 'X',
            fields: [{ type: 'string', name: 'a', validators: [required()] }],
          },
        ],
      } as FieldSchema;
      expect(
        validateFieldTree(
          blocks,
          registry.get('array'),
          [{ _template: 'x' }],
          'f',
          registry,
          { validators: new Map(Object.entries(coreValidatorFactories)) }
        )
      ).toEqual({ 'f.0.a': ['a is required'] });
    });

    it('keeps a `ui` with a type whole when only some of its settings would move', async () => {
      const TYPED_UI =
        'ui: The command can move only some of these settings. The type on `ui` can refuse the rest. Thus the command changes nothing in it. Delete the type. Then run again.';
      const UI = "{ label: 'L', validate: () => undefined }";
      const stay = [
        `${UI} satisfies Named`,
        `${UI} as Named`,
        `<Named>${UI}`,
        `(${UI} satisfies Named) as any`,
      ];
      const move = [`${UI} as const`, `${UI} as any`, UI];
      const whole = "{ label: 'L' } satisfies Named";
      const none = '{ validate: () => undefined } satisfies object';
      const field = (ui: string, index: number) =>
        `{ type: 'string', name: 'f${index}', required: true, ui: ${ui} }`;
      const list = `{ type: 'object', name: 'o', list: true, fields: [], ui: ${stay[0]} }`;

      const first = await convert(
        `[${[...stay, ...move, whole, none].map(field).join(', ')}, ${list}]`,
        'type Named = { label: string };'
      );
      const second = await rerun();

      const text = squash(await config());
      for (const [index, ui] of stay.entries()) {
        expect(text).toContain(
          squash(`name: 'f${index}', validators: [required()], ui: ${ui} }`)
        );
      }
      expect(text).toContain(
        squash(`type: 'array', name: 'o', fields: [], ui: ${stay[0]}`)
      );
      for (const index of [4, 5, 6]) {
        expect(text).toMatch(
          new RegExp(
            `name: 'f${index}', validators: \\[required\\(\\)\\], ui: \\{ ?validate`
          )
        );
      }
      expect(text).toContain(
        squash("name: 'f7', validators: [required()], label: 'L' }")
      );
      for (const { out } of [first, second]) {
        expect(
          out.split('\n').filter((line) => line === TYPED_UI)
        ).toHaveLength(1);
        const under = out
          .slice(out.indexOf(TYPED_UI) + TYPED_UI.length + 1)
          .split(/\n(?! {2})/)[0]!;
        expect(under.match(/(?<=field ")[^"]+/g)).toEqual([
          'f0',
          'f1',
          'f2',
          'f3',
          'o',
        ]);
        expect(out).toContain('ui.validate:');
      }

      await write(
        'tina/config.ts',
        (await config()).replace(' satisfies Named', '')
      );
      const next = await rerun();

      expect(squash(await config())).toContain(
        squash(
          "name: 'f0', validators: [required()], ui: { validate: () => undefined }, label: 'L' }"
        )
      );
      const under = next.out
        .slice(next.out.indexOf(TYPED_UI) + TYPED_UI.length + 1)
        .split(/\n(?! {2})/)[0]!;
      expect(under.match(/(?<=field ")[^"]+/g)).toEqual([
        'f1',
        'f2',
        'f3',
        'o',
      ]);
    });

    it('accepts an empty list with `min(1)`, unless it has `required()` too', () => {
      const errors = (validators: ValidatorRef[]) =>
        validateField(
          {
            type: 'array',
            name: 'l',
            of: { type: 'string', name: 'l' },
            validators,
          } as FieldSchema,
          undefined,
          [],
          { validators: new Map(Object.entries(coreValidatorFactories)) }
        );

      expect(errors([min(1)])).toEqual([]);
      expect(errors([required(), min(1)])).toEqual(['l is required']);
    });

    it('lists the `ui` of a list that stays after a person rewrites it', async () => {
      const written =
        "{ type: 'string', name: 's', list: true, ui: { min: 2, defaultValue: ['a'] } }";
      const first = await convert(`[${written}]`);
      const second = await rerun();

      expect(await config()).toContain(written);
      for (const { out } of [first, second]) {
        expect(out.split('\n')).toContain(LIST_STAYS);
        expect(out).not.toMatch(/ui\.(min|defaultValue)/);
      }

      await write(
        'tina/config.ts',
        (await config()).replace(
          written,
          "{ type: 'array', name: 's', of: { type: 'string', name: 's' }, ui: { min: 2, defaultValue: ['a'] } }"
        )
      );
      const next = await rerun();

      for (const action of [ACTIONS[3], ACTIONS[4]]) {
        expect(next.out.split('\n')).toContain(action);
      }
    });

    const STILL =
      'still `TinaField`: This is the v3 type. The command did not convert everything inside it, or it does not know a type around it. The v4 type is `FieldDefinition`. Do the other items for this code. Then run again, or write the v4 type here.';

    it('keeps a list under an unknown type byte for byte, inner types included', async () => {
      const line =
        "const links: Links = { type: 'object', name: 'l', list: true, fields: [{ type: 'string', name: 'url', required: true }] satisfies TinaField[] };";
      const { out } = await convert(
        '[links]',
        `import type { TinaField } from 'tinacms';\ntype Links = Extract<TinaField, { type: 'object' }>;\n${line}`
      );

      const text = await config();
      expect(text).toContain(line);
      expect(out).toMatch(/unknown type:.*\n(?: {2}.*\n)*? {2}.*field "l"/);
      expect(out).toMatch(/unknown type:.*\n(?: {2}.*\n)*? {2}.*field "url"/);
      expect(out.split('\n')).toContain(STILL);

      await write(
        'tina/config.ts',
        text
          .replace(/import type \{ TinaField \}.*\n|type Links.*\n/g, '')
          .replace('const links: Links', 'const links: FieldDefinition')
          .replace(
            /^/,
            "import type { FieldDefinition } from '@tinacms/tinacms';\nimport type { TinaField } from 'tinacms';\n"
          )
      );
      const next = await rerun();

      expect(next.out).not.toContain('Left for you');
      expect(await config()).toContain('satisfies FieldDefinition[]');
      expect(typeErrors('tina/config.ts')).toEqual([]);
      await expect(compiled()).resolves.toBeUndefined();
    }, 120_000);

    it('changes `TinaField` only when everything inside it converted', async () => {
      const kept = [
        "const a: TinaField[] = [{ type: 'string', name: 'a', required: true }, { type: 'string', name: 'b', list: true, options: ['x'] }];",
        "const b: TinaField[] = [{ type: 'object', name: 'o', fields: [{ type: 'string', name: 'deep', list: true, options: ['x'] }] }];",
        "const inner: TinaField[] = [{ type: 'string', name: 'i' }];",
        "const c: Extract<TinaField, { type: 'object' }> = { type: 'object', name: 'c', fields: inner };",
      ];
      const changed = [
        "const d: TinaField[] = [{ type: 'string', name: 'd', list: true }, t.string({ name: 'e' }), { type: 'array', name: 'f', of: { type: 'string', name: 'f' } }];",
        "const e: Array<TinaField> = [{ type: 'string', name: 'g' }];",
      ];
      const first = await convert(
        '[...a, ...b, c, ...d, ...e]',
        `${v4}\nimport type { TinaField } from 'tinacms';\n${[...kept, ...changed].join('\n')}`
      );

      const text = await config();
      for (const name of ['a: TinaField[]', 'b: TinaField[]']) {
        expect(text).toContain(`const ${name}`);
      }
      expect(text).toContain('const inner: TinaField[]');
      expect(text).toContain('const c: Extract<TinaField,');
      expect(text).toContain('const d: FieldDefinition[]');
      expect(text).toContain('const e: Array<FieldDefinition>');
      expect(text).toContain("name: 'a', validators: [required()]");
      const places = listed(first.out)
        .split(`${STILL}\n`)[1]!
        .split('\n\n')[0]!;
      expect(places.split('\n')).toHaveLength(4);

      const second = await rerun();
      expect(listed(second.out)).toContain(STILL);
      clean();
    });

    it('leaves any other list as written, on each run', async () => {
      const fields = [
        "type: 'string', options: ['a']",
        "type: 'string', collections: ['a']",
        "type: 'string', overrides: {}",
        "type: 'string', multiline: true",
        "type: 'string', ui: {}",
        "type: 'string', ui: base",
        "type: 'string', defaultValue: ['a']",
        "type: 'string', validators: []",
        "type: 'string', required: true, itemRequired: false",
        "type: 'string', isTitle: true",
        "type: 'string', searchable: false",
        "type: 'string', extra: 1",
        "type: 'reference', collections: ['a']",
        "type: 'rich-text'",
        "type: 'object'",
        "type: 'object', fields: [], templates: []",
      ].map((rest, index) => `{ name: 'f${index}', list: true, ${rest} }`);
      fields.push("{ type: 'string', name: key, list: true }");

      const first = await convert(
        `[${fields.join(', ')}]`,
        "const base = {};\nconst key = 'k';"
      );
      const second = await rerun();

      for (const field of fields) expect(await config()).toContain(field);
      for (const { out } of [first, second]) {
        expect(
          out.split('\n').filter((line) => line === LIST_STAYS)
        ).toHaveLength(1);
        for (const [index] of fields.slice(1).entries()) {
          expect(count(out, `field "f${index}"`)).toBe(1);
        }
        expect(out).not.toContain('`templates` beside');
      }
    });

    it('passes after a person writes what the item and the guide say', async () => {
      const before = [
        "{ type: 'string', name: 's', options: ['a'], list: true }",
        "{ type: 'reference', name: 'r', collections: ['a'], list: true }",
        "{ type: 'rich-text', name: 'notes', list: true, templates: [{ name: 'Aside', fields: [{ type: 'string', name: 'text' }] }] }",
      ];
      const after = [
        "{ type: 'array', name: 's', of: { type: 'select', name: 's', options: [{ value: 'a' }] } }",
        "{ type: 'array', name: 'r', of: { type: 'reference', name: 'r', collections: ['a'] } }",
        "{ type: 'array', name: 'notes', fields: [{ type: 'rich-text', name: 'note', templates: [{ name: 'Aside', key: 'Aside', label: 'Aside', fields: [{ type: 'string', name: 'text' }] }] }] }",
      ];
      const first = await convert(`[${before.join(', ')}]`);
      expect(first.out.split('\n')).toContain(LIST_STAYS);

      let text = await config();
      for (const [index, from] of before.entries()) {
        text = text.replace(from, after[index]!);
      }
      await write('tina/config.ts', text);
      const next = await rerun();

      expect(next.out).not.toContain('Left for you');
      expect(typeErrors('tina/config.ts')).toEqual([]);
      await expect(compiled()).resolves.toBeUndefined();
    }, 120_000);

    const BLOCKS =
      "templates: [{ name: 'x', fields: [{ type: 'string', name: 'y' }] }]";
    const SETTINGS =
      'ui: { itemProps: (item) => ({ label: item.y }), visualSelector: true, defaultItem: {}, defaultValue: [], min: 1, max: 2, component: make }';
    const ACTIONS = [
      'ui.itemProps: The v4 setting is `itemLabel`. `_docs/array-field.md` says where it goes. Then delete this.',
      'ui.visualSelector: The v4 setting is `picker`. `_docs/array-field.md` says where it goes. Then delete this.',
      'ui.defaultItem: The v4 setting is `defaultItem`. `_docs/array-field.md` says where it goes. v4 does not call a function. Then delete this.',
      'ui.defaultValue: The v4 setting is `defaultValue`, at the top level. v4 does not call a function. Then delete this.',
      'ui.min: The v4 form is `min(n)` in `validators`. It accepts an empty list. `required()` refuses one. Then delete this.',
      'ui.max: The v4 form is `max(n)` in `validators`. Then delete this.',
      'ui.component: v4 does not read this. A component of your own needs a field plugin (`_docs/field-plugins.md`). Then delete this.',
    ];

    it.each([
      [
        'a list of objects with `fields`',
        "type: 'object', list: true, fields: []",
      ],
      [
        'a list of objects with `templates`',
        `type: 'object', list: true, ${BLOCKS}`,
      ],
      [
        'an array with `of`',
        "type: 'array', of: { type: 'string', name: 'l' }",
      ],
      [
        'an array with `fields: undefined`',
        `type: 'array', fields: undefined, ${BLOCKS}`,
      ],
      [
        'an array with `templates: undefined`',
        "type: 'array', templates: undefined, of: { type: 'string', name: 'l' }",
      ],
    ])('keeps each `ui` setting of %s, with the same text', async (_, rest) => {
      const { out } = await convert(
        `[{ name: 'l', ${rest}, ${SETTINGS} }]`,
        'const make = () => null;'
      );

      expect(await config()).toContain(SETTINGS);
      for (const action of ACTIONS) expect(out.split('\n')).toContain(action);
    });

    it('keeps the texts of a field with a single value', async () => {
      const { out } = await convert(
        "[{ type: 'string', name: 's', ui: { min: 1, defaultItem: 'a', component: 'list' } }]"
      );

      for (const action of ACTIONS) expect(out).not.toContain(action);
      expect(out).toContain('ui.min:');
    });

    it.each([
      [
        'fields',
        "const list = { type: 'object', name: 'l', list: true, ui: { itemProps: (item) => ({ label: item.y }), defaultItem: () => ({ y: 'a' }) }, fields: [{ type: 'string', name: 'y' }] };",
        [
          ['const list =', 'const list: FieldDefinition ='],
          [
            "ui: { itemProps: (item) => ({ label: item.y }), defaultItem: () => ({ y: 'a' }) }",
            "itemLabel: (item) => String(item.y), defaultItem: { y: 'a' }",
          ],
        ],
      ],
      [
        'templates',
        "const list = { type: 'object', name: 'l', list: true, ui: { visualSelector: true }, templates: [{ name: 'x', fields: [{ type: 'string', name: 'y' }] }] };",
        [
          ['const list =', 'const list: FieldDefinition ='],
          ['ui: { visualSelector: true }', "picker: 'grid'"],
        ],
      ],
      [
        'of',
        "const list: FieldDefinition = { type: 'array', name: 'l', ui: { defaultItem: 'a' }, of: { type: 'string', name: 'l' } };",
        [["ui: { defaultItem: 'a' }", "defaultItem: 'a'"]],
      ],
    ])(
      'compiles after a person follows the items of an array with %s',
      async (_, written, changes) => {
        await convert(
          '[list]',
          `import type { FieldDefinition } from '@tinacms/tinacms';\n${written}`
        );

        let text = await config();
        for (const [from, to] of changes) {
          expect(text).toContain(from);
          text = text.replace(from!, to!);
        }
        await write('tina/config.ts', text);
        const next = await rerun();

        expect(next.out).not.toContain('Left for you');
        expect(typeErrors('tina/config.ts')).toEqual([]);
        await expect(compiled()).resolves.toBeUndefined();
      },
      120_000
    );

    const embed = (name: string, settings: string) =>
      `{ name: '${name}', ${settings}fields: [{ type: 'string', name: 'y', required: true }] }`;
    const NO_KEY = 'no `key` or `label`:';

    it('lists each embed with no `key` or `label`, on each run', async () => {
      const templates = [
        embed('A', "label: 'A', "),
        embed('B', "key: 'B', "),
        embed('C', ''),
        embed('D', "key: 'D', label: 'D', "),
        embed('U', "key: 'U', label: undefined, "),
        embed('E', '...base, '),
        'shared',
        '...all',
      ].join(', ');
      const above = `${v4}\nconst base = {};\nconst shared = ${embed('F', '')};\nconst all = [${embed('G', '')}];\nconst typed = ${embed('H', '')};`;

      const first = await convert(
        `[{ type: 'rich-text', name: 'body', templates: [${templates}] }, t.richText({ name: 'other', templates: [typed, shared] }), { type: 'object', name: 'o', list: true, templates: [shared, ${embed('block', '')}] }]`,
        above
      );
      const second = await rerun();

      const text = await config();
      expect(text).toContain("name: 'y', validators: [required()]");
      expect(text).not.toContain("key: 'A'");
      for (const { out } of [first, second]) {
        expect(count(out, NO_KEY)).toBe(1);
        for (const name of ['A', 'B', 'C', 'F', 'G', 'H', 'U']) {
          expect(count(out, `template "${name}"`)).toBe(1);
        }
        expect(out).not.toMatch(/template "(D|block)"/);
        expect(count(out, 'template "E"')).toBe(1);
      }
    });

    it('has no embed item for a template of a collection', async () => {
      const { out } = await run({
        'tina/config.ts': configWith(
          '',
          "{ collections: [{ name: 'a', path: 'a', format: 'md', templates: [{ name: 't', fields: [] }] }] }"
        ),
      });

      expect(out).not.toContain(NO_KEY);
    });

    it('type-checks embeds after a person writes what the item says', async () => {
      await convert(
        `[{ type: 'rich-text', name: 'body', templates: [${embed('A', '')}] }, t.richText({ name: 'other', templates: [${embed('B', '')}] })]`,
        v4
      );

      await write(
        'tina/config.ts',
        (await config())
          .replace("name: 'A', ", "name: 'A', key: 'A', label: 'A', ")
          .replace("name: 'B', ", "name: 'B', key: 'B', label: 'B', ")
      );
      const next = await rerun();

      expect(next.out).not.toContain('Left for you');
      expect(typeErrors('tina/config.ts')).toEqual([]);
    }, 120_000);

    it('reads a plain array that a person wrote with v3 settings', async () => {
      const { out } = await convert(
        "[{ type: 'array', name: 'a', list: true, required: true, isTitle: true, options: ['z'], ui: { label: 'L', component: () => null }, fields: [{ type: 'string', name: 'y', required: true }] }, { type: 'array', name: 'none' }, { type: 'array', name: 'unread', fields: undefined }]"
      );

      expect(squash(await config())).toContain(
        "{ type: 'array', name: 'a', validators: [required()], isTitle: true, options: ['z'], ui: { component: () => null}, label: 'L', fields: [{ type: 'string', name: 'y', validators: [required()]}]}"
      );
      expect(out).toContain('isTitle:');
      expect(out).toContain('options: v4 does not take this here.');
      expect(count(out, 'ui.component: v4 does not read this.')).toBe(1);
      expect(out).toMatch(/fields out of sight:.*\n.*field "none"/);
      expect(out).toMatch(/check by hand:[^\n]*\n {2}tina\/config\.ts:\d+/);
    });

    it('leaves a v4 array as it is, and lists one with a spread on each run', async () => {
      const arrays =
        "[{ type: 'array', name: 'a', of: { type: 'string', name: 'a' } }, t.array({ name: 'b', list: true, ui: { min: 1 }, of: { type: 'string', name: 'b' } }), { type: 'array', ...base, name: 'c', fields: [{ type: 'string', name: 'y', required: true, isTitle: true }] }]";

      const first = await convert(arrays, `${v4}\nconst base = {};`);
      const before = await config();
      const second = await rerun();

      expect(before).toContain(arrays);
      expect(await config()).toBe(before);
      for (const { out } of [first, second]) {
        expect(out).toContain('field "c"');
        expect(out).not.toMatch(/field "[aby]"/);
      }
    });

    it('writes nothing on a second run, and lists the same', async () => {
      const first = await convert(
        `[{ type: 'object', name: 'o', list: true, ui: { itemProps: (i: { y: string }) => ({ label: i.y }), min: 1 }, fields: [] }, { type: 'image', name: 'i', list: true }, { type: 'string', name: 's', list: true, isTitle: true }, { type: 'rich-text', name: 'body', templates: [{ name: 'E', ui: {}, fields: [] }] }]`
      );
      const written = await config();

      const second = await rerun();

      expect(await config()).toBe(written);
      clean();
      const items = (out: string) =>
        listed(out).slice(0, listed(out).indexOf('A v4 media path'));
      expect(items(second.out)).toBe(items(first.out));
      for (const { out } of [first, second]) {
        expect(out).toContain('A v4 media path has no `/` at the start.');
      }
    });

    it.each([
      ['strings', "type: 'string', name: 'f', list: true"],
      ['objects', "type: 'object', name: 'f', list: true, fields: []"],
    ])(
      'keeps a list of %s under an unknown type until a person writes the v4 type',
      async (_, field) => {
        const written = `const f: any = { ${field} };`;
        const first = await convert('[f]', written);
        expect(await config()).toContain(written);
        expect(first.out).toContain('unknown type:');

        await write(
          'tina/config.ts',
          (await config())
            .replace('f: any', 'f: FieldDefinition')
            .replace(
              'const f',
              "import type { FieldDefinition } from '@tinacms/tinacms';\nconst f"
            )
        );
        await rerun();

        expect(await config()).toContain("type: 'array', name: 'f'");
      }
    );

    it.each([
      ['an `of` names it', "[{ type: 'array', name: 'l', of: f }, f]", ''],
      [
        'an `of` names an object that holds it',
        "[{ type: 'array', name: 'l', of: holder }, f]",
        'const holder = { type: kind, fields: [f] };',
      ],
      [
        'one of two places has an unknown type',
        '[f, g as any]',
        'const g = f;',
      ],
    ])('keeps a list whole when %s', async (_, fields, extra) => {
      const written = "const f = { type: 'string', name: 'f', list: true };";
      await convert(fields, `const kind = 'x';\n${written}\n${extra}`);

      expect(await config()).toContain(written);
    });

    it('converts a list that two places reach once, and lists its `const`', async () => {
      const { out } = await convert(
        '[f, f]',
        "const f = { type: 'string', name: 'f', list: true };"
      );

      expect(count(await config(), 'of: {')).toBe(1);
      expect(count(out, 'const "f"')).toBe(1);
    });

    it.each([
      [
        'a spread',
        "{ ...base, type: 'string', name: 'f', list: true }",
        'spread or computed key:',
      ],
      [
        'a name twice',
        "{ type: 'string', name: 'f', list: true, list: true }",
        'a name twice:',
      ],
      [
        'a `list` that is a name',
        "{ type: 'string', name: 'f', list: flag }",
        'field: Write `type`',
      ],
      [
        'a `ui` it cannot read',
        "{ type: 'object', name: 'f', list: true, fields: [], ui: base }",
        'ui: Write it as a plain object.',
      ],
      [
        'a cast on `type`',
        "{ type: 'string' as any, name: 'f', list: true }",
        'field: Write `type`',
      ],
      [
        '`required: true` in `as const`',
        "{ type: 'string', name: 'f', list: true, required: true } as const",
        'read-only: v4 takes no read-only array.',
      ],
    ])('keeps a list with %s whole', async (_, field, item) => {
      const { out } = await convert(
        `[${field}]`,
        'const base = {};\nconst flag = true;'
      );

      expect(await config()).toContain(field);
      expect(out).toContain(item);
    });

    it('keeps each comment around `type`, `list` and `ui` once', async () => {
      await convert(`[{
    // 1
    type: /* 2 */ 'object', // 3
    name: 'o',
    list: /* 4 */ true, // 5
    ui: {
      // 6
      itemProps: (i) => ({ label: i.y }), // 7
      label: 'L',
    },
    fields: [],
  }, {
    type: 'string', name: 's', /* 8 */ list: /* 9 */ true /* 10 */,
  }]`);

      const text = await config();
      for (const comment of [
        '// 1',
        '/* 2 */',
        '// 3',
        '/* 4 */',
        '// 5',
        '// 6',
        '// 7',
        '/* 8 */',
        '/* 9 */',
        '/* 10 */',
      ]) {
        expect(
          count(text, comment.startsWith('//') ? `${comment}\n` : comment)
        ).toBe(1);
      }
    });

    it('changes only what the two tables name', async () => {
      await project({
        'tina/config.ts': withFields(
          "[{ type: 'string', name: 'h', label: 'H', list: true }, { type: 'object', name: 'o', list: true, ui: { validate: () => 'x' }, fields: [{ type: 'number', name: 'n', list: true }] }, { type: 'object', name: 'b', list: true, templates: [{ name: 'x', ui: { defaultItem: { a: 1 } }, fields: [] }] }]"
        )['tina/config.ts'],
      });
      const load = async () => {
        const { configs } = await evaluate('tina/config.ts');
        const loaded = configs[0] as {
          schema: { collections: { fields: unknown[] }[] };
          plugins?: unknown;
        };
        return JSON.parse(
          JSON.stringify(loaded.schema.collections[0]!.fields, (_, v) =>
            typeof v === 'function' ? `${v}` : v
          )
        );
      };
      const [h, o, b] = await load();

      await codemod();

      const { list: _h, ...plain } = h;
      const { list: _o, fields, ...object } = o;
      const { list: _b, ...blocks } = b;
      const [{ list: _n, ...number }] = fields;
      expect(await load()).toEqual([
        { ...plain, type: 'array', of: { type: 'string', name: 'h' } },
        {
          ...object,
          type: 'array',
          fields: [
            { ...number, type: 'array', of: { type: 'number', name: 'n' } },
          ],
        },
        { ...blocks, type: 'array' },
      ]);
    });

    it('passes after a person moves blocks in an `of` to the array', async () => {
      const item =
        "{ type: 'object', name: 'o', required: true, ui: { itemProps: (v: any) => ({ label: v.y }), defaultItem: { y: 'a' } }, templates: [{ name: 'x', fields: [{ type: 'string', name: 'y', required: true }] }] }";
      await convert(`[{ type: 'array', name: 'l', of: ${item} }]`);

      await write(
        'tina/config.ts',
        (await config())
          .replace(
            `of: ${item}`,
            "validators: [required()], templates: [{ name: 'x', itemLabel: (v) => String(v.y), defaultItem: { y: 'a' }, fields: [{ type: 'string', name: 'y', required: true }] }]"
          )
          .replace('import { ', 'import { required, ')
      );
      const next = await rerun();

      expect(next.out).not.toContain(IN_OF);
      expect(await config()).toContain("name: 'y', validators: [required()]");
      expect(typeErrors('tina/config.ts')).toEqual([]);
      await expect(compiled()).resolves.toBeUndefined();
    }, 120_000);
  });

  describe('start to finish', () => {
    it('moves the project of `tinacms init` to a config that compiles', async () => {
      await project(INIT_PROJECT);

      const preview = await codemod('--dry-run');
      expect(preview.err).toBe('');
      clean();
      const run = await codemod();
      expect(run.err).toBe('');
      expect(titlesAndPlaces(run.out)).toMatchInlineSnapshot(`
        "Left for you to do or check:
        Other code can read an object that you change. Search your project for its name first.

        ui.visualSelector
          components/blocks.tsx:10  field "blocks"

        process.env.GITHUB_BRANCH
          tina/config.ts:6  config

        process.env.VERCEL_GIT_COMMIT_REF
          tina/config.ts:7  config

        process.env.HEAD
          tina/config.ts:8  config

        branch
          tina/config.ts:12  config

        clientId
          tina/config.ts:14  config

        process.env.NEXT_PUBLIC_TINA_CLIENT_ID
          tina/config.ts:14  config

        token
          tina/config.ts:16  config

        process.env.TINA_TOKEN
          tina/config.ts:16  config

        media
          tina/config.ts:27  config

        no \`format\`
          tina/config.ts:36  collection "post"

        path
          tina/config.ts:39  collection "post"

        isTitle
          tina/config.ts:45  field "title"

        no \`key\` or \`label\`
          tina/config.ts:54  template "Quote"

        list
          tina/config.ts:61  field "topics"

        ui.itemProps
          tina/config.ts:65  field "links"
          tina/config.ts:72  field "people"

        ui.allowedActions
          tina/config.ts:79  collection "post"

        ui.router
          tina/config.ts:81  collection "post"

        Other code can read this. Search for its name. Then search for the name of each object that holds it.
          components/blocks.tsx:7  const "blocksField"

        Other code can read this. Find the files that import this file. Check how they use its default export.
          tina/config.ts:11  default export
        A later run can leave these out.

        Site code and \`package.json\`:
        The command does not change what this section lists.

        script that names \`tinacms\`
          package.json:4  script "dev"
          package.json:5  script "build"

        tinacms
          package.json:7  dependency "tinacms"

        tinacms/dist/react
          pages/demo/blog/[filename].tsx:1  import "useTina"

        tina/__generated__
          pages/demo/blog/[filename].tsx:2  import "default"

        "
      `);

      await applyManualMigrationSteps();
      await mkdir(path.join(root, 'node_modules/@tinacms'), {
        recursive: true,
      });
      await symlink(
        path.resolve(__dirname, '../../..'),
        path.join(root, 'node_modules/@tinacms/tinacms')
      );
      const errors: string[] = [];
      const codegen = await runCli(['codegen'], {
        cwd: root,
        log: () => {},
        logError: (message) => errors.push(message),
      });

      expect(errors).toEqual([]);
      expect(codegen).toBe(0);
      expect(typeErrors('tina/config.ts', 'components/blocks.tsx')).toEqual([]);
    }, 180_000);

    it('converts the lists of the Next.js kitchen-sink, and runs again', async () => {
      const tracked = execFileSync('git', ['ls-files', '-z', '.'], {
        cwd: KITCHEN_SINK,
        encoding: 'utf8',
      })
        .split('\0')
        .filter(Boolean);
      for (const file of tracked) {
        await cp(path.join(KITCHEN_SINK, file), path.join(root, file), {
          recursive: true,
        });
      }
      await commitAll();

      const first = await codemod();

      expect(first.err).toBe('');
      expect(first.code).toBe(0);
      const changed = git('diff', '--name-only').trim().split('\n');
      const types = (
        await Promise.all(
          changed.map(async (file) => fieldTypes(await read(file)))
        )
      ).flat();
      for (const list of [
        'hobbies',
        'nav',
        'social',
        'items',
        'actions',
        'blocks',
      ]) {
        expect(types).toContainEqual([list, 'array']);
      }
      expect(first.out).toMatch(
        /spread or computed key: [^\n]*\n(?: {2}[^\n]*\n)*? {2}tina\/collections\/post\.tsx:/
      );

      await commitAll();
      const second = await codemod();

      expect(second.err).toBe('');
      clean();
      const settings = (out: string) =>
        titlesAndPlaces(out)
          .split('\n')
          .filter((line) => line && !line.startsWith('  '))
          .filter((line) => !line.startsWith('Other code'))
          .filter((line) => !/^(A later run|The command changes no)/.test(line))
          // Only the converting run names a new `select`.
          .filter((line) => !line.startsWith('now a `select`'));
      expect(settings(second.out)).toEqual(settings(first.out));
    }, 180_000);
  });
});
