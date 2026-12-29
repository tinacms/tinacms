import ts from 'typescript';
import {
  applyEdits,
  commentsIn,
  type Edit,
  eolOf,
  indentAt,
  joinParts,
  lineStartOf,
  type Part,
  removeRange,
  removeSetting,
  renameSetting,
  type Setting,
  settingsOf,
} from './edits';
import {
  findProperty,
  isBooleanLiteral,
  isObject,
  literalValue,
  type Pass,
  propertyName,
  reportSetting,
} from './pass';
import { FIELD_ACTIONS, NO_SUCH_SETTING, REASONS } from './report';

interface Target {
  name: string | undefined;
  /** The component that v3 uses for this field when it names none. */
  component: string;
  /** A string without options. */
  takesMultiline: boolean;
  /** The field is the `of` of an array. v4 refuses two settings there. */
  inArray: boolean;
}

/** What each `ui` setting becomes: new text, removed, or listed and kept. */
const sortUi = (
  pass: Pass,
  field: ts.ObjectLiteralExpression,
  ui: ts.ObjectLiteralExpression,
  { name, component, takesMultiline, inArray }: Target
) => {
  const source = field.getSourceFile();
  const moved = new Map<ts.ObjectLiteralElementLike, string>();
  const dropped = new Set<ts.ObjectLiteralElementLike>();
  for (const setting of ui.properties) {
    const key = propertyName(setting)!;
    const title = `ui.${key}`;
    const value = literalValue(ui, key);
    const list = (action = FIELD_ACTIONS.get(title) ?? NO_SUCH_SETTING) =>
      reportSetting(pass, setting, 'field', name, title, action);
    const text = () => setting.getText(source);
    const move = (to: string, clash: string, written = text()) => {
      if (inArray && (to === 'description' || to === 'hidden')) {
        list(REASONS.inArray);
      } else if (findProperty(field, to)) list(clash);
      else moved.set(setting, written);
    };
    const flag = (to: string) => {
      const property = setting as ts.PropertyAssignment;
      const start = property.getStart(source);
      const edits = renameSetting(source, property, to, 'true').map((edit) => ({
        ...edit,
        start: edit.start - start,
        end: edit.end - start,
      }));
      move(to, REASONS.v4Flag, applyEdits(text(), edits));
    };

    if (key === 'description') move(key, REASONS.v4Text);
    else if (key === 'label') {
      if (value && isBooleanLiteral(value)) list(REASONS.label);
      else move(key, REASONS.v4Text);
    } else if (key === 'hidden' && inArray) list(REASONS.inArray);
    else if (key === 'component' && value && ts.isPropertyAssignment(setting)) {
      const written = ts.isStringLiteralLike(value) ? value.text : undefined;
      if (written === 'textarea' && takesMultiline) flag('multiline');
      else if (
        written === 'hidden' ||
        value.kind === ts.SyntaxKind.NullKeyword
      ) {
        flag('hidden');
      } else if (written === component) dropped.add(setting);
      else list();
    } else list();
  }
  return { moved, dropped };
};

const codeParts = (setting: Setting, code: string, comma: boolean): Part[] => [
  { text: comma ? `${code},` : code },
  ...setting.behind,
];

// The moved settings and the other comments take the place of `ui`.
const replaceUi = (
  source: ts.SourceFile,
  property: ts.PropertyAssignment,
  outer: Setting,
  ui: ts.ObjectLiteralExpression,
  moved: Map<ts.ObjectLiteralElementLike, string>,
  indent: string,
  multiline: boolean
): Edit => {
  const start = property.getStart(source);
  const end = outer.comma ?? property.end;
  const comments = (from: number, to: number): Part[] =>
    commentsIn(source, from, to).map((text) => ({ text }));
  const settings = settingsOf(source, ui);
  const last = [...moved.keys()].at(-1);
  const inner = settings.flatMap((setting) => {
    const code = moved.get(setting.node);
    const own =
      code === undefined
        ? [
            // Only a setting with a literal value goes without its text.
            ...comments(setting.node.getStart(source), setting.node.end),
            ...setting.behind,
          ]
        : codeParts(
            setting,
            code,
            setting.node !== last || outer.comma !== undefined
          );
    return [...setting.loose, ...setting.above, ...own];
  });
  const parts = [
    ...comments(property.name.end, ui.getStart(source)),
    ...(settings.length
      ? inner
      : comments(ui.getStart(source) + 1, ui.end - 1)),
    ...comments(ui.end, end),
  ];
  if (!parts.length) return removeRange(source, start, end);
  const text = joinParts(source, parts, end, indent, multiline);
  // Read from the source: the first comment can stand on its own line there,
  // while `ui` shares its line with another setting.
  const written = property.getText(source);
  const first = written.slice(0, written.indexOf(parts[0]!.text));
  const alone =
    parts[0]!.text.startsWith('/') &&
    /\n[ \t]*$/.test(first) &&
    !!source.text.slice(lineStartOf(source.text, start), start).trim();
  return {
    start,
    end,
    text: alone ? `${eolOf(source)}${indent}${text}` : text,
  };
};

// The moved settings leave `ui` and go straight behind it.
const splitUi = (
  source: ts.SourceFile,
  property: ts.PropertyAssignment,
  outer: Setting,
  ui: ts.ObjectLiteralExpression,
  moved: Map<ts.ObjectLiteralElementLike, string>,
  dropped: Set<ts.ObjectLiteralElementLike>,
  indent: string,
  multiline: boolean
): Edit[] => {
  const edits = [...dropped].map((node) => removeSetting(source, node));
  const settings = settingsOf(source, ui).filter(({ node }) => moved.has(node));
  if (!settings.length) return edits;
  const parts = settings.flatMap((setting, index) => {
    edits.push(removeRange(source, setting.start, setting.end));
    const comma = index < settings.length - 1 || outer.comma !== undefined;
    return [
      ...setting.above,
      ...codeParts(setting, moved.get(setting.node)!, comma),
    ];
  });
  // A comment on the last line of `ui` stays with `ui`.
  let behind = false;
  let at = outer.comma ?? property.end;
  const trailing = ts.getTrailingCommentRanges(source.text, at)?.at(-1)?.end;
  if (trailing && /^[ \t]*\r?\n/.test(source.text.slice(trailing))) {
    at = trailing;
    behind = true;
  }
  // Code behind a `//` comment would be part of it.
  const gap = multiline || behind ? `${eolOf(source)}${indent}` : ' ';
  const text = `${gap}${joinParts(source, parts, at, indent, multiline)}`;
  if (outer.comma !== undefined) edits.push({ start: at, end: at, text });
  else if (at === property.end) {
    edits.push({ start: at, end: at, text: `,${text}` });
  } else {
    edits.push(
      { start: property.end, end: property.end, text: ',' },
      { start: at, end: at, text }
    );
  }
  return edits;
};

/** Moves the `ui` settings that have a v4 form out of `ui`. */
export const convertUi = (
  pass: Pass,
  field: ts.ObjectLiteralExpression,
  target: Target
): Edit[] => {
  const property = findProperty(field, 'ui');
  const ui = literalValue(field, 'ui');
  if (!property || !ts.isPropertyAssignment(property) || !isObject(ui)) {
    return [];
  }
  const source = field.getSourceFile();
  const { moved, dropped } = sortUi(pass, field, ui, target);
  const start = property.getStart(source);
  const indent = indentAt(source.text, start);
  // A comment keeps its own line also when `ui` shares its first one.
  const multiline =
    !source.text.slice(lineStartOf(source.text, start), start).trim() ||
    property.getText(source).includes('\n');
  const outer = settingsOf(source, field).find(
    ({ node }) => node === property
  )!;
  return moved.size + dropped.size === ui.properties.length
    ? [replaceUi(source, property, outer, ui, moved, indent, multiline)]
    : splitUi(source, property, outer, ui, moved, dropped, indent, multiline);
};
