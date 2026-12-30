import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import ts from 'typescript';

const run = promisify(execFile);

// The full path of git, from an absolute PATH entry that leads outside `cwd`.
const gitPath = async (cwd: string): Promise<string> => {
  const name = process.platform === 'win32' ? 'git.exe' : 'git';
  for (const entry of (process.env.PATH ?? '').split(path.delimiter)) {
    const folder = entry.replaceAll('"', '');
    if (!path.isAbsolute(folder)) continue;
    const file = path.join(folder, name);
    try {
      const [real] = await Promise.all([
        realpath(file),
        access(file, constants.X_OK),
      ]);
      const inside = path.relative(cwd, real);
      if (inside.startsWith('..') || path.isAbsolute(inside)) return file;
    } catch {}
  }
  throw Object.assign(new Error('git is not on PATH'), { code: 'ENOENT' });
};

export const git = async (cwd: string, ...args: string[]): Promise<string> => {
  const file = await gitPath(cwd);
  const { stdout } = await run(file, ['--literal-pathspecs', ...args], {
    cwd,
    maxBuffer: 1 << 28,
  });
  return stdout;
};

// The text as TypeScript reads it, without a BOM.
export const readText = (file: string): string | undefined =>
  ts.sys.readFile(file);

export const EDITABLE = /\.(ts|tsx|js|jsx|mjs)$/;

const SEARCHED =
  /(\.([cm]?[jt]s|tsx|jsx|astro|vue|svelte)|(^|\/)package\.json)$/;

export const listProjectFiles = async (root: string): Promise<string[]> => {
  const listed = await git(
    root,
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard'
  );
  const candidates = [...new Set(listed.split('\0'))].filter(
    (file) =>
      SEARCHED.test(file) &&
      !file
        .split('/')
        .some((part) => part === '__generated__' || part === 'node_modules')
  );
  const files = await Promise.all(
    candidates.map(async (file) => {
      const full = path.join(root, file);
      try {
        const regular = (await lstat(full)).isFile();
        return regular && (await realpath(full)) === full ? full : undefined;
      } catch (cause) {
        if (cause instanceof Error && 'code' in cause) {
          if (cause.code === 'ENOENT' || cause.code === 'ENOTDIR') {
            return undefined;
          }
        }
        // Any other error: the report names the file that it cannot read.
        return full;
      }
    })
  );
  return files.filter((file) => file !== undefined);
};

const readTsConfig = (file: string): ts.ParsedCommandLine | undefined =>
  ts.getParsedCommandLineOfConfigFile(
    file,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: () => {},
    }
  );

// The config and every project it references: a solution-style one only lists them.
const projectsOf = (
  file: string,
  seen: Set<string> = new Set()
): ts.ParsedCommandLine[] => {
  if (seen.has(file)) return [];
  seen.add(file);
  const parsed = readTsConfig(file);
  if (!parsed) return [];
  return [
    parsed,
    ...(parsed.projectReferences ?? []).flatMap((reference) =>
      projectsOf(ts.resolveProjectReferencePath(reference), seen)
    ),
  ];
};

const withDefaults = (options: ts.CompilerOptions): ts.CompilerOptions => ({
  ...options,
  module: options.module ?? ts.ModuleKind.ESNext,
  moduleResolution: options.moduleResolution ?? ts.ModuleResolutionKind.Bundler,
  jsx: options.jsx ?? ts.JsxEmit.Preserve,
  allowJs: true,
  noEmit: true,
  noLib: true,
  types: [],
});

export type OptionsFor = (file: string) => ts.CompilerOptions;

// Each file resolves its imports with the options of the project that holds it.
const compilerOptions = (
  root: string,
  configPath: string
): { main: ts.CompilerOptions; optionsFor: OptionsFor } => {
  const file = ['tsconfig.json', 'jsconfig.json']
    .map((name) => path.join(root, name))
    .find((name) => ts.sys.fileExists(name));
  const projects = file ? projectsOf(file) : [];
  const owners = new Map<string, ts.CompilerOptions>();
  for (const project of projects) {
    const options = withDefaults(project.options);
    for (const name of project.fileNames) {
      const resolved = path.resolve(name);
      if (!owners.has(resolved)) owners.set(resolved, options);
    }
  }
  const main =
    owners.get(configPath) ?? withDefaults(projects[0]?.options ?? {});
  return {
    main,
    optionsFor: (name) => owners.get(path.resolve(name)) ?? main,
  };
};

/** The `import X = require()` of `name` in a file. */
export const requireOf = (
  source: ts.SourceFile,
  name: string
): ts.ImportEqualsDeclaration | undefined =>
  source.statements
    .filter(ts.isImportEqualsDeclaration)
    .find(
      ({ moduleReference }) =>
        ts.isExternalModuleReference(moduleReference) &&
        ts.isStringLiteral(moduleReference.expression) &&
        moduleReference.expression.text === name
    );

const hasImportOf = (source: ts.SourceFile, name: string): boolean =>
  source.statements.some(
    (statement) =>
      (ts.isImportDeclaration(statement) ||
        ts.isExportDeclaration(statement)) &&
      !!statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === name
  );

// esbuild takes the `import` condition of a package mapping for an `import`,
// and the `require` condition for a `require`.
// The ESNext mode finds no path without an extension in a NodeNext project.
const resolveLiteral = (
  literal: ts.StringLiteralLike,
  source: ts.SourceFile,
  optionsFor: OptionsFor
) => {
  const options = optionsFor(source.fileName);
  const resolve = (mode?: ts.ResolutionMode) =>
    ts.resolveModuleName(
      literal.text,
      source.fileName,
      options,
      ts.sys,
      undefined,
      undefined,
      mode
    );
  const imported = () => {
    const found = resolve(ts.ModuleKind.ESNext);
    return found.resolvedModule ? found : resolve();
  };
  if (!requireOf(source, literal.text)) return imported();
  const required = resolve(ts.ModuleKind.CommonJS);
  if (!hasImportOf(source, literal.text)) return required;
  // TypeScript can give both forms of one name the same file. Resolve neither
  // when they differ, so that the command edits no file that it guessed.
  return imported().resolvedModule?.resolvedFileName ===
    required.resolvedModule?.resolvedFileName
    ? required
    : { resolvedModule: undefined };
};

export const resolveModule = (
  literal: ts.StringLiteralLike,
  optionsFor: OptionsFor
): string | undefined => {
  const resolved = resolveLiteral(literal, literal.getSourceFile(), optionsFor)
    .resolvedModule?.resolvedFileName;
  return resolved && path.resolve(resolved);
};

export interface Project {
  program: ts.Program;
  checker: ts.TypeChecker;
  optionsFor: OptionsFor;
  /**
   * The files that the codemod may edit, each with its path as git lists it. Its
   * `fileName` can differ in letter case, as the first import spells it.
   */
  editable: Map<ts.SourceFile, string>;
}

export const openProject = (
  root: string,
  files: string[],
  configPath: string
): Project => {
  const { main, optionsFor } = compilerOptions(root, configPath);
  const host = ts.createCompilerHost(main, true);
  host.resolveModuleNameLiterals = (literals, _, __, ___, source) =>
    literals.map((literal) => resolveLiteral(literal, source, optionsFor));
  const program = ts.createProgram(files, main, host);
  return {
    program,
    checker: program.getTypeChecker(),
    optionsFor,
    editable: new Map(
      files.flatMap((file) => {
        const source = program.getSourceFile(file);
        return source ? [[source, file.replaceAll('\\', '/')] as const] : [];
      })
    ),
  };
};
