import ts from 'typescript';
import { convertCollection } from './collection';
import { trace } from './trace';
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
  V4_PACKAGE,
} from './pass';
import { resolveModule } from './project';
import { REASONS } from './report';
import { V3_FIELD_TYPES, V3_OPTIONS } from './v3-options';

// Points at the import when there is one, because the fix starts there.
const reportName = (
  pass: Pass,
  id: ts.Identifier,
  declaration: ts.Declaration | undefined,
  kind: Role
) => {
  const { checker, program, editable, optionsFor } = pass.project;
  const importDeclaration = importDeclarationOf(checker, id);
  const specifier = importDeclaration?.moduleSpecifier;
  const target =
    specifier && ts.isStringLiteral(specifier)
      ? resolveModule(specifier.text, id.getSourceFile().fileName, optionsFor)
      : undefined;
  const loaded = target ? program.getSourceFile(target) : undefined;
  const declared = declaration?.getSourceFile();
  const outside =
    (target !== undefined && !(loaded && editable.has(loaded))) ||
    (declared !== undefined && !editable.has(declared));
  const installed = [target, declared?.fileName].some((file) =>
    file?.split(/[\\/]/).includes('node_modules')
  );
  // A package cannot spread an object of the project.
  if ((kind === 'collection' || kind === 'collections') && !installed) {
    pass.unreadCollection = true;
  }
  const action = outside
    ? REASONS.outside
    : !declaration
      ? REASONS.unresolved
      : REASONS.literal('a `const` object or list');
  report(pass, importDeclaration ?? id, {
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
 * Unwraps an expression and follows names to their `const`. `undefined` means
 * that it reported a name that it cannot follow.
 */
export const follow = (
  pass: Pass,
  expression: ts.Expression,
  role: Role,
  types: ts.TypeNode[] = [],
  seen: Set<ts.Declaration> = new Set()
): Followed | undefined => {
  const node = unwrap(expression, types);
  pass.files.add(node.getSourceFile());
  const { checker, editable } = pass.project;
  const id = nameOf(checker, node);
  if (!id) return { node, types };
  trace(pass, id);

  const declaration = declarationOf(checker, id);
  const initializer = declaration && constValue(declaration);
  if (
    !declaration ||
    !initializer ||
    !editable.has(declaration.getSourceFile()) ||
    seen.has(declaration)
  ) {
    reportName(pass, id, declaration, role);
    return undefined;
  }
  seen.add(declaration);
  pass.files.add(declaration.getSourceFile());
  if (ts.isVariableDeclaration(declaration) && declaration.type) {
    types.push(declaration.type);
  }
  return follow(pass, initializer, role, types, seen);
};

/** `follow` for a value that the walk only looks into: it reports nothing. */
export const peek = (
  pass: Pass,
  expression: ts.Expression,
  seen: Set<ts.Declaration> = new Set()
): ts.Expression | undefined => {
  const node = unwrap(expression);
  const { checker, editable } = pass.project;
  const id = nameOf(checker, node);
  if (!id) return node;
  trace(pass, id);
  const declaration = declarationOf(checker, id);
  const value = declaration && constValue(declaration);
  if (
    !declaration ||
    !value ||
    !editable.has(declaration.getSourceFile()) ||
    seen.has(declaration)
  ) {
    return undefined;
  }
  pass.files.add(declaration.getSourceFile());
  return peek(pass, value, seen.add(declaration));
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
  if (!found) return false;
  const { node, types } = found;
  if (!ts.isArrayLiteralExpression(node)) {
    if (role === 'collections') pass.unreadCollection = true;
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
  if (!found) return;
  const { node, types } = found;
  const defined = isV4Call(pass, node, 'defineCollection');
  let object = node;
  if (defined && node.arguments[0]) {
    const argument = follow(pass, node.arguments[0], 'collection', types);
    if (!argument) return;
    object = argument.node;
  }
  if (!ts.isObjectLiteralExpression(object)) {
    pass.unreadCollection = true;
    byHand(pass, object, 'collection');
    return;
  }
  convertCollection(pass, object, {
    v4Node: pass.v4 || defined,
    types,
    walkList,
  });
};

const walkField = (pass: Pass, expression: ts.Expression) => {
  const found = follow(pass, expression, 'field');
  if (!found) return;
  const { node } = found;
  if (ts.isCallExpression(node)) {
    const builder = builderOf(pass, node);
    if (!builder || !node.arguments[0]) {
      byHand(pass, node, 'field');
      return;
    }
    const argument = follow(pass, node.arguments[0], 'field');
    if (!argument) return;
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
    if (hasSpreadOrComputed(node)) {
      reportSpread(pass, node, 'field', name);
      return;
    }
    // The only v4 type that nests fields and that v3 never had.
    if (type !== 'array') {
      reportUi(pass, node, 'field', name);
      return;
    }
    reportUi(pass, node, 'field', name, builderUiActions(pass, node, type));
    for (const property of node.properties) walkChild(pass, property);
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

const reportSpread = (
  pass: Pass,
  object: ts.ObjectLiteralExpression,
  kind: 'field' | 'template',
  name: string | undefined
) =>
  report(pass, object, {
    kind,
    name,
    title: 'spread or computed key',
    action: REASONS.spread,
  });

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
  const whole = (action: string) =>
    reportSetting(pass, property, kind, name, 'ui', action);
  if (!value || !ts.isObjectLiteralExpression(value)) {
    whole(REASONS.plainObject);
  } else if (hasSpreadOrComputed(value)) {
    whole(REASONS.spread);
  } else if (!value.properties.length) {
    whole(REASONS.delete);
  } else {
    for (const setting of value.properties) {
      const title = `ui.${propertyName(setting)}`;
      reportSetting(pass, setting, kind, name, title, actions[title]);
    }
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
  if (key === 'collections') return builder === 'reference';
  if (key === 'isBody') return builder === 'richText';
  return false;
};

const builderUiActions = (
  pass: Pass,
  object: ts.ObjectLiteralExpression,
  builder: string
): Record<string, string> => {
  const has = (key: string) => !!findProperty(object, key);
  if (builder === 'array' && has('templates')) {
    return {
      'ui.itemProps': REASONS.templateItemLabel,
      'ui.previewSrc': REASONS.templatePreview,
      'ui.visualSelector': REASONS.picker,
    };
  }
  // A `t.object` that still says `list: true` becomes a list with `fields`.
  const objects =
    (builder === 'array' && has('fields')) ||
    (builder === 'object' &&
      literalValue(object, 'list')?.kind === ts.SyntaxKind.TrueKeyword);
  return { 'ui.itemProps': objects ? REASONS.itemLabel : REASONS.delete };
};

const walkChild = (pass: Pass, property: ts.ObjectLiteralElementLike) => {
  const key = propertyName(property);
  const value = valueOf(property);
  if (!value) return;
  if (key === 'fields') walkList(pass, value, 'fields');
  else if (key === 'templates') walkList(pass, value, 'templates');
  else if (key === 'of') walkField(pass, value);
};

// v4 takes `{ value }` objects, and v3 also took plain strings.
const hasV4Options = (pass: Pass, expression: ts.Expression): boolean => {
  const list = peek(pass, expression);
  return (
    !!list &&
    ts.isArrayLiteralExpression(list) &&
    list.elements.every((element) => {
      if (ts.isSpreadElement(element)) {
        return hasV4Options(pass, element.expression);
      }
      const option = peek(pass, element);
      return !!option && !ts.isLiteralExpression(option);
    })
  );
};

const reportOption = (
  pass: Pass,
  property: ts.ObjectLiteralElementLike,
  builder: string,
  name: string | undefined
) => {
  const key = propertyName(property)!;
  const value = valueOf(property);
  if (key === 'ui') return;
  const report = (action?: string) =>
    reportSetting(pass, property, 'field', name, key, action);
  if (builder === 'select' && key === 'options') {
    if (!value || !hasV4Options(pass, value)) {
      report(REASONS.literal('`{ value }` options'));
    }
  } else if (
    V3_OPTIONS.field.has(key) &&
    !takenByBuilder(builder, key, value)
  ) {
    report(key === 'label' ? REASONS.literal('a string') : undefined);
  }
};

const walkBuilt = (
  pass: Pass,
  object: ts.ObjectLiteralExpression,
  builder: string
) => {
  const name = stringOf(object, 'name');
  if (hasSpreadOrComputed(object)) {
    reportSpread(pass, object, 'field', name);
    return;
  }
  reportUi(
    pass,
    object,
    'field',
    name,
    builderUiActions(pass, object, builder)
  );
  for (const property of object.properties) {
    reportOption(pass, property, builder, name);
    walkChild(pass, property);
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
    // A person has to look at a value that the command cannot read.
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
  if (!found) return;
  const { node } = found;
  if (!ts.isObjectLiteralExpression(node)) {
    byHand(pass, node, 'template');
    return;
  }
  const name = stringOf(node, 'name');
  const fields = literalValue(node, 'fields');
  if (fields && holdsV3Fields(pass.project.checker, fields)) {
    report(pass, node, {
      kind: 'template',
      name,
      title: 'field',
      action: REASONS.builders,
    });
    return;
  }
  if (hasSpreadOrComputed(node)) {
    reportSpread(pass, node, 'template', name);
    return;
  }
  reportUi(pass, node, 'template', name);
  for (const property of node.properties) {
    const key = propertyName(property)!;
    const value = literalValue(node, key);
    if (key === 'label' && value && isBooleanLiteral(value)) {
      const action = REASONS.literal('a string');
      reportSetting(pass, property, 'template', name, key, action);
    } else if (key === 'nameOverride' || key === 'match') {
      reportSetting(pass, property, 'template', name, key);
    }
  }
  if (fields) walkList(pass, fields, 'fields');
};
