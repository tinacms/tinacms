import ts from 'typescript';
import { COLLECTION_FORMATS } from '../core/schema/types';
import {
  commentsIn,
  eolOf,
  indentAt,
  insertProperty,
  keptComments,
  removeProperty,
} from './edits';
import {
  addEdits,
  findProperty,
  hasSpreadOrComputed,
  isBooleanLiteral,
  type Pass,
  propertyName,
  report,
  reportSetting,
  rewriteCollectionType,
  stringOf,
  unwrap,
  valueOf,
} from './pass';
import { REASONS, type Item } from './report';
import { V3_OPTIONS } from './v3-options';

const formats: readonly string[] = COLLECTION_FORMATS;

const V4_ONLY = ['allowedActions', 'hooks', 'description', 'hidden', 'help'];

const ACTION_NAMES: Record<string, string> = {
  create: 'canCreate',
  delete: 'canDelete',
  createFolder: 'canCreateFolder',
  createNestedFolder: 'canCreateNestedFolder',
};

/** v3 strips one slash from each end of a path, and v4 does not. */
export const stripSlashes = (value: string): string =>
  value.replace(/^\//, '').replace(/\/$/, '');

/** The same on the source text of a string literal, which keeps its quotes. */
export const stripLiteral = (
  literal: ts.StringLiteralLike,
  source: ts.SourceFile
): string => {
  const raw = literal.getText(source);
  return raw[0] + stripSlashes(raw.slice(1, -1)) + raw.at(-1);
};

// Strips the slashes of a v3 `path`, and reports one that v4 cannot use.
const convertPath = (
  pass: Pass,
  literal: ts.StringLiteralLike,
  v4Node: boolean,
  setting: (action: string) => void
) => {
  const stripped = stripSlashes(literal.text);
  if (!stripped) {
    setting(REASONS.emptyPath);
    return;
  }
  const kept = v4Node ? literal.text : stripped;
  if (kept !== stripSlashes(kept)) setting(REASONS.slash);
  if (v4Node || stripped === literal.text) return;
  const source = literal.getSourceFile();
  addEdits(pass, source, {
    start: literal.getStart(source),
    end: literal.end,
    text: stripLiteral(literal, source),
  });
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
  const left = (node: ts.Node, title: Item['title'], action: Item['action']) =>
    report(pass, node, { kind: 'collection', name, title, action });

  if (hasSpreadOrComputed(object)) {
    left(object, 'spread or computed key', REASONS.spread);
    return;
  }
  if (!v4Node) rewriteCollectionType(pass, types);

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
      if (literal) convertPath(pass, literal, v4Node, setting);
      else setting(REASONS.literal('a string'));
    } else if (key === 'format') {
      if (literal) {
        if (!formats.includes(literal.text)) setting(REASONS.format);
      } else if (!(pass.v4 && value && ts.isArrayLiteralExpression(value))) {
        setting(REASONS.literal(`one of ${formats.join(', ')}`));
      }
    } else if (key === 'fields' || key === 'templates') {
      if (raw) walkList(pass, raw, key);
      else setting(REASONS.literal('an array'));
    } else if (key === 'ui') {
      convertUi(pass, object, property, { v4Node, name });
    } else if (!pass.v4 || V3_OPTIONS.collection.has(key)) {
      if (key === 'defaultItem' && hasUi(object, 'defaultItem')) {
        setting(REASONS.both);
      } else {
        setting();
      }
    }
  }

  if (findProperty(object, 'format')) return;
  if (v4Node) left(object, 'format', REASONS.noFormat);
  else {
    addEdits(
      pass,
      source,
      ...insertProperty(
        source,
        object,
        "format: 'md'",
        // `ui` can go, so it cannot hold the new property.
        findProperty(object, 'path') ??
          findProperty(object, 'name') ??
          object.properties.find((property) => propertyName(property) !== 'ui')
      )
    );
  }
};

const hasUi = (object: ts.ObjectLiteralExpression, key: string): boolean => {
  const property = findProperty(object, 'ui');
  const value = property && valueOf(property);
  const ui = value && unwrap(value);
  return (
    !!ui &&
    ts.isObjectLiteralExpression(ui) &&
    findProperty(ui, key) !== undefined
  );
};

const booleanActions = (
  value: ts.Expression | undefined
): value is ts.ObjectLiteralExpression =>
  !!value &&
  ts.isObjectLiteralExpression(value) &&
  value.properties.every(
    (property) =>
      ts.isPropertyAssignment(property) &&
      (propertyName(property) ?? '') in ACTION_NAMES &&
      isBooleanLiteral(unwrap(property.initializer))
  );

const convertUi = (
  pass: Pass,
  collection: ts.ObjectLiteralExpression,
  property: ts.ObjectLiteralElementLike,
  { v4Node, name }: { v4Node: boolean; name: string | undefined }
) => {
  const source = collection.getSourceFile();
  const raw = valueOf(property);
  const ui = raw && unwrap(raw);
  if (!ui || !ts.isObjectLiteralExpression(ui) || hasSpreadOrComputed(ui)) {
    reportSetting(
      pass,
      property,
      'collection',
      name,
      'ui',
      REASONS.literal('a plain object')
    );
    return;
  }
  if (!ui.properties.length) {
    if (!v4Node) addEdits(pass, source, removeProperty(source, property));
    return;
  }
  for (const setting of ui.properties) {
    const key = propertyName(setting)!;
    const title = `ui.${key}`;
    const reportUi = (action?: string) =>
      reportSetting(pass, setting, 'collection', name, title, action);
    const both =
      ['allowedActions', 'defaultItem'].includes(key) &&
      findProperty(collection, key);
    if (both) {
      reportUi(REASONS.both);
      if (key === 'allowedActions') {
        reportSetting(pass, both, 'collection', name, key, REASONS.both);
      }
      continue;
    }
    if (key !== 'allowedActions') {
      reportUi();
      continue;
    }
    const value = valueOf(setting);
    const actions = value && unwrap(value);
    if (!booleanActions(actions) || v4Node) {
      reportUi(
        REASONS.literal(
          '`allowedActions` beside `ui`, with `canCreate`, `canDelete`, `canCreateFolder` and `canCreateNestedFolder` set to `true` or `false`'
        )
      );
      continue;
    }
    moveActions(pass, property, ui, setting, actions);
  }
};

const moveActions = (
  pass: Pass,
  uiProperty: ts.ObjectLiteralElementLike,
  ui: ts.ObjectLiteralExpression,
  setting: ts.ObjectLiteralElementLike,
  actions: ts.ObjectLiteralExpression
) => {
  const source = ui.getSourceFile();
  const { text } = source;
  if (!actions.properties.length) {
    addEdits(
      pass,
      source,
      removeProperty(source, ui.properties.length === 1 ? uiProperty : setting)
    );
    return;
  }
  const start = actions.getStart(source);
  let renamed = '';
  let copied = start;
  for (const property of actions.properties) {
    const key = property.name!;
    renamed +=
      text.slice(copied, key.getStart(source)) +
      ACTION_NAMES[propertyName(property)!];
    copied = key.end;
  }
  renamed += text.slice(copied, actions.end);

  const outer = indentAt(text, uiProperty.getStart(source));
  const inner = indentAt(text, setting.getStart(source));
  renamed = renamed
    .split('\n')
    .map((line, index) =>
      index && line.startsWith(inner) ? outer + line.slice(inner.length) : line
    )
    .join('\n');
  // Comments around the actions, inside what the move takes away.
  const whole = ui.properties.length === 1 ? uiProperty : setting;
  const around = [
    ...commentsIn(source, whole.getStart(source), start),
    ...commentsIn(source, actions.end, whole.end),
  ];
  const moved = `allowedActions: ${renamed}`;
  const separator = text
    .slice(uiProperty.parent.getStart(source), uiProperty.parent.end)
    .includes('\n')
    ? `,${eolOf(source)}${outer}`
    : ', ';

  const replacement = keptComments(source, around, outer) + moved;
  if (ui.properties.length === 1) {
    addEdits(pass, source, {
      start: uiProperty.getStart(source),
      end: uiProperty.end,
      text: replacement,
    });
    return;
  }
  const at = uiProperty.getStart(source);
  addEdits(
    pass,
    source,
    { start: at, end: at, text: replacement + separator },
    // `moved` took the comments inside the actions with it.
    removeProperty(source, setting, [])
  );
};
