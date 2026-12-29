import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openProject } from '../../codemod/project';
import { rewrites, walkProject } from '../../codemod/run';
import { createLocalDataLayer } from '../../plugins/content/local/server/local-data-layer';
import { runCli } from '../index';

let root: string;

const NOTE =
  'This list is not complete. It lists settings inside a `t.*` call only in the run that writes the call. In a template, it lists only the settings that v3 had. It lists v3 module names in quotes in .ts, .tsx, .js, .jsx, .mjs, .mts, .cts, .cjs, .astro, .vue and .svelte files. It also lists v3 scripts and dependencies in `package.json`. `tinacms codegen` and your type checker name most of what is left. `git grep tinacms` finds every other use of the package.';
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

const evaluate = async (entry: string) => {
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
        "import { t, type CollectionSchema } from '@tinacms/tinacms';"
      )
        .replace('Post: Collection =', 'Post: CollectionSchema =')
        .replace(
          "{ type: 'string', name: 'title', isTitle: true }",
          "t.string({ name: 'title', isTitle: true })"
        )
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
    expect(out).toContain('tina/collections/post.ts:3  const "Post"');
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
      out
        .slice(out.indexOf('Left for you'), out.indexOf(NOTE))
        .replace(/isTitle: .*\n {2}.*\n\n/, '')
        .replace(/Other code can read this: .*\n {2}.*\n\n/, '');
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
    ["media: { tina: { mediaRoot: '//up//' } }", "{ mediaRoot: '/up/' }"],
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
      'format: The local content plugin reads md, mdx and json.',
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
    expect(out).not.toContain('v4 has no such setting');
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

  it('takes a `format` that is an expression', async () => {
    await project({
      'tina/config.ts': `import { defineConfig } from '@tinacms/tinacms';
export default defineConfig({
  plugins: [],
  schema: { collections: [{ name: 'a', path: 'a', format: FORMAT, fields: [] }] },
});
`,
    });

    expect((await codemod()).out).toBe(NOTHING);
  });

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
      ':9  field "four"',
      ':10  template "six"',
    ]) {
      expect(first.out).toContain(`tina/config.ts${place}`);
    }
    expect(first.out).not.toMatch(/"five"|"seven"|spread or computed/);
    expect(await read('tina/config.ts')).toContain(
      "fields: [t.string({ name: 'inner' })]"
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

  // These disks ignore letter case, so an import can spell a file another way.
  it.runIf(['darwin', 'win32'].includes(process.platform))(
    'sees a change in a file that an import spells in another case',
    async () => {
      await project({
        ...TYPED,
        'tina/config.ts': TYPED['tina/config.ts'].replace('./post', './Post'),
      });
      await writeFile(path.join(root, 'tina/post.ts'), typed(','));

      const { code, err } = await codemod();

      expect(code).toBe(1);
      expect(err).toContain('tina/post.ts');
      expect(await read('tina/post.ts')).toBe(typed(','));
    }
  );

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

    expect(dry.out).toContain(note);
    expect((await codemod()).out).not.toContain(note);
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
      },
      logError: (line) => err.push(line),
    });

    expect(code).toBe(1);
    expect(err.join('\n')).toContain('changes during the run.');
    expect(err.join('\n')).toContain(
      `Restore them with git before you run again, or the next list misses what this run left in them:\n  ${first}`
    );
    const files =
      (await read('tina/config.ts')) + (await read('tina/collections/post.ts'));
    expect(files).toContain('// saved by an editor');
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
      "t.string({ name: 'inner', validators: [required()] })"
    );
    expect(out).toContain('default export');
  });

  it('keeps two entries that share a line apart', async () => {
    const out = await output({
      'tina/config.ts': v4Config(
        '',
        "[{ name: 'a', path: 'a', format: 'md', fields: [{ type: 'string', name: 'x', list: true }] }, { name: 'b', path: 'b', format: 'md', fields: [{ type: 'string', name: 'x', list: true }] }]"
      ),
    });

    expect(out.match(/tina\/config\.ts:5:\d+ {2}field "x"/g)).toHaveLength(2);
  });

  it('prints paths from the folder of the command', async () => {
    const out = await output(
      {
        'site/tina/config.ts': v4Config(
          '',
          "[{ name: 'a', path: 'a', format: 'md', fields: [{ type: 'string', name: 'x', list: true }] }]"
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
      'tina/config.ts': fieldsOf("{ type: 'string', name: 'x', list: true }"),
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
      "[t.string({ name: 'x' }), seo]"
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

    expect(out).toContain(
      'give `tinaLocalDataLayerVitePlugin` your own adapter'
    );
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
        if (!saved && /^(Wrote |--- )/.test(message)) {
          saved = true;
          writeFileSync(path.join(root, 'tina/post.ts'), `// new\n${post}`);
        }
      },
      logError: (line) => err.push(line),
    });
    return { code, out: out.join('\n'), err: err.join('\n') };
  };
  const fieldPost =
    "export const Post = { name: 'post', path: '/p/', fields: [{ type: 'string', name: 'a', ui: { validate: () => 'x' } }] };\n";

  it('prints the whole list when a file is saved after the write', async () => {
    const { code, out, err } = await saveDuringRun([], fieldPost);

    expect(code).toBe(1);
    expect(err).toContain(
      'tina/post.ts changed during the run. Its lines in the list can be wrong.'
    );
    for (const part of ['ui.validate:', 'const "Post"', 'Keep this list.']) {
      expect(out).toContain(part);
    }
    expect(await read('tina/post.ts')).toBe(`// new\n${fieldPost}`);
  });

  it('asks for a new run when a file is saved during a dry run', async () => {
    const { code, err } = await saveDuringRun(['--dry-run'], fieldPost);

    expect(code).toBe(1);
    expect(err).toContain('tina/post.ts changes during the run.');
    expect(err).toContain('Run the same command again, with the same options');
  });

  it('names the file whose write failed, and the files before it', async () => {
    await project(TYPED);
    const err: string[] = [];
    const code = await runCli(['codemod'], {
      cwd: root,
      log: (message) => {
        const first = /^Wrote (.*)$/.exec(message)?.[1];
        if (!first) return;
        const other = first.endsWith('post.ts') ? 'config.ts' : 'post.ts';
        chmodSync(path.join(root, 'tina', other), 0o400);
      },
      logError: (line) => err.push(line),
    });

    expect(code).toBe(1);
    expect(err.join('\n')).toMatch(
      /The write of .* failed: [\s\S]*can be half-written\. Restore them with git[\s\S]*\n  .*tina\/(post|config)\.ts\n  .*tina\/(post|config)\.ts/
    );
  });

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
    .split('The command does not change what this part lists.\n\n')[1]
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
import { t } from '@tinacms/tinacms';

const title: TinaField = {
  // The page title.
  type: 'string' as const,
  name: 'title',
  required: true as const,
};

const fields: TinaField<false>[] = [
  title,
  { type: 'string', name: 'excerpt', required: false, list: false, ui: { component: 'textarea', description: 'Short' } },
  { type: 'string', name: 'mood', options: ['happy', { value: 'sad', label: 'Sad' }], ui: { component: 'select' } },
  { type: 'number', name: 'views', ui: { component: 'number', label: 'Views' } },
  { type: 'boolean', name: 'draft', ui: { component: 'toggle' } },
  { type: 'datetime', name: 'date', ui: { component: 'date' } },
  { type: 'image', name: 'hero', label: 'Hero', description: 'Top' },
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
    templates: [{ name: 'Quote', label: 'Quote', key: 'quote', fields: [{ type: 'string', name: 'said' }] }],
  },
  {
    type: 'object',
    name: 'seo',
    ui: { component: 'group' },
    fields: [{ type: 'object', name: 'og', fields: [{ type: 'string', name: 'card' }] }],
  },
  { type: 'string', name: 'fixed' } as const,
  t.array({ name: 'blocks', templates: [{ name: 'banner', fields: [{ type: 'string', name: 'heading' }] }] }),
];

const Post: Collection = { name: 'post', path: 'posts', format: 'md', fields };
export default defineConfig({ schema: { collections: [Post] } });
`;

  it('writes each field type as its `t.*` call, and the result type-checks', async () => {
    await run({ 'tina/config.ts': EVERY_TYPE });

    const written = await config();
    for (const part of [
      "const title: FieldSchema = t.string({\n  // The page title.\n  name: 'title',\n  validators: [required()],\n});",
      'const fields: FieldSchema[] = [',
      "t.string({ name: 'excerpt', multiline: true, description: 'Short' })",
      "t.select({ name: 'mood', options: [{ value: 'happy' }, { value: 'sad', label: 'Sad' }], })",
      "t.number({ name: 'views', label: 'Views' })",
      't.boolean({',
      't.datetime({',
      't.image({',
      't.reference({',
      "t.string({ name: 'secret', hidden: true })",
      't.richText({',
      "t.object({\n    name: 'seo',",
      "t.string({ name: 'card' })",
      "t.string({ name: 'fixed' }),",
      "t.string({ name: 'heading' })",
      "t.string({ name: 'said' })",
    ]) {
      expect(written.replaceAll(/,? \}\)/g, ' })')).toContain(
        part.replaceAll(/,? \}\)/g, ' })')
      );
    }
    expect(written).not.toMatch(/TinaField|type: '|as const|component/);
    expect(typeErrors('tina/config.ts')).toEqual([]);
  }, 120_000);

  it.each([
    [
      'a spread',
      '{ ...base, type: "string", name: "f" }',
      'spread or computed key: Write the settings out.',
    ],
    [
      'a computed key',
      '{ [key]: 1, type: "string", name: "f" }',
      'spread or computed key:',
    ],
    [
      'no `type`',
      '{ name: "f" }',
      'field: Write the field with the `t.*` builder that fits.',
    ],
    [
      'a `type` that is a name',
      '{ type: kind, name: "f" }',
      'field: Write the field with',
    ],
    [
      'a `list` that is a name',
      '{ type: "string", name: "f", list: flag }',
      'field: Write the field with',
    ],
    [
      '`list: true`',
      '{ type: "string", name: "f", list: true, ui: { component: "tags" } }',
      'list: v4 reads this as a single value.',
    ],
    [
      '`password`',
      '{ type: "password", name: "f" }',
      'password: Register a field plugin',
    ],
    [
      '`displayOnly`',
      '{ type: "displayOnly", name: "f" }',
      'displayOnly: Register a field plugin',
    ],
    [
      'templates and no `list`',
      '{ type: "object", name: "f", templates: [{ name: "x", fields: [{ type: "string", name: "y" }] }] }',
      'templates: v4 has blocks only in a list.',
    ],
    [
      'empty options',
      '{ type: "string", name: "f", options: [] }',
      'options: Write the field with `t.select`',
    ],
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
      'a number as an option',
      '{ type: "string", name: "f", options: [1] }',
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
      expect(out).not.toContain('Keep this list.');
      expect(out).not.toContain('Other code can read this');
    }
  );

  it('writes no name twice, and keeps `required: true` beside `validators`', async () => {
    const { out } = await run(
      withFields(`[
    { type: 'string', name: 'a', label: 'A', description: 'd', multiline: false, required: true, validators: [], ui: { component: 'textarea', label: 'B', description: 'e' } },
    { type: 'string', name: 'b', hidden: false, required: false, validators: [], ui: { component: 'hidden' } },
    { type: 'string', name: 'c', required: isRequired, ui: { label: true } },
  ]`)
    );

    const written = await config();
    expect(written).toContain(
      "t.string({ name: 'a', label: 'A', description: 'd', multiline: false, required: true, validators: [], ui: { component: 'textarea', label: 'B', description: 'e' } })"
    );
    expect(written).toContain(
      "t.string({ name: 'b', hidden: false, validators: [], ui: { component: 'hidden' } })"
    );
    expect(written).toContain(
      "t.string({ name: 'c', required: isRequired, ui: { label: true } })"
    );
    for (const part of [
      'ui.component: Keep the v4 one at the top level, and delete this.',
      'ui.label: Keep the v4 one',
      'ui.description: Keep the v4 one',
      'required: Add `required()` to `validators`, then delete this.',
      'required: Use the `required()` validator in `validators`',
      'ui.label: v4 takes a string here.',
    ]) {
      expect(out).toContain(part);
    }
  });

  it('lists each setting that stays, and says when it does not know a name', async () => {
    const left = `isTitle: true, searchable: false, uid: true, indexed: true, nameOverride: 'n', uploadDir: dir, accept: 'pdf', parser: p, templateKey: 'k', width: 'half', madeUp: 1, collections: [], label: false`;
    const v4 = `validators: [], multiline: true, hidden: true, defaultValue: 'x', defaultItem: 'y'`;
    const { out } = await run(
      withFields(`[
    { type: 'string', name: 's', ${left}, ${v4} },
    { type: 'rich-text', name: 'r', toolbarOverride: ['bold'] },
    { type: 'string', name: 'u', isBody: true, ui: { validate: check, parse: p, format: p, dateFormat: 'x', colors: [], min: 1, itemProps: p, component: 'color', other: 1 } },
  ]`)
    );

    expect(await config()).toContain(`t.string({ name: 's', ${left}, ${v4} })`);
    const listed = out.slice(0, out.indexOf('Other code can read this'));
    for (const part of [
      'isTitle: Delete it. v4 titles a document',
      'searchable: Use `defineSearchPlugin`',
      'uid: Not in v4 yet.',
      'indexed: Delete it.',
      'nameOverride: Not in v4 yet.',
      'uploadDir: Not in v4 yet.',
      'accept: Not in v4 yet.',
      'parser: Not in v4 yet.',
      'templateKey: v4 always stores',
      'width: v4 has no such setting.',
      "madeUp: This command doesn't know this setting.",
      'collections: v4 has no such setting.',
      'label: v4 takes a string here.',
      'toolbarOverride: Use `overrides: { toolbar: [ … ] }`.',
      'isBody: Keep it.',
      'ui.validate: Use `required`',
      'ui.parse: Declare it',
      'ui.format: Declare it',
      'ui.dateFormat: Not in v4 yet.',
      'ui.colors: Not in v4 yet.',
      'ui.min: Delete it.',
      'ui.itemProps: Delete it.',
      'ui.component: Register a field plugin',
      'ui.other: v4 has no such setting.',
    ]) {
      expect(listed).toContain(part);
    }
    for (const name of [
      'validators',
      'multiline',
      'hidden',
      'defaultValue',
      'defaultItem',
    ]) {
      expect(listed).not.toMatch(new RegExp(`^${name}:`, 'm'));
    }
  });

  it('lists default values, keeps comments and the order, and names v4 media paths once', async () => {
    const { out } = await run(
      withFields(`[
    {
      type: 'image',
      name: 'a',
      ui: {
        // why
        label: 'A', // the label
        defaultValue: '/img/a.png',
      },
    },
    {
      type: 'image',
      name: 'b',
      ui: {
        // only a label
        label: 'B', // end
      },
    },
    { type: 'datetime', name: 'd', ui: { defaultValue: new Date(), defaultItem: () => 1 } },
  ]`)
    );

    const written = await config();
    expect(written).toContain("defaultValue: '/img/a.png',");
    expect(written).toContain('defaultValue: new Date()');
    for (const comment of [
      '// why',
      '// the label',
      '// only a label',
      '// end',
    ]) {
      expect(count(written, comment)).toBe(1);
    }
    expect(written.indexOf("name: 'a'")).toBeLessThan(
      written.indexOf("label: 'A'")
    );
    expect(written.indexOf("label: 'A'")).toBeLessThan(
      written.indexOf('ui: {')
    );
    expect(out).toContain('ui.defaultValue: Move it to the top level');
    expect(out).toContain('ui.defaultItem: Move it to the top level');
    expect(count(out, 'A v4 media path has no `/` at the start')).toBe(1);
    expect(typeErrors('tina/config.ts').join()).not.toMatch(/expected/);
  }, 120_000);

  it('converts the fields of a template, and lists its v3 settings on every run', async () => {
    const files = {
      'tina/config.ts': configWith(
        "import { hero } from './hero';",
        "{ collections: [{ name: 'a', path: 'a', format: 'md', templates: [hero] }] }"
      ),
      'tina/hero.ts': `import type { Template } from 'tinacms';
export const hero: Template = {
  name: 'hero',
  label: false,
  nameOverride: 'Hero',
  other: 1,
  ui: { itemProps: (item) => ({ label: item.h }), previewSrc: '/a.png', defaultItem: {}, x: 1 },
  fields: [{ type: 'string', name: 'h' }],
};
`,
    };
    const items = [
      'label: v4 takes a string here.',
      'nameOverride: Not in v4 yet.',
      'ui.itemProps: On a block, write `itemLabel`',
      'ui.previewSrc: On a block, move the image',
      'ui.defaultItem: Move it to the top level of the template',
      'ui.x: v4 has no such setting.',
    ];

    const first = await run(files);

    const written = await read('tina/hero.ts');
    expect(written).toContain("fields: [t.string({ name: 'h' })],");
    expect(written).toContain("import type { Template } from 'tinacms';");
    expect(
      written.slice(written.indexOf('export'), written.indexOf('  fields'))
    ).toBe(
      files['tina/hero.ts'].slice(
        files['tina/hero.ts'].indexOf('export'),
        files['tina/hero.ts'].indexOf('  fields')
      )
    );
    const second = await rerun();
    for (const item of items) {
      expect(first.out).toContain(item);
      expect(second.out).toContain(item);
    }
    expect(first.out).not.toMatch(/^other:/m);
  });

  it('changes only what the field rules name', async () => {
    const files = {
      'tina/config.ts': `import { defineConfig } from 'tinacms';
import { Post } from './post';
export default defineConfig({ clientId: 'c', schema: { collections: [Post] } });
`,
      'tina/post.ts': `export const Post = {
  name: 'post',
  path: 'p',
  ui: { router: () => 'x' },
  templates: [{ name: 't', label: 'T', ui: { defaultItem: { s: 1 } }, fields: [
    { type: 'string', name: 's', label: 'S', required: true, searchable: false, ui: { validate: () => 'v', description: 'D' } },
    { type: 'object', name: 'o', fields: [{ type: 'string', name: 'c', options: ['x'] }] },
  ] }],
};
`,
    };
    await project(files);
    const load = async () => {
      const { exported, configs } = await evaluate('tina/config.ts');
      const post = await evaluate('tina/post.ts');
      return { exported, config: configs[0], post: post.exported.Post };
    };
    const before = await load();

    expect((await codemod()).code).toBe(0);

    const after = await load();
    const template = (loaded: typeof before) =>
      (loaded.post as { templates: Record<string, unknown>[] }).templates[0]!;
    expect(JSON.stringify(template(after).fields)).toBe(
      JSON.stringify([
        {
          name: 's',
          label: 'S',
          validators: ['required'],
          searchable: false,
          description: 'D',
          ui: {},
          t: 'string',
        },
        {
          name: 'o',
          fields: [{ name: 'c', options: [{ value: 'x' }], t: 'select' }],
          t: 'object',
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

  it('lists each converted `const` once, in a dry run too', async () => {
    await project({
      'tina/config.ts': configWith(
        "import { all, one } from './fields';",
        "{ collections: [{ name: 'a', path: 'a', format: 'md', fields: all }, { name: 'b', path: 'b', format: 'md', fields: [one, ...all] }] }"
      ),
      'tina/fields.ts': `export const one = { type: 'string', name: 'one' };
export const all = [one, { type: 'string', name: 'two' }];
`,
      'tina/reader.ts': `import { one } from './fields';
export const type = one.type;
`,
    });
    const listed = (out: string) =>
      out
        .split('Other code can read this: search for its name.\n')[1]
        ?.split('\n\n')[0];
    // A real run adds the import above them.
    const at = (first: number) =>
      `  tina/fields.ts:${first}  const "one"\n  tina/fields.ts:${first + 1}  const "all"`;

    const dry = await codemod('--dry-run');
    const real = await codemod();

    expect(listed(dry.out)).toBe(at(1));
    expect(listed(real.out)).toBe(at(2));
    expect((await rerun()).out).not.toContain('Other code can read this');
  });

  it('leaves a field that spreads a `const`, then follows what a person writes', async () => {
    const above = "const tags = { type: 'string', name: 'tags' };";
    const first = await run(
      withFields(
        "[tags, { ...tags, name: 'more', ui: { component: 'x' } }]",
        above
      )
    );
    const spread = "{ ...tags, name: 'more', ui: { component: 'x' } }";
    expect(await config()).toContain(
      "const tags = t.string({ name: 'tags' });"
    );
    expect(await config()).toContain(spread);
    expect(first.out).toContain('spread or computed key:');
    expect(first.out).toContain('const "tags"');

    const before = await config();
    await project({
      'tina/config.ts': before.replace(
        spread,
        "t.array({ ...tags, name: 'more', ui: {} })"
      ),
    });
    const second = await codemod();
    expect(second.out).toContain('fields out of sight');
    expect(second.out).not.toMatch(/spread or computed|^ui/m);

    await project({
      'tina/config.ts': before.replace(
        spread,
        "{ type: 'string', name: 'more', ui: { component: 'text' } }"
      ),
    });
    await codemod();
    expect(await config()).toContain("t.string({ name: 'more' })");
  });

  it('says to keep the list, and lists nothing about `t.*` calls on the next run', async () => {
    const first = await run(
      withFields(
        `[
    { type: 'string', name: 'a', isTitle: true, ui: { validate: check } },
    { type: 'string', name: 'b', list: true },
    t.string({ name: 'c', ui: {}, required: true }),
  ]`,
        "import { t } from '@tinacms/tinacms';"
      )
    );
    const written = await config();
    expect(first.out).toContain(
      'Keep this list. A later run does not repeat the settings'
    );
    expect(first.out).toContain(
      'It lists settings inside a `t.*` call only in the run that writes the call.'
    );

    const second = await rerun();

    expect(await config()).toBe(written);
    clean();
    expect(second.out).toContain('field "b"');
    expect(second.out).not.toMatch(
      /isTitle|ui\.|required|field "[ac]"|Keep this list/
    );
  });

  it('adds the import below the directives and top comments of a file that has none', async () => {
    await run({
      'tina/config.ts': configWith(
        "import { title } from './title';\nimport { body } from './body';",
        "{ collections: [{ name: 'a', path: 'a', format: 'md', fields: [title, body] }] }"
      ),
      'tina/title.ts': `'use client';
// @ts-check
export const title = { type: 'string', name: 'title' };
`,
      'tina/body.ts': `#!/usr/bin/env node
// Header.

/** The body. */
export const body = { type: 'rich-text', name: 'body' };
`,
    });

    expect(await read('tina/title.ts')).toBe(
      "'use client';\n// @ts-check\nimport { t } from '@tinacms/tinacms';\nexport const title = t.string({ name: 'title' });\n"
    );
    expect(await read('tina/body.ts')).toBe(
      "#!/usr/bin/env node\n// Header.\n\nimport { t } from '@tinacms/tinacms';\n/** The body. */\nexport const body = t.richText({ name: 'body' });\n"
    );
  });
});
