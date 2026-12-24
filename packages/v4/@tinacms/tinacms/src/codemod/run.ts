import ts from 'typescript';
import { findDefineConfig, walkConfig } from './config';
import { EDITABLE } from './project';
import { applyEdits, type Edit } from './edits';
import { migrateImports } from './imports';
import { type Project, resolveModule } from './project';
import { REASONS } from './report';
import {
  constValue,
  declarationOf,
  type Left,
  newPass,
  type Pass,
  symbolAt,
  unwrap,
} from './pass';

const isReference = (id: ts.Identifier): boolean => {
  const { parent } = id;
  if (ts.isVariableDeclaration(parent) && parent.name === id) return false;
  if (
    ts.isImportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isExportSpecifier(parent) ||
    (ts.isExportAssignment(parent) && parent.expression === id)
  ) {
    return false;
  }
  let node: ts.Node = parent;
  while (ts.isQualifiedName(node)) node = node.parent;
  return !ts.isTypeQueryNode(node);
};

const loadedModule = (node: ts.Node): string | undefined => {
  if (!ts.isCallExpression(node)) return undefined;
  const loads =
    node.expression.kind === ts.SyntaxKind.ImportKeyword ||
    (ts.isIdentifier(node.expression) && node.expression.text === 'require');
  const [specifier] = node.arguments;
  return loads && specifier && ts.isStringLiteralLike(specifier)
    ? specifier.text
    : undefined;
};

// Each name that a file can use for a reached const, after any rename.
const usableNames = (pass: Pass, sources: readonly ts.SourceFile[]) => {
  const names = new Set<string>();
  for (const { declaration, refs } of pass.reached.values()) {
    const name = ts.getNameOfDeclaration(declaration);
    if (name && ts.isIdentifier(name)) names.add(name.text);
    for (const ref of refs) names.add(ref.text);
  }
  for (const source of sources) {
    for (const statement of source.statements) {
      // `ns.default` reads it from a namespace.
      if (ts.isExportAssignment(statement)) names.add('default');
      if (!ts.isExportDeclaration(statement)) continue;
      const clause = statement.exportClause;
      if (clause && ts.isNamedExports(clause)) {
        for (const element of clause.elements) names.add(element.name.text);
      } else if (clause && ts.isNamespaceExport(clause)) {
        names.add(clause.name.text);
      }
    }
  }
  return names;
};

const importedNames = (source: ts.SourceFile): string[] =>
  source.statements.flatMap((statement) => {
    if (ts.isImportEqualsDeclaration(statement)) return [statement.name.text];
    if (!ts.isImportDeclaration(statement)) return [];
    const { name, namedBindings } = statement.importClause ?? {};
    const bound = !namedBindings
      ? []
      : ts.isNamedImports(namedBindings)
        ? namedBindings.elements.map((element) => element.name)
        : [namedBindings.name];
    return [...(name ? [name] : []), ...bound].map((id) => id.text);
  });

/** The first use of each reached const that the walk misses. */
const unreachedUses = (pass: Pass): Map<ts.Declaration, ts.Node> => {
  const { checker, program, optionsFor } = pass.project;
  const sources = program
    .getSourceFiles()
    .filter((source) => !source.fileName.includes('/node_modules/'));
  const names = usableNames(pass, sources);
  const uses = new Map<ts.Declaration, ts.Node>();
  const markUse = (declaration: ts.Declaration | undefined, node: ts.Node) => {
    const reach = declaration && pass.reached.get(declaration);
    if (!reach || uses.has(reach.declaration)) return;
    if (ts.isIdentifier(node) && reach.refs.has(node)) return;
    uses.set(reach.declaration, node);
  };
  const resolved = (symbol: ts.Symbol | undefined) =>
    symbol && symbol.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol)
      : symbol;
  const isModule = (symbol: ts.Symbol | undefined): boolean =>
    !!symbol?.declarations?.some(ts.isSourceFile);
  // A module taken as a whole uses each const it exports, at any depth.
  const markExports = (
    module: ts.Symbol,
    node: ts.Node,
    seen: Set<ts.Symbol> = new Set()
  ) => {
    if (seen.has(module)) return;
    seen.add(module);
    for (const exported of checker.getExportsOfModule(module)) {
      const symbol = resolved(exported);
      if (isModule(symbol)) markExports(symbol!, node, seen);
      else markUse(symbol?.valueDeclaration ?? symbol?.declarations?.[0], node);
    }
  };
  for (const source of sources) {
    const local = new Set([...names, ...importedNames(source)]);
    const visit = (node: ts.Node) => {
      const specifier = loadedModule(node);
      if (specifier) {
        const target = resolveModule(specifier, source.fileName, optionsFor);
        const loaded = target && program.getSourceFile(target);
        const module = loaded && checker.getSymbolAtLocation(loaded);
        if (module) markExports(module, node);
      } else if (
        ts.isIdentifier(node) &&
        local.has(node.text) &&
        isReference(node)
      ) {
        const symbol = resolved(symbolAt(checker, node));
        const { parent } = node;
        // `ns.Post` reads one export. Any other use takes the whole module.
        const member =
          ts.isPropertyAccessExpression(parent) && parent.expression === node;
        if (!isModule(symbol)) markUse(declarationOf(checker, node), node);
        else if (!member && !ts.isImportEqualsDeclaration(parent)) {
          markExports(symbol!, node);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return uses;
};

const changes = (pass: Pass, declaration: ts.Declaration): boolean => {
  const source = declaration.getSourceFile();
  const within = (start: number, end: number) =>
    start >= declaration.pos && end <= declaration.end;
  return (
    !!pass.edits.get(source)?.some((edit) => within(edit.start, edit.end)) ||
    [...pass.replaced.keys()].some(
      (id) => id.getSourceFile() === source && within(id.pos, id.end)
    )
  );
};

// True when the rewrite changes the const, or a const that it holds. The other
// use of a shared list reads those too.
const changesThrough = (
  pass: Pass,
  declaration: ts.Declaration,
  seen: Set<ts.Declaration> = new Set()
): boolean => {
  if (seen.has(declaration)) return false;
  seen.add(declaration);
  if (changes(pass, declaration)) return true;
  const source = declaration.getSourceFile();
  return [...pass.reached.values()].some(
    (held) =>
      [...held.refs].some(
        (ref) =>
          ref.getSourceFile() === source &&
          ref.pos >= declaration.pos &&
          ref.end <= declaration.end
      ) && changesThrough(pass, held.declaration, seen)
  );
};

const isV3Field = (declaration: ts.Declaration): boolean => {
  const value = constValue(declaration);
  return !!value && ts.isObjectLiteralExpression(unwrap(value));
};

/**
 * Walks the schema until the set of shared consts is stable. The rewrite
 * changes a const only when the walk reaches each use of it in one role.
 */
export const walkProject = (project: Project, configPath: string): Pass => {
  if (!EDITABLE.test(configPath)) {
    throw new Error(
      `tinacms codemod converts .ts, .tsx, .js, .jsx and .mjs files, so not ${configPath}. No file was written.`
    );
  }
  const source = project.program.getSourceFile(configPath)!;
  const found = findDefineConfig(project.checker, source);
  if (!found) {
    throw new Error(
      `tinacms codemod found no \`defineConfig\` call from \`tinacms\` in ${configPath}. Pass the config with \`--config <path>\`.`
    );
  }
  const left = new Map<ts.Declaration, Left>();
  while (true) {
    const pass = newPass(project, found.v4, left);
    walkConfig(pass, source, found.call);
    const uses = unreachedUses(pass);
    let grew = false;
    for (const { declaration, roles } of pass.reached.values()) {
      if (left.has(declaration)) continue;
      const use = uses.get(declaration);
      if (!use && roles.size === 1) continue;
      const field = roles.has('field') && isV3Field(declaration);
      if (!field && !changesThrough(pass, declaration)) continue;
      left.set(
        declaration,
        use ? { action: REASONS.shared, use } : { action: REASONS.twoRoles }
      );
      grew = true;
    }
    if (!grew) {
      migrateImports(pass);
      return pass;
    }
  }
};

export interface Rewrite {
  file: string;
  source: ts.SourceFile;
  edits: Edit[];
  text: string;
}

const scriptErrors = (file: string, text: string): boolean =>
  !!ts.transpileModule(text, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.Latest,
      jsx: ts.JsxEmit.Preserve,
      allowJs: true,
    },
  }).diagnostics?.length;

/** Each file that the pass changes. Both sides of each one must parse. */
export const rewrites = (pass: Pass): Rewrite[] => {
  const { program, editable } = pass.project;
  for (const source of pass.files) {
    if (
      editable.has(source.fileName) &&
      program.getSyntacticDiagnostics(source).length
    ) {
      throw new Error(
        `${source.fileName} does not parse. Fix it, then run again. No file was written.`
      );
    }
  }
  return [...pass.edits].flatMap(([source, edits]) => {
    const text = applyEdits(source.text, edits);
    if (text === source.text) return [];
    if (scriptErrors(source.fileName, text)) {
      throw new Error(
        `The rewrite of ${source.fileName} would not parse. No file was written.`
      );
    }
    return [{ file: source.fileName, source, edits, text }];
  });
};
