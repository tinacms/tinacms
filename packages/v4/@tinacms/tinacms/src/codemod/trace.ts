import { existsSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import type { Pass } from './pass';
import { resolveModule } from './project';

// The order in which Vite, which loads the config for `codegen`, tries them.
const VITE_EXTENSIONS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx'];

// TypeScript and Vite can pick two files for one import, such as `post.ts`
// beside `post.js`. An edit of the one that `codegen` does not load is lost.
const checkLoadedFile = (
  pass: Pass,
  from: ts.SourceFile,
  specifier: string,
  resolved: string
) => {
  if (resolved.split(path.sep).includes('node_modules')) return;
  if (/\.d\.[mc]?ts$/.test(resolved)) return;
  const read = path.extname(resolved);
  if (!VITE_EXTENSIONS.includes(read)) return;
  const base = resolved.slice(0, -read.length);
  const written = path.extname(specifier);
  const loaded = (
    VITE_EXTENSIONS.includes(written) ? [written] : VITE_EXTENSIONS
  ).find((extension) => existsSync(base + extension));
  if (!loaded || loaded === read) return;
  const { display } = pass.project;
  throw new Error(
    `\`${display(from.fileName)}\` imports \`${specifier}\`. TypeScript reads \`${display(resolved)}\`, but \`tinacms codegen\` loads \`${display(base + loaded)}\`. Delete or rename the file that you do not use, then run again. No file was written.`
  );
};

const hop = (
  pass: Pass,
  from: ts.SourceFile,
  specifier: ts.Expression,
  name: string,
  seen: Set<string>
) => {
  if (!ts.isStringLiteral(specifier)) return;
  const { program, editable, optionsFor } = pass.project;
  const resolved = resolveModule(specifier.text, from.fileName, optionsFor);
  if (!resolved) return;
  checkLoadedFile(pass, from, specifier.text, resolved);
  const target = program.getSourceFile(resolved);
  if (!target || !editable.has(target)) return;
  pass.files.add(target);
  traceExport(pass, target, name, seen);
};

const exportsName = (
  pass: Pass,
  specifier: ts.Expression,
  name: string
): boolean => {
  const module = pass.project.checker.getSymbolAtLocation(specifier);
  return (
    !!module &&
    pass.project.checker
      .getExportsOfModule(module)
      .some((exported) => exported.name === name)
  );
};

/**
 * Goes through each file between a module's export and its declaration: it adds
 * each one to the files that the walk reads, and checks each import on the way.
 */
export const traceExport = (
  pass: Pass,
  source: ts.SourceFile,
  name: string,
  seen: Set<string> = new Set()
) => {
  const key = `${source.fileName}\0${name}`;
  if (seen.has(key)) return;
  seen.add(key);
  for (const statement of source.statements) {
    if (ts.isExportAssignment(statement)) {
      if (name === 'default' && ts.isIdentifier(statement.expression)) {
        traceLocal(pass, source, statement.expression.text, undefined, seen);
      }
      continue;
    }
    if (!ts.isExportDeclaration(statement)) continue;
    const { exportClause, moduleSpecifier } = statement;
    if (!exportClause) {
      if (moduleSpecifier && exportsName(pass, moduleSpecifier, name)) {
        hop(pass, source, moduleSpecifier, name, seen);
      }
    } else if (ts.isNamespaceExport(exportClause)) {
      if (moduleSpecifier && exportClause.name.text === name) {
        hop(pass, source, moduleSpecifier, '*', seen);
      }
    } else {
      const element = exportClause.elements.find(
        (candidate) => candidate.name.text === name
      );
      if (!element) continue;
      const local = (element.propertyName ?? element.name).text;
      if (moduleSpecifier) hop(pass, source, moduleSpecifier, local, seen);
      else traceLocal(pass, source, local, undefined, seen);
    }
  }
};

const traceLocal = (
  pass: Pass,
  source: ts.SourceFile,
  local: string,
  member: string | undefined,
  seen: Set<string>
) => {
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const { name, initializer } of statement.declarationList
        .declarations) {
        if (
          ts.isIdentifier(name) &&
          name.text === local &&
          initializer &&
          ts.isIdentifier(initializer)
        ) {
          traceLocal(pass, source, initializer.text, member, seen);
        }
      }
    }
    if (!ts.isImportDeclaration(statement) || !statement.importClause) continue;
    const { name, namedBindings } = statement.importClause;
    const from = statement.moduleSpecifier;
    if (name?.text === local) hop(pass, source, from, 'default', seen);
    if (!namedBindings) continue;
    if (ts.isNamespaceImport(namedBindings)) {
      if (namedBindings.name.text === local) {
        hop(pass, source, from, member ?? '*', seen);
      }
      continue;
    }
    const element = namedBindings.elements.find(
      (candidate) => candidate.name.text === local
    );
    if (element) {
      const imported = (element.propertyName ?? element.name).text;
      hop(pass, source, from, imported, seen);
    }
  }
};

export const trace = (pass: Pass, id: ts.Identifier) => {
  const { parent } = id;
  const source = id.getSourceFile();
  if (
    ts.isPropertyAccessExpression(parent) &&
    parent.name === id &&
    ts.isIdentifier(parent.expression)
  ) {
    traceLocal(pass, source, parent.expression.text, id.text, new Set());
  } else {
    traceLocal(pass, source, id.text, undefined, new Set());
  }
};
