import ts from 'typescript';
import type { BaseFieldSchema } from '../core/schema/types';
import type { BooleanFieldSchema } from '../plugins/fields/boolean/boolean-field.schema';
import type { DatetimeFieldSchema } from '../plugins/fields/datetime/datetime-field.schema';
import type { ImageFieldSchema } from '../plugins/fields/image/image-field.schema';
import type { NumberFieldSchema } from '../plugins/fields/number/number-field.schema';
import type { ReferenceFieldSchema } from '../plugins/fields/reference/reference-field.schema';
import type { RichTextFieldSchema } from '../plugins/fields/rich-text/rich-text-field.schema';
import type { SelectFieldSchema } from '../plugins/fields/select/select-field.schema';
import type { StringFieldSchema } from '../plugins/fields/string/string-field.schema';
import { type Edit, removeSetting, renameSetting } from './edits';
import { addImport } from './imports';
import {
  addEdits,
  findProperty,
  hasNameTwice,
  hasSpreadOrComputed,
  isBooleanLiteral,
  isObject,
  itemAt,
  literalValue,
  type FieldUse,
  namesTinaField,
  type Pass,
  propertyName,
  report,
  reportSetting,
  rewriteType,
  stringOf,
  type TypeUse,
  unparenthesized,
  unwrap,
  valueOf,
} from './pass';
import {
  FIELD_ACTIONS,
  NO_SUCH_SETTING,
  OBJECT_HEADINGS,
  REASONS,
} from './report';
import { convertUi } from './ui';
import { V3_FIELD_TYPES, V3_OPTIONS } from './v3-options';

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

// The v3 names that are valid in v4 only for some types.
const ONLY_FOR: Record<string, string[]> = {
  fields: ['object', 'array'],
  options: ['select'],
  collections: ['reference'],
  isBody: ['rich-text'],
  overrides: ['rich-text'],
  templates: ['rich-text', 'array'],
};

const LIST_TYPES = new Set([
  'string',
  'number',
  'boolean',
  'datetime',
  'image',
]);

// Another setting can mean something else on the `of`. v4 does not report that.
const LIST_NAMES = new Set([
  'type',
  'name',
  'label',
  'description',
  'required',
  'list',
]);

const isList = (field: ts.ObjectLiteralExpression): boolean =>
  literalValue(field, 'list')?.kind === ts.SyntaxKind.TrueKeyword &&
  stringOf(field, 'type') !== 'array';

const isEverydayList = (
  field: ts.ObjectLiteralExpression,
  type: string
): boolean => {
  if (type === 'object') {
    return (
      !!findProperty(field, 'fields') !== !!findProperty(field, 'templates')
    );
  }
  const name = literalValue(field, 'name');
  return (
    LIST_TYPES.has(type) &&
    !!name &&
    ts.isStringLiteralLike(name) &&
    field.properties.every((property) =>
      LIST_NAMES.has(propertyName(property)!)
    )
  );
};

const isReadableOption = (element: ts.Expression): boolean => {
  const option = unparenthesized(element);
  if (ts.isStringLiteralLike(option)) return true;
  return (
    isObject(option) &&
    !hasSpreadOrComputed(option) &&
    !hasNameTwice(option) &&
    !!findProperty(option, 'value') &&
    option.properties.every((property) =>
      ['value', 'label'].includes(propertyName(property)!)
    )
  );
};

// A v4 select reads `''` as no value. This check reads only a literal in the
// array.
const hasEmptyOption = (field: ts.ObjectLiteralExpression): boolean => {
  const options = literalValue(field, 'options');
  return (
    !!options &&
    ts.isArrayLiteralExpression(options) &&
    options.elements.some((element) => {
      const option = unwrap(element);
      const value = isObject(option) ? literalValue(option, 'value') : option;
      return !!value && ts.isStringLiteralLike(value) && !value.text;
    })
  );
};

// The options of a string that the command can write as a select.
const readOptions = (
  field: ts.ObjectLiteralExpression
): ts.NodeArray<ts.Expression> | undefined => {
  const property = findProperty(field, 'options');
  const value = property && valueOf(property);
  const options = value && unparenthesized(value);
  return options &&
    ts.isArrayLiteralExpression(options) &&
    options.elements.length &&
    options.elements.every(isReadableOption)
    ? options.elements
    : undefined;
};

const isConstAssertion = (
  node: ts.Node
): node is ts.AsExpression | ts.TypeAssertion =>
  (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
  node.type.getText() === 'const';

const isReadOnly = (node: ts.Node): boolean =>
  !!node.parent && (isConstAssertion(node.parent) || isReadOnly(node.parent));

// The `type` literal that takes a new text. A cast other than `as const`
// hides it.
const typeLiteral = (
  field: ts.ObjectLiteralExpression
): ts.StringLiteralLike | undefined => {
  const property = findProperty(field, 'type');
  const value = property && valueOf(property);
  if (!value) return undefined;
  const written = unparenthesized(value);
  const inner = isConstAssertion(written)
    ? unparenthesized(written.expression)
    : written;
  return ts.isStringLiteralLike(inner) ? inner : undefined;
};

interface Whole {
  title: string;
  action: string;
}

const TWICE: Whole = { title: 'a name twice', action: REASONS.twice };
const PLAIN_VALUES: Whole = { title: 'field', action: REASONS.plainValues };

const uiProblem = (field: ts.ObjectLiteralExpression): Whole | undefined => {
  if (!findProperty(field, 'ui')) return undefined;
  const ui = literalValue(field, 'ui');
  if (!isObject(ui)) return { title: 'ui', action: REASONS.plainObject };
  if (hasSpreadOrComputed(ui)) return { title: 'ui', action: REASONS.spread };
  return hasNameTwice(ui) ? TWICE : undefined;
};

const listProblem = (
  field: ts.ObjectLiteralExpression,
  type: string
): Whole | undefined => {
  if (!isList(field)) {
    return type === 'object' && findProperty(field, 'templates')
      ? { title: 'templates', action: REASONS.objectTemplates }
      : undefined;
  }
  if (!isEverydayList(field, type)) {
    return { title: 'list', action: REASONS.list };
  }
  return typeLiteral(field) ? undefined : PLAIN_VALUES;
};

/** Why the field must stay as written, with everything inside it. */
export const leftWhole = (
  field: ts.ObjectLiteralExpression
): Whole | undefined => {
  if (hasSpreadOrComputed(field)) {
    return { title: 'spread or computed key', action: REASONS.spreadField };
  }
  if (hasNameTwice(field)) return TWICE;
  const type = stringOf(field, 'type');
  if (type === undefined) return PLAIN_VALUES;
  if (type === 'password' || type === 'displayOnly') {
    return { title: type, action: REASONS.missingType };
  }
  const written = findProperty(field, 'list');
  const list = literalValue(field, 'list');
  if (written && !(list && isBooleanLiteral(list))) return PLAIN_VALUES;
  const listed = listProblem(field, type);
  if (listed) return listed;
  const options = type === 'string' && !!findProperty(field, 'options');
  if (options && hasEmptyOption(field)) {
    return { title: 'empty option value', action: REASONS.emptyOption };
  }
  if (options && !readOptions(field)) {
    return { title: 'options', action: REASONS.options };
  }
  if (options && !typeLiteral(field)) return PLAIN_VALUES;
  const problem = uiProblem(field);
  if (problem) return problem;
  const required =
    literalValue(field, 'required')?.kind === ts.SyntaxKind.TrueKeyword &&
    !findProperty(field, 'validators');
  const objects = type === 'object' && isList(field);
  return (required || options || objects) && isReadOnly(field)
    ? { title: 'read-only', action: REASONS.readOnly }
    : undefined;
};

// An array refuses these in the field of its `of`.
type NotInOf = 'hidden' | 'description' | 'fields' | 'templates' | 'of';
type NamesInOf<Schema> = Record<Exclude<keyof Schema, NotInOf> | 'type', true>;

const BASE: NamesInOf<BaseFieldSchema> = {
  type: true,
  name: true,
  label: true,
  defaultValue: true,
  disabled: true,
  disabledNote: true,
  readOnly: true,
  validators: true,
};

// The names that v4 takes in an `of`, for each single-value type.
const OF_NAMES = new Map(
  Object.entries({
    string: { ...BASE, multiline: true, mono: true, placeholder: true },
    number: { ...BASE, step: true },
    boolean: BASE,
    datetime: { ...BASE, placeholder: true },
    image: { ...BASE, cover: true },
    reference: { ...BASE, collections: true },
    'rich-text': { ...BASE, isBody: true, overrides: true, codec: true },
    select: { ...BASE, options: true },
  } satisfies {
    string: NamesInOf<StringFieldSchema>;
    number: NamesInOf<NumberFieldSchema>;
    boolean: NamesInOf<BooleanFieldSchema>;
    datetime: NamesInOf<DatetimeFieldSchema>;
    image: NamesInOf<ImageFieldSchema>;
    reference: NamesInOf<ReferenceFieldSchema>;
    'rich-text': NamesInOf<RichTextFieldSchema>;
    select: NamesInOf<SelectFieldSchema>;
  })
);

// v4 code already: the type is not of v3, and not of v4's own objects or lists.
const isCustomType = (type: string): boolean =>
  !V3_FIELD_TYPES.has(type) && !OF_NAMES.has(type) && type !== 'array';

// An object that an `of` names needs no work only when v4 takes all of it there.
const needsWorkInOf = (field: ts.ObjectLiteralExpression): boolean => {
  const type = stringOf(field, 'type');
  if (type !== undefined && isCustomType(type)) return false;
  const names = type === undefined ? undefined : OF_NAMES.get(type);
  const label = literalValue(field, 'label');
  return (
    !names ||
    !!leftWhole(field) ||
    !!(label && isBooleanLiteral(label)) ||
    field.properties.some(
      (property) => !Object.hasOwn(names, propertyName(property)!)
    )
  );
};

const recordObject = (pass: Pass, field: ts.Node) => {
  for (let node = field.parent; node; node = node.parent) {
    const name =
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const
        ? node.name.text
        : undefined;
    if (name === undefined && !ts.isExportAssignment(node)) continue;
    const kind = name === undefined ? 'default export' : 'const';
    pass.objects.push(
      itemAt(pass, node, {
        kind,
        name,
        title: OBJECT_HEADINGS[kind],
        action: '',
      })
    );
    return;
  }
};

// The `of` of a list of single values. v3 has no other name for it. v3 also
// requires each item of a required list.
const ofText = (pass: Pass, field: ts.ObjectLiteralExpression): string => {
  const written = valueOf(findProperty(field, 'type')!)!;
  const asConst = isConstAssertion(unparenthesized(written)) ? ' as const' : '';
  const type = `${typeLiteral(field)!.getText()}${asConst}`;
  const required =
    literalValue(field, 'required')?.kind === ts.SyntaxKind.TrueKeyword
      ? `, validators: [${addImport(pass, field.getSourceFile(), 'required')}()]`
      : '';
  return `{ type: ${type}, name: ${literalValue(field, 'name')!.getText()}${required} }`;
};

const listEdit = (
  pass: Pass,
  field: ts.ObjectLiteralExpression,
  property: ts.ObjectLiteralElementLike
): Edit[] => {
  const source = field.getSourceFile();
  return isList(field) && stringOf(field, 'type') !== 'object'
    ? renameSetting(
        source,
        property as ts.PropertyAssignment,
        'of',
        ofText(pass, field)
      )
    : [removeSetting(source, property)];
};

const convertSettings = (
  pass: Pass,
  field: ts.ObjectLiteralExpression,
  kind: string
): Edit[] => {
  const source = field.getSourceFile();
  const name = stringOf(field, 'name');
  const type = stringOf(field, 'type')!;
  const edits: Edit[] = [];
  for (const property of field.properties) {
    const key = propertyName(property)!;
    const value = literalValue(field, key);
    const list = (action: string) =>
      reportSetting(pass, property, 'field', name, key, action);

    if (key === 'list') {
      edits.push(...listEdit(pass, field, property));
    } else if (key === 'required') {
      if (value?.kind === ts.SyntaxKind.FalseKeyword) {
        edits.push(removeSetting(source, property));
      } else if (value?.kind !== ts.SyntaxKind.TrueKeyword) {
        list(REASONS.required);
      } else if (findProperty(field, 'validators')) {
        list(REASONS.requiredBeside);
      } else {
        const required = addImport(pass, source, 'required');
        edits.push(
          ...renameSetting(
            source,
            property as ts.PropertyAssignment,
            'validators',
            `[${required}()]`
          )
        );
      }
    } else if (key === 'label') {
      if (value && isBooleanLiteral(value)) list(REASONS.label);
    } else if (key === 'isBody' && type !== 'rich-text') {
      list(REASONS.isBody);
    } else if (
      !['type', 'name', 'description', 'ui'].includes(key) &&
      V3_OPTIONS.field.has(key) &&
      !ONLY_FOR[key]?.includes(kind)
    ) {
      list(FIELD_ACTIONS.get(key) ?? NO_SUCH_SETTING);
    }
  }
  return edits;
};

const typeEdit = (field: ts.ObjectLiteralExpression, to: string): Edit => {
  const source = field.getSourceFile();
  const type = typeLiteral(field)!;
  const quote = type.getText(source)[0];
  return {
    start: type.getStart(source),
    end: type.end,
    text: `${quote}${to}${quote}`,
  };
};

const selectEdits = (
  field: ts.ObjectLiteralExpression,
  options: ts.NodeArray<ts.Expression>
): Edit[] => {
  const source = field.getSourceFile();
  const edits = [typeEdit(field, 'select')];
  for (const option of options) {
    if (!ts.isStringLiteralLike(unparenthesized(option))) continue;
    const start = option.getStart(source);
    edits.push(
      { start, end: start, text: '{ value: ' },
      { start: option.end, end: option.end, text: ' }' }
    );
  }
  return edits;
};

// The edits of one field. It also adds the imports and items of `pass`.
const fieldEdits = (pass: Pass, field: ts.ObjectLiteralExpression): Edit[] => {
  const name = stringOf(field, 'name');
  const type = stringOf(field, 'type')!;
  const list = isList(field);
  const options = type === 'string' && !list ? readOptions(field) : undefined;
  const kind = list || type === 'array' ? 'array' : options ? 'select' : type;
  if (options) {
    report(pass, field, {
      kind: 'field',
      name,
      title: 'now a `select`',
      action: REASONS.newSelect,
    });
  }
  const newlyRequired =
    ['rich-text', 'object', 'array'].includes(kind) &&
    literalValue(field, 'required')?.kind === ts.SyntaxKind.TrueKeyword &&
    !findProperty(field, 'validators');
  if (newlyRequired) {
    report(pass, field, {
      kind: 'field',
      name,
      title: 'now `required()`',
      action: REASONS.newRequired,
    });
  }
  return [
    ...convertSettings(pass, field, kind),
    ...convertUi(pass, field, {
      name,
      component: DEFAULT_COMPONENTS[kind],
      takesMultiline: kind === 'string',
      isArray: kind === 'array',
    }),
    ...(options ? selectEdits(field, options) : []),
    ...(list ? [typeEdit(field, 'array')] : []),
  ];
};

// A copy holds the imports and the items until the command accepts the edits.
const draftOf = (pass: Pass): Pass => ({
  ...pass,
  items: [],
  additions: new Map(
    [...pass.additions].map(([source, names]) => [source, new Map(names)])
  ),
});

/**
 * Changes the settings of one field that differ in v4, and lists each v3
 * setting that stays. Adds a field that it leaves whole, with an item, to
 * `listed`.
 */
const convertField = (
  pass: Pass,
  field: ts.ObjectLiteralExpression,
  { known, types }: FieldUse,
  listed: Set<ts.Node>
) => {
  if (stringOf(field, 'type') === 'image') pass.images = true;
  const name = stringOf(field, 'name');
  const stays = (why: Whole) => {
    report(pass, field, { kind: 'field', name, ...why });
    listed.add(field);
  };
  if (pass.inOf.has(field)) {
    const needsWork =
      needsWorkInOf(field) ||
      types.some((written) => namesTinaField(pass, written));
    if (needsWork) stays({ title: 'in an `of`', action: REASONS.inOf });
    return;
  }
  const whole = leftWhole(field);
  if (whole) return stays(whole);
  const draft = draftOf(pass);
  const edits = fieldEdits(draft, field);
  if (edits.length && !known) {
    return stays({ title: 'unknown type', action: REASONS.unknownType });
  }
  pass.items.push(...draft.items);
  pass.additions = draft.additions;
  if (edits.length) {
    addEdits(pass, field.getSourceFile(), ...edits);
    recordObject(pass, field);
  }
};

const convertTypes = (pass: Pass, listed: Set<ts.Node>) => {
  const decided = new Map<TypeUse, boolean>();
  const stays = (use: TypeUse): boolean => {
    const known = decided.get(use);
    if (known !== undefined) return known;
    const result =
      !use.known ||
      use.blocked ||
      [...use.fields].some((field) => listed.has(field)) ||
      [...use.inner].some(stays);
    decided.set(use, result);
    return result;
  };
  for (const [type, use] of pass.types) {
    if (!stays(use)) rewriteType(pass, [type], 'TinaField');
    else if (!(use.self && listed.has(use.self))) {
      const { parent } = type;
      report(pass, type, {
        kind: 'type',
        name: ts.isVariableDeclaration(parent)
          ? parent.name.getText()
          : undefined,
        title: 'still `TinaField`',
        action: REASONS.stillTinaField,
      });
    }
  }
};

/** Converts each field once, after the walk finds all its places. */
export const convertFields = (pass: Pass) => {
  const listed = new Set<ts.Node>();
  for (const [field, use] of pass.fields) {
    convertField(pass, field, use, listed);
  }
  convertTypes(pass, listed);
};
