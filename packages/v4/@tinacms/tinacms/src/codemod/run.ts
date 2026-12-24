import ts from 'typescript';
import { findDefineConfig, walkConfig } from './config';
import { applyEdits, type Edit } from './edits';
import { migrateImports } from './imports';
import type { Project } from './project';
import { REASONS } from './report';
import { declarationOf, type Left, newPass, type Pass, unwrap } from './walk';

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

/** The first use of each reached const that the walk did not get to. */
const unreachedUses = (pass: Pass): Map<ts.Declaration, ts.Identifier> => {
  const { checker, program, editable } = pass.project;
  const names = new Set<string>();
  for (const { declaration, refs } of pass.reached.values()) {
    const name = ts.getNameOfDeclaration(declaration);
    if (name && ts.isIdentifier(name)) names.add(name.text);
    for (const ref of refs) names.add(ref.text);
  }
  const uses = new Map<ts.Declaration, ts.Identifier>();
  for (const source of program.getSourceFiles()) {
    if (!editable.has(source.fileName)) continue;
    const local = new Set(names);
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement)) continue;
      const clause = statement.importClause;
      if (clause?.name) local.add(clause.name.text);
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) local.add(element.name.text);
      }
    }
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node) && local.has(node.text) && isReference(node)) {
        const declaration = declarationOf(checker, node);
        const reach = declaration && pass.reached.get(declaration);
        if (reach && !reach.refs.has(node) && !uses.has(reach.declaration)) {
          uses.set(reach.declaration, node);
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

const isV3Field = (declaration: ts.Declaration): boolean => {
  const value = ts.isVariableDeclaration(declaration)
    ? declaration.initializer
    : ts.isExportAssignment(declaration)
      ? declaration.expression
      : undefined;
  return !!value && ts.isObjectLiteralExpression(unwrap(value));
};

/**
 * Walks the schema until the set of shared consts is stable. A const is
 * rewritten only when the walk reached every use of it in one role.
 */
export const walkProject = (project: Project, configPath: string): Pass => {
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
      if (!field && !changes(pass, declaration)) continue;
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

/** Every file the pass changes, after both sides of each have parsed. */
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
