import path from 'node:path';
import ts from 'typescript';
import { propertyName, symbolAt } from './pass';
import { type Project, readText, resolveModule } from './project';

/** The files that the config reaches through the module names in its code. */
export interface Reached {
  /** Each file and its text. */
  texts: Map<string, string>;
  /** The ones that TypeScript parsed. */
  sources: Set<ts.SourceFile>;
}

const SKIPPED = /\/(node_modules|__generated__)\//;

const isModuleName = (node: ts.StringLiteralLike): boolean => {
  const { parent } = node;
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) {
    return parent.moduleSpecifier === node;
  }
  if (ts.isExternalModuleReference(parent)) return true;
  if (ts.isLiteralTypeNode(parent)) return ts.isImportTypeNode(parent.parent);
  return (
    ts.isCallExpression(parent) &&
    parent.arguments[0] === node &&
    (parent.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(parent.expression) &&
        parent.expression.text === 'require'))
  );
};

const moduleNames = (source: ts.SourceFile): ts.StringLiteralLike[] => {
  const names: ts.StringLiteralLike[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) && isModuleName(node)) names.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
};

// TypeScript resolves no name of a `.vue` or a `.css` file. Its path is enough.
const fileAt = (from: ts.SourceFile, name: string): string | undefined => {
  if (!name.startsWith('.')) return undefined;
  const file = path.resolve(path.dirname(from.fileName), name);
  return ts.sys.fileExists(file) ? file : undefined;
};

export const reachedFrom = (
  { program, editable, optionsFor }: Project,
  configPath: string
): Reached => {
  const reached: Reached = { texts: new Map(), sources: new Set() };
  const seen = new Set<string>();
  const queue = [configPath];
  for (const file of queue) {
    if (seen.has(file) || SKIPPED.test(file.replaceAll('\\', '/'))) continue;
    seen.add(file);
    const source = program.getSourceFile(file);
    const text = source?.text ?? readText(file);
    if (text === undefined) continue;
    reached.texts.set((source && editable.get(source)) ?? file, text);
    if (!source) continue;
    reached.sources.add(source);
    for (const name of moduleNames(source)) {
      const target =
        resolveModule(name, optionsFor) ?? fileAt(source, name.text);
      if (target) queue.push(target);
    }
  }
  return reached;
};

/**
 * Each object that an `of` names: all that is written in the value of an `of`,
 * and all that is written in what a name there stands for, and so on.
 */
export const namedByOf = (
  checker: ts.TypeChecker,
  sources: Set<ts.SourceFile>
): Set<ts.Node> => {
  const named = new Set<ts.Node>();
  const followed = new Set<ts.Declaration>();
  const meant = (symbol: ts.Symbol | undefined) =>
    symbol && symbol.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol)
      : symbol;

  const visit = (node: ts.Node) => {
    if (ts.isTypeNode(node)) return;
    if (ts.isObjectLiteralExpression(node)) named.add(node);
    if (ts.isIdentifier(node)) {
      const symbol = meant(symbolAt(checker, node));
      for (const declaration of symbol?.declarations ?? []) {
        if (followed.has(declaration)) continue;
        followed.add(declaration);
        if (sources.has(declaration.getSourceFile())) visit(declaration);
      }
    } else if (ts.isPropertyAccessExpression(node)) {
      // In `all.post`, the name is `post` and not the whole module.
      const owner = meant(checker.getSymbolAtLocation(node.expression));
      const module = owner && owner.flags & ts.SymbolFlags.Module;
      visit(module ? node.name : node.expression);
    } else if (ts.isPropertyAssignment(node)) {
      visit(node.initializer);
    } else {
      ts.forEachChild(node, visit);
    }
  };

  const find = (node: ts.Node) => {
    if (
      ts.isObjectLiteralElementLike(node) &&
      ts.isObjectLiteralExpression(node.parent) &&
      propertyName(node) === 'of'
    ) {
      visit(node);
    }
    ts.forEachChild(node, find);
  };
  for (const source of sources) find(source);
  return named;
};
