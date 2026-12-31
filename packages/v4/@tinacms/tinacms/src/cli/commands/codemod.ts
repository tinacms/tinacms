import { constants } from 'node:fs';
import { access, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Pass } from '../../codemod/pass';
import type { Item } from '../../codemod/report';
import type { Rewrite } from '../../codemod/run';
import { findConfigPath } from './codegen';

export interface CodemodOptions {
  /** The paths in the list start at this folder. */
  cwd: string;
  rootDir: string;
  configPath?: string;
  /** The flags that `codegen` needs too. */
  sameFlags: string[];
  dryRun: boolean;
  log: (message: string) => void;
}

const BOM = '\uFEFF';
const TYPESCRIPT = 'Install it in your project:  npm i -D typescript@^6';

// TypeScript is an optional peer. TypeScript 7 has no compiler API.
const requireTypescript = async () => {
  const module = await import('typescript').catch((cause) => {
    throw new Error(`tinacms codemod needs TypeScript 5 or 6.\n${TYPESCRIPT}`, {
      cause,
    });
  });
  if (typeof (module.default ?? module).createProgram !== 'function') {
    throw new Error(
      `tinacms codemod needs TypeScript 5 or 6. This version has no compiler API.\n${TYPESCRIPT}`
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

// Git's own message holds the fix. One example is "dubious ownership".
const gitProblem = (root: string, cause: unknown): string => {
  const needs = 'tinacms codemod needs git, so that you can undo it.';
  if (!(cause instanceof Error)) return `${needs}\n${String(cause)}`;
  if ('code' in cause && cause.code === 'ENOENT') {
    return `git is not on your PATH. Install git, or add it to your PATH. ${needs}`;
  }
  const said = 'stderr' in cause ? String(cause.stderr).trim() : cause.message;
  return `git cannot read ${root}. ${needs}\n${said}`;
};

// Git cannot restore these: changed, untracked or hidden files.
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
  const { EDITABLE, git, listProjectFiles, openProject, readText } =
    await import('../../codemod/project');
  const { walkProject, rewrites } = await import('../../codemod/run');
  const { siteItems } = await import('../../codemod/site-imports');

  const configPath = await configFile(options);
  if (!EDITABLE.test(configPath)) {
    throw new Error(
      `tinacms codemod converts only .ts, .tsx, .js, .jsx and .mjs files. It cannot convert ${configPath}. The command writes no file.`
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
  const searched = await listProjectFiles(root);
  const files = searched.filter((file) => EDITABLE.test(file));
  if (!files.includes(configPath)) {
    throw new Error(
      `${configPath} is not a source file that git lists under ${root}. Check \`--root\` and \`--config\`.`
    );
  }

  const pass = walkProject(openProject(root, files, configPath), configPath);
  const changed = rewrites(pass);
  const originals = await Promise.all(
    changed.map((rewrite) => readOriginal(rewrite, readText, options.dryRun))
  );
  const written = changed.map((rewrite, index) => ({
    ...rewrite,
    ...originals[index]!,
  }));

  const site = searched.map((full) => {
    const source = pass.project.program.getSourceFile(full);
    const text = source?.text ?? readText(full);
    const file = full.replaceAll('\\', '/');
    return { file, text, edits: (source && pass.edits.get(source)) ?? [] };
  });
  const found = siteItems(site);
  const scanned = new Map(site.map(({ file, text }) => [file, text]));

  // What each file that the run reads holds, if nobody saves it. It covers the
  // walk, the list and the files to write.
  const expected = new Map([
    ...found.flatMap(({ file }) => {
      const text = scanned.get(file);
      return text === undefined ? [] : [[file, text] as const];
    }),
    ...pass.reached.texts,
    ...[...pass.files].map(
      (source) =>
        [
          pass.project.editable.get(source) ?? source.fileName,
          source.text,
        ] as const
    ),
    ...changed.map(
      ({ file, source, text }) =>
        [file, options.dryRun ? source.text : text] as const
    ),
  ]);

  const place = (base: string, file: string) =>
    path.relative(cwd, path.resolve(base, file)).replaceAll('\\', '/');
  if (options.dryRun) {
    await logDiffs(written, repository, options.log);
  } else if (written.length) {
    const done: string[] = [];
    await write(
      written,
      { expected, readText, done },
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
      { cwd, root },
      options.log
    ).catch(async (cause) => {
      await logStopped(pass, changed, done, expected, cwd, options);
      throw cause;
    });
  }
  const wrote = !options.dryRun && changed.length > 0;
  // The lines and the advice in the list are wrong for a new text.
  const saved = [...expected].filter(([file, text]) => readText(file) !== text);
  if (saved.length && !wrote) {
    throw new Error(savedInDryRun(saved[0]![0]));
  }
  // A later run does not name the changed objects again. So the list comes from
  // the texts that the command expects, also after a later save.
  await logReport(pass, found, changed, expected, cwd, options);
  if (changed.length) logNextSteps(options);
  if (saved.length) {
    throw new Error(
      saved
        .map(
          ([file]) =>
            `${file} changes during the run. Its lines in the list can be wrong. Check the file. Commit your work. Then run the same command again for a new list.`
        )
        .join('\n')
    );
  }
};

const savedInDryRun = (file: string): string =>
  `${file} changes during the run. Run the same command again, with the same options, to get the list.`;

const savedBeforeWrite = (file: string): string =>
  `${file} changes during the run. The command writes no file. Check the file. Commit your work. Then run the same command again.`;

const readOriginal = async (
  { file, source }: Rewrite,
  readText: (file: string) => string | undefined,
  dryRun: boolean
) => {
  const bytes = await readFile(file);
  const raw = bytes.toString('utf8');
  const bom = raw.startsWith(BOM) ? BOM : '';
  if (readText(file) !== source.text) {
    throw new Error(dryRun ? savedInDryRun(file) : savedBeforeWrite(file));
  }
  if (
    !Buffer.from(raw).equals(bytes) ||
    raw.slice(bom.length) !== source.text
  ) {
    throw new Error(`${file} is not UTF-8. The command writes no file.`);
  }
  return { raw, bom };
};

type Written = Rewrite & { raw: string; bom: string };

const quoted = (text: string): string =>
  /^[\w./:@-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;

interface Folders {
  cwd: string;
  root: string;
}

// Each printed command works from the folder of the command. `git show` reads
// a path from the top of the repository unless it starts with a dot.
const gitCommands = ({ cwd, root }: Folders) => {
  const git = cwd === root ? 'git' : `git -C ${quoted(root)}`;
  return {
    diff: `${git} diff`,
    show: (file: string) => {
      const relative = path.relative(root, file).replaceAll('\\', '/');
      return `${git} show ${quoted(`HEAD:./${relative}`)}`;
    },
  };
};

// For a run that stops after a write. No text says to restore a file.
const AGAIN =
  'Commit your work. Then run the same command again. It converts what still has v3 settings, and lists the rest.';

// Lists what the run did in the files that it wrote before it stopped. A later
// run can leave these out.
const logStopped = async (
  pass: Pass,
  changed: Rewrite[],
  done: string[],
  texts: Map<string, string>,
  cwd: string,
  options: CodemodOptions
) => {
  const wrote = ({ file }: { file: string }) => done.includes(file);
  const items = pass.items.filter(wrote);
  const objects = pass.objects.filter(wrote);
  if (!items.length && !objects.length) return;
  await logReport(
    { ...pass, items, objects, images: false },
    [],
    changed.filter(wrote),
    texts,
    cwd,
    options,
    { complete: false }
  );
};

interface Run {
  /** What each file that the run reads holds, if nobody saves it. */
  expected: Map<string, string>;
  readText: (file: string) => string | undefined;
  /** The write adds each file that it writes. */
  done: string[];
}

const write = async (
  written: Written[],
  { expected, readText, done }: Run,
  findDirty: () => Promise<string[]>,
  folders: Folders,
  log: (message: string) => void
) => {
  await Promise.all(written.map(({ file }) => access(file, constants.W_OK)));
  const dirty = await findDirty();
  if (dirty.length) {
    throw new Error(
      `Cannot convert files with uncommitted changes. The command leaves source files unchanged. Commit these files. Then git can undo the change. Run the command again:\n  ${dirty.join('\n  ')}`
    );
  }
  // Git restores only the tracked path of a file that has a second one.
  const linked: string[] = [];
  for (const { file } of written) {
    if ((await stat(file)).nlink > 1) linked.push(file);
  }
  if (linked.length) {
    throw new Error(
      `Cannot convert files with more than one hard link. The command writes no file. Replace each file with a copy of it. Then run the command again:\n  ${linked.join('\n  ')}`
    );
  }
  // The loop checks the files to write itself.
  const toWrite = new Set(written.map(({ file }) => file));
  for (const [file, text] of expected) {
    if (!toWrite.has(file) && readText(file) !== text) {
      throw new Error(savedBeforeWrite(file));
    }
  }
  const commands = gitCommands(folders);
  const listWritten = () =>
    done.length
      ? `Before it stops, the command writes these files:\n  ${done.join('\n  ')}\nAn editor can save over them. Check them with \`${commands.diff}\`. Search now for each changed \`const\`. The next list can leave it out.\n`
      : '';
  const stopped = (problem: string, cause?: unknown) =>
    new Error(
      done.length
        ? `${problem}\n${listWritten()}${AGAIN}`
        : `${problem} The command writes no file.`,
      { cause }
    );
  for (const { file, raw, bom, text } of written) {
    // The check above is old by now: an editor can save a later file.
    const current = await readFile(file, 'utf8').catch((cause) => {
      throw stopped(`Cannot read ${file}. ${messageOf(cause)}`, cause);
    });
    if (current !== raw) {
      if (!done.length) throw new Error(savedBeforeWrite(file));
      throw stopped(`${file} changes during the run.`);
    }
    await writeFile(file, bom + text).catch((cause) => {
      throw new Error(
        `Cannot write ${file}. ${messageOf(cause)}\n${file} can be half-written. Open it. Check it. Then commit. \`${commands.show(file)}\` prints its text from the last commit.\n${listWritten()}${AGAIN}`,
        { cause }
      );
    });
    done.push(file);
    log(`Wrote ${file}`);
  }
};

const messageOf = (cause: unknown): string => {
  if (cause instanceof Error) return cause.message;
  return String(cause);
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
  'This list is not complete. It skips the settings of a `t.*` call. It checks the plain fields inside it. In a template, it lists only settings from v3. It lists v3 module names in quotes in .ts, .tsx, .js, .jsx, .mjs, .mts, .cts, .cjs, .astro, .vue and .svelte files. It also lists v3 scripts and dependencies in `package.json`. `tinacms codegen` and your type checker name most of what is left. `git grep tinacms` finds every other use of the package.';

const IMAGES =
  'A v4 media path has no `/` at the start. It is not a full URL. It does not include the media root. The command changes no document.';

const ONCE = 'A later run can leave these out.';

const logReport = async (
  { items, objects, images }: Pass,
  site: Item[],
  changed: Rewrite[],
  texts: Map<string, string>,
  cwd: string,
  { dryRun, log }: CodemodOptions,
  { complete = true } = {}
) => {
  if (!items.length && !site.length && !objects.length) {
    if (!changed.length) log('Found nothing to change or list.');
    if (images) log(`\n${IMAGES}`);
    log(`\n${INCOMPLETE}`);
    return;
  }
  const { formatReport } = await import('../../codemod/report');
  const { movedPosition } = await import('../../codemod/edits');
  const rewritten = new Map(changed.map((rewrite) => [rewrite.file, rewrite]));
  const format = (list: Item[]) =>
    formatReport(list, ({ file, pos }) => {
      const rewrite = dryRun ? undefined : rewritten.get(file);
      const at = rewrite ? movedPosition(pos, rewrite.edits) : pos;
      // A file that the command cannot read has no text.
      const lines = (texts.get(file) ?? '').slice(0, at).split('\n');
      return {
        path: path.relative(cwd, file).replaceAll('\\', '/'),
        line: lines.length,
        column: lines.at(-1)!.length + 1,
      };
    });
  if (items.length) {
    log(
      '\nLeft for you to do or check:\nOther code can read an object that you change. Search your project for its name first.\n'
    );
    log(format(items));
  }
  if (images) log(`\n${IMAGES}`);
  if (objects.length) {
    // A dry run writes nothing, so the real run names them all again.
    log(`\n${format(objects)}${dryRun ? '' : `\n${ONCE}`}`);
  }
  if (site.length) {
    log(
      '\nSite code and `package.json`:\nThe command does not change what this section lists.\n'
    );
    log(format(site));
  }
  if (!changed.length) log('\nThe command changes no file.');
  // The text is about the site section.
  if (complete) log(`\n${INCOMPLETE}`);
};

const logNextSteps = ({ sameFlags, dryRun, log }: CodemodOptions) => {
  const preview = dryRun
    ? '\nDry run: the command writes nothing. These steps apply after a real run, without `--dry-run`.'
    : '';
  const same = sameFlags.length
    ? `, with the same ${sameFlags.map((flag) => `\`${flag}\``).join(' and ')}`
    : '';
  log(`
Next steps:${preview}
  1. Format the changed files.
  2. Run \`tinacms codegen\` until it passes. Run the type checker until it passes. Start \`codegen\` the way you start this command${same}. The type checker reads a JavaScript file only with \`// @ts-check\` or \`checkJs\`. Give a \`const\` with a field the type \`FieldDefinition\`. Give one with a list of fields \`FieldDefinition[]\`. End a collection with \`satisfies CollectionSchema\`. Give a block the type \`ArrayTemplateSchema\`. Give an embed the type \`RichTextTemplate\`. A \`const\` that is the \`of\` of an array takes no type. End it with \`satisfies FieldDefinition\`. Without a type, the checker misses v3 settings.
  3. \`codegen\` keeps an \`index.html\` that is already in the admin folder (\`<publicFolder>/<outputFolder>\` in \`build\`). If that file is v3's admin, delete that one file. Then run \`codegen\` again. The v4 file loads \`/tina/admin.tsx\`. The v3 file does not.
  4. If that folder has a \`.gitignore\` with an \`index.html\` line, remove the line. Then you can commit the v4 file.
  5. \`defineConfig\` from v4 returns only \`plugins\`, \`schema\`, \`build\`, \`rpcUrl\` and \`projectName\`. Code that reads another setting from your config, such as \`clientId\`, must get it from another place. A config that spreads this result also gets its \`plugins\`. Write that config's own \`plugins\` after the spread. \`CollectionSchema\` has fewer names than v3's \`Collection\`. Your type checker finds the code that needs one of those names.
  6. v4 checks each required field on each save. The v3 editor checks a field inside an object or a block only while that object or block is open. Before you deploy, check the stored documents. Fill in the empty values, or delete \`required()\`.

\`codegen\` loads the config, and every file it imports, without the \`paths\` of your tsconfig. If it cannot find an alias import, make that import relative. You can also move the schema out of the component file.

This command reads the files that TypeScript finds. Two files can differ only in their ending, such as \`post.ts\` and \`post.js\`. Then \`codegen\` can load the other one. Check that the changed file is the one that you use.`);
};
