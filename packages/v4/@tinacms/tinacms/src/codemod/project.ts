import { execFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import ts from 'typescript';

const run = promisify(execFile);

export const git = async (cwd: string, ...args: string[]): Promise<string> => {
  const { stdout } = await run('git', ['--literal-pathspecs', ...args], {
    cwd,
    maxBuffer: 1 << 28,
  });
  return stdout;
};

const SOURCE = /\.(ts|tsx|js|jsx|mjs)$/;

/** The files the codemod may edit: in the root, in git's view, and not links. */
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
    (file) => SOURCE.test(file) && !file.split('/').includes('__generated__')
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

// A solution-style config only lists references: take the one with the file.
const projectWith = (
  parsed: ts.ParsedCommandLine,
  file: string,
  seen: Set<string>
): ts.ParsedCommandLine | undefined => {
  if (parsed.fileNames.some((name) => path.resolve(name) === file)) {
    return parsed;
  }
  for (const reference of parsed.projectReferences ?? []) {
    const referenced = ts.resolveProjectReferencePath(reference);
    if (seen.has(referenced)) continue;
    seen.add(referenced);
    const next = readTsConfig(referenced);
    const found = next && projectWith(next, file, seen);
    if (found) return found;
  }
  return undefined;
};

const compilerOptions = (
  root: string,
  configPath: string
): ts.CompilerOptions => {
  const file = ['tsconfig.json', 'jsconfig.json']
    .map((name) => path.join(root, name))
    .find((name) => ts.sys.fileExists(name));
  const parsed = file ? readTsConfig(file) : undefined;
  const options =
    (parsed && projectWith(parsed, configPath, new Set()))?.options ??
    parsed?.options ??
    {};
  return {
    ...options,
    module: options.module ?? ts.ModuleKind.ESNext,
    moduleResolution:
      options.moduleResolution ?? ts.ModuleResolutionKind.Bundler,
    jsx: options.jsx ?? ts.JsxEmit.Preserve,
    allowJs: true,
    noEmit: true,
    noLib: true,
    types: [],
  };
};

export const resolveModule = (
  specifier: string,
  from: ts.SourceFile,
  options: ts.CompilerOptions
): string | undefined => {
  const resolved = ts.resolveModuleName(
    specifier,
    from.fileName,
    options,
    ts.sys
  ).resolvedModule?.resolvedFileName;
  return resolved && path.resolve(resolved);
};

export interface Project {
  program: ts.Program;
  checker: ts.TypeChecker;
  options: ts.CompilerOptions;
  editable: Set<string>;
}

export const openProject = (
  root: string,
  files: string[],
  configPath: string
): Project => {
  const options = compilerOptions(root, configPath);
  const program = ts.createProgram(files, options);
  return {
    program,
    checker: program.getTypeChecker(),
    options,
    editable: new Set(files),
  };
};
