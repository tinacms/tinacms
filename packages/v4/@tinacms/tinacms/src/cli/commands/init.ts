// The `tinacms init` command. It writes the files that a v4 project commits (the CLI
// rule in packages/v4/README.md): the starter tina/config.ts with the plugin
// registration, and one document to open. Init does not wrap a process. It does not
// edit a file that exists. The admin route is codegen's, not init's.

import { lstat, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { invariant } from '../../core/invariant';
import {
  LOCK_FILENAME,
  TINA_DIRECTORY,
  findProjectConfig,
  firstExisting,
} from './codegen';

const CONFIG_TEMPLATE = `// The content model of this project. Two consumers import it: the Vite plugin runs it
// in node to serve the local data layer, and the admin imports it in the browser. One
// declaration serves both, so the two cannot drift.

import {
  type CollectionSchema,
  defineConfig,
  localContentPlugin,
  required,
} from '@tinacms/tinacms';

export const postCollection = {
  name: 'post',
  label: 'Posts',
  path: 'content/posts',
  format: 'mdx',
  fields: [
    { type: 'string', name: 'title', label: 'Title', validators: [required()] },
    { type: 'rich-text', name: 'body', label: 'Body', isBody: true },
  ],
} satisfies CollectionSchema;

export default defineConfig({
  plugins: [localContentPlugin()],
  schema: { collections: [postCollection] },
});
`;

const FIRST_DOCUMENT_TEMPLATE = `---
title: Hello World
---

Write your first post here. A save in the admin writes this file back to disk.
`;

const CONFIG_PATH = path.join('tina', 'config.ts');

export const INIT_FILES: { relativePath: string; content: string }[] = [
  { relativePath: CONFIG_PATH, content: CONFIG_TEMPLATE },
  {
    relativePath: path.join('content', 'posts', 'hello-world.mdx'),
    content: FIRST_DOCUMENT_TEMPLATE,
  },
];

// The admin route itself comes from codegen, not init: `tinacms codegen` (and the
// Vite plugin on dev) scaffolds public/admin/index.html, tina/admin.tsx, and
// tina/admin.css once. After that the project owns them.
export const INIT_NEXT_STEPS = `
Next steps:

  1. Mount Tina in vite.config.ts:

       import { tinaLocalDataLayerVitePlugin } from '@tinacms/tinacms/local-data-layer/vite';

     The alpha releases raw .ts through \`exports\`, and node cannot follow its
     extensionless relative imports. Until the dist build lands, import this
     through a relative path to the package source. See the barebones example.
       // ...
       plugins: [
         tinaLocalDataLayerVitePlugin({ rootDir, config: tina }),
       ],

  2. Run the dev server of your framework, and open /admin/. There is no \`tinacms dev\`.
     Dev runs codegen for you: it scaffolds public/admin/index.html, tina/admin.tsx,
     and tina/admin.css (yours to edit), and refreshes tina/tina-lock.json — commit them.
`;

export interface InitOptions {
  rootDir: string;
}

export type InitFileOutcome =
  | 'created'
  // The file exists, so init left it as it is. The project owns it.
  | 'kept';

export interface InitResult {
  files: { path: string; outcome: InitFileOutcome }[];
}

const writeNewFile = async (
  target: string,
  content: string
): Promise<InitResult['files'][number]> => {
  await mkdir(path.dirname(target), { recursive: true });
  try {
    await writeFile(target, content, { flag: 'wx' });
    return { path: target, outcome: 'created' };
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && cause.code === 'EEXIST') {
      return { path: target, outcome: 'kept' };
    }
    throw cause;
  }
};

export const runInit = async (options: InitOptions): Promise<InitResult> => {
  const existingConfig = await findProjectConfig(options.rootDir);
  if (existingConfig) {
    return { files: [{ path: existingConfig, outcome: 'kept' }] };
  }
  const lockPath = path.join(options.rootDir, TINA_DIRECTORY, LOCK_FILENAME);
  invariant(
    !(await firstExisting([lockPath], lstat)),
    'lock-without-config',
    `${lockPath} exists, but init finds no supported config under ${TINA_DIRECTORY}/. If your init command has \`--root\`, add the same \`--root\` to these commands. To keep your config, run \`tinacms codegen --config <path to your config>\`. To start a new site, delete that lock file. Then run \`tinacms init\`.`
  );
  // This call fails on a broken tina/ link. Thus init adds no document to a project
  // whose config it cannot see.
  await mkdir(path.join(options.rootDir, path.dirname(CONFIG_PATH)), {
    recursive: true,
  });
  const files: InitResult['files'] = [];
  // Init writes the config last so a retry can create a missing document.
  for (const { relativePath, content } of INIT_FILES.toReversed()) {
    const target = path.join(options.rootDir, relativePath);
    files.unshift(await writeNewFile(target, content));
  }
  return { files };
};
