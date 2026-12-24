import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../index';

let root: string;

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

describe('runCli codemod', () => {
  it('rewrites only the files the schema uses and lists the rest', async () => {
    await project({ ...PROJECT, 'tina/unused.ts': collection() });

    const { code, out, err } = await codemod();

    expect(err).toBe('');
    expect(code).toBe(0);
    expect(git('status', '--porcelain')).toBe(
      ' M tina/collections/post.ts\n M tina/config.ts\n'
    );
    expect(out).toContain(`Wrote ${path.join(root, 'tina/config.ts')}`);
    expect(out).toContain(
      `Wrote ${path.join(root, 'tina/collections/post.ts')}`
    );
    expect(await read('tina/collections/post.ts')).toBe(
      `import type { CollectionSchema } from '@tinacms/tinacms';

export const Post: CollectionSchema = {
  name: 'post',
  label: 'Posts',
  path: 'content/posts', // where they live
  format: 'md',
  allowedActions: {
    canDelete: false,
  },
  ui: {
    // Editors may not delete.
    router: ({ document }) => document._sys.filename,
  },
  fields: [{ type: 'string', name: 'title', isTitle: true }],
};
`
    );
    const config = await read('tina/config.ts');
    expect(config).toContain(
      "import { localContentPlugin, localMediaPlugin, defineConfig } from '@tinacms/tinacms';"
    );
    expect(config).toContain(
      "plugins: [localContentPlugin(), localMediaPlugin({ mediaRoot: 'uploads' })],"
    );
    expect(config).toContain('// Images live in the repository.');
    expect(config).not.toContain('media:');
    expect(out).toContain(
      'ui.router: Set `preview` on `<TinaAdmin>` in `tina/admin.tsx`.\n  tina/collections/post.ts:13  collection "post"'
    );
    expect(out).toContain('tina/collections/post.ts:15  field "title"');
    expect(out).toContain(
      '...(isLocal ? [<those calls>] : [tinaCloud({ clientId })])'
    );
    expect(out).not.toContain('localMediaPlugin()');
    expect(out).toContain('tina/config.ts:8  config');
    expect(out).toContain('2. Delete public/admin');
    expect(out).toContain('without the `paths` of your tsconfig');
  });

  it('writes nothing on a second run and reports the same items', async () => {
    await project(PROJECT);
    const first = await codemod();
    await commitAll();

    const second = await codemod();

    expect(second.code).toBe(0);
    clean();
    const items = (out: string) =>
      out.slice(out.indexOf('Left for you'), out.indexOf('Next steps:'));
    expect(second.out.slice(second.out.indexOf('Left for you'))).toBe(
      items(first.out).trimEnd()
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
    const diff = dry.out.slice(0, dry.out.indexOf('\nNext steps'));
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

      expect((await codemod()).code).toBe(0);

      expect(await read('schema/lists.ts')).toContain("path: 'posts'");
      expect(await read('components/page.ts')).toContain("path: 'pages'");
      expect(await read('components/decoy.ts')).toBe(collection());
    }
  );

  it('leaves a shared const, and everything that it uses, with the other use', async () => {
    await project({
      'tina/config.ts': SMALL['tina/config.ts'],
      'tina/post.ts': collection(),
      'tina/other.ts':
        "import { Post } from './post';\nexport const fields = Post.fields;\n",
    });

    const { out } = await codemod();

    expect(await read('tina/post.ts')).toBe(collection());
    expect(out).toContain(
      'shared: Give the other use its own copy, or convert both by hand.\n  tina/post.ts:1  collection "post" (also used at tina/other.ts:2)'
    );
  });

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
    [
      "media: { tina: { mediaRoot: '', publicFolder: 'public' } }",
      'v4 media needs a folder',
    ],
    ['media: { loadCustomStore: async () => null }', 'Use a v4 media plugin'],
    [
      "media: { tina: { mediaRoot: dir, publicFolder: 'public' } }",
      'Set your folder with',
    ],
    [
      "media: { tina: { mediaRoot: 'img', publicFolder: 'static' } }",
      'Set your folder with',
    ],
  ])('keeps and reports %s', async (media, action) => {
    await project({
      'tina/config.ts': configWith(
        "const dir = 'x';",
        '{ collections: [] }',
        `\n  build: { publicFolder: 'public', outputFolder: 'admin' },\n  ${media},`
      ),
    });

    const { out } = await codemod();

    const config = await read('tina/config.ts');
    expect(config).toContain(media);
    expect(config).toContain('localMediaPlugin()');
    expect(out).toContain(action);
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
      'path: v4 has this setting. Write the value as a literal',
      'path: v4 needs a folder.',
      'format: v4 reads md, mdx, json and yaml.',
      'label: v4 has this setting.',
      'defaultItem: Set `defaultValue` on each field',
      'ui.global: Not in v4 yet.',
      'call "makeCollection"',
      'spread or computed key: Write the settings out',
      'ui.allowedActions: v4 has this setting.',
      'search: Use `defineSearchPlugin`',
    ]) {
      expect(out).toContain(line);
    }
    expect(out).not.toContain('v4 has no such setting');
    expect(await read('tina/config.ts')).toContain('plugins: [mine()],');
  });

  it('reports only v3 names in v4 code, and drops an item once fixed', async () => {
    const config = (field: string) =>
      `import { defineCollection, defineConfig, localContentPlugin, t } from '@tinacms/tinacms';
export default defineConfig({
  plugins: [localContentPlugin()],
  schema: {
    collections: [
      defineCollection({
        name: 'a',
        path: 'a',
        format: ['md', 'mdx'],
        hooks: [],
        fields: [
          ${field},
          t.select({ name: 's', options: [{ value: 'x' }] }),
          { type: 'rating', name: 'r' },
          rating({ name: 'r2' }),
        ],
      }),
    ],
  },
});
`;
    await project({
      'tina/config.ts': config("t.string({ name: 'x', required: true })"),
    });

    const before = await codemod();
    await project({ 'tina/config.ts': config("t.string({ name: 'x' })") });
    const after = await codemod();

    expect(before.out).toContain('required: Use `validators: [required()]`.');
    expect(after.out).not.toContain('required');
    expect(after.out).toContain('call "rating"');
    expect(after.out).not.toMatch(/field "s"|field "r"|hooks|format/);
    clean();
  });

  it.each([
    [
      'is changed',
      async () => writeFile(path.join(root, 'tina/post.ts'), collection(',')),
    ],
    [
      'is staged',
      async () => {
        await writeFile(path.join(root, 'tina/post.ts'), collection(','));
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
        await writeFile(path.join(root, 'tina/post.ts'), collection(','));
      },
    ],
  ])('writes nothing when a file it would change %s', async (_, dirty) => {
    await project(SMALL);
    await dirty();

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain('Commit these files first');
    expect(err).toContain('tina/post.ts');
    expect(await read('tina/config.ts')).toBe(SMALL['tina/config.ts']);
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

  it('strips one slash from each end of a path, in .tsx and .jsx', async () => {
    await project({
      'tina/config.tsx': configWith(
        "import { Post } from './post.jsx';",
        '{ collections: [Post, { name: "b", path: "//b//", fields: [] }] }'
      ),
      'tina/post.jsx': `// <A/>\nexport const Post = { name: 'post', path: '/posts/', fields: [], x: <A /> };\n`,
    });

    expect((await codemod()).code).toBe(0);

    expect(await read('tina/config.tsx')).toContain('path: "/b/"');
    expect(await read('tina/post.jsx')).toContain("path: 'posts'");
  });

  it.each([
    ['the config is missing', {}, 'Pass the config with `--config <path>`'],
    [
      'there is no defineConfig',
      { 'tina/config.ts': 'export default {};\n' },
      'found no `defineConfig`',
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
    expect(err).toContain('is not in a git repository');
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

  it('moves media that is the last setting', async () => {
    await run({
      'tina/config.ts': `import { defineConfig } from 'tinacms';
export default defineConfig({ ${build}, schema: { collections: [] }, ${media} });
`,
    });

    expect(await read('tina/config.ts')).toContain(
      "schema: { collections: [] }, plugins: [localContentPlugin(), localMediaPlugin({ mediaRoot: 'img' })] });"
    );
  });

  it('reports a mediaRoot that the Vite plugin needs, and a name that is not there', async () => {
    const { out } = await run({
      'tina/config.ts': configWith(
        "import { gone } from './gone';",
        '{ collections: [gone] }',
        `\n  ${build},\n  ${media},`
      ),
    });

    expect(out).toContain(
      'media.mediaRoot: Check that `tinaLocalDataLayerVitePlugin` has the same `mediaRoot`.'
    );
    expect(out).toContain('The name cannot be resolved. Check the import.');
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
      "const Post: CollectionSchema = { name: 'post', path: 'p', format: 'md', fields: [] };"
    );
  });

  it('adds format when an empty ui is the last setting', async () => {
    await run({
      'tina/config.ts': collectionsOnly(
        '',
        "[{ name: 'a', fields: [], path: 'p', ui: {} }, { name: 'b', fields: [], ui: {} }]"
      ),
    });

    const config = await read('tina/config.ts');
    expect(config).toContain(
      "{ name: 'a', fields: [], path: 'p', format: 'md', }"
    );
    expect(config).toContain("{ name: 'b', format: 'md', fields: [], }");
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

  it('keeps a default import beside the named ones it removes', async () => {
    const { out } = await run({
      'tina/config.ts': `import tina, { defineConfig } from 'tinacms';
export default defineConfig({ schema: { collections: [] } });
`,
    });

    expect(await read('tina/config.ts')).toContain(
      "import tina from 'tinacms';"
    );
    expect(out).toContain('import "tina"');
  });

  it.each([
    [
      'the alias of another tsconfig reference',
      {
        'tsconfig.json': JSON.stringify({
          files: [],
          references: [
            { path: './tsconfig.node.json' },
            { path: './tsconfig.app.json' },
          ],
        }),
        'tsconfig.node.json': JSON.stringify({ include: ['tina'] }),
        'tsconfig.app.json': JSON.stringify({
          compilerOptions: { paths: { '@/*': ['./*'] } },
          include: ['src'],
        }),
        'src/use.ts':
          "import { Post } from '@/tina/post';\nPost.path.startsWith('/');\n",
      },
    ],
    [
      'a renamed re-export through a namespace',
      {
        'src/index.ts': "export { Post as Article } from '../tina/post';\n",
        'src/use.ts': "import * as all from './index';\nall.Article.path;\n",
      },
    ],
    [
      'a whole namespace',
      {
        'src/use.ts':
          "import * as all from '../tina/post';\nObject.values(all);\n",
      },
    ],
    [
      'a dynamic import',
      {
        'src/use.ts':
          "const { Post: p } = await import('../tina/post');\np.path;\n",
      },
    ],
    [
      'require',
      {
        'src/use.js': "const { Post } = require('../tina/post');\nPost.path;\n",
      },
    ],
    [
      'a namespace export used whole',
      {
        'src/index.ts': "export * as schema from '../tina/post';\n",
        'src/use.ts':
          "import { schema } from './index';\nObject.values(schema);\n",
      },
    ],
    [
      'a namespace import that is exported again',
      {
        'src/index.ts':
          "import * as all from '../tina/post';\nexport { all };\n",
        'src/use.ts': "import { all } from './index';\nObject.values(all);\n",
      },
    ],
    [
      'a default export of a namespace',
      {
        'src/index.ts':
          "import * as all from '../tina/post';\nexport default all;\n",
        'src/use.ts': "import all from './index';\nObject.values(all);\n",
      },
    ],
    [
      'import = require',
      { 'src/use.ts': "import all = require('../tina/post');\nall.Post;\n" },
    ],
    [
      'an .mts file',
      { 'src/use.mts': "import { Post } from '../tina/post';\nPost.path;\n" },
    ],
  ])('leaves a collection that is read through %s', async (_, files) => {
    const { out } = await run({ ...SMALL, ...files });

    expect(await read('tina/post.ts')).toBe(collection());
    expect(out).toContain('(also used at src/');
  });

  it.each([
    [
      'before the actions',
      "ui: { allowedActions: /* c */ { delete: false }, router: () => 'x' },",
    ],
    [
      'before the comma after the actions',
      "ui: { allowedActions: { delete: false } /* c */, router: () => 'x' },",
    ],
    ['before the comma after an empty ui', 'ui: {} /* c */,'],
    ['before the comma after the path', 'path: "q" /* c */, ui: {},'],
    ['and a comma that leads the line', '/* c */ name2: 1\n  , ui: {}'],
  ])('keeps a comment %s', async (_, settings) => {
    await run({
      'tina/config.ts': collectionsOnly(
        '',
        `[{\n  name: 'a',\n  fields: [],\n  ${settings}\n}]`
      ),
    });

    const config = await read('tina/config.ts');
    expect(config.split('/* c */')).toHaveLength(2);
    expect(config).toContain("format: 'md'");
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
  const reminder = 'media.mediaRoot: Check that';

  it.each([
    ['after the last property', 'ui: {} /* nothing yet */'],
    [
      'after the actions',
      "path: 'a', format: 'md', ui: { allowedActions: {} } /* none */",
    ],
  ])('does not let a block comment %s reach a later one', async (_, last) => {
    const post = `export const a = {
  name: 'a',
  fields: [],
  ${last}
};

export const labels = ['x' /* y */];

export const b = {
  name: 'b' /* id */,
  path: 'b',
  fields: [],
};
`;
    await run({
      'tina/config.ts': config("import { a, b } from './post';", '[a, b]'),
      'tina/post.ts': post,
    });

    const written = await read('tina/post.ts');
    expect(written).toContain("export const labels = ['x' /* y */];");
    expect(written).toContain("export const b = {\n  name: 'b' /* id */,");
    expect(written.match(/format: 'md'/g)).toHaveLength(2);
  });

  const post =
    "export const post = { name: 'post', path: 'content/posts/', fields: [] };\n";

  it.each([
    ['a shared list', `${post}export const lists = [post];\n`, '[...lists]'],
    [
      'a list in a shared list',
      `${post}const inner = [post];\nexport const lists = [...inner];\n`,
      'lists',
    ],
  ])('leaves a const that %s holds', async (_, source, list) => {
    const { out } = await run({
      'tina/config.ts': config("import { lists } from './post';", list),
      'tina/post.ts': source,
      'src/use.ts':
        "import { lists } from '../tina/post';\nlists.map((c) => c);\n",
    });

    expect(await read('tina/post.ts')).toBe(source);
    expect(out).toContain('(also used at src/use.ts:2)');
  });

  it('leaves a default export that a namespace reads', async () => {
    const source = `const Post = { name: 'post', path: '/posts/', fields: [] };
export default Post;
`;
    const { out } = await run({
      'tina/config.ts': config("import Post from './post';", '[Post]'),
      'tina/post.ts': source,
      'src/a.ts':
        "import * as schema from '../tina/post';\nschema.default.path;\n",
    });

    expect(await read('tina/post.ts')).toBe(source);
    expect(out).toContain('(also used at src/a.ts:2)');
  });

  it('lists a label and a media root on each run until a person fixes it', async () => {
    const collections = "[{ name: 'a', path: 'a', label: LABEL, fields: [] }]";
    await run({
      'tina/config.ts': config(
        "const LABEL = 'A';",
        collections,
        `${build}${media}`
      ),
    });

    const second = await rerun();
    expect(second.out).toContain('label: v4 has this setting.');
    expect(second.out).toContain(reminder);

    const written = await read('tina/config.ts');
    await project({
      'tina/config.ts': written.replace('label: LABEL', "label: 'A'"),
    });
    const third = await rerun();
    expect(third.out).not.toContain('label:');
    expect(third.out).toContain(reminder);
  });

  it.each([
    [
      'behind a condition',
      "[...(local ? [localMediaPlugin({ mediaRoot: 'img' })] : [])]",
    ],
    ['in a const', 'list'],
    ['with a dynamic root', '[localMediaPlugin({ mediaRoot: dir })]'],
    ['with options from a const', '[localMediaPlugin(options)]'],
  ])('reminds about a localMediaPlugin %s', async (_, plugins) => {
    const { out } = await run({
      'tina/config.ts': `import { defineConfig, localMediaPlugin } from '@tinacms/tinacms';
const list = [localMediaPlugin({ mediaRoot: 'img' })];
const options = { mediaRoot: 'img' };
export default defineConfig({ plugins: ${plugins}, schema: { collections: [] } });
`,
    });

    expect(out).toContain(reminder);
  });

  it('does not remind about the uploads folder', async () => {
    const { out } = await run({
      'tina/config.ts': `import { defineConfig, localMediaPlugin } from '@tinacms/tinacms';
export default defineConfig({ plugins: [localMediaPlugin({ mediaRoot: 'uploads' }), localMediaPlugin()], schema: { collections: [] } });
`,
    });

    expect(out).not.toContain(reminder);
  });

  it('accepts the fields of a template that come from a default export', async () => {
    const { out } = await run({
      'tina/config.ts': `import { defineConfig, t } from '@tinacms/tinacms';
import fields from './fields';
export default defineConfig({
  schema: { collections: [{ name: 'a', path: 'a', format: 'md', templates: [{ name: 't', fields }] }] },
});
`,
      'tina/fields.ts': `import { t } from '@tinacms/tinacms';
export default [t.string({ name: 'title' })];
`,
    });

    expect(out).toContain('Nothing to convert.');
  });

  it.each([
    [
      'publicFolder is a const',
      "build: { publicFolder: folder, outputFolder: 'cms' }",
    ],
    ['build is a const', 'build'],
    [
      'the output folder is empty',
      "build: { publicFolder: 'public', outputFolder: '' }",
    ],
    ['build has a spread', "build: { ...base, outputFolder: 'cms' }"],
  ])('names no folder to delete when %s', async (_, setting) => {
    const { out } = await run({
      'tina/config.ts': config(
        "const folder = 'static';\nconst build = { publicFolder: folder };\nconst base = {};\nimport { a } from './post';",
        '[a]',
        `\n  ${setting},`
      ),
      'tina/post.ts': "export const a = { name: 'a', fields: [] };\n",
    });

    expect(out).toContain(
      'Delete the files of the admin that v3 built, and no other file. They are in <publicFolder>/<outputFolder>'
    );
    expect(out).not.toMatch(/Delete (public|static)/);
  });

  it.each(['./', ''])(
    'names the admin folder when publicFolder is %j',
    async (publicFolder) => {
      const { out } = await run({
        'tina/config.ts': config(
          '',
          "[{ name: 'a', fields: [] }]",
          `\n  build: { publicFolder: '${publicFolder}', outputFolder: 'admin' },`
        ),
      });

      expect(out).toContain('Delete admin,');
    }
  );

  it('names the admin folder from the working directory, with --root', async () => {
    const { out } = await run(
      {
        'site/tina/config.ts': config('', "[{ name: 'a', fields: [] }]", build),
      },
      '--root',
      'site'
    );

    expect(out).toContain('Delete site/public/admin,');
  });

  it('says in a dry run that the next steps come after a real run', async () => {
    const dry = await run(SMALL, '--dry-run');
    const note = 'Dry run: nothing was written.';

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
      expect(err).toContain('No file was written.');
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

  it('refuses two defineConfig calls with no default export', async () => {
    await project({ 'tina/config.ts': two('') });

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain('Make it the default export.');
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

  it('reports an import of tinacms that has no names', async () => {
    await run({
      'tina/config.ts': config("import 'tinacms';", '[]'),
    });

    expect((await rerun()).out).toContain(
      'v4 has no `tinacms` package. Replace this import.'
    );
  });

  it('reports a format that a spread written out leaves missing', async () => {
    const { out } = await run({
      'tina/config.ts': `import { defineConfig } from '@tinacms/tinacms';
export default defineConfig({ schema: { collections: [{ name: 'a', path: '/posts/', fields: [] }] } });
`,
    });

    expect(out).toContain("v4 needs `format`. Add `format: 'md'`.");
    expect(out).toContain('Remove the slash from each end.');
  });

  it('does not strip a path again on a second run', async () => {
    await run({
      'tina/config.ts': config("import { Post } from './post';", '[Post]'),
      'tina/post.ts':
        "export const Post = { name: 'post', path: '//posts//', fields: [] };\n",
    });

    const second = await rerun();

    expect(await read('tina/post.ts')).toContain("path: '/posts/'");
    expect(second.out).toContain('Remove the slash from each end.');
  });

  it.each([
    [
      'the v3 type',
      "import type { Collection } from 'tinacms';",
      ': Collection',
      '',
    ],
    ['actions under ui', '', '', 'ui: { allowedActions: { delete: false } },'],
  ])(
    'converts a freed collection that has a format and %s',
    async (_, imports, type, ui) => {
      const other =
        "import { Post } from '../tina/post';\nexport const p = Post.path;\n";
      await run({
        'tina/config.ts': config("import { Post } from './post';", '[Post]'),
        'tina/post.ts': `${imports}
export const Post${type} = { name: 'post', path: '/posts/', format: 'md', ${ui} fields: [] };
`,
        'src/use.ts': other,
      });
      await project({ 'src/use.ts': "export const p = 'posts';\n" });

      await codemod();

      const written = await read('tina/post.ts');
      expect(written).toContain("path: 'posts'");
      expect(written).not.toMatch(/: Collection\b|ui: \{ allowedActions/);
    }
  );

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
    expect(err.join('\n')).toContain('changed during the run.');
    expect(err.join('\n')).toContain(`git can restore them:\n  ${first}`);
    const files =
      (await read('tina/config.ts')) + (await read('tina/collections/post.ts'));
    expect(files).toContain('// saved by an editor');
  });

  it.each([
    [
      'git is not installed',
      { PATH: '' },
      'git is not installed, or is not on your PATH.',
    ],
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
    expect(err).not.toContain('is not in a git repository');
  });

  it('gives each v4 field setting the right action', async () => {
    const { out } = await run({
      'tina/config.ts': `import { defineConfig, t } from '@tinacms/tinacms';
export default defineConfig({
  schema: { collections: [{ name: 'a', path: 'a', format: 'md', fields: [
    t.reference({ name: 'r', collections: ['a'], ui: { collectionFilter: {}, optionComponent: () => null } }),
    t.array({ name: 'b', templates: [], ui: { visualSelector: true } }),
  ] }] },
});
`,
    });

    expect(out).toContain('ui.collectionFilter: Not in v4 yet.');
    expect(out).toContain('ui.optionComponent: Not in v4 yet.');
    expect(out).toContain(
      'ui.visualSelector: v4 has `picker` on `t.array` for this.'
    );
    expect(out).not.toContain('Delete it');
  });
});
