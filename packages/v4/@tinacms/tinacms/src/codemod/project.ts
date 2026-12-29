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
      EDITABLE.test(file) &&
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
      } catch {
        return undefined;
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

export const resolveModule = (
  specifier: string,
  from: string,
  optionsFor: OptionsFor
): string | undefined => {
  const resolved = ts.resolveModuleName(
    specifier,
    from,
    optionsFor(from),
    ts.sys
  ).resolvedModule?.resolvedFileName;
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
  const host = ts.createCompilerHost(main);
  host.resolveModuleNameLiterals = (literals, containing) =>
    literals.map((literal) =>
      ts.resolveModuleName(
        literal.text,
        containing,
        optionsFor(containing),
        ts.sys
      )
    );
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
