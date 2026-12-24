import ts from 'typescript';
import { COLLECTION_FORMATS } from '../core/schema/types';
import { insertProperty } from './edits';
import {
  addEdits,
  findProperty,
  hasSpreadOrComputed,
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

const formats: readonly string[] = COLLECTION_FORMATS;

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
  const source = object.getSourceFile();
  const name = stringOf(object, 'name');

  if (hasSpreadOrComputed(object)) {
    pass.unreadCollection = true;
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
      // v3 also takes a boolean here. v4 takes only a string.
      if (!literal) setting(REASONS.literal('a string'));
    } else if (key === 'path') {
      const problem = literal
        ? pathProblem(literal.text)
        : REASONS.literal('a string');
      if (problem) setting(problem);
    } else if (key === 'format') {
      if (literal) {
        if (!formats.includes(literal.text)) setting(REASONS.format);
      } else if (!(pass.v4 && value && ts.isArrayLiteralExpression(value))) {
        pass.unreadCollection = true;
        setting(REASONS.literal(`one of ${formats.join(', ')}`));
      }
    } else if (key === 'fields' || key === 'templates') {
      if (raw) walkList(pass, raw, key);
      else setting(REASONS.literal('an array'));
    } else if (key === 'ui') {
      reportUi(pass, object, property, name);
    } else if (!v4Node || V3_OPTIONS.collection.has(key)) {
      setting();
    }
  }

  if (!findProperty(object, 'format')) pass.formatless.set(object, name);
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

/**
 * Adds the `format` that v3 assumed, once the walk has read every collection.
 * A collection that it could not read can spread one of them and set its own
 * `format` first, so a `format` added here would win over that one.
 */
export const addFormats = (pass: Pass) => {
  for (const [object, name] of pass.formatless) {
    if (pass.unreadCollection) {
      report(pass, object, {
        kind: 'collection',
        name,
        title: 'no `format`',
        action: REASONS.noFormat,
      });
      continue;
    }
    const source = object.getSourceFile();
    addEdits(
      pass,
      source,
      ...insertProperty(
        source,
        object,
        "format: 'md'",
        findProperty(object, 'path') ?? findProperty(object, 'name')
      )
    );
  }
};
