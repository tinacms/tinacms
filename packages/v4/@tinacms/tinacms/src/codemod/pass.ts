import ts from 'typescript';
import type { Edit } from './edits';
import type { Project } from './project';
import {
  ACTIONS,
  FIELD_ACTIONS,
  type Item,
  NO_SUCH_SETTING,
  TEMPLATE_ACTIONS,
} from './report';

export const V3_PACKAGE = 'tinacms';
export const V4_PACKAGE = '@tinacms/tinacms';

export type Role =
  | 'config'
  | 'schema'
  | 'collections'
  | 'collection'
  | 'fields'
  | 'field'
  | 'templates'
  | 'template';

export interface Reach {
  declaration: ts.Declaration;
  roles: Set<Role>;
  refs: Set<ts.Identifier>;
}

export interface Left {
  action: string;
  use?: ts.Node;
}

export interface Pass {
  project: Project;
  /** The config already calls v4's `defineConfig`: a second run. */
  v4: boolean;
  /** Shared consts that stay as written, with the reason. */
  left: Map<ts.Declaration, Left>;
  edits: Map<ts.SourceFile, Edit[]>;
  /** v3 references that become `v4 name`, or go away (`null`). */
  replaced: Map<ts.Identifier, string | null>;
  /** v4 imports a file needs, as imported name to local name. */
  additions: Map<ts.SourceFile, Map<string, string>>;
  items: Item[];
  reached: Map<ts.Declaration, Reach>;
  files: Set<ts.SourceFile>;
  /** The folder of v3's built admin. `undefined`: `build` cannot be read. */
  build: string | undefined;
}

export const newPass = (
  project: Project,
  v4: boolean,
  left: Map<ts.Declaration, Left>
): Pass => ({
  project,
  v4,
  left,
  edits: new Map(),
  replaced: new Map(),
  additions: new Map(),
  items: [],
  reached: new Map(),
  files: new Set(),
  build: 'public/admin',
});

export const addEdits = (
  pass: Pass,
  source: ts.SourceFile,
  ...edits: Edit[]
) => {
  const existing = pass.edits.get(source) ?? [];
  // A node listed twice is walked twice, and asks for the same edit again.
  const added = edits.filter(
    (edit) =>
      !existing.some(
        (other) =>
          other.start === edit.start &&
          other.end === edit.end &&
          other.text === edit.text
      )
  );
  pass.edits.set(source, [...existing, ...added]);
};

export const report = (
  pass: Pass,
  node: ts.Node,
  item: Omit<Item, 'file' | 'pos' | 'also'>,
  use?: ts.Node
) => {
  const source = node.getSourceFile();
  pass.files.add(source);
  pass.items.push({
    ...item,
    file: source.fileName,
    pos: node.getStart(source),
    also: use && {
      file: use.getSourceFile().fileName,
      pos: use.getStart(),
    },
  });
};

const actionFor = (kind: string, title: string): string => {
  const scoped =
    kind === 'field'
      ? FIELD_ACTIONS[title]
      : kind === 'template'
        ? TEMPLATE_ACTIONS[title]
        : undefined;
  return scoped ?? ACTIONS[title] ?? NO_SUCH_SETTING;
};

export const reportSetting = (
  pass: Pass,
  node: ts.Node,
  kind: string,
  name: string | undefined,
  title: string,
  action = actionFor(kind, title)
) => report(pass, node, { kind, name, title, action });

export const unwrap = (
  expression: ts.Expression,
  types: ts.TypeNode[] = []
): ts.Expression => {
  if (ts.isParenthesizedExpression(expression)) {
    return unwrap(expression.expression, types);
  }
  if (ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) {
    types.push(expression.type);
    return unwrap(expression.expression, types);
  }
  return expression;
};

export const propertyName = (
  property: ts.ObjectLiteralElementLike
): string | undefined => {
  const { name } = property;
  if (!name) return undefined;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return undefined;
};

export const hasSpreadOrComputed = (
  object: ts.ObjectLiteralExpression
): boolean =>
  object.properties.some(
    (property) =>
      ts.isSpreadAssignment(property) || propertyName(property) === undefined
  );

export const findProperty = (
  object: ts.ObjectLiteralExpression,
  name: string
): ts.ObjectLiteralElementLike | undefined =>
  object.properties.find((property) => propertyName(property) === name);

/** The expression a property holds. A method or an accessor has none. */
export const valueOf = (
  property: ts.ObjectLiteralElementLike
): ts.Expression | undefined => {
  if (ts.isPropertyAssignment(property)) return property.initializer;
  if (ts.isShorthandPropertyAssignment(property)) return property.name;
  return undefined;
};

export const literalValue = (
  object: ts.ObjectLiteralExpression,
  name: string
): ts.Expression | undefined => {
  const property = findProperty(object, name);
  const value = property && valueOf(property);
  return value && unwrap(value);
};

export const stringOf = (
  object: ts.ObjectLiteralExpression,
  name: string
): string | undefined => {
  const value = literalValue(object, name);
  return value && ts.isStringLiteralLike(value) ? value.text : undefined;
};

export const isBooleanLiteral = (node: ts.Node): boolean =>
  node.kind === ts.SyntaxKind.TrueKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword;

export const symbolAt = (
  checker: ts.TypeChecker,
  id: ts.Identifier
): ts.Symbol | undefined =>
  ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id
    ? checker.getShorthandAssignmentValueSymbol(id.parent)
    : checker.getSymbolAtLocation(id);

/** The const or default export a name stands for, through imports and barrels. */
export const declarationOf = (
  checker: ts.TypeChecker,
  id: ts.Identifier
): ts.Declaration | undefined => {
  let symbol = symbolAt(checker, id);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
    symbol = checker.getAliasedSymbol(symbol);
  }
  return symbol?.valueDeclaration ?? symbol?.declarations?.[0];
};

export const importOf = (
  checker: ts.TypeChecker,
  id: ts.Identifier
): { module: string; imported: string } | undefined => {
  const declaration = symbolAt(checker, id)?.declarations?.[0];
  if (!declaration || !ts.isImportSpecifier(declaration)) return undefined;
  const { moduleSpecifier } = declaration.parent.parent.parent;
  if (!ts.isStringLiteral(moduleSpecifier)) return undefined;
  return {
    module: moduleSpecifier.text,
    imported: (declaration.propertyName ?? declaration.name).text,
  };
};

export const importDeclarationOf = (
  checker: ts.TypeChecker,
  id: ts.Identifier
): ts.ImportDeclaration | undefined => {
  let node: ts.Node | undefined = symbolAt(checker, id)?.declarations?.[0];
  while (node && !ts.isImportDeclaration(node)) node = node.parent;
  return node as ts.ImportDeclaration | undefined;
};

/** `Collection`, with or without a type argument, becomes `CollectionSchema`. */
export const rewriteCollectionType = (pass: Pass, types: ts.TypeNode[]) => {
  const visit = (node: ts.Node) => {
    if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
      const from = importOf(pass.project.checker, node.typeName);
      if (from?.module === V3_PACKAGE && from.imported === 'Collection') {
        const source = node.getSourceFile();
        pass.replaced.set(node.typeName, 'CollectionSchema');
        if (node.typeArguments) {
          addEdits(pass, source, {
            start: node.typeName.end,
            end: node.end,
            text: '',
          });
        }
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  for (const type of types) visit(type);
};

/** The name an expression stands for: `post`, or `ns.post` of a namespace. */
export const nameOf = (
  checker: ts.TypeChecker,
  node: ts.Expression
): ts.Identifier | undefined => {
  if (ts.isIdentifier(node)) {
    return node.text === 'undefined' ? undefined : node;
  }
  return ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    ts.isIdentifier(node.name) &&
    symbolAt(checker, node.expression)?.declarations?.some(ts.isNamespaceImport)
    ? node.name
    : undefined;
};

/** What a `const` or a default export holds. Nothing else has a fixed value. */
export const constValue = (
  declaration: ts.Declaration
): ts.Expression | undefined => {
  if (ts.isExportAssignment(declaration)) return declaration.expression;
  return ts.isVariableDeclaration(declaration) &&
    ts.isIdentifier(declaration.name) &&
    ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const
    ? declaration.initializer
    : undefined;
};
