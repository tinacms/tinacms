import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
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
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openProject } from '../../codemod/project';
import { rewrites, walkProject } from '../../codemod/run';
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
      POST.replace(
        "import type { Collection } from 'tinacms';",
        "import type { CollectionSchema } from '@tinacms/tinacms';"
      )
        .replace('Post: Collection =', 'Post: CollectionSchema =')
        .replace(
          '// where they live\n',
          "// where they live\n  format: 'md',\n"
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
      'ui.router: Set `preview` on `<TinaAdmin>` in `tina/admin.tsx`.\n  tina/collections/post.ts:13  collection "post"'
    );
    expect(out).toContain('ui.allowedActions: Write `allowedActions` beside');
    expect(out).toContain('path: Remove the slash from each end.');
    expect(out).toContain('media: v4 takes the folder on its plugins.');
    expect(out).toContain('tina/collections/post.ts:15  field "title"');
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
      out.slice(out.indexOf('Left for you'), out.indexOf('Next steps:'));
    expect(second.out.slice(second.out.indexOf('Left for you'))).toBe(
      `${items(first.out)}No files changed. These items still need manual edits.`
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

      expect(await read('schema/lists.ts')).toContain("format: 'md'");
      expect(await read('components/page.ts')).toContain("format: 'md'");
      expect(await read('components/decoy.ts')).toBe(collection());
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
    [
      "media: { tina: { mediaRoot: '', publicFolder: 'public' } }",
      'v4 media needs a folder',
      'localMediaPlugin()',
    ],
    [
      "media: { tina: { mediaRoot: '/', publicFolder: 'public' } }",
      'so update the image paths in your documents',
      'localMediaPlugin()',
    ],
    [
      'media: { loadCustomStore: async () => null }',
      'Use a v4 media plugin',
      'localMediaPlugin()',
    ],
    [
      "media: { tina: { mediaRoot: dir, publicFolder: 'public' } }",
      'v4 takes the folder on its plugins.',
      "localMediaPlugin({ mediaRoot: 'x' })",
    ],
    [
      "media: { tina: { ...base, mediaRoot: 'img' } }",
      'This command cannot read all of `media`.',
      'localMediaPlugin()',
    ],
    [
      'media: { tina: { mediaRoot: "/img/", publicFolder: \'static\' } }',
      'if `media.tina.publicFolder` is another folder, move the image files',
      'localMediaPlugin({ mediaRoot: "img" })',
    ],
  ])('keeps and reports %s', async (media, action, added) => {
    await project({
      'tina/config.ts': configWith(
        "const dir = 'x';\nconst base = {};",
        '{ collections: [] }',
        `\n  build: { publicFolder: 'public', outputFolder: 'admin' },\n  ${media},`
      ),
    });

    const { out } = await codemod();

    const config = await read('tina/config.ts');
    expect(config).toContain(media);
    expect(config).toContain(added);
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
      'ui.allowedActions: Write `allowedActions` beside `ui`',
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

    expect(before.out).toContain(
      'required: If it is `true`, use `validators: [required()]`. If it is `false`, delete it.'
    );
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

  // These disks ignore letter case, so an import can spell a file another way.
  it.runIf(['darwin', 'win32'].includes(process.platform))(
    'sees a change in a file that an import spells in another case',
    async () => {
      await project({
        ...SMALL,
        'tina/config.ts': SMALL['tina/config.ts'].replace('./post', './Post'),
      });
      await writeFile(path.join(root, 'tina/post.ts'), collection(','));

      const { code, err } = await codemod();

      expect(code).toBe(1);
      expect(err).toContain('tina/post.ts');
      expect(await read('tina/post.ts')).toBe(collection(','));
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
      'path: v4 has this setting.',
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
      "const Post: CollectionSchema = { name: 'post', path: '/p/', format: 'md', fields: [] };"
    );
  });

  it('keeps and reports an empty ui, and adds format beside the path', async () => {
    const { out } = await run({
      'tina/config.ts': collectionsOnly(
        '',
        "[{ name: 'a', fields: [], path: 'p', ui: {} }, { name: 'b', fields: [], ui: {} }]"
      ),
    });

    const config = await read('tina/config.ts');
    expect(config).toContain("path: 'p', format: 'md', ui: {} }");
    expect(config).toContain("name: 'b', format: 'md', fields: [], ui: {} }");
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

  it('lists a label and media on each run until a person fixes it', async () => {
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
    expect(second.out).toContain('media: v4 takes the folder');

    const written = await read('tina/config.ts');
    await project({
      'tina/config.ts': written.replace('label: LABEL', "label: 'A'"),
    });
    const third = await rerun();
    expect(third.out).not.toContain('label:');
    expect(third.out).toContain('media: v4 takes the folder');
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

    expect(out).toContain('Nothing to convert in the config');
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
      expect(out).toContain('delete that one file and run `codegen` again');
      expect(out).toContain('remove the line');
      expect(out).toContain('returns only `plugins`, `schema`, `build`');
      expect(out).toContain('without the `paths` of your tsconfig');
      const same = flags.filter((flag) => flag.startsWith('--'));
      expect(out).toContain(
        same.length
          ? `started this command, with the same ${same.map((flag) => `\`${flag}\``).join(' and ')}.`
          : 'started this command.'
      );
    }
  );

  it('says that it did not check the site when there is nothing to do', async () => {
    await run(SMALL);
    await commitAll();
    await project({
      'tina/post.ts': (await read('tina/post.ts')).replace(
        "'/posts/'",
        "'posts'"
      ),
    });

    const { out } = await rerun();

    expect(out).toBe(
      'Nothing to convert in the config and its collections. This command does not check the rest of your site for imports from `tinacms`.'
    );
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
        'v4 has no `tinacms` package. Replace this import.'
      );
    }
  );

  it('converts what a spread hid, once a person writes it out', async () => {
    const spread = "[{ name: 'a', path: 'a', ...extra, fields: [] }]";
    await run({
      'tina/config.ts': config('const extra = {};', spread),
    });
    const written = await read('tina/config.ts');
    await project({ 'tina/config.ts': written.replace('...extra, ', '') });

    await codemod();

    expect(await read('tina/config.ts')).toContain("format: 'md'");
  });

  it('lists each populated template once, with what is inside it', async () => {
    const { out } = await run({
      'tina/config.ts': config(
        '',
        `[{ name: 'a', path: 'a', format: 'md', fields: [{ type: 'object', name: 'blocks', list: true }], templates: [
  { name: 'one', fields: [{ type: 'object', name: 'quote', templates: [{ name: 'q', fields: [{ type: 'string', name: 'x' }] }] }] },
  { name: 'two', fields: [{ type: 'string', name: 'y' }] },
] }]`
      ),
    });

    expect(out.match(/template "/g)).toHaveLength(2);
    expect(out).not.toMatch(/"quote"|"q"|"x"|"y"/);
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
    expect(err).not.toContain('not a git repository');
  });

  it('gives each v4 field setting the right action', async () => {
    const { out } = await run({
      'tina/config.ts': `import { defineConfig, t } from '@tinacms/tinacms';
export default defineConfig({
  schema: { collections: [{ name: 'a', path: 'a', format: 'md', fields: [
    t.reference({ name: 'r', collections: ['a'], ui: { collectionFilter: {}, optionComponent: () => null } }),
    t.array({ name: 'b', templates: [], ui: { visualSelector: true } }),
    t.array({ name: 'o', fields: [], ui: { itemProps: () => ({}), previewSrc: '/a.png' } }),
    t.string({ name: 's', required: false, list: false, ui: { itemProps: () => ({}) } }),
  ] }] },
});
`,
    });

    expect(out).toContain('ui.collectionFilter: Not in v4 yet.');
    expect(out).toContain('ui.optionComponent: Not in v4 yet.');
    expect(out).toContain(
      'ui.visualSelector: v4 has `picker` on `t.array` for this.'
    );
    expect(out).toContain('ui.itemProps: Set `itemLabel` on the list');
    expect(out).toContain('ui.previewSrc: Delete it.');
    expect(out).toContain('ui.itemProps: Delete it.');
    expect(out).toContain('If it is `false`, delete it.');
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

  it('puts the item label where a list of v4 reads it', async () => {
    const out = await output({
      'tina/config.ts': fieldsOf(
        "t.array({ name: 'o', fields: [], ui: { itemProps: () => ({}) } })",
        "t.array({ name: 'b', ui: { itemProps: () => ({}), previewSrc: 'x' }, templates: [] })",
        "t.object({ name: 'w', list: true, fields: [], ui: { itemProps: () => ({}) } })"
      ),
    });

    expect(out).toContain('Set `itemLabel` on the list');
    expect(out).toContain('Set `itemLabel` on each template');
    expect(out).toContain('Set `previewImage` on each template');
    expect(out).not.toContain('ui.itemProps: Delete it.');
  });

  it('names the v4 home of settings that v4 has', async () => {
    const out = await output({
      'tina/config.ts': fieldsOf(
        "t.string({ name: 's', label: false, ui: { min: 1, max: 2, description: 'd', label: 'l', hidden: true } })",
        "t.array({ name: 'b', templates: [{ name: 't', label: true, fields: [] }] })",
        "t.string({ name: 'e', ui: {} })"
      ),
    });

    for (const line of [
      'label: v4 has this setting.',
      'Use the `min()` validator',
      'Use the `max()` validator',
      'Write `description` beside `ui`.',
      'Write `label` beside `ui`.',
      'Write `hidden` beside `ui`.',
      'ui: Delete it.',
    ]) {
      expect(out).toContain(line);
    }
    expect(out).not.toContain('v4 has no such setting');
  });

  it('names a spread, not the builders, on a block that shares a base', async () => {
    const out = await output({
      'tina/config.ts': fieldsOf(
        "t.array({ name: 'b', templates: [{ ...base, name: 'hero', fields: [t.string({ name: 't' })] }] })"
      ),
    });

    expect(out).toContain('spread or computed key: Write the settings out');
    expect(out).not.toContain('`t.*` builders');
  });

  it('does not say that v4 has a `ui` that it cannot read', async () => {
    const out = await output({
      'tina/config.ts': v4Config(
        'const shared = {}; const whole = make();',
        `[{ name: 'a', path: 'a', format: 'md', ui: { ...shared }, fields: [
    t.string({ name: 's', ui: whole }),
  ] }]`
      ),
    });

    expect(out).toContain('ui: Write the settings out, then run again.');
    expect(out).toContain('ui: Write it as a plain object, then run again.');
    expect(out).not.toContain('v4 has this setting');
  });

  it('lists what is inside a literal array and old select options', async () => {
    const out = await output({
      'tina/config.ts': fieldsOf(
        "{ type: 'array', name: 'l', fields: [{ type: 'string', name: 'inner', required: true }] }",
        "t.select({ name: 'status', options: ['draft', 'live'] })",
        "t.select({ name: 'ok', options: [{ value: 'x' }] })"
      ),
    });

    expect(out).toContain('field "inner"');
    expect(out).toContain('`{ value }` options');
    expect(out).toContain('field "status"');
    expect(out).not.toContain('field "ok"');
  });

  it('keeps two entries that share a line apart', async () => {
    const out = await output({
      'tina/config.ts': v4Config(
        '',
        "[{ name: 'a', path: 'a', format: 'md', fields: [{ type: 'string', name: 'x' }] }, { name: 'b', path: 'b', format: 'md', fields: [{ type: 'string', name: 'x' }] }]"
      ),
    });

    expect(out.match(/tina\/config\.ts:5:\d+ {2}field "x"/g)).toHaveLength(2);
  });

  it('prints paths from the folder of the command', async () => {
    const out = await output(
      {
        'site/tina/config.ts': v4Config(
          '',
          "[{ name: 'a', path: 'a', format: 'md', fields: [{ type: 'string', name: 'x' }] }]"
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
  });

  it.each([
    ["export type { Collection } from 'tinacms';", './types'],
    [
      "import type { Collection } from 'tinacms';\nexport type { Collection };",
      './types',
    ],
  ])('lists a type that comes through %j', async (types, from) => {
    const out = await output({
      'tina/config.ts': v4Config("import { Post } from './post';", '[Post]'),
      'tina/post.ts': `import type { Collection } from '${from}';
export const Post: Collection = { name: 'a', path: 'a', format: 'md', fields: [] };
`,
      'tina/types.ts': `${types}\n`,
    });

    expect(out).toMatch(/tina\/types\.ts:1 {2}import "Collection"/);
  });

  it.each(['export { Post } from', 'export * from'])(
    'lists the `tinacms` imports of a barrel that says %j',
    async (reexport) => {
      const out = await output({
        'tina/config.ts': v4Config(
          "import { Post } from './barrel';",
          '[Post]'
        ),
        'tina/barrel.ts': `import { useCMS } from 'tinacms';
export const use = useCMS;
${reexport} './post';
`,
        'tina/post.ts': collection(", format: 'md'"),
      });

      expect(out).toContain('tina/barrel.ts:1  import "useCMS"');
    }
  );

  it.each(['js', 'ts'])(
    "lists `import('tinacms')` types in a .%s file",
    async (extension) => {
      const out = await output({
        'tina/config.ts': v4Config("import { Post } from './post';", '[Post]'),
        [`tina/post.${extension}`]: `/** @type {import('tinacms').Collection} */
export const Post = { name: 'a', path: 'a', format: 'md', fields: [] };
${extension === 'ts' ? "export type T = import('tinacms').Template;" : ''}
`,
      });

      expect(out).toContain('import "tinacms"');
      expect(out).toContain(`tina/post.${extension}:1`);
    }
  );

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
      'tina/config.ts': fieldsOf("{ type: 'string', name: 'x' }"),
    });

    expect(out).toContain('No files changed.');
  });
});

describe('runCli codemod media', () => {
  const preview = async (media: string, imports = '') => {
    await project({
      'tina/config.ts': configWith(
        imports,
        '{ collections: [] }',
        `\n  media: ${media},`
      ),
      'tina/media.ts': `export const media = { accept: 'image/*', tina: { mediaRoot: 'shared', static: true } };\n`,
    });
    const { out, err } = await codemod();
    expect(err).toBe('');
    return { out, config: await read('tina/config.ts') };
  };

  it('lists each limit that v4 lacks as its own item', async () => {
    const { out } = await preview(
      "{ accept: ['image/png'], tina: { mediaRoot: 'img', static: true } }"
    );

    expect(out).toContain('media.accept: `localMediaPlugin`');
    expect(out).toContain('media.tina.static: If it is `true`');
    expect(out).toContain('media: v4 takes the folder');
  });

  it('follows a `const` from another file', async () => {
    const { out, config } = await preview(
      'media',
      "import { media } from './media';"
    );

    expect(config).toContain("localMediaPlugin({ mediaRoot: 'shared' })");
    expect(out).toContain('media.accept:');
    expect(out).toContain('media.tina.static:');
    expect(out).toContain('tina/media.ts:1  config');
  });

  it('lists a custom store that a `const` holds, with its limits', async () => {
    const { out } = await preview(
      'media',
      'const media = { loadCustomStore: async () => null, accept: [] };'
    );

    expect(out).toContain('Use a v4 media plugin');
    expect(out).toContain('media.accept:');
  });

  it.each(['makeMedia()', '{ ...base }', '{ tina: { ...base } }'])(
    'says to write %s out first',
    async (media) => {
      const { out, config } = await preview(media);

      expect(out).toContain('This command cannot read all of `media`.');
      expect(config).toContain('localMediaPlugin()');
    }
  );

  it('writes a `mediaRoot` with an escaped slash', async () => {
    const { config } = await preview("{ tina: { mediaRoot: '\\/img\\/' } }");

    expect(config).toContain("localMediaPlugin({ mediaRoot: 'img' })");
  });
});

describe('runCli codemod and formats', () => {
  const run = async (collections: string, post: string) => {
    await project({
      'tina/config.ts': configWith(
        "import { Post } from './post';",
        `{ collections: ${collections} }`
      ),
      'tina/post.ts': post,
    });
    return codemod();
  };
  const post = "export const Post = { name: 'post', path: 'p', fields: [] };\n";

  it.each([
    "[Post, { format: 'mdx', ...Post, name: 'page', path: 'g' }]",
    '[Post, makePage(Post)]',
    '[Post, Post ? Post : Post]',
    "[Post, { name: 'page', path: 'g', format: Post.format ?? 'mdx', fields: [] }]",
    '[Post, ...makeAll()]',
    '[Post, missing]',
  ])('adds no format while %s holds one it cannot read', async (list) => {
    const { out } = await run(list, post);

    expect(await read('tina/post.ts')).toBe(post);
    expect(out).toContain('no `format`: v3 used `md` here');
    expect(out).toContain('tina/post.ts:1  collection "post"');
  });

  it('adds the format after a person writes the spread out', async () => {
    await run("[Post, { ...Post, name: 'page', path: 'g' }]", post);
    await project({
      'tina/config.ts': (await read('tina/config.ts')).replace(
        "{ ...Post, name: 'page', path: 'g' }",
        "{ name: 'page', path: 'g', format: 'mdx', fields: [] }"
      ),
    });

    await codemod();

    expect(await read('tina/post.ts')).toContain("format: 'md'");
  });

  it('adds the format beside a collection from a package', async () => {
    await project({
      '.gitignore': 'node_modules\n',
      'node_modules/auth/index.d.ts':
        'export declare const Users: { name: string };\n',
      'node_modules/auth/package.json': '{ "types": "index.d.ts" }',
    });

    await run('[Post, Users]\n', post);

    await project({
      'tina/config.ts': configWith(
        "import { Users } from 'auth';\nimport { Post } from './post';",
        '{ collections: [Post, Users] }'
      ),
      'tina/post.ts': post,
    });
    await codemod();
    expect(await read('tina/post.ts')).toContain("format: 'md'");
  });
});

describe('runCli codemod and the file that codegen loads', () => {
  const config = (from: string) =>
    configWith(`import { Post } from '${from}';`, '{ collections: [Post] }');
  const post = collection();

  it.each([
    ['./post', ['post.ts', 'post.js']],
    ['./post.js', ['post.ts', 'post.js']],
    ['./col', ['col/index.ts', 'col/index.js']],
    ['./post.collection', ['post.collection.ts', 'post.collection.js']],
  ])('stops when %s has two files', async (from, files) => {
    await project({
      'tina/config.ts': config(from),
      ...Object.fromEntries(files.map((file) => [`tina/${file}`, post])),
    });

    const { code, err } = await codemod('--dry-run');

    expect(code).toBe(1);
    expect(err).toContain(`\`tina/config.ts\` imports \`${from}\``);
    expect(err).toContain(`\`tina/${files[0]}\``);
    expect(err).toContain(`\`tina/${files[1]}\``);
    clean();
  });

  it.each(['export { Post } from', 'export * from'])(
    'stops for a file behind a barrel that says %j, git-ignored too',
    async (reexport) => {
      await project({
        '.gitignore': '*.js\n',
        'tina/config.ts': config('./barrel'),
        'tina/barrel.ts': `${reexport} './post';\n`,
        'tina/post.ts': post,
      });
      await writeFile(path.join(root, 'tina/post.js'), post);

      const { code, err } = await codemod();

      expect(code).toBe(1);
      expect(err).toContain('`tina/barrel.ts` imports `./post`');
      clean();
    }
  );

  it.each([
    ['./post.ts', ['post.ts', 'post.js']],
    ['./hero', ['hero.ts', 'hero.tsx']],
  ])('runs when %s loads the file that it reads', async (from, files) => {
    await project({
      'tina/config.ts': config(from),
      ...Object.fromEntries(files.map((file) => [`tina/${file}`, post])),
    });

    const { code } = await codemod();

    expect(code).toBe(0);
  });
});

describe('runCli codemod changes no value', () => {
  // Runs a project file as a script, with stand-ins for both Tina packages.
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
    for (const collection of [
      ...after.config.schema.collections,
      after.collections.Post,
    ]) {
      if (collection.name === 'post') {
        expect(collection.format).toBe('md');
        delete collection.format;
      }
    }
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
