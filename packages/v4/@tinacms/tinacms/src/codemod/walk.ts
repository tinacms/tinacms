import ts from 'typescript';
import { convertCollection } from './collection';
import { leftWhole } from './field';
import {
  block,
  constValue,
  declarationOf,
  findProperty,
  hasSpreadOrComputed,
  importDeclarationOf,
  importOf,
  nameOf,
  namesTinaField,
  type Pass,
  propertyName,
  report,
  rewriteType,
  type Role,
  stringOf,
  type TypeUse,
  unwrap,
  valueOf,
  V3_PACKAGE,
  V4_PACKAGE,
} from './pass';
import { resolveModule } from './project';
import { REASONS } from './report';
import { reportTemplate } from './template';
import { V3_FIELD_TYPES } from './v3-options';

const byHand = (pass: Pass, node: ts.Node, kind: string) => {
  block(pass);
  report(pass, node, {
    kind: ts.isCallExpression(node) ? 'call' : kind,
    name: ts.isCallExpression(node) ? node.expression.getText() : undefined,
    title: 'check by hand',
    action: REASONS.byHand,
  });
};

// Points at the import when there is one, because the fix starts there.
const reportName = (
  pass: Pass,
  id: ts.Identifier,
  declaration: ts.Declaration | undefined,
  kind: Role
) => {
  block(pass);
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
  report(pass, importDeclaration ?? id, {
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

const KNOWN_TYPES: Record<string, string[]> = {
  [V3_PACKAGE]: ['TinaField', 'Collection'],
  [V4_PACKAGE]: [
    'FieldDefinition',
    'CollectionSchema',
    'TemplateSchema',
    'ArrayTemplateSchema',
    'RichTextTemplate',
    'TinaSchema',
    'TinaConfig',
  ],
};

// Each of these takes a `select` where the field has the type `string`. v3's
// `Template` does not take one. The command does not rename it. The command checks
// only the module and the exported name.
const isKnownType = (pass: Pass, type: ts.TypeNode): boolean => {
  if (ts.isArrayTypeNode(type)) return isKnownType(pass, type.elementType);
  if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) {
    return false;
  }
  if (type.typeName.text === 'const') return true;
  const from = importOf(pass.project.checker, type.typeName);
  return !!from && !!KNOWN_TYPES[from.module]?.includes(from.imported);
};

export const allKnown = (pass: Pass, types: ts.TypeNode[]): boolean =>
  types.every((type) => isKnownType(pass, type));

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

// Records each `TinaField` in `types`, and runs `walk` with them around it.
const insideTypes = <Result>(
  pass: Pass,
  types: ts.TypeNode[],
  { knownAbove, self }: { knownAbove: boolean; self?: ts.Node },
  walk: () => Result
): Result => {
  const uses = types
    .filter((type) => namesTinaField(pass, type))
    .map((type) => {
      const use: TypeUse = pass.types.get(type) ?? {
        known: true,
        blocked: false,
        self,
        fields: new Set(),
        inner: new Set(),
      };
      use.known &&=
        knownAbove &&
        allKnown(
          pass,
          types.filter((other) => other !== type)
        );
      pass.types.set(type, use);
      for (const outer of pass.open) outer.inner.add(use);
      return use;
    });
  pass.open.push(...uses);
  const result = walk();
  pass.open.length -= uses.length;
  return result;
};

export const walkList = (
  pass: Pass,
  expression: ts.Expression,
  role: 'collections' | 'fields' | 'templates',
  knownAbove: boolean,
  embeds = false
): boolean => {
  const found = follow(pass, expression, role);
  if (!found) return false;
  const { node, types } = found;
  if (!ts.isArrayLiteralExpression(node)) {
    byHand(pass, node, role);
    return false;
  }
  const known = knownAbove && allKnown(pass, types);
  if (role === 'collections') rewriteType(pass, types, 'Collection');
  const walkElements = () => {
    for (const element of node.elements) {
      if (ts.isSpreadElement(element)) {
        walkList(pass, element.expression, role, known, embeds);
      } else if (role === 'collections') {
        walkCollection(pass, element, known);
      } else if (role === 'fields') {
        walkField(pass, element, known);
      } else {
        walkTemplate(pass, element, known, embeds);
      }
    }
  };
  if (role === 'fields') insideTypes(pass, types, { knownAbove }, walkElements);
  else walkElements();
  return true;
};

const walkCollection = (
  pass: Pass,
  expression: ts.Expression,
  known: boolean
) => {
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
    walkList: (inner, list, role) =>
      walkList(inner, list, role, known && allKnown(inner, types)),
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
) => {
  block(pass);
  report(pass, node, {
    kind,
    name,
    title: 'fields out of sight',
    action: REASONS.unseen,
  });
};

const walkChild = (
  pass: Pass,
  property: ts.ObjectLiteralElementLike,
  known: boolean,
  embeds = false
) => {
  const key = propertyName(property);
  if (!key || !CHILD_KEYS.includes(key)) return;
  const value = valueOf(property);
  if (!value) byHand(pass, property, key);
  else if (key === 'of') walkField(pass, value, known);
  else walkList(pass, value, key as 'fields' | 'templates', known, embeds);
};

// A field that is v4 code already. Only the fields inside it can be v3 ones.
const walkV4Field = (
  pass: Pass,
  node: ts.Expression,
  {
    needsChildren,
    known,
    embeds = false,
  }: { needsChildren: boolean; known: boolean; embeds?: boolean }
) => {
  const object = ts.isObjectLiteralExpression(node) ? node : undefined;
  if (needsChildren && !(object && hasChildren(object))) {
    const name = object && stringOf(object, 'name');
    reportUnseen(pass, node, 'field', name);
  }
  for (const property of object?.properties ?? []) {
    walkChild(pass, property, known, embeds);
  }
};

const walkField = (
  pass: Pass,
  expression: ts.Expression,
  knownAbove: boolean
) => {
  const found = follow(pass, expression, 'field');
  if (!found) return;
  const { node } = found;
  const known = knownAbove && allKnown(pass, found.types);
  if (ts.isCallExpression(node)) {
    const builder = builderOf(pass, node);
    if (!builder) {
      byHand(pass, node, 'field');
      return;
    }
    insideTypes(pass, found.types, { knownAbove, self: node }, () => {
      const [options] = node.arguments;
      const argument = options && follow(pass, options, 'field');
      if (!argument) return;
      const nests = builder === 'object' || builder === 'array';
      const knownInside = known && allKnown(pass, argument.types);
      const rich = builder === 'richText';
      walkV4Field(pass, argument.node, {
        needsChildren: nests,
        known: knownInside,
        embeds: rich,
      });
    });
    return;
  }
  if (!ts.isObjectLiteralExpression(node)) {
    byHand(pass, node, 'field');
    return;
  }
  insideTypes(pass, found.types, { knownAbove, self: node }, () =>
    walkObjectField(pass, node, found.types, known)
  );
};

const walkObjectField = (
  pass: Pass,
  node: ts.ObjectLiteralExpression,
  types: ts.TypeNode[],
  known: boolean
) => {
  const type = stringOf(node, 'type');
  const inOf = pass.inOf.has(node);
  // A plain `array` can hold v3 settings. The command reads it as a field.
  const v4Type =
    type !== undefined &&
    type !== 'select' &&
    type !== 'array' &&
    !V3_FIELD_TYPES.has(type);
  if (v4Type && !inOf) {
    walkV4Field(pass, node, { needsChildren: false, known });
    return;
  }
  // A field can have more places. `convertFields` decides after all of them.
  const use = pass.fields.get(node) ?? { known: true, types: [] };
  use.known &&= known;
  use.types.push(...types);
  pass.fields.set(node, use);
  for (const open of pass.open) open.fields.add(node);
  if (inOf || leftWhole(node)) return;
  if ((type === 'object' || type === 'array') && !hasChildren(node)) {
    reportUnseen(pass, node, 'field', stringOf(node, 'name'));
  }
  for (const property of node.properties) {
    walkChild(pass, property, known, type === 'rich-text');
  }
};

const walkTemplate = (
  pass: Pass,
  expression: ts.Expression,
  knownAbove: boolean,
  embed: boolean
) => {
  const found = follow(pass, expression, 'template');
  if (!found) return;
  const { node } = found;
  const known = knownAbove && allKnown(pass, found.types);
  if (!ts.isObjectLiteralExpression(node)) {
    byHand(pass, node, 'template');
    return;
  }
  const name = stringOf(node, 'name');
  reportTemplate(pass, node, name, embed);
  if (hasSpreadOrComputed(node)) block(pass);
  if (!hasChildren(node)) {
    reportUnseen(pass, node, 'template', name);
    return;
  }
  for (const property of node.properties) walkChild(pass, property, known);
};
