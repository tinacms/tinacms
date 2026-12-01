export interface RichTextNode {
  type: string;
  [key: string]: unknown;
}

/**
 * The editor's tree under `children`. Every other key holds the data of one
 * anchor (ADR-009 §5): `value[anchorKey]` is that embed's props, or that
 * picture's `url`, `caption` and `alt`. An entry whose anchor is not in the
 * tree is an orphan. Undo can bring its anchor back.
 */
export interface RichTextValue {
  type: 'root';
  children: RichTextNode[];
  [anchorKey: string]: unknown;
}

export const EMPTY_RICH_TEXT: RichTextValue = Object.freeze({
  type: 'root',
  children: Object.freeze([]) as RichTextNode[],
});

export const EMBED_BLOCK_TYPE = 'mdxJsxFlowElement';
export const EMBED_INLINE_TYPE = 'mdxJsxTextElement';
export const PICTURE_TYPE = 'img';

/** The node property that holds an anchor's key. It is not the editor's per-node `id`. */
export const ANCHOR_KEY = 'anchor';

export type AnchorData = Record<string, unknown>;

export type AnchorKind =
  | { kind: 'embed'; template: string; inline: boolean }
  | { kind: 'picture' };

export const PICTURE_FIELDS = ['url', 'caption', 'alt'] as const;

export const anchorKindOf = (node: unknown): AnchorKind | undefined => {
  if (typeof node !== 'object' || node === null) return undefined;
  const { type, name } = node as { type?: unknown; name?: unknown };
  if (type === PICTURE_TYPE) return { kind: 'picture' };
  if (type === EMBED_BLOCK_TYPE || type === EMBED_INLINE_TYPE) {
    return {
      kind: 'embed',
      template: typeof name === 'string' ? name : '',
      inline: type === EMBED_INLINE_TYPE,
    };
  }
  return undefined;
};

/**
 * The node property that holds an unknown embed's source, as the file had it.
 * A component the field has no template for is read as raw HTML, so its source
 * is the only copy of its props. A node that carries it is an unknown embed
 * wherever it is, whether or not the field has a template of that name.
 */
export const UNKNOWN_EMBED_SOURCE = 'source';

export const unknownEmbedSourceOf = (node: unknown): string | undefined => {
  if (anchorKindOf(node)?.kind !== 'embed') return undefined;
  const source = (node as Record<string, unknown>)[UNKNOWN_EMBED_SOURCE];
  return typeof source === 'string' ? source : undefined;
};

export const anchorKeyOf = (node: unknown): string | undefined => {
  if (!anchorKindOf(node)) return undefined;
  const key = (node as Record<string, unknown>)[ANCHOR_KEY];
  return typeof key === 'string' && key !== '' ? key : undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The data a node carries in itself: from a parse, a paste or an insert. `undefined` when it carries none. */
export const carriedDataOf = (node: RichTextNode): AnchorData | undefined => {
  const kind = anchorKindOf(node);
  if (!kind) return undefined;
  if (kind.kind === 'embed') {
    return isRecord(node.props) ? node.props : undefined;
  }
  const carried = PICTURE_FIELDS.filter((name) => name in node);
  if (carried.length === 0) return undefined;
  return Object.fromEntries(carried.map((name) => [name, node[name]]));
};

export const withoutCarriedData = (node: RichTextNode): RichTextNode => {
  const kind = anchorKindOf(node);
  if (!kind) return node;
  const drop: readonly string[] =
    kind.kind === 'embed' ? ['props'] : PICTURE_FIELDS;
  return Object.fromEntries(
    Object.entries(node).filter(([name]) => !drop.includes(name))
  ) as RichTextNode;
};

// A field the editor never filled holds `undefined`, and a cleared one `null`.
// Neither belongs in the file. An explicit `''` stays, so a save keeps `href=""`.
const withoutEmpty = (data: AnchorData): AnchorData =>
  Object.fromEntries(Object.entries(data).filter(([, value]) => value != null));

/** The node with `data` folded back in, and no anchor key. */
export const withCarriedData = (
  node: RichTextNode,
  data: AnchorData
): RichTextNode => {
  const kind = anchorKindOf(node);
  if (!kind) return node;
  const { [ANCHOR_KEY]: _key, ...rest } = withoutCarriedData(node);
  if (kind.kind === 'embed') {
    return {
      ...rest,
      type: node.type,
      props: withoutEmpty(data),
    } as RichTextNode;
  }
  const picture = Object.fromEntries(
    PICTURE_FIELDS.filter((name) => name in data).map((name) => [
      name,
      data[name],
    ])
  );
  return { ...rest, type: node.type, ...picture } as RichTextNode;
};
