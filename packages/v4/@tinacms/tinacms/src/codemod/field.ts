import ts from 'typescript';
import {
  commentsIn,
  eolOf,
  indentAt,
  keptComments,
  lineStartOf,
  removeProperties,
} from './edits';
import { addImport } from './imports';
import {
  addEdits,
  findProperty,
  hasSpreadOrComputed,
  isBooleanLiteral,
  isObject,
  itemAt,
  literalValue,
  type Pass,
  propertyName,
  report,
  reportSetting,
  stringOf,
  unwrap,
} from './pass';
import {
  FIELD_ACTIONS,
  NO_SUCH_SETTING,
  REASONS,
  UNKNOWN_SETTING,
} from './report';
import { V3_OPTIONS } from './v3-options';

// The name that v3 uses for the component of a field that names none.
const DEFAULT_COMPONENTS: Record<string, string> = {
  string: 'text',
  select: 'select',
  number: 'number',
  datetime: 'date',
  boolean: 'toggle',
  image: 'image',
  reference: 'reference',
  'rich-text': 'rich-text',
  object: 'group',
};

const BUILDERS: Record<string, string> = { 'rich-text': 'richText' };

// Settings that stay on a converted field with no item: a person wrote the
// last five for v4.
const KEPT = [
  'name',
  'description',
  'fields',
  'ui',
  'validators',
  'multiline',
  'hidden',
  'defaultValue',
  'defaultItem',
];

const RICH_TEXT_ONLY = ['isBody', 'overrides', 'templates'];

const isReadableOption = (element: ts.Expression): boolean => {
  const option = unwrap(element);
  if (ts.isStringLiteralLike(option)) return true;
  return (
    isObject(option) &&
    !hasSpreadOrComputed(option) &&
    option.properties.every((property) =>
      ['value', 'label'].includes(propertyName(property)!)
    )
  );
};

const readOptions = (
  field: ts.ObjectLiteralExpression
): ts.NodeArray<ts.Expression> | undefined => {
  const options = literalValue(field, 'options');
  return options &&
    ts.isArrayLiteralExpression(options) &&
    options.elements.length &&
    options.elements.every(isReadableOption)
    ? options.elements
    : undefined;
};

// Why the field must stay as written, with everything inside it.
const leftWhole = (
  field: ts.ObjectLiteralExpression
): { title: string; action: string } | undefined => {
  if (hasSpreadOrComputed(field)) {
    return { title: 'spread or computed key', action: REASONS.spreadField };
  }
  const type = stringOf(field, 'type');
  if (type === undefined) return { title: 'field', action: REASONS.builder };
  if (type === 'password' || type === 'displayOnly') {
    return { title: type, action: REASONS.missingType };
  }
  const written = findProperty(field, 'list');
  const list = literalValue(field, 'list');
  if (written && !(list && isBooleanLiteral(list))) {
    return { title: 'field', action: REASONS.builder };
  }
  if (list?.kind === ts.SyntaxKind.TrueKeyword) {
    return { title: 'list', action: REASONS.list };
  }
  if (type === 'object' && !written && findProperty(field, 'templates')) {
    return { title: 'templates', action: REASONS.objectTemplates };
  }
  if (
    type === 'string' &&
    findProperty(field, 'options') &&
    !readOptions(field)
  ) {
    return { title: 'options', action: REASONS.options };
  }
  if (findProperty(field, 'ui')) {
    const ui = literalValue(field, 'ui');
    if (!isObject(ui)) return { title: 'ui', action: REASONS.plainObject };
    if (hasSpreadOrComputed(ui)) return { title: 'ui', action: REASONS.spread };
  }
  return undefined;
};

// TypeScript refuses `as const` on a call.
const removeConstAssertions = (pass: Pass, node: ts.Expression) => {
  const source = node.getSourceFile();
  let inner: ts.Node = node;
  let outer = node.parent;
  while (
    ts.isParenthesizedExpression(outer) ||
    ts.isAsExpression(outer) ||
    ts.isSatisfiesExpression(outer)
  ) {
    if (ts.isAsExpression(outer) && outer.type.getText(source) === 'const') {
      addEdits(pass, source, {
        start: inner.end,
        end: outer.end,
        text: keptComments(
          source,
          commentsIn(source, inner.end, outer.end),
          indentAt(source.text, inner.getStart(source))
        ),
      });
    }
    inner = outer;
    outer = outer.parent;
  }
};

// The nearest `const` or default export around a converted field.
const recordObject = (pass: Pass, field: ts.Node) => {
  for (let node = field.parent; node; node = node.parent) {
    const name =
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const
        ? node.name.text
        : undefined;
    if (name === undefined && !ts.isExportAssignment(node)) continue;
    pass.objects.push(
      itemAt(pass, node, {
        kind: name === undefined ? 'default export' : 'const',
        name,
        title: 'Other code can read this',
        action: 'search for its name.',
      })
    );
    return;
  }
};

interface Plan {
  removed: Set<ts.ObjectLiteralElementLike>;
  replaced: Map<ts.ObjectLiteralElementLike, string>;
}

// Moves the `ui` settings that have a v4 form out of `ui`.
const convertUi = (
  pass: Pass,
  field: ts.ObjectLiteralExpression,
  kind: string,
  plan: Plan
) => {
  const property = findProperty(field, 'ui');
  const ui = literalValue(field, 'ui');
  if (!property || !isObject(ui)) return;
  const source = field.getSourceFile();
  const name = stringOf(field, 'name');
  const moved = new Map<ts.ObjectLiteralElementLike, string>();
  const gone = new Set<ts.ObjectLiteralElementLike>();

  for (const setting of ui.properties) {
    const key = propertyName(setting)!;
    const title = `ui.${key}`;
    const value = literalValue(ui, key);
    const list = (action = FIELD_ACTIONS[title] ?? NO_SUCH_SETTING) =>
      reportSetting(pass, setting, 'field', name, title, action);
    const move = (to: string, text: string) => {
      if (findProperty(field, to)) return list(REASONS.v4Name);
      moved.set(setting, text);
      gone.add(setting);
    };

    if (key === 'description') move(key, setting.getText(source));
    else if (key === 'label') {
      if (value && isBooleanLiteral(value)) list(REASONS.label);
      else move(key, setting.getText(source));
    } else if (key === 'component' && value) {
      const component = ts.isStringLiteralLike(value) ? value.text : undefined;
      if (component === 'textarea' && kind === 'string') {
        move('multiline', 'multiline: true');
      } else if (
        component === 'hidden' ||
        value.kind === ts.SyntaxKind.NullKeyword
      ) {
        move('hidden', 'hidden: true');
      } else if (
        component !== undefined &&
        component === DEFAULT_COMPONENTS[kind]
      ) {
        gone.add(setting);
      } else list();
    } else list();
  }

  const whole = gone.size === ui.properties.length;
  if (whole && !moved.size) {
    plan.removed.add(property);
    return;
  }
  const start = property.getStart(source);
  const indent = indentAt(source.text, start);
  const ownLine = !source.text
    .slice(lineStartOf(source.text, start), start)
    .trim();
  const separator = ownLine ? `,${eolOf(source)}${indent}` : ', ';

  if (!whole) {
    addEdits(pass, source, ...removeProperties(source, ui, gone));
    if (moved.size) {
      const text = `${[...moved.values()].join(separator)}${separator}`;
      addEdits(pass, source, { start, end: start, text });
    }
    return;
  }
  // The moved settings take the place of `ui`, with each comment of `ui`.
  const entries: string[] = [];
  let comments: string[] = [];
  let from = start;
  for (const setting of ui.properties) {
    const at = setting.getStart(source);
    comments.push(...commentsIn(source, from, at));
    const text = moved.get(setting);
    if (text === undefined) {
      comments.push(...commentsIn(source, at, setting.end));
    } else {
      entries.push(keptComments(source, comments, indent) + text);
      comments = [];
    }
    from = setting.end;
  }
  comments.push(...commentsIn(source, from, property.end));
  const last = entries.length - 1;
  entries[last] = keptComments(source, comments, indent) + entries[last];
  plan.replaced.set(property, entries.join(separator));
};

/**
 * Rewrites one v3 field to its `t.*` call, and lists each setting that stays.
 * Returns `false` for a field that it leaves whole.
 */
export const convertField = (
  pass: Pass,
  field: ts.ObjectLiteralExpression
): boolean => {
  const name = stringOf(field, 'name');
  const whole = leftWhole(field);
  if (whole) {
    report(pass, field, { kind: 'field', name, ...whole });
    return false;
  }
  pass.converted.add(field);
  const source = field.getSourceFile();
  const type = stringOf(field, 'type')!;
  const options = type === 'string' ? readOptions(field) : undefined;
  const kind = options ? 'select' : type;
  const plan: Plan = { removed: new Set(), replaced: new Map() };

  for (const property of field.properties) {
    const key = propertyName(property)!;
    const value = literalValue(field, key);
    const list = (action: string) =>
      reportSetting(pass, property, 'field', name, key, action);

    if (key === 'type' || key === 'list') plan.removed.add(property);
    else if (key === 'required') {
      if (value?.kind === ts.SyntaxKind.FalseKeyword) {
        plan.removed.add(property);
      } else if (value?.kind !== ts.SyntaxKind.TrueKeyword) {
        list(REASONS.required);
      } else if (findProperty(field, 'validators')) {
        list(REASONS.requiredBeside);
      } else {
        const required = addImport(pass, source, 'required');
        plan.replaced.set(property, `validators: [${required}()]`);
      }
    } else if (key === 'label') {
      if (value && isBooleanLiteral(value)) list(REASONS.label);
    } else if (key === 'isBody' && type === 'string') {
      list(REASONS.isBodyString);
    } else if (
      !(
        KEPT.includes(key) ||
        (key === 'options' && options) ||
        (key === 'collections' && type === 'reference') ||
        (RICH_TEXT_ONLY.includes(key) && type === 'rich-text')
      )
    ) {
      list(
        FIELD_ACTIONS[key] ??
          (V3_OPTIONS.field.has(key) ? NO_SUCH_SETTING : UNKNOWN_SETTING)
      );
    }
  }
  convertUi(pass, field, kind, plan);

  const start = field.getStart(source);
  const builder = addImport(pass, source, 't');
  addEdits(
    pass,
    source,
    { start, end: start, text: `${builder}.${BUILDERS[kind] ?? kind}(` },
    ...removeProperties(source, field, plan.removed),
    ...[...plan.replaced].map(([property, text]) => ({
      start: property.getStart(source),
      end: property.end,
      text,
    })),
    { start: field.end, end: field.end, text: ')' }
  );
  for (const option of options ?? []) {
    if (!ts.isStringLiteralLike(unwrap(option))) continue;
    const from = option.getStart(source);
    addEdits(
      pass,
      source,
      { start: from, end: from, text: '{ value: ' },
      { start: option.end, end: option.end, text: ' }' }
    );
  }
  removeConstAssertions(pass, field);
  if (type === 'image') pass.images = true;
  recordObject(pass, field);
  return true;
};
