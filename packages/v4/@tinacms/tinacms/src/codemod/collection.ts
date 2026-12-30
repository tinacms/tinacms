import ts from 'typescript';
import { BUILT_IN_FORMATS } from '../plugins/content/local/adapters/format-adapters';
import {
  findProperty,
  hasSpreadOrComputed,
  heldBy,
  isBooleanLiteral,
  literalValue,
  type Pass,
  propertyName,
  report,
  reportSetting,
  rewriteCollectionType,
  stringOf,
  unwrap,
  valueOf,
} from './pass';
import { REASONS } from './report';
import { V3_OPTIONS } from './v3-options';

const V4_ONLY = ['allowedActions', 'hooks', 'description', 'hidden', 'help'];

// What a person must change in a `path`. v3 strips one slash from each end.
const pathProblem = (value: string): string | undefined => {
  if (value.replace(/^\//, '').replace(/\/$/, '') === '') {
    return REASONS.emptyPath;
  }
  return value.startsWith('/') || value.endsWith('/')
    ? REASONS.slash
    : undefined;
};

interface CollectionContext {
  v4Node: boolean;
  types: ts.TypeNode[];
  walkList: (
    pass: Pass,
    list: ts.Expression,
    role: 'fields' | 'templates'
  ) => boolean;
}

export const convertCollection = (
  pass: Pass,
  object: ts.ObjectLiteralExpression,
  { v4Node, types, walkList }: CollectionContext
) => {
  const name = stringOf(object, 'name');

  if (hasSpreadOrComputed(object)) {
    report(pass, object, {
      kind: 'collection',
      name,
      title: 'spread or computed key',
      action: REASONS.spread,
    });
    return;
  }
  rewriteCollectionType(pass, types);

  for (const property of object.properties) {
    const key = propertyName(property)!;
    const raw = valueOf(property);
    const value = raw && unwrap(raw);
    const literal = value && ts.isStringLiteralLike(value) ? value : undefined;
    const setting = (action?: string) =>
      reportSetting(pass, property, 'collection', name, key, action);

    if (key === 'name' || V4_ONLY.includes(key)) continue;
    if (key === 'label') {
      // v3 also takes a boolean here.
      if (value && isBooleanLiteral(value)) setting(REASONS.label);
    } else if (key === 'path') {
      const problem = literal ? pathProblem(literal.text) : REASONS.unreadPath;
      if (problem) setting(problem);
    } else if (key === 'format') {
      const held = value && heldBy(pass.project.checker, value);
      const formats =
        held && ts.isArrayLiteralExpression(held)
          ? held.elements.map((each) => heldBy(pass.project.checker, each))
          : [held];
      const needsAdapter = formats.some(
        (format) =>
          format &&
          ts.isStringLiteralLike(format) &&
          !BUILT_IN_FORMATS.includes(format.text)
      );
      if (needsAdapter) setting(REASONS.format);
    } else if (key === 'fields' || key === 'templates') {
      if (raw) walkList(pass, raw, key);
      else setting(REASONS.byHand);
    } else if (key === 'ui') {
      reportUi(pass, object, property, name);
    } else if (!v4Node || V3_OPTIONS.collection.has(key)) {
      setting();
    }
  }

  if (!findProperty(object, 'format')) {
    report(pass, object, {
      kind: 'collection',
      name,
      title: 'no `format`',
      action: REASONS.noFormat,
    });
  }
};

const reportUi = (
  pass: Pass,
  collection: ts.ObjectLiteralExpression,
  property: ts.ObjectLiteralElementLike,
  name: string | undefined
) => {
  const whole = (action: string) =>
    reportSetting(pass, property, 'collection', name, 'ui', action);
  const ui = literalValue(collection, 'ui');
  if (!ui || !ts.isObjectLiteralExpression(ui)) {
    whole(REASONS.plainObject);
    return;
  }
  if (hasSpreadOrComputed(ui)) {
    whole(REASONS.spread);
    return;
  }
  if (!ui.properties.length) whole(REASONS.delete);
  for (const setting of ui.properties) {
    const title = `ui.${propertyName(setting)}`;
    reportSetting(pass, setting, 'collection', name, title);
  }
};
