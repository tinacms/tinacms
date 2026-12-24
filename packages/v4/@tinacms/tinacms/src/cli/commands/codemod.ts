import { constants } from 'node:fs';
import { access, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Item } from '../../codemod/report';
import type { Rewrite } from '../../codemod/run';
import { findConfigPath } from './codegen';

export interface CodemodOptions {
  /** The folder of the command. Printed paths start here. */
  cwd: string;
  rootDir: string;
  configPath?: string;
  /** The flags that `codegen` needs too. */
  sameFlags: string[];
  dryRun: boolean;
  log: (message: string) => void;
}

const BOM = '﻿';
const TYPESCRIPT = 'Install it in your project:  npm i -D typescript@^6';

// TypeScript is an optional peer, and 7 has no compiler API.
const requireTypescript = async () => {
  const module = await import('typescript').catch((cause) => {
    throw new Error(`tinacms codemod needs TypeScript 5 or 6.\n${TYPESCRIPT}`, {
      cause,
    });
  });
  if (typeof (module.default ?? module).createProgram !== 'function') {
    throw new Error(
      `tinacms codemod needs TypeScript 5 or 6, and this version has no compiler API.\n${TYPESCRIPT}`
    );
  }
};

const configFile = async (options: CodemodOptions): Promise<string> => {
  const hint = 'Pass the config with `--config <path>`.';
  try {
    const found = options.configPath ?? (await findConfigPath(options.rootDir));
    return await realpath(found);
  } catch (cause) {
    if (options.configPath) {
      throw new Error(`No Tina config found at ${options.configPath}. ${hint}`);
    }
    if (cause instanceof Error) {
      throw new Error(`${cause.message} ${hint}`);
    }
    throw cause;
  }
};

// Git's own message holds the fix, such as for "dubious ownership".
const gitProblem = (root: string, cause: unknown): string => {
  const needs = 'tinacms codemod needs git so that you can undo it.';
  if (!(cause instanceof Error)) return `${needs}\n${String(cause)}`;
  if ('code' in cause && cause.code === 'ENOENT') {
    return `git is not installed, or is not on your PATH. ${needs}`;
  }
  const said = 'stderr' in cause ? String(cause.stderr).trim() : cause.message;
  return `git cannot read ${root}. ${needs}\n${said}`;
};

// The files that git cannot give back: changed, untracked, or hidden from status.
const uncommitted = async (
  git: (...args: string[]) => Promise<string>,
  files: string[]
): Promise<{ changed: string[]; hidden: string[] }> => {
  const status = await git(
    'status',
    '--porcelain',
    '-z',
    '--untracked-files=all',
    '--no-renames',
    '--',
    ...files
  );
  const flags = await git('ls-files', '-v', '-z', '--', ...files);
  return {
    // Git lists these from the root of the repository.
    changed: status
      .split('\0')
      .filter(Boolean)
      .map((entry) => entry.slice(3)),
    // And these from the folder that it runs in.
    hidden: flags
      .split('\0')
      .filter((entry) => /^([a-z]|S) /.test(entry))
      .map((entry) => entry.slice(2)),
  };
};

export const runCodemod = async (options: CodemodOptions): Promise<void> => {
  await requireTypescript();
  const { EDITABLE, git, listProjectFiles, openProject } = await import(
    '../../codemod/project'
  );
  const { walkProject, rewrites } = await import('../../codemod/run');

  const configPath = await configFile(options);
  if (!EDITABLE.test(configPath)) {
    throw new Error(
      `tinacms codemod converts .ts, .tsx, .js, .jsx and .mjs files, so not ${configPath}. The command wrote no file.`
    );
  }
  const root = await realpath(options.rootDir);
  const cwd = await realpath(options.cwd);
  const repository = await git(root, 'rev-parse', '--show-toplevel').then(
    (out) => out.trim(),
    (cause) => {
      throw new Error(gitProblem(root, cause));
    }
  );
  const files = await listProjectFiles(root);
  if (!files.includes(configPath)) {
    throw new Error(
      `${configPath} is not a source file under ${root} that git can see. Check \`--root\` and \`--config\`.`
    );
  }

  const pass = walkProject(openProject(root, files, configPath), configPath);
  const changed = rewrites(pass);
  const originals = await Promise.all(changed.map(readOriginal));
  const written = changed.map((rewrite, index) => ({
    ...rewrite,
    ...originals[index]!,
  }));

  if (options.dryRun) {
    await logDiffs(written, repository, options.log);
  } else if (written.length) {
    const place = (base: string, file: string) =>
      path.relative(cwd, path.resolve(base, file)).replaceAll('\\', '/');
    await write(
      written,
      async () => {
        const { changed, hidden } = await uncommitted(
          (...args) => git(root, ...args),
          written.map(({ file }) => path.relative(root, file))
        );
        return [
          ...changed.map((file) => place(repository, file)),
          ...hidden.map((file) => place(root, file)),
        ];
      },
      options.log
    );
  }
  await logReport(pass.items, changed, cwd, options);
  if (changed.length) logNextSteps(options);
};

const readOriginal = async ({ file, source }: Rewrite) => {
  const bytes = await readFile(file);
  const raw = bytes.toString('utf8');
  const bom = raw.startsWith(BOM) ? BOM : '';
  if (
    !Buffer.from(raw).equals(bytes) ||
    raw.slice(bom.length) !== source.text
  ) {
    throw new Error(
      `${file} is not UTF-8, or it changed during the run. The command wrote no file.`
    );
  }
  return { raw, bom };
};

type Written = Rewrite & { raw: string; bom: string };

const write = async (
  written: Written[],
  findDirty: () => Promise<string[]>,
  log: (message: string) => void
) => {
  await Promise.all(written.map(({ file }) => access(file, constants.W_OK)));
  const dirty = await findDirty();
  if (dirty.length) {
    throw new Error(
      `Cannot convert files with uncommitted changes. The command wrote no file. Commit these files first, so that git can undo the change, and run again:\n  ${dirty.join('\n  ')}`
    );
  }
  const done: string[] = [];
  for (const { file, raw, bom, text } of written) {
    // The check above is old by now: an editor can save a later file.
    if ((await readFile(file, 'utf8')) !== raw) {
      const already = done.length
        ? `\nThe command wrote these files. Git can restore them:\n  ${done.join('\n  ')}`
        : ' The command wrote no file.';
      throw new Error(`${file} changed during the run.${already}`);
    }
    await writeFile(file, bom + text);
    done.push(file);
    log(`Wrote ${file}`);
  }
};

const logDiffs = async (
  written: Written[],
  repository: string,
  log: (message: string) => void
) => {
  const { createTwoFilesPatch, FILE_HEADERS_ONLY } = await import('diff');
  for (const { file, raw, bom, text } of written) {
    const name = path.relative(repository, file).split(path.sep).join('/');
    log(
      createTwoFilesPatch(
        `a/${name}`,
        `b/${name}`,
        raw,
        bom + text,
        undefined,
        undefined,
        { headerOptions: FILE_HEADERS_ONLY }
      ).replace(/\n$/, '')
    );
  }
};

const INCOMPLETE =
  "This list is not complete. It does not cover settings inside `t.*` calls or beside them in a template. It lists `import … from 'tinacms'` only, and only in the schema files. `tinacms codegen` and your type checker name most of what is left. `git grep tinacms` finds every other use of the package.";

const logReport = async (
  items: Item[],
  changed: Rewrite[],
  cwd: string,
  { dryRun, log }: CodemodOptions
) => {
  if (!items.length) {
    if (!changed.length) {
      log('Found nothing to change or list in the config and its collections.');
    }
    log(`\n${INCOMPLETE}`);
    return;
  }
  const { formatReport } = await import('../../codemod/report');
  const { movedPosition } = await import('../../codemod/edits');
  const rewritten = new Map(changed.map((rewrite) => [rewrite.file, rewrite]));
  const texts = new Map<string, string>();
  await Promise.all(
    [...new Set(items.map((item) => item.file))].map(async (file) => {
      const text = (await readFile(file, 'utf8')).replace(BOM, '');
      texts.set(file, text);
    })
  );
  log(
    '\nLeft for you to do or check:\nOther code can read an object that you change. Search your project for its name first.\n'
  );
  log(
    formatReport(items, ({ file, pos }) => {
      const rewrite = dryRun ? undefined : rewritten.get(file);
      const at = rewrite ? movedPosition(pos, rewrite.edits) : pos;
      const lines = texts.get(file)!.slice(0, at).split('\n');
      return {
        path: path.relative(cwd, file).replaceAll('\\', '/'),
        line: lines.length,
        column: lines.at(-1)!.length + 1,
      };
    })
  );
  if (!changed.length) log('\nNo files changed.');
  log(`\n${INCOMPLETE}`);
};

const logNextSteps = ({ sameFlags, dryRun, log }: CodemodOptions) => {
  const preview = dryRun
    ? '\nDry run: the command wrote nothing. These steps apply after a real run, without `--dry-run`.'
    : '';
  const same = sameFlags.length
    ? `, with the same ${sameFlags.map((flag) => `\`${flag}\``).join(' and ')}`
    : '';
  log(`
Next steps:${preview}
  1. Format the changed files.
  2. Run \`tinacms codegen\` and your type checker until both pass. Start \`codegen\` the way you started this command${same}. The type checker reads a JavaScript file only with \`// @ts-check\` or \`checkJs\`. Give a \`const\` that holds a field, a template or a collection its v4 type. Without one, the checker misses v3 settings in it.
  3. \`codegen\` keeps an \`index.html\` that is already in the admin folder (\`<publicFolder>/<outputFolder>\` in \`build\`). If that file is v3's admin, delete that one file and run \`codegen\` again. The v4 file loads \`/tina/admin.tsx\`, and v3's does not.
  4. If that folder has a \`.gitignore\` with an \`index.html\` line, remove the line, so that you can commit the v4 file.
  5. \`defineConfig\` from v4 returns only \`plugins\`, \`schema\`, \`build\`, \`rpcUrl\` and \`projectName\`. Code that reads another setting from your config, such as \`clientId\`, must get it from another place. \`CollectionSchema\` has fewer names than v3's \`Collection\`, and your type checker finds the code that needs one of those.

\`codegen\` loads the config, and every file it imports, without the \`paths\` of your tsconfig. If it cannot find an alias import, make that import relative, or move the schema out of the component file.

This command reads the files that TypeScript finds. If two files differ only in their ending, such as \`post.ts\` and \`post.js\`, \`codegen\` can load the other one. Check that the changed file is the one that you use.`);
};
