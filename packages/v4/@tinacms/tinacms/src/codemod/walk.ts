import ts from 'typescript';
import { convertCollection } from './collection';
import {
  constValue,
  declarationOf,
  findProperty,
  hasSpreadOrComputed,
  importDeclarationOf,
  importOf,
  isBooleanLiteral,
  literalValue,
  nameOf,
  type Pass,
  propertyName,
  report,
  reportSetting,
  rewriteCollectionType,
  type Role,
  stringOf,
  unwrap,
  valueOf,
  V3_PACKAGE,
  V4_PACKAGE,
} from './pass';
import { resolveModule } from './project';
import { REASONS } from './report';
import { V3_FIELD_TYPES, V3_OPTIONS } from './v3-options';

// Point at the import when there is one, because the fix starts there.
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
  const id = nameOf(checker, node);
  if (!id) return { node, types };

  const declaration = declarationOf(checker, id);
  const initializer = declaration && constValue(declaration);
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

const isV4Call = (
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
  const typed = types.some((type) =>
    isTypeFrom(pass, type, V4_PACKAGE, 'CollectionSchema')
  );
  // Inline in a v4 `defineConfig` is part of its argument, so a v4 node.
  const inline = pass.v4 && unwrap(expression) === object;
  // A run gives each collection it converts a `format`, so a later run keeps
  // one that has it. A shared one that a person freed still looks like v3.
  const converted =
    pass.v4 &&
    !!findProperty(object, 'format') &&
    !looksV3(pass, object, types);
  convertCollection(pass, object, {
    v4Node: defined || typed || inline || converted,
    types,
    walkList,
  });
};

const isTypeFrom = (
  pass: Pass,
  type: ts.TypeNode,
  module: string,
  name: string
): boolean => {
  if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) {
    return false;
  }
  const from = importOf(pass.project.checker, type.typeName);
  return from?.module === module && from.imported === name;
};

// What no run leaves behind: the v3 type, or actions still under `ui`.
const looksV3 = (
  pass: Pass,
  object: ts.ObjectLiteralExpression,
  types: ts.TypeNode[]
): boolean => {
  const ui = literalValue(object, 'ui');
  return (
    types.some((type) => isTypeFrom(pass, type, V3_PACKAGE, 'Collection')) ||
    (!!ui &&
      ts.isObjectLiteralExpression(ui) &&
      !!findProperty(ui, 'allowedActions'))
  );
};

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
  name: string | undefined,
  actions: Record<string, string> = {}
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
    const title = `ui.${propertyName(setting)}`;
    reportSetting(pass, setting, kind, name, title, actions[title]);
  }
};

// v4 takes these keys, so a v3 name among them is not a leftover.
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
  const blocks = builder === 'array' && !!findProperty(object, 'templates');
  reportUi(
    pass,
    object,
    'field',
    name,
    blocks ? { 'ui.visualSelector': REASONS.picker } : undefined
  );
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

const holdsV3Fields = (
  checker: ts.TypeChecker,
  expression: ts.Expression,
  seen: Set<ts.Node> = new Set()
): boolean => {
  const node = unwrap(expression);
  const id = nameOf(checker, node);
  if (id) {
    const declaration = declarationOf(checker, id);
    const value = declaration && constValue(declaration);
    // What cannot be read counts as v3, so that a person looks at it.
    return !value || holdsV3Fields(checker, value, seen);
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
