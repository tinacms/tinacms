import { execFileSync } from 'node:child_process';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../index';

const PACKAGE = path.resolve(__dirname, '../../..');
const KITCHEN_SINK = path.resolve(
  PACKAGE,
  '../../../../examples/next/kitchen-sink'
);

let root: string;

beforeEach(async () => {
  root = await realpath(
    await mkdtemp(path.join(tmpdir(), 'tina-codemod-e2e-'))
  );
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' });

const commit = () => {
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
};

const write = async (files: Record<string, string>) => {
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(root, name);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content);
  }
};

const read = (name: string) => readFile(path.join(root, name), 'utf8');

const tina = async (...args: string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(args, {
    cwd: root,
    log: (message) => out.push(message),
    logError: (message) => err.push(message),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

const listOf = (out: string) =>
  out.slice(out.indexOf('Left for you'), out.indexOf('This list is not'));

const typeErrors = (...files: string[]) => {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    path.join(PACKAGE, 'tsconfig.json'),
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
        '@tinacms/tinacms': [path.join(PACKAGE, 'src/index.ts')],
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

// What v3's `tinacms init` writes for Next.js, plus the shapes of each slice.
const CONFIG = `import { defineConfig } from 'tinacms';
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

const BLOCKS = `export const hero = {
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

const PAGE = `import { useTina } from 'tinacms/dist/react';
import client from '../../../tina/__generated__/client';

export default function BlogPage(props) {
  const { data } = useTina(props);
  return <h1>{data.post.title}</h1>;
}

export const getStaticPaths = async () => client.queries.postConnection();
`;

const PACKAGE_JSON = `{
  "name": "site",
  "scripts": {
    "dev": "tinacms dev -c \\"next dev\\"",
    "build": "tinacms build && next build"
  },
  "dependencies": { "next": "15.0.0", "tinacms": "^3.0.0" }
}
`;

const PROJECT = {
  'package.json': PACKAGE_JSON,
  'tsconfig.json': `{ "compilerOptions": { "paths": { "@/*": ["./*"] } } }\n`,
  '.gitignore': 'node_modules\n',
  'tina/config.ts': CONFIG,
  'components/blocks.tsx': BLOCKS,
  'pages/demo/blog/[filename].tsx': PAGE,
  'content/posts/hello-world.md': '---\ntitle: Hello, World!\n---\n',
};

// Does what the list and the next steps say.
const follow = async () => {
  const edit = async (file: string, changes: [string, string][]) => {
    let text = await read(file);
    for (const [from, to] of changes) {
      expect(text).toContain(from);
      text = text.replace(from, to);
    }
    await write({ [file]: text });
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
  ]);
  // `ui` held only `allowedActions` and `router`. v4 has no `ui` here.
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
  ]);
  await edit('package.json', [
    ['"tinacms dev -c \\"next dev\\""', '"next dev"'],
    ['"tinacms build && next build"', '"next build"'],
    [', "tinacms": "^3.0.0"', ''],
  ]);
  await rm(path.join(root, 'pages'), { recursive: true });
};

// Each object that has a literal `type` and `name`, as `name` to `type`.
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

describe('runCli codemod, start to finish', () => {
  it('moves the project of `tinacms init` to a config that compiles', async () => {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    await write(PROJECT);
    commit();

    const preview = await tina('codemod', '--dry-run');
    expect(preview.err).toBe('');
    expect(git('status', '--porcelain')).toBe('');
    const run = await tina('codemod');
    expect(run.err).toBe('');
    expect(listOf(run.out)).toMatchInlineSnapshot(`
      "Left for you to do or check:
      Other code can read an object that you change. Search your project for its name first.

      process.env.GITHUB_BRANCH: v4 also loads the config in the browser. Use what your bundler exposes there. Only expose public values in the browser. Keep tokens and other secrets on the server. This list covers only the files that hold the config. Check the files that the config imports too.
        tina/config.ts:6  config

      process.env.VERCEL_GIT_COMMIT_REF: v4 also loads the config in the browser. Use what your bundler exposes there. Only expose public values in the browser. Keep tokens and other secrets on the server. This list covers only the files that hold the config. Check the files that the config imports too.
        tina/config.ts:7  config

      process.env.HEAD: v4 also loads the config in the browser. Use what your bundler exposes there. Only expose public values in the browser. Keep tokens and other secrets on the server. This list covers only the files that hold the config. Check the files that the config imports too.
        tina/config.ts:8  config

      branch: Add \`const clientId = <your value>\`. Add \`const isLocal = !clientId\`. In \`plugins\`, write the local plugin calls as \`...(isLocal ? [<those calls>] : [tinaCloud({ clientId })])\`. Keep each call and its options. If you have no \`plugins\`, this command adds the calls or lists what to add. Then delete these. v4 takes no token or branch here.
        tina/config.ts:12  config

      clientId: Add \`const clientId = <your value>\`. Add \`const isLocal = !clientId\`. In \`plugins\`, write the local plugin calls as \`...(isLocal ? [<those calls>] : [tinaCloud({ clientId })])\`. Keep each call and its options. If you have no \`plugins\`, this command adds the calls or lists what to add. Then delete these. v4 takes no token or branch here.
        tina/config.ts:14  config

      process.env.NEXT_PUBLIC_TINA_CLIENT_ID: v4 also loads the config in the browser. Use what your bundler exposes there. Only expose public values in the browser. Keep tokens and other secrets on the server. This list covers only the files that hold the config. Check the files that the config imports too.
        tina/config.ts:14  config

      token: Add \`const clientId = <your value>\`. Add \`const isLocal = !clientId\`. In \`plugins\`, write the local plugin calls as \`...(isLocal ? [<those calls>] : [tinaCloud({ clientId })])\`. Keep each call and its options. If you have no \`plugins\`, this command adds the calls or lists what to add. Then delete these. v4 takes no token or branch here.
        tina/config.ts:16  config

      process.env.TINA_TOKEN: v4 also loads the config in the browser. Use what your bundler exposes there. Only expose public values in the browser. Keep tokens and other secrets on the server. This list covers only the files that hold the config. Check the files that the config imports too.
        tina/config.ts:16  config

      media: v4 sets media on its plugins. Do these in order. (1) Give \`localMediaPlugin\` and \`tinaLocalDataLayerVitePlugin\` the \`mediaRoot\` from here, with no slash at its ends. This command gives it only to a \`localMediaPlugin\` that it adds itself. It does so only when it can read the value. If \`mediaRoot\` is empty, choose a folder. v4 needs one. (2) v4 keeps media under \`build.publicFolder\`. Move image files there if they are in another place. (3) v4 stores the path inside that folder, such as \`hero.jpg\`. A v3 document holds \`/uploads/hero.jpg\` or a full URL. Update the image paths in your documents. Check your site code. (4) \`localMediaPlugin\` and \`tinaCloud\` have no setting for \`static\`, \`accept\` or \`loadCustomStore\`. If you use one of these, write a media plugin (\`_docs/media-plugins.md\`). Without it, editors can upload, move and delete files. (5) Delete \`media\` last.
        tina/config.ts:27  config

      no \`format\`: The v3 default is \`md\`. v4 has no default. Another collection can take its format from this one, as \`{ format: 'mdx', ...Post }\` or \`Post.format ?? 'mdx'\` does. Give that one its own literal \`format\` first, after any \`...Post\`. Then write \`format: 'md'\` here.
        tina/config.ts:36  collection "post"

      path: Remove the slash from each end. v4 does not strip it.
        tina/config.ts:39  collection "post"

      isTitle: Delete it. v4 titles a document by its field named \`title\`.
        tina/config.ts:45  field "title"

      no \`key\` or \`label\`: v4 needs both on an embed. v3 used the name for both. Write \`key: '<name>'\` and \`label: '<name>'\` when they are missing. Each embed of a field needs its own \`key\`.
        tina/config.ts:54  template "Quote"

      list: v4 has no \`list\` setting. It reads this as a single value. The command converts a list of single values only in one case. It has no settings beside \`type\`, \`name\`, \`label\`, \`description\`, \`required\` and \`list\`. Write \`type: 'array'\`. For single values, write \`of\` with the type and a name. Write \`options\`, \`collections\`, \`overrides\` and \`multiline\` in the \`of\`. A string with \`options\` has \`type: 'select'\` there. Write the other settings on the array. For objects, write \`fields\` or \`templates\` on the array. Then delete \`list\`. \`_docs/codemod.md\` has an example.
        tina/config.ts:61  field "topics"

      ui.itemProps: Write \`itemLabel\` at the top level, a function that returns the label text. Give its parameter no type. Then delete this.
        tina/config.ts:72  field "people"

      ui.allowedActions: Write \`allowedActions\` beside \`ui\`. If it is there already, add to it. \`create\` becomes \`canCreate\`. \`delete\` becomes \`canDelete\`. \`createFolder\` becomes \`canCreateFolder\`. \`createNestedFolder\` becomes \`canCreateNestedFolder\`. Then delete this.
        tina/config.ts:79  collection "post"

      ui.router: Set \`preview\` on \`<TinaAdmin>\` in \`tina/admin.tsx\`.
        tina/config.ts:81  collection "post"

      Other code can read this. Search for its name. Then search for the name of each object that holds it.
        components/blocks.tsx:7  const "blocksField"

      Other code can read this. Find the files that import this file. Check how they use its default export.
        tina/config.ts:11  default export
      A later run can leave these out.

      Site code and \`package.json\`:
      The command does not change what this part lists.

      script that names \`tinacms\`: v4 has only the \`init\`, \`codegen\`, \`codemod\` and \`search\` commands. It has no \`dev\` or \`build\`. Run \`tinacms codegen\` when the schema changes. Start the site with its own command. Build it with its own command too.
        package.json:4  script "dev"
        package.json:5  script "build"

      tinacms: Replace it with \`@tinacms/tinacms\` when no import needs it.
        package.json:7  dependency "tinacms"

      tinacms/dist/react: \`useTina\` from \`@tinacms/tinacms/adapters/react\` takes \`{ data, document }\`. v3 takes \`{ query, variables, data }\`. v4 returns \`data\`, \`isEditing\` and \`tinaField\`, and no \`isClient\`.
        pages/demo/blog/[filename].tsx:1  import "useTina"

      tina/__generated__: No v4 replacement yet.
        pages/demo/blog/[filename].tsx:2  import "default"

      "
    `);

    await follow();
    await mkdir(path.join(root, 'node_modules/@tinacms'), { recursive: true });
    await symlink(PACKAGE, path.join(root, 'node_modules/@tinacms/tinacms'));
    const codegen = await tina('codegen');

    expect(codegen.err).toBe('');
    expect(codegen.code).toBe(0);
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
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    commit();

    const first = await tina('codemod');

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

    commit();
    const second = await tina('codemod');

    expect(second.err).toBe('');
    expect(git('status', '--porcelain')).toBe('');
    const settings = (out: string) =>
      listOf(out)
        .split('\n')
        .filter((line) => line && !line.startsWith('  '))
        .filter((line) => !line.startsWith('Other code'))
        .filter((line) => !/^(A later run|The command changes no)/.test(line));
    expect(settings(second.out)).toEqual(settings(first.out));
  }, 180_000);
});
