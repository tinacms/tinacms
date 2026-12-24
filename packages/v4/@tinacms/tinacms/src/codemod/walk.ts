import ts from 'typescript';
import { convertCollection } from './collection';
import type { Edit } from './edits';
import { type Project, resolveModule } from './project';
import {
  ACTIONS,
  FIELD_ACTIONS,
  type Item,
  NO_SUCH_SETTING,
  REASONS,
  TEMPLATE_ACTIONS,
} from './report';
import { V3_FIELD_TYPES, V3_OPTIONS } from './v3-options';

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
  /** Shared consts that are left as written, with the reason. */
  left: Map<ts.Declaration, Left>;
  edits: Map<ts.SourceFile, Edit[]>;
  /** v3 references that become `v4 name`, or go away (`null`). */
  replaced: Map<ts.Identifier, string | null>;
  /** v4 imports a file needs, as imported name to local name. */
  additions: Map<ts.SourceFile, Map<string, string>>;
  items: Item[];
  reached: Map<ts.Declaration, Reach>;
  files: Set<ts.SourceFile>;
  /** The folder that holds v3's built admin, from `build`. */
  build: string;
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

const importDeclarationOf = (
  checker: ts.TypeChecker,
  id: ts.Identifier
): ts.ImportDeclaration | undefined => {
  let node: ts.Node | undefined = symbolAt(checker, id)?.declarations?.[0];
  while (node && !ts.isImportDeclaration(node)) node = node.parent;
  return node as ts.ImportDeclaration | undefined;
};

// A name that leads to no readable const: say why, at the import when there is one.
const reportName = (
  pass: Pass,
  id: ts.Identifier,
  declaration: ts.Declaration | undefined,
  kind: string
) => {
  const { checker, editable, optionsFor } = pass.project;
  const importDeclaration = importDeclarationOf(checker, id);
  const specifier = importDeclaration?.moduleSpecifier;
  const target =
    specifier && ts.isStringLiteral(specifier)
      ? resolveModule(specifier.text, id.getSourceFile().fileName, optionsFor)
      : undefined;
  const declared = declaration?.getSourceFile().fileName;
  const outside =
    (target !== undefined && !editable.has(target)) ||
    (declared !== undefined && !editable.has(declared));
  const action = outside
    ? REASONS.outside
    : !declaration
      ? REASONS.unresolved
      : REASONS.literal('a `const` object or list');
  const at = importDeclaration ?? id;
  report(pass, at, {
    kind: importDeclaration ? 'import' : kind,
    name: id.text,
    title: outside ? 'outside the project' : 'unreadable name',
    action,
  });
};

export interface Followed {
  node: ts.Expression;
  /** Every type written on the way to the node. */
  types: ts.TypeNode[];
}

/**
 * Unwraps an expression and follows names to their `const`. `left` means the
 * const is shared and stays as written. `undefined` means it was reported.
 */
export const follow = (
  pass: Pass,
  expression: ts.Expression,
  role: Role,
  types: ts.TypeNode[] = [],
  seen: Set<ts.Declaration> = new Set()
): Followed | 'left' | undefined => {
  const node = unwrap(expression, types);
  pass.files.add(node.getSourceFile());
  const { checker, editable } = pass.project;
  const id = ts.isIdentifier(node)
    ? node
    : ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        symbolAt(checker, node.expression)?.declarations?.some(
          ts.isNamespaceImport
        ) &&
        ts.isIdentifier(node.name)
      ? node.name
      : undefined;
  if (!id || id.text === 'undefined') return { node, types };

  const declaration = declarationOf(checker, id);
  const initializer =
    declaration &&
    ts.isVariableDeclaration(declaration) &&
    ts.isIdentifier(declaration.name) &&
    ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const
      ? declaration.initializer
      : declaration && ts.isExportAssignment(declaration)
        ? declaration.expression
        : undefined;
  if (
    !declaration ||
    !initializer ||
    !editable.has(declaration.getSourceFile().fileName) ||
    seen.has(declaration)
  ) {
    reportName(pass, id, declaration, role);
    return undefined;
  }
  seen.add(declaration);
  const reach = pass.reached.get(declaration) ?? {
    declaration,
    roles: new Set<Role>(),
    refs: new Set<ts.Identifier>(),
  };
  reach.roles.add(role);
  reach.refs.add(id);
  pass.reached.set(declaration, reach);
  pass.files.add(declaration.getSourceFile());

  const left = pass.left.get(declaration);
  if (left) {
    const object = unwrap(initializer);
    report(
      pass,
      declaration,
      {
        kind: role,
        name:
          (ts.isObjectLiteralExpression(object) && stringOf(object, 'name')) ||
          id.text,
        title: 'shared',
        action: left.action,
      },
      left.use
    );
    return 'left';
  }
  if (ts.isVariableDeclaration(declaration) && declaration.type) {
    types.push(declaration.type);
  }
  return follow(pass, initializer, role, types, seen);
};

const byHand = (pass: Pass, node: ts.Node, kind: string) =>
  report(pass, node, {
    kind: ts.isCallExpression(node) ? 'call' : kind,
    name: ts.isCallExpression(node) ? node.expression.getText() : undefined,
    title: 'check by hand',
    action: REASONS.byHand,
  });

const builderOf = (pass: Pass, call: ts.CallExpression): string | undefined => {
  const { expression } = call;
  if (
    !ts.isPropertyAccessExpression(expression) ||
    !ts.isIdentifier(expression.expression)
  ) {
    return undefined;
  }
  const from = importOf(pass.project.checker, expression.expression);
  return from?.module === V4_PACKAGE && from.imported === 't'
    ? expression.name.text
    : undefined;
};

export const isV4Call = (
  pass: Pass,
  node: ts.Expression,
  name: string
): node is ts.CallExpression => {
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) {
    return false;
  }
  const from = importOf(pass.project.checker, node.expression);
  return from?.module === V4_PACKAGE && from.imported === name;
};

/** Walks an array literal of fields, templates or collections. */
export const walkList = (
  pass: Pass,
  expression: ts.Expression,
  role: 'collections' | 'fields' | 'templates'
): boolean => {
  const found = follow(pass, expression, role);
  if (found === 'left') return true;
  if (!found) return false;
  const { node, types } = found;
  if (!ts.isArrayLiteralExpression(node)) {
    report(pass, node, {
      kind: role,
      title: 'unreadable list',
      action: REASONS.literal('an array'),
    });
    return false;
  }
  if (role === 'collections') rewriteCollectionType(pass, types);
  for (const element of node.elements) {
    if (ts.isSpreadElement(element)) {
      walkList(pass, element.expression, role);
    } else if (role === 'collections') {
      walkCollection(pass, element);
    } else if (role === 'fields') {
      walkField(pass, element);
    } else {
      walkTemplate(pass, element);
    }
  }
  return true;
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

const walkCollection = (pass: Pass, expression: ts.Expression) => {
  const found = follow(pass, expression, 'collection');
  if (!found || found === 'left') return;
  const { node, types } = found;
  const defined = isV4Call(pass, node, 'defineCollection');
  let object = node;
  if (defined && node.arguments[0]) {
    const argument = follow(pass, node.arguments[0], 'collection', types);
    if (!argument || argument === 'left') return;
    object = argument.node;
  }
  if (!ts.isObjectLiteralExpression(object)) {
    byHand(pass, object, 'collection');
    return;
  }
  const typed = types.some((type) => isV4Type(pass, type));
  // Inline in a v4 `defineConfig` is part of its argument, so a v4 node.
  const inline = pass.v4 && unwrap(expression) === object;
  convertCollection(pass, object, {
    v4Node: defined || typed || inline,
    types,
  });
};

const isV4Type = (pass: Pass, type: ts.TypeNode): boolean =>
  ts.isTypeReferenceNode(type) &&
  ts.isIdentifier(type.typeName) &&
  importOf(pass.project.checker, type.typeName)?.imported ===
    'CollectionSchema';

const walkField = (pass: Pass, expression: ts.Expression) => {
  const found = follow(pass, expression, 'field');
  if (!found || found === 'left') return;
  const { node } = found;
  if (ts.isCallExpression(node)) {
    const builder = builderOf(pass, node);
    if (!builder || !node.arguments[0]) {
      byHand(pass, node, 'field');
      return;
    }
    const argument = follow(pass, node.arguments[0], 'field');
    if (!argument || argument === 'left') return;
    if (ts.isObjectLiteralExpression(argument.node)) {
      walkBuilt(pass, argument.node, builder);
    } else {
      byHand(pass, argument.node, 'field');
    }
    return;
  }
  if (!ts.isObjectLiteralExpression(node)) {
    byHand(pass, node, 'field');
    return;
  }
  const type = stringOf(node, 'type');
  const name = stringOf(node, 'name');
  if (type !== undefined && !V3_FIELD_TYPES.has(type)) {
    reportUi(pass, node, 'field', name);
    return;
  }
  const missing = type === 'password' || type === 'displayOnly';
  report(pass, node, {
    kind: 'field',
    name,
    title: missing ? type : 'field',
    action: missing ? REASONS.missingType : REASONS.builders,
  });
};

const reportUi = (
  pass: Pass,
  object: ts.ObjectLiteralExpression,
  kind: 'field' | 'template',
  name: string | undefined
) => {
  const property = findProperty(object, 'ui');
  if (!property) return;
  const value = literalValue(object, 'ui');
  if (
    !value ||
    !ts.isObjectLiteralExpression(value) ||
    hasSpreadOrComputed(value)
  ) {
    reportSetting(
      pass,
      property,
      kind,
      name,
      'ui',
      REASONS.literal('a plain object')
    );
    return;
  }
  for (const setting of value.properties) {
    reportSetting(pass, setting, kind, name, `ui.${propertyName(setting)}`);
  }
};

// The keys of a `t.*` argument that v3 and v4 share.
const takenByBuilder = (
  builder: string,
  key: string,
  value: ts.Expression | undefined
): boolean => {
  if (['name', 'description', 'type'].includes(key)) return true;
  if (key === 'label') return !value || !isBooleanLiteral(value);
  if (key === 'fields') return builder === 'object' || builder === 'array';
  if (key === 'templates') return builder === 'array' || builder === 'richText';
  if (key === 'options') return builder === 'select';
  if (key === 'collections') return builder === 'reference';
  if (key === 'isBody') return builder === 'richText';
  return false;
};

// Reports the settings of a v4 node that only v3 has, then walks its children.
const walkBuilt = (
  pass: Pass,
  object: ts.ObjectLiteralExpression,
  builder: string
) => {
  const name = stringOf(object, 'name');
  if (hasSpreadOrComputed(object)) {
    report(pass, object, {
      kind: 'field',
      name,
      title: 'spread or computed key',
      action: REASONS.spread,
    });
    return;
  }
  reportUi(pass, object, 'field', name);
  for (const property of object.properties) {
    const key = propertyName(property)!;
    const value = valueOf(property);
    if (
      key !== 'ui' &&
      V3_OPTIONS.field.has(key) &&
      !takenByBuilder(builder, key, value)
    ) {
      reportSetting(pass, property, 'field', name, key);
    }
    if (!value) continue;
    if (key === 'fields') walkList(pass, value, 'fields');
    else if (key === 'templates') walkList(pass, value, 'templates');
    else if (key === 'of') walkField(pass, value);
  }
};

// True when a field list still holds a v3 field object.
const holdsV3Fields = (
  checker: ts.TypeChecker,
  expression: ts.Expression,
  seen: Set<ts.Node> = new Set()
): boolean => {
  let node = unwrap(expression);
  if (ts.isIdentifier(node)) {
    const declaration = declarationOf(checker, node);
    if (
      !declaration ||
      !ts.isVariableDeclaration(declaration) ||
      !declaration.initializer
    ) {
      return true;
    }
    node = unwrap(declaration.initializer);
  }
  if (seen.has(node)) return false;
  seen.add(node);
  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.some((element) =>
      holdsV3Fields(
        checker,
        ts.isSpreadElement(element) ? element.expression : element,
        seen
      )
    );
  }
  if (!ts.isObjectLiteralExpression(node)) return false;
  const type = stringOf(node, 'type');
  return type === undefined || V3_FIELD_TYPES.has(type);
};

const walkTemplate = (pass: Pass, expression: ts.Expression) => {
  const found = follow(pass, expression, 'template');
  if (!found || found === 'left') return;
  const { node } = found;
  if (!ts.isObjectLiteralExpression(node)) {
    byHand(pass, node, 'template');
    return;
  }
  const name = stringOf(node, 'name');
  const fields = literalValue(node, 'fields');
  if (
    hasSpreadOrComputed(node) ||
    (fields && holdsV3Fields(pass.project.checker, fields))
  ) {
    report(pass, node, {
      kind: 'template',
      name,
      title: 'field',
      action: REASONS.builders,
    });
    return;
  }
  reportUi(pass, node, 'template', name);
  for (const property of node.properties) {
    const key = propertyName(property)!;
    const value = literalValue(node, key);
    const v3Label = key === 'label' && value && isBooleanLiteral(value);
    if (key === 'nameOverride' || key === 'match' || v3Label) {
      reportSetting(pass, property, 'template', name, key);
    }
  }
  if (fields) walkList(pass, fields, 'fields');
};
