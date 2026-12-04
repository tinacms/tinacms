import {
  ANCHOR_KEY,
  type AnchorData,
  anchorKeyOf,
  anchorKindOf,
  carriedDataOf,
  EMBED_BLOCK_TYPE,
  EMBED_INLINE_TYPE,
  INVALID_MARKDOWN_TYPE,
  type RichTextNode,
  type RichTextValue,
  unknownEmbedSourceOf,
  withCarriedData,
  withoutCarriedData,
} from '@tinacms/rich-text';
import { fromMarkdown } from 'mdast-util-from-markdown';
import {
  type MdxJsxAttributeValueExpression,
  type MdxJsxFlowElement,
  type MdxJsxTextElement,
  mdxFromMarkdown,
} from 'mdast-util-mdx';
import { mdxjs } from 'micromark-extension-mdxjs';
import type { FieldTransformContext } from '../../../core/field/contract';
import type { FieldRegistry } from '../../../core/field/registry';
import {
  fieldsOf,
  fieldsetOf,
  nestedValuesOf,
  scalarItemOf,
} from '../../../core/schema/children';
import type { FieldSchema, TemplateSchema } from '../../../core/schema/types';
import { isRecord } from '../../../utils/is-record';
import { ARRAY_FIELD_TYPE } from '../array/array-field.schema';
import { IMAGE_FIELD_TYPE } from '../image/image-field.schema';
import { STRING_FIELD_TYPE } from '../string/string-field.schema';
import { RICH_TEXT_FIELD_TYPE } from './rich-text-field.type';

// ADR-009 §5: every embed and picture in a rich-text value is an anchor. The
// tree holds its key; the data lives beside `children` under that key.

const isRichTextRoot = (value: unknown): value is RichTextValue =>
  isRecord(value) && value.type === 'root' && Array.isArray(value.children);

const PICTURE_LABEL = 'Picture';

const PICTURE_TEXT_FIELDS: FieldSchema[] = [
  { type: STRING_FIELD_TYPE, name: 'caption', label: 'Caption' },
  { type: STRING_FIELD_TYPE, name: 'alt', label: 'Alt' },
];

export const PICTURE_FIELDS: FieldSchema[] = [
  { type: IMAGE_FIELD_TYPE, name: 'url', label: 'Image' },
  ...PICTURE_TEXT_FIELDS,
];

// A config with no Media plugin has no image field, so the file is plain text.
const PLAIN_PICTURE_FIELDS: FieldSchema[] = [
  { type: STRING_FIELD_TYPE, name: 'url', label: 'Image' },
  ...PICTURE_TEXT_FIELDS,
];

export const isPictureFields = (fields: readonly FieldSchema[]): boolean =>
  fields === PICTURE_FIELDS || fields === PLAIN_PICTURE_FIELDS;

const templatesOf = (node: FieldSchema): TemplateSchema[] =>
  node.templates ?? [];

export const templateNamed = (
  node: FieldSchema,
  name: string
): TemplateSchema | undefined =>
  templatesOf(node).find((template) => template.name === name);

const isBlocksList = (field: FieldSchema) =>
  field.type === ARRAY_FIELD_TYPE && field.templates !== undefined;

const isRichTextList = (field: FieldSchema) =>
  field.type === ARRAY_FIELD_TYPE &&
  scalarItemOf(field)?.type === RICH_TEXT_FIELD_TYPE;

// The MDX codec writes neither: a list of rich text, or a list of blocks.
const unwritableListNoun = (field: FieldSchema): string | undefined => {
  if (isRichTextList(field)) return 'a list of rich text';
  if (isBlocksList(field)) return 'a list of blocks';
  return undefined;
};

// The writer puts an inline embed on one line, and the codec reads rich text
// written on one line as empty.
const INLINE_RICH_TEXT_NOTE = "Rich text can't be edited in an inline embed";

// Why a field the codec can't write in this embed is disabled, if it is.
const unwritableNoteOf = (
  field: FieldSchema,
  inline: boolean
): string | undefined => {
  if (inline && field.type === RICH_TEXT_FIELD_TYPE) {
    return INLINE_RICH_TEXT_NOTE;
  }
  const noun = unwritableListNoun(field);
  return noun && `Can't be edited in an embed: ${noun} can't be saved here`;
};

/** Drops the key of every field the codec cannot write, at any depth, from data seeded by defaults. */
export const withoutUnwritableLists = (
  fields: readonly FieldSchema[],
  data: AnchorData,
  inline = false
): AnchorData => {
  const next: AnchorData = { ...data };
  for (const field of fields) {
    if (!(field.name in next)) continue;
    if (unwritableNoteOf(field, inline)) {
      delete next[field.name];
      continue;
    }
    next[field.name] = mapNestedFields(field, next[field.name], inline);
  }
  return next;
};

const mapNestedFields = (
  field: FieldSchema,
  value: unknown,
  inline: boolean
): unknown => {
  const nested = fieldsOf(field);
  if (!nested) return value;
  if (Array.isArray(value)) {
    return value.map((item) =>
      isRecord(item) ? withoutUnwritableLists(nested, item, inline) : item
    );
  }
  return isRecord(value)
    ? withoutUnwritableLists(nested, value, inline)
    : value;
};

// An embed's level shows each field the codec can't write disabled with a
// note, at any depth of its objects and object lists.
const withDisabledLists = (
  fields: readonly FieldSchema[],
  inline: boolean
): FieldSchema[] =>
  fields.map((field) => {
    const note = unwritableNoteOf(field, inline);
    if (note) {
      return {
        ...field,
        validators: undefined,
        defaultValue: undefined,
        defaultItem: undefined,
        disabled: true,
        disabledNote: note,
      } as FieldSchema;
    }
    const nested = fieldsOf(field);
    if (!nested) return field;
    const defaults: Record<string, unknown> = {};
    if ('defaultItem' in field && field.defaultItem !== undefined) {
      defaults.defaultItem = mapNestedFields(field, field.defaultItem, inline);
    }
    if ('defaultValue' in field && field.defaultValue !== undefined) {
      defaults.defaultValue = mapNestedFields(
        field,
        field.defaultValue,
        inline
      );
    }
    return {
      ...field,
      ...defaults,
      fields: withDisabledLists(nested, inline),
    } as FieldSchema;
  });

const fieldsOfAnchor = (
  node: FieldSchema,
  anchor: RichTextNode,
  registry?: Pick<FieldRegistry, 'get'>
): { label: string; fields: FieldSchema[] } | undefined => {
  const kind = anchorKindOf(anchor);
  if (!kind) return undefined;
  if (kind.kind === 'picture') {
    const hasImageField =
      registry === undefined || registry.get(IMAGE_FIELD_TYPE) !== undefined;
    return {
      label: PICTURE_LABEL,
      fields: hasImageField ? PICTURE_FIELDS : PLAIN_PICTURE_FIELDS,
    };
  }
  if (unknownEmbedSourceOf(anchor) !== undefined) return undefined;
  const template = templateNamed(node, kind.template);
  if (!template) return undefined;
  const names = shortcodeNamesIn(node);
  return {
    label: template.label ?? template.name,
    fields: withDisabledLists(
      template.fields.map((field) => withoutShortcodes(field, names)),
      anchor.type === EMBED_INLINE_TYPE
    ),
  };
};

const RAW_TYPES: Record<string, string> = {
  [EMBED_BLOCK_TYPE]: 'html',
  [EMBED_INLINE_TYPE]: 'html_inline',
};

// An unknown embed writes its source as the raw HTML it was read as, in every
// format, before any codec runs.
const asRawSource = (anchor: RichTextNode): RichTextNode | undefined => {
  const source = unknownEmbedSourceOf(anchor);
  const type = RAW_TYPES[anchor.type];
  if (source === undefined || type === undefined) return undefined;
  return { type, value: source, children: [{ type: 'text', text: '' }] };
};

const mapChildren = (
  nodes: unknown,
  visit: (node: RichTextNode) => RichTextNode
): RichTextNode[] =>
  (Array.isArray(nodes) ? (nodes as RichTextNode[]) : []).map((node) => {
    const visited = visit(node);
    if (!Array.isArray(visited.children) || anchorKindOf(visited)) {
      return visited;
    }
    return {
      ...visited,
      children: mapChildren(visited.children, visit),
    };
  });

export const anchorsIn = (value: RichTextValue): RichTextNode[] => {
  const found: RichTextNode[] = [];
  const walk = (nodes: readonly unknown[]) => {
    for (const node of nodes) {
      if (!isRecord(node)) continue;
      if (anchorKindOf(node)) {
        found.push(node as RichTextNode);
        continue;
      }
      if (Array.isArray(node.children)) walk(node.children);
    }
  };
  if (isRichTextRoot(value)) walk(value.children);
  return found;
};

export const liveAnchorKeys = (value: RichTextValue): string[] =>
  anchorsIn(value).flatMap((anchor) => {
    const key = anchorKeyOf(anchor);
    return key === undefined ? [] : [key];
  });

export const entryKeysOf = (value: RichTextValue): string[] =>
  Object.keys(value).filter((key) => key !== 'type' && key !== 'children');

// Rich text anywhere inside a template's fields: directly, or in an object or a list.
export const mapNestedRichText = (
  fields: readonly FieldSchema[],
  data: AnchorData,
  map: (value: RichTextValue, node: FieldSchema) => RichTextValue
): AnchorData => {
  let changed = false;
  const next: AnchorData = { ...data };
  for (const field of fields) {
    const value = data[field.name];
    if (value === undefined) continue;
    const mapped = mapFieldValue(field, value, map);
    if (mapped !== value) {
      next[field.name] = mapped;
      changed = true;
    }
  }
  return changed ? next : data;
};

const mapFieldValue = (
  field: FieldSchema,
  value: unknown,
  map: (value: RichTextValue, node: FieldSchema) => RichTextValue
): unknown => {
  if (field.type === RICH_TEXT_FIELD_TYPE) {
    return isRichTextRoot(value) ? map(value, field) : value;
  }
  const nested = nestedValuesOf(field, value);
  if (nested.length === 0) return value;
  if (Array.isArray(value)) {
    return value.map((item) => {
      const fields = fieldsetOf(field, item);
      return fields && isRecord(item)
        ? mapNestedRichText(fields, item, map)
        : item;
    });
  }
  const fields = fieldsetOf(field, value);
  return fields && isRecord(value)
    ? mapNestedRichText(fields, value, map)
    : value;
};

export type UnwritableList = { embed: string; field: string };

const isFilledList = (field: FieldSchema, value: unknown): boolean =>
  isBlocksList(field)
    ? Array.isArray(value) && value.length > 0
    : value != null;

const unwritableListInFields = (
  fields: readonly FieldSchema[],
  data: AnchorData,
  embed: string
): UnwritableList | undefined => {
  for (const field of fields) {
    const value = data[field.name];
    if (value === undefined) continue;
    if (unwritableListNoun(field)) {
      if (isFilledList(field, value)) {
        return { embed, field: field.label ?? field.name };
      }
      continue;
    }
    if (field.type === RICH_TEXT_FIELD_TYPE) {
      const inner = isRichTextRoot(value)
        ? unwritableListIn(value, field)
        : undefined;
      if (inner) return inner;
      continue;
    }
    for (const nested of nestedValuesOf(field, value)) {
      if (!('fields' in nested) || !isRecord(nested.value)) continue;
      const inner = unwritableListInFields(nested.fields, nested.value, embed);
      if (inner) return inner;
    }
  }
  return undefined;
};

/**
 * The first embed prop, at any depth, that holds a value the codec cannot
 * write: any value for a list of rich text, a non-empty list of blocks. An
 * empty blocks list, or an absent one, writes as nothing and still saves.
 */
export const unwritableListIn = (
  value: RichTextValue,
  node: FieldSchema
): UnwritableList | undefined => {
  for (const anchor of anchorsIn(value)) {
    const template = fieldsOfAnchor(node, anchor);
    if (!template || !isRecord(anchor.props)) continue;
    const found = unwritableListInFields(
      template.fields,
      anchor.props,
      template.label
    );
    if (found) return found;
  }
  return undefined;
};

export const holdsUnwritableList = (
  value: RichTextValue,
  node: FieldSchema
): boolean => unwritableListIn(value, node) !== undefined;

/**
 * Reads a source with the plain shape, so an embed with an empty or absent
 * blocks list opens as a card. A source that already holds a filled blocks
 * list, or any attribute for a list of rich text, reads again with the write
 * shape, which the codec cannot read: the body stays raw source and Save writes
 * it back unchanged, as before embeds opened. A read that lost part of an
 * embed's rich text stays raw source the same way.
 */
export const readKeepingBlocks = (
  source: string,
  read: (options: { forWrite: boolean }) => RichTextValue,
  node: FieldSchema,
  syntax: 'mdx' | 'markdown'
): RichTextValue => {
  const value = readEitherShape(source, read, node);
  if (
    !isRichTextRoot(value) ||
    value.children[0]?.type === INVALID_MARKDOWN_TYPE
  ) {
    return value;
  }
  const lost = lostRichTextIn(
    value,
    node,
    syntax === 'mdx' ? source : undefined
  );
  return lost ? rawBody(source, lost) : value;
};

const readEitherShape = (
  source: string,
  read: (options: { forWrite: boolean }) => RichTextValue,
  node: FieldSchema
): RichTextValue => {
  const value = read({ forWrite: false });
  if (!holdsUnwritableList(value, node)) return value;
  const written = read({ forWrite: true });
  if (!isRichTextRoot(written)) return written;
  const failed = unreadableIn(written.children);
  if (!failed || written.children[0]?.type === INVALID_MARKDOWN_TYPE) {
    return written;
  }
  return {
    ...written,
    children: [
      { ...failed, value: source, children: [{ type: 'text', text: '' }] },
    ],
  };
};

const rawBody = (source: string, message: string): RichTextValue => ({
  type: 'root',
  children: [
    {
      type: INVALID_MARKDOWN_TYPE,
      value: source,
      message,
      children: [{ type: 'text', text: '' }],
    },
  ],
});

type LostRichText = { embed: string; field: string };
type RichTextProp = LostRichText & { value: unknown };
type LostContent =
  | (LostRichText & { inline: boolean })
  | { embed: string; children: true }
  | { shortcode: string; within: string };

const lostRichTextMessage = ({
  embed,
  field,
  inline,
}: LostRichText & { inline?: boolean }) =>
  `The "${field}" value of <${embed}> can't be read. ${inline ? `${INLINE_RICH_TEXT_NOTE}.` : 'To edit it here, write it as a fragment with <> and </> on their own lines.'}`;

const lostContentMessage = (lost: LostContent) => {
  if ('shortcode' in lost) {
    return `The "${lost.shortcode}" shortcode inside <${lost.within}> can't be edited here.`;
  }
  return 'children' in lost
    ? `<${lost.embed}> holds content between its tags, which can't be edited here.`
    : lostRichTextMessage(lost);
};

// The rich-text props of each embed, at any depth, with the field they fill.
const richTextPropsIn = (
  nodes: readonly unknown[],
  node: FieldSchema,
  found: RichTextProp[] = []
): RichTextProp[] => {
  for (const child of nodes) {
    if (!isRecord(child)) continue;
    const kind = anchorKindOf(child as RichTextNode);
    const template =
      kind?.kind === 'embed' ? templateNamed(node, kind.template) : undefined;
    const props = child.props;
    if (template && isRecord(props)) {
      for (const field of template.fields) {
        if (field.type !== RICH_TEXT_FIELD_TYPE || !(field.name in props)) {
          continue;
        }
        const value = props[field.name];
        found.push({ embed: template.name, field: field.name, value });
        if (isRichTextRoot(value))
          richTextPropsIn(value.children, field, found);
      }
    }
    if (Array.isArray(child.children)) {
      richTextPropsIn(child.children, node, found);
    }
  }
  return found;
};

const holdsEmbed = (
  nodes: readonly unknown[],
  node: FieldSchema,
  matches: (template: TemplateSchema) => boolean
): boolean =>
  nodes.some((child) => {
    if (!isRecord(child)) return false;
    const kind = anchorKindOf(child as RichTextNode);
    const template =
      kind?.kind === 'embed' ? templateNamed(node, kind.template) : undefined;
    return (
      (template !== undefined && matches(template)) ||
      (Array.isArray(child.children) &&
        holdsEmbed(child.children, node, matches))
    );
  });

const hasRichText = (template: TemplateSchema) =>
  template.fields.some((field) => field.type === RICH_TEXT_FIELD_TYPE);

const isEmptied = (value: unknown) =>
  isRecord(value) && Object.keys(value).length === 0;

// What the codec reads of an embed: its rich-text props by name, and the
// rich-text `children` field, if any, that takes the content between its tags.
type EmbedShape = {
  richText: Map<string, FieldSchema>;
  children?: FieldSchema;
};

const shapeOf = (template: TemplateSchema): EmbedShape => {
  const richText = template.fields.filter(
    (field) => field.type === RICH_TEXT_FIELD_TYPE
  );
  return {
    richText: new Map(richText.map((field) => [field.name, field])),
    children: richText.find((field) => field.name === 'children'),
  };
};

// Each template's shape, at any depth, by template name, for an element its
// own field does not declare. A name used twice keeps its children only when
// every template with it does.
const embedShapesOf = (
  node: FieldSchema,
  shapes = new Map<string, EmbedShape>(),
  seen = new Set<TemplateSchema>()
): Map<string, EmbedShape> => {
  for (const template of templatesOf(node)) {
    if (seen.has(template)) continue;
    seen.add(template);
    const own = shapeOf(template);
    const shape = shapes.get(template.name);
    shapes.set(
      template.name,
      shape
        ? {
            richText: new Map([...own.richText, ...shape.richText]),
            children: shape.children && own.children,
          }
        : own
    );
    for (const field of template.fields) {
      if (field.type === RICH_TEXT_FIELD_TYPE) {
        embedShapesOf(field, shapes, seen);
      }
    }
  }
  return shapes;
};

type EmbedScope = {
  field: FieldSchema;
  shapes: Map<string, EmbedShape>;
  shortcodeNames: ReadonlySet<string>;
  shortcodeAt?: ReadonlyMap<number, TemplateSchema>;
  // The embed whose rich-text prop this scope reads.
  within?: string;
};

// The shape the codec reads an element with: the shortcode written at its
// offset, its field's own template of that name, or else any template of that
// name.
const shapeIn = (
  scope: EmbedScope,
  element: MdxElement
): EmbedShape | undefined => {
  const offset = element.position?.start.offset;
  const shortcode =
    offset === undefined ? undefined : scope.shortcodeAt?.get(offset);
  if (shortcode) return shapeOf(shortcode);
  const name = element.name ?? '';
  const template = templateNamed(scope.field, name);
  return template ? shapeOf(template) : scope.shapes.get(name);
};

type MdxTree = ReturnType<typeof fromMarkdown>;
type MdxElement = MdxJsxFlowElement | MdxJsxTextElement;

const MDX_TREES_KEPT = 20;
const mdxTrees = new Map<string, MdxTree | Error>();

// Parses a body once, and keeps the last few, so a reopen reads no source twice.
const mdxTreeOf = (source: string): MdxTree | Error => {
  const kept = mdxTrees.get(source);
  if (kept) return kept;
  let tree: MdxTree | Error;
  try {
    tree = fromMarkdown(source, {
      extensions: [mdxjs()],
      mdastExtensions: [mdxFromMarkdown()],
    });
  } catch (cause) {
    if (cause instanceof Error) tree = cause;
    else tree = new Error(String(cause));
  }
  if (mdxTrees.size >= MDX_TREES_KEPT) {
    const oldest = mdxTrees.keys().next().value;
    if (oldest !== undefined) mdxTrees.delete(oldest);
  }
  mdxTrees.set(source, tree);
  return tree;
};

type MdxNode = MdxTree | MdxTree['children'][number];

type MdxEmbed = {
  element: MdxElement;
  shape: EmbedShape;
  inline: boolean;
  holder?: MdxElement;
};

// Each known embed with its shape, the embed it sits in, and whether the codec
// reads it as inline: a text element, or any element in a list item, which
// the writer puts on one line. Content between an embed's tags is read with
// its `children` field.
function* mdxEmbedsIn(
  node: MdxNode,
  scope: EmbedScope,
  inList = false,
  holder?: MdxElement
): Generator<MdxEmbed> {
  let inner = scope;
  let innerHolder = holder;
  if (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') {
    const shape = shapeIn(scope, node);
    if (shape) {
      const inline = inList || node.type === 'mdxJsxTextElement';
      yield { element: node, shape, inline, holder };
      innerHolder = node;
      if (shape.children) inner = { ...scope, field: shape.children };
    }
  }
  if ('children' in node) {
    const nested = inList || node.type === 'listItem';
    for (const child of node.children) {
      yield* mdxEmbedsIn(child, inner, nested, innerHolder);
    }
  }
}

const holdsContent = (element: MdxElement) =>
  element.children.some(
    (child) => child.type !== 'text' || child.value.trim() !== ''
  );

// Where the fragment a `{…}` value holds starts and ends, when that is all it
// holds.
const fragmentOf = (
  estree: NonNullable<MdxJsxAttributeValueExpression['data']>['estree']
) => {
  const [statement] = estree?.body ?? [];
  if (estree?.body.length !== 1 || estree.comments?.length) return undefined;
  if (statement?.type !== 'ExpressionStatement') return undefined;
  const expression: { type: string; start?: number; end?: number } =
    statement.expression;
  if (
    expression.type !== 'JSXFragment' ||
    expression.start === undefined ||
    expression.end === undefined
  ) {
    return undefined;
  }
  return { start: expression.start, end: expression.end };
};

// The writer's shape: `<>` ends its line and `</>` starts its own. Returns the
// lines between them, which the codec reads as a body of their own.
const writerFragmentBody = (value: string): string | undefined => {
  const text = value.trim();
  const opens = text.indexOf('\n');
  const closes = text.lastIndexOf('\n');
  if (
    !text.startsWith('<>') ||
    opens === -1 ||
    text.slice(2, opens).trim() ||
    text.slice(closes + 1).trim() !== '</>'
  ) {
    return undefined;
  }
  return text.slice(opens + 1, closes);
};

type Shortcode = {
  start: string;
  end: string;
  name: string;
  template: TemplateSchema;
};

const shortcodeOf = (template: TemplateSchema): Shortcode | undefined => {
  const match = 'match' in template ? template.match : undefined;
  if (
    !isRecord(match) ||
    typeof match.start !== 'string' ||
    typeof match.end !== 'string'
  ) {
    return undefined;
  }
  const name = typeof match.name === 'string' ? match.name : template.name;
  return { start: match.start, end: match.end, name, template };
};

// The `match` delimiters of a field's own templates, which the codec turns
// into elements of that template before it parses the body.
const shortcodesOf = (node: FieldSchema): Shortcode[] =>
  templatesOf(node).flatMap((template) => shortcodeOf(template) ?? []);

const templatesIn = (
  node: FieldSchema,
  seen = new Set<TemplateSchema>()
): Set<TemplateSchema> => {
  for (const template of templatesOf(node)) {
    if (seen.has(template)) continue;
    seen.add(template);
    for (const field of template.fields) {
      if (field.type === RICH_TEXT_FIELD_TYPE) templatesIn(field, seen);
    }
  }
  return seen;
};

const shortcodesIn = (node: FieldSchema): Shortcode[] =>
  [...templatesIn(node)].flatMap((template) => shortcodeOf(template) ?? []);

// The codec reads and writes shortcodes only in the top-level body, by these
// names, so below it a shortcode or an element of the same name is lost.
const shortcodeNamesIn = (node: FieldSchema): Set<string> =>
  new Set(
    shortcodesIn(node).flatMap(({ name, template }) => [name, template.name])
  );

// A rich-text field below the top-level body, at any depth, offers no
// template the codec loses there.
const withoutShortcodes = (
  field: FieldSchema,
  names: ReadonlySet<string>
): FieldSchema => {
  const nested = fieldsOf(field);
  if (nested) {
    return {
      ...field,
      fields: nested.map((inner) => withoutShortcodes(inner, names)),
    } as FieldSchema;
  }
  if (field.type !== RICH_TEXT_FIELD_TYPE || !field.templates) return field;
  return {
    ...field,
    templates: field.templates
      .filter((template) => !shortcodeOf(template) && !names.has(template.name))
      .map((template) => ({
        ...template,
        fields: template.fields.map((inner) => withoutShortcodes(inner, names)),
      })),
  } as FieldSchema;
};

const SHORTCODE_ELEMENT = '_';

// The source with each one-line shortcode tag blanked, offsets kept, as the
// codec reads it: the tags of a template with a `children` field become a
// placeholder element around the content between them, found by its offset.
// Each one-line tag of a shortcode in a source, as the codec matches it.
function* shortcodeTagsIn(
  source: string,
  { start, end, name }: Shortcode
): Generator<{ at: number; stop: number; closing: boolean }> {
  let close = -1;
  let lineEnd = -1;
  for (
    let at = source.indexOf(start);
    at !== -1;
    at = source.indexOf(start, at + 1)
  ) {
    if (close < at + start.length)
      close = source.indexOf(end, at + start.length);
    if (close === -1) return;
    if (lineEnd < at) lineEnd = source.indexOf('\n', at);
    if (lineEnd !== -1 && close > lineEnd) continue;
    const inner = source.slice(at + start.length, close).trim();
    const closing = inner.startsWith('/');
    const tag = closing ? inner.slice(1).trimStart() : inner;
    if (!tag.startsWith(name) || /^[\w-]/.test(tag.slice(name.length)))
      continue;
    yield { at, stop: close + end.length, closing };
  }
}

const withShortcodeElements = (
  source: string,
  shortcodes: readonly Shortcode[]
): { text: string; shortcodeAt: Map<number, TemplateSchema> } => {
  let text = source;
  const shortcodeAt = new Map<number, TemplateSchema>();
  for (const shortcode of shortcodes) {
    const { template } = shortcode;
    const children = template.fields.some((field) => field.name === 'children');
    for (const { at, stop, closing } of shortcodeTagsIn(text, shortcode)) {
      const element = closing
        ? `</${SHORTCODE_ELEMENT}>`
        : `<${SHORTCODE_ELEMENT}>`;
      const written =
        children && element.length <= stop - at
          ? element
          : blank(text.slice(at, stop));
      if (written === element && !closing) shortcodeAt.set(at, template);
      text =
        text.slice(0, at) + written.padEnd(stop - at, ' ') + text.slice(stop);
    }
  }
  return { text, shortcodeAt };
};

const blank = (text: string) => text.replace(/[^\r\n]/g, ' ');

const NESTING_LIMIT = 8;

const elementNameIn = (
  scope: Pick<EmbedScope, 'shortcodeAt'>,
  element: MdxElement
) =>
  scope.shortcodeAt?.get(element.position?.start.offset ?? -1)?.name ??
  element.name ??
  '';

function* mdxElementsIn(node: MdxNode): Generator<MdxElement> {
  if (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') {
    yield node;
  }
  if ('children' in node) {
    for (const child of node.children) yield* mdxElementsIn(child);
  }
}

// The first shortcode tag of any depth's templates that sits between the tags
// or in the props of any element, where the codec doesn't read it back.
const nestedShortcodeIn = (
  source: string,
  node: FieldSchema
): LostContent | undefined => {
  const shortcodes = shortcodesIn(node);
  if (shortcodes.length === 0) return undefined;
  const { text, shortcodeAt } = withShortcodeElements(
    source,
    shortcodesOf(node)
  );
  const tree = mdxTreeOf(text);
  if (tree instanceof Error) return undefined;
  const elements = [...mdxElementsIn(tree)];
  for (const shortcode of shortcodes) {
    for (const { at, stop } of shortcodeTagsIn(source, shortcode)) {
      const holders = elements.filter((element) => {
        const from = element.position?.start.offset;
        const to = element.position?.end.offset;
        return from !== undefined && to !== undefined && from < at && stop < to;
      });
      const within = holders.at(-1);
      if (within) {
        return {
          shortcode: shortcode.name,
          within: elementNameIn({ shortcodeAt }, within),
        };
      }
    }
  }
  return undefined;
};

// The first part of a known embed that the codec can't read back: content
// between its tags with no rich-text `children` field to take it; or a
// rich-text prop that, in a block embed, has any shape but the writer's, in an
// inline embed is filled at all, is given twice, or nests fragments deeper
// than any real body. Any other element, attribute or text is left alone. An
// `Error` when the body doesn't parse.
const lostPropIn = (
  source: string,
  scope: EmbedScope,
  depth = 0
): LostContent | Error | undefined => {
  const { text, shortcodeAt } = withShortcodeElements(
    source,
    shortcodesOf(scope.field)
  );
  const tree = mdxTreeOf(text);
  if (tree instanceof Error) return tree;
  const read = { ...scope, shortcodeAt };
  for (const { element, shape, inline, holder } of mdxEmbedsIn(tree, read)) {
    const embed = elementNameIn(read, element);
    const within = holder ? elementNameIn(read, holder) : scope.within;
    if (within !== undefined && scope.shortcodeNames.has(embed)) {
      return { shortcode: embed, within };
    }
    if (!shape.children && holdsContent(element)) {
      return { embed, children: true };
    }
    const seen = new Set<string>();
    for (const attribute of element.attributes) {
      if (attribute.type !== 'mdxJsxAttribute') continue;
      const field = shape.richText.get(attribute.name);
      if (!field) continue;
      const lost = { embed, field: attribute.name, inline };
      if (seen.has(attribute.name)) return lost;
      seen.add(attribute.name);
      const { value } = attribute;
      if (typeof value !== 'object' || value === null) return lost;
      const fragment = fragmentOf(value.data?.estree);
      const text = value.value.trim();
      if (!fragment || !text.startsWith('<>') || !text.endsWith('</>')) {
        return lost;
      }
      const written = source.slice(fragment.start, fragment.end);
      if (!written.slice(2, -3).trim()) continue;
      if (inline) return lost;
      const body = writerFragmentBody(written);
      if (body === undefined || depth >= NESTING_LIMIT) return lost;
      const nested = lostPropIn(
        body,
        { ...scope, field, within: embed },
        depth + 1
      );
      if (nested) return nested;
    }
  }
  return undefined;
};

// The shared codec reads a rich-text prop only from a fragment whose `<>` and
// `</>` are on their own lines, and loses any other shape, and it drops the
// content between an embed's tags unless a rich-text `children` field takes
// it. A body stays raw source when an embed holds such content, when a prop is
// written another way, or when a prop read back is not a root or fails to
// read, so Save writes it back unchanged.
const lostRichTextIn = (
  value: RichTextValue,
  node: FieldSchema,
  mdxSource: string | undefined
): string | undefined => {
  const nested =
    mdxSource === undefined ? undefined : nestedShortcodeIn(mdxSource, node);
  if (nested) return lostContentMessage(nested);
  if (!holdsEmbed(value.children, node, () => true)) return undefined;
  const richText = holdsEmbed(value.children, node, hasRichText);
  const lost =
    mdxSource === undefined
      ? undefined
      : lostPropIn(mdxSource, {
          field: node,
          shapes: embedShapesOf(node),
          shortcodeNames: shortcodeNamesIn(node),
        });
  if (lost instanceof Error) return richText ? lost.message : undefined;
  if (lost) return lostContentMessage(lost);
  if (!richText) return undefined;
  const failed = richTextPropsIn(value.children, node).find(
    ({ value: prop }) =>
      isRichTextRoot(prop)
        ? unreadableIn(prop.children) !== undefined
        : !isEmptied(prop)
  );
  return failed ? lostRichTextMessage(failed) : undefined;
};

// A level the write shape cannot read fails inside the embed that holds it, at
// any depth. The whole body then stays raw, as it does for a top-level failure.
const unreadableIn = (nodes: readonly unknown[]): RichTextNode | undefined => {
  for (const node of nodes) {
    if (!isRecord(node)) continue;
    if (node.type === INVALID_MARKDOWN_TYPE) return node as RichTextNode;
    const found = unreadableIn([
      ...(Array.isArray(node.children) ? node.children : []),
      ...(isRecord(node.props) ? Object.values(node.props) : []).flatMap(
        (prop) => (isRichTextRoot(prop) ? prop.children : [])
      ),
    ]);
    if (found) return found;
  }
  return undefined;
};

const anchorFields = (node: FieldSchema, anchor: RichTextNode): FieldSchema[] =>
  fieldsOfAnchor(node, anchor)?.fields ?? [];

// A level's fields read and write like top-level ones: through their
// descriptor's `parse` and `serialize`, at every depth. Rich text inside a
// level holds a tree, not source, so it splits and folds instead.
const levelContext = (
  context: FieldTransformContext
): FieldTransformContext => {
  const registry = new Map(context.registry);
  const level = { ...context, registry };
  const richText = registry.get(RICH_TEXT_FIELD_TYPE);
  if (richText) {
    registry.set(RICH_TEXT_FIELD_TYPE, {
      ...richText,
      defaultValue: undefined,
      parse: (value, node) => {
        if (isRichTextRoot(value)) return splitAnchors(value, node, level);
        return isEmptied(value) ? { type: 'root', children: [] } : value;
      },
      serialize: (value, node) =>
        isRichTextRoot(value) ? foldAnchors(value, node, level) : value,
    });
  }
  return level;
};

// A compound field's `parse` and `serialize` visit only the fields its schema
// declares. A file that holds other keys keeps them, and one that never wrote
// a declared field does not gain it. On `parse` the result has the source's
// keys. On `serialize` a key the schema does not declare comes back from the
// source, unless it was cleared (null).
const alignToSource = (
  converted: unknown,
  source: unknown,
  direction: 'parse' | 'serialize'
): unknown => {
  if (Array.isArray(converted) && Array.isArray(source)) {
    return converted.map((item, index) =>
      index < source.length
        ? alignToSource(item, source[index], direction)
        : item
    );
  }
  if (
    !isRecord(converted) ||
    !isRecord(source) ||
    isRichTextRoot(converted) ||
    isRichTextRoot(source)
  ) {
    return converted;
  }
  const aligned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(converted)) {
    if (direction === 'parse' && !(key in source)) continue;
    aligned[key] =
      key in source ? alignToSource(value, source[key], direction) : value;
  }
  for (const [key, value] of Object.entries(source)) {
    if (!(key in aligned) && (direction === 'parse' || value != null)) {
      aligned[key] = value;
    }
  }
  return aligned;
};

// A cleared item of a list (null) has no source text, so a write leaves it
// out and keeps the other items.
const withoutClearedItems = (node: FieldSchema, value: unknown): unknown => {
  if (Array.isArray(value)) {
    if (scalarItemOf(node)) return value.filter((item) => item != null);
    return value.map((item) => withoutClearedItemsIn(node, item));
  }
  return withoutClearedItemsIn(node, value);
};

const isUnsetList = (field: FieldSchema, value: unknown): boolean =>
  unwritableListNoun(field) !== undefined &&
  (value === undefined ||
    value === null ||
    (isRichTextList(field) && Array.isArray(value) && value.length === 0));

// Opening a group's level registers its fields, which creates the group with
// every key `undefined`. A group read from the file never holds `undefined`,
// so a stored `{}` that nobody opens still writes. Once opened, it writes nothing.
const isUntouchedGroup = (value: unknown): boolean =>
  isRecord(value) &&
  Object.keys(value).length > 0 &&
  Object.values(value).every(
    (entry) => entry === undefined || isUntouchedGroup(entry)
  );

const withoutClearedItemsIn = (node: FieldSchema, item: unknown): unknown => {
  const fields = fieldsetOf(node, item);
  if (!fields || !isRecord(item)) return item;
  const next: Record<string, unknown> = { ...item };
  for (const field of fields) {
    if (!(field.name in item)) continue;
    if (
      isUnsetList(field, item[field.name]) ||
      isUntouchedGroup(item[field.name])
    ) {
      delete next[field.name];
    } else {
      next[field.name] = withoutClearedItems(field, item[field.name]);
    }
  }
  return next;
};

const convertLevel = (
  fields: readonly FieldSchema[],
  data: AnchorData,
  context: FieldTransformContext,
  direction: 'parse' | 'serialize'
): AnchorData => {
  const level = levelContext(context);
  const next: AnchorData = { ...data };
  for (const field of fields) {
    const raw = data[field.name];
    if (direction === 'serialize' && isUnsetList(field, raw)) {
      delete next[field.name];
      continue;
    }
    const value =
      direction === 'serialize' ? withoutClearedItems(field, raw) : raw;
    if (value === undefined) continue;
    if (direction === 'serialize' && isUntouchedGroup(value)) {
      delete next[field.name];
      continue;
    }
    if (value === null && direction === 'serialize') {
      delete next[field.name];
      continue;
    }
    next[field.name] = value;
    const convert = level.registry.get(field.type)?.[direction];
    if (!convert) continue;
    const converted = convert(value, field, level);
    if (converted === undefined) {
      delete next[field.name];
    } else {
      next[field.name] = alignToSource(converted, value, direction);
    }
  }
  return next;
};

/**
 * Moves every anchor's data out of the tree into an entry beside `children`.
 * Keys come from document order (`anchor-0`, `anchor-1`, …), so two splits of
 * the same source give the same keys. Rich text inside an embed splits too.
 */
export const splitAnchors = (
  value: RichTextValue,
  node: FieldSchema,
  context: FieldTransformContext
): RichTextValue => {
  const entries: Record<string, AnchorData> = {};
  let next = 0;
  const children = mapChildren(value.children, (child) => {
    if (!anchorKindOf(child)) return child;
    const key = `anchor-${next++}`;
    const carried = carriedDataOf(child) ?? {};
    entries[key] = convertLevel(
      anchorFields(node, child),
      carried,
      context,
      'parse'
    );
    return { ...withoutCarriedData(child), [ANCHOR_KEY]: key };
  });
  return { type: 'root', children, ...entries };
};

/**
 * Folds each live anchor's entry back into its node, and drops orphan
 * entries and anchor keys. The result is the shape the codec reads.
 */
export const foldAnchors = (
  value: RichTextValue,
  node: FieldSchema,
  context: FieldTransformContext
): RichTextValue => {
  const children = mapChildren(value.children, (child) => {
    if (!anchorKindOf(child)) return child;
    const raw = asRawSource(child);
    if (raw) return raw;
    const key = anchorKeyOf(child);
    const entry = key === undefined ? undefined : value[key];
    // An embed with no entry still writes `props`: the codec throws without it.
    const data = isRecord(entry)
      ? entry
      : (carriedDataOf(child) ??
        (anchorKindOf(child)?.kind === 'embed' ? {} : undefined));
    if (data === undefined) {
      const { [ANCHOR_KEY]: _key, ...rest } = child;
      return rest as RichTextNode;
    }
    return withCarriedData(
      child,
      convertLevel(anchorFields(node, child), data, context, 'serialize')
    );
  });
  return { type: 'root', children };
};

const anchorWithKey = (
  value: RichTextValue,
  key: string
): { anchor: RichTextNode; order: number } | undefined => {
  const anchors = anchorsIn(value);
  const order = anchors.findIndex((anchor) => anchorKeyOf(anchor) === key);
  const anchor = anchors[order];
  return anchor ? { anchor, order } : undefined;
};

// `undefined` for an orphan, or an embed whose template the field lacks.
export const resolveAnchor = (
  value: unknown,
  node: FieldSchema,
  key: string,
  registry?: Pick<FieldRegistry, 'get'>
): { label: string; fields: FieldSchema[]; order: number } | undefined => {
  if (!isRichTextRoot(value)) return undefined;
  const found = anchorWithKey(value, key);
  if (!found) return undefined;
  const level = fieldsOfAnchor(node, found.anchor, registry);
  return level ? { ...level, order: found.order } : undefined;
};
