import { constants } from 'node:fs';
import { access, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Item } from '../../codemod/report';
import type { Rewrite } from '../../codemod/run';
import { findConfigPath } from './codegen';

export interface CodemodOptions {
  rootDir: string;
  configPath?: string;
  dryRun: boolean;
  log: (message: string) => void;
}

const BOM = '﻿';
const TYPESCRIPT = 'Install it in your project:  npm i -D typescript@^6';

// TypeScript is an optional peer, and 7 has no compiler API.
const requireTypescript = async () => {
  const module = await import('typescript').catch((cause) => {
    if (cause?.code !== 'ERR_MODULE_NOT_FOUND') throw cause;
    throw new Error(`tinacms codemod needs TypeScript 5 or 6.\n${TYPESCRIPT}`);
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

// The files git could not give back: changed, untracked, or hidden from status.
const uncommitted = async (
  git: (...args: string[]) => Promise<string>,
  files: string[]
): Promise<string[]> => {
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
  return [
    ...status
      .split('\0')
      .filter(Boolean)
      .map((entry) => entry.slice(3)),
    ...flags
      .split('\0')
      .filter((entry) => /^([a-z]|S) /.test(entry))
      .map((entry) => entry.slice(2)),
  ];
};

export const runCodemod = async (options: CodemodOptions): Promise<void> => {
  await requireTypescript();
  const { git, listProjectFiles, openProject } = await import(
    '../../codemod/project'
  );
  const { walkProject, rewrites } = await import('../../codemod/run');

  const configPath = await configFile(options);
  const root = await realpath(options.rootDir);
  const repository = await git(root, 'rev-parse', '--show-toplevel').then(
    (out) => out.trim(),
    () => {
      throw new Error(
        `${root} is not in a git repository. tinacms codemod needs git so that you can undo it.`
      );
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
    await write(written, root, (...args) => git(root, ...args), options.log);
  }
  await logReport(pass.items, changed, root, options);
  if (changed.length) logNextSteps(pass.build, options.log);
  else if (!pass.items.length) options.log('Nothing to convert.');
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
      `${file} is not UTF-8, or it changed during the run. No file was written.`
    );
  }
  return { raw, bom };
};

type Written = Rewrite & { raw: string; bom: string };

const write = async (
  written: Written[],
  root: string,
  git: (...args: string[]) => Promise<string>,
  log: (message: string) => void
) => {
  await Promise.all(written.map(({ file }) => access(file, constants.W_OK)));
  const dirty = await uncommitted(
    git,
    written.map(({ file }) => path.relative(root, file))
  );
  if (dirty.length) {
    throw new Error(
      `No file was written. Commit these files first, so that git can undo the change:\n  ${dirty.join('\n  ')}`
    );
  }
  for (const { file, bom, text } of written) {
    await writeFile(file, bom + text);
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

const logReport = async (
  items: Item[],
  changed: Rewrite[],
  root: string,
  { dryRun, log }: CodemodOptions
) => {
  if (!items.length) return;
  const { formatReport } = await import('../../codemod/report');
  const { movedPosition } = await import('../../codemod/edits');
  const rewritten = new Map(changed.map((rewrite) => [rewrite.file, rewrite]));
  const texts = new Map<string, string>();
  await Promise.all(
    [
      ...new Set(
        items.flatMap((item) => [item.file, item.also?.file ?? item.file])
      ),
    ].map(async (file) => {
      const text = (await readFile(file, 'utf8')).replace(BOM, '');
      texts.set(file, text);
    })
  );
  log('\nLeft for you to do:\n');
  log(
    formatReport(items, ({ file, pos }) => {
      const rewrite = dryRun ? undefined : rewritten.get(file);
      const at = rewrite ? movedPosition(pos, rewrite.edits) : pos;
      return {
        path: path.relative(root, file),
        line: texts.get(file)!.slice(0, at).split('\n').length,
      };
    })
  );
};

const logNextSteps = (build: string, log: (message: string) => void) => {
  log(`
Next steps:
  1. Format the changed files.
  2. Delete ${build}, the admin that v3 built. \`tinacms codegen\` keeps an existing index.html, so the v3 admin would still open.
  3. Run \`tinacms codegen\` and your type checker until both pass.

\`codegen\` loads the config, and every file it imports, without the \`paths\` of your tsconfig. If it cannot find an alias import, make that import relative, or move the schema out of the component file.`);
};
