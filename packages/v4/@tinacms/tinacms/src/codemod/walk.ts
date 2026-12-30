import ts from 'typescript';
import { convertCollection } from './collection';
import {
  constValue,
  declarationOf,
  findProperty,
  importDeclarationOf,
  importOf,
  literalValue,
  nameOf,
  type Pass,
  propertyName,
  report,
  rewriteCollectionType,
  type Role,
  stringOf,
  unwrap,
  valueOf,
  V4_PACKAGE,
} from './pass';
import { type Project, requireOf, resolveModule } from './project';
import { REASONS } from './report';
import { V3_FIELD_TYPES } from './v3-options';

const byHand = (pass: Pass, node: ts.Node, kind: string) =>
  report(pass, node, {
    kind: ts.isCallExpression(node) ? 'call' : kind,
    name: ts.isCallExpression(node) ? node.expression.getText() : undefined,
    title: 'check by hand',
    action: REASONS.byHand,
  });

// Points at the import when there is one, because the fix starts there.
const reportName = (
  pass: Pass,
  id: ts.Identifier,
  declaration: ts.Declaration | undefined,
  kind: Role
) => {
  const { checker, program, editable, optionsFor } = pass.project;
  const importDeclaration = importDeclarationOf(checker, id);
  const specifier =
    importDeclaration &&
    (ts.isImportDeclaration(importDeclaration)
      ? importDeclaration.moduleSpecifier
      : importDeclaration.moduleReference.expression);
  const target =
    specifier && ts.isStringLiteral(specifier)
      ? resolveModule(specifier, optionsFor)
      : undefined;
  const loaded = target ? program.getSourceFile(target) : undefined;
  const declared = declaration?.getSourceFile();
  const outside =
    (target !== undefined && !(loaded && editable.has(loaded))) ||
    (declared !== undefined && !editable.has(declared));
  const reason = outside
    ? { title: 'outside the project', action: REASONS.outside }
    : declaration
      ? { title: 'check by hand', action: REASONS.byHand }
      : { title: 'unreadable name', action: REASONS.unresolved };
  // An unresolved `import` can share its name with an `import X = require()`.
  const required =
    specifier && ts.isStringLiteral(specifier) && !target
      ? requireOf(id.getSourceFile(), specifier.text)
      : undefined;
  report(pass, required ?? importDeclaration ?? id, {
    kind: importDeclaration ? 'import' : kind,
    name: id.text,
    ...reason,
  });
};

export interface Followed {
  node: ts.Expression;
  /** Every type written on the way to the node. */
  types: ts.TypeNode[];
}

/** Reports a name that it cannot follow. Returns `undefined` for it. */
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
    byHand(pass, node, role);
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
    byHand(pass, object, 'collection');
    return;
  }
  convertCollection(pass, object, {
    v4Node: pass.v4 || defined,
    types,
    walkList,
  });
};

const CHILD_KEYS = ['fields', 'templates', 'of'];

const hasChildren = (object: ts.ObjectLiteralExpression): boolean =>
  CHILD_KEYS.some((key) => findProperty(object, key));

const reportUnseen = (
  pass: Pass,
  node: ts.Node,
  kind: 'field' | 'template',
  name: string | undefined
) =>
  report(pass, node, {
    kind,
    name,
    title: 'fields out of sight',
    action: REASONS.unseen,
  });

const walkChild = (pass: Pass, property: ts.ObjectLiteralElementLike) => {
  const key = propertyName(property);
  if (!key || !CHILD_KEYS.includes(key)) return;
  const value = valueOf(property);
  if (!value) byHand(pass, property, key);
  else if (key === 'fields') walkList(pass, value, 'fields');
  else if (key === 'templates') walkList(pass, value, 'templates');
  else walkField(pass, value);
};

// A field that is v4 code already. Only the fields inside it can be v3 ones.
const walkV4Field = (
  pass: Pass,
  node: ts.Expression,
  needsChildren: boolean
) => {
  const object = ts.isObjectLiteralExpression(node) ? node : undefined;
  if (needsChildren && !(object && hasChildren(object))) {
    const name = object && stringOf(object, 'name');
    reportUnseen(pass, node, 'field', name);
  }
  for (const property of object?.properties ?? []) walkChild(pass, property);
};

const walkField = (pass: Pass, expression: ts.Expression) => {
  const found = follow(pass, expression, 'field');
  if (!found) return;
  const { node } = found;
  if (ts.isCallExpression(node)) {
    const builder = builderOf(pass, node);
    if (!builder) {
      byHand(pass, node, 'field');
      return;
    }
    const [options] = node.arguments;
    const argument = options && follow(pass, options, 'field');
    if (argument) {
      const nests = builder === 'object' || builder === 'array';
      walkV4Field(pass, argument.node, nests);
    }
    return;
  }
  if (!ts.isObjectLiteralExpression(node)) {
    byHand(pass, node, 'field');
    return;
  }
  const type = stringOf(node, 'type');
  if (type !== undefined && !V3_FIELD_TYPES.has(type)) {
    walkV4Field(pass, node, type === 'array');
    return;
  }
  const missing = type === 'password' || type === 'displayOnly';
  report(pass, node, {
    kind: 'field',
    name: stringOf(node, 'name'),
    title: missing ? type : 'field',
    action: missing ? REASONS.missingType : REASONS.builders,
  });
};

// Only a v3 field that the command can read, in a file that it edits, counts.
// The walk reports every other name at its import.
const holdsV3Fields = (
  project: Project,
  expression: ts.Expression,
  seen: Set<ts.Node> = new Set()
): boolean => {
  const { checker, editable } = project;
  const node = unwrap(expression);
  const id = nameOf(checker, node);
  if (id) {
    const declaration = declarationOf(checker, id);
    const value = declaration && constValue(declaration);
    return (
      !!value &&
      editable.has(declaration.getSourceFile()) &&
      holdsV3Fields(project, value, seen)
    );
  }
  if (seen.has(node)) return false;
  seen.add(node);
  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.some((element) =>
      holdsV3Fields(
        project,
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
  if (!hasChildren(node)) {
    reportUnseen(pass, node, 'template', name);
    return;
  }
  const fields = literalValue(node, 'fields');
  if (fields && holdsV3Fields(pass.project, fields)) {
    report(pass, node, {
      kind: 'template',
      name,
      title: 'field',
      action: REASONS.builders,
    });
    return;
  }
  for (const property of node.properties) walkChild(pass, property);
};
