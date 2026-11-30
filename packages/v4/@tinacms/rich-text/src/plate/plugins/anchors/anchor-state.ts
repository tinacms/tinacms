import type { Descendant, Path } from '@udecode/plate';
import type { PlateEditor } from '@udecode/plate/react';
import {
  ANCHOR_KEY,
  type AnchorData,
  type RichTextNode,
  anchorKeyOf,
  anchorKindOf,
} from '../../../value';
import type { EditorContextValue } from '../../editor-context';
import type { MdxTemplate } from '../../types';

type Host = Pick<EditorContextValue, 'anchorInfo' | 'reservedKeys'> & {
  /** The embeds this field can hold. A paste drops an embed of another template. */
  templates?: readonly MdxTemplate[];
};

/** What one editor instance knows about its anchors, beside its tree. */
interface AnchorState {
  /** Tells this editor's clipboard fragments from another editor's. */
  instanceId: string;
  /** Data that arrived inside a node (an insert or a paste). The host seeds a new entry from it. */
  carried: Map<string, AnchorData>;
  /** The host's lookups. `RichEditor` refreshes them on each render. */
  host: Host;
  /** Where the DOM caret was when a card was last selected. */
  caretAtSelect?: { node: Node | null; offset: number };
}

const states = new WeakMap<object, AnchorState>();

const randomId = () => Math.random().toString(36).slice(2, 10);

export const anchorStateOf = (editor: object): AnchorState => {
  let state = states.get(editor);
  if (!state) {
    state = { instanceId: randomId(), carried: new Map(), host: {} };
    states.set(editor, state);
  }
  return state;
};

export const isAnchorNode = (node: unknown): node is RichTextNode =>
  anchorKindOf(node) !== undefined;

type AnchorEntry = [node: RichTextNode, path: Path];

/** Every anchor in the tree, in document order. */
export const anchorsIn = (
  nodes: readonly Descendant[] | readonly RichTextNode[],
  parent: Path = []
): AnchorEntry[] =>
  nodes.flatMap((node, index): AnchorEntry[] => {
    const path = [...parent, index];
    if (isAnchorNode(node)) return [[node, path]];
    const children = (node as { children?: unknown }).children;
    return Array.isArray(children) ? anchorsIn(children, path) : [];
  });

export const liveKeysOf = (
  nodes: readonly Descendant[] | readonly RichTextNode[]
): Set<string> =>
  new Set(
    anchorsIn(nodes).flatMap(([node]) => {
      const key = anchorKeyOf(node);
      return key ? [key] : [];
    })
  );

/** A fresh key that no live, reserved or carried key uses. Never numeric, never `type` or `children`. */
export const mintKey = (editor: PlateEditor): string => {
  const state = anchorStateOf(editor);
  const taken = new Set([
    ...liveKeysOf(editor.children),
    ...(state.host.reservedKeys?.() ?? []),
    ...state.carried.keys(),
  ]);
  let key = `anchor-${randomId()}`;
  while (taken.has(key)) key = `anchor-${randomId()}`;
  return key;
};

/** The anchor's data: the host's entry first, else what the editor carried in. */
export const anchorDataOf = (
  editor: object,
  key: string | undefined
): AnchorData | undefined => {
  if (!key) return undefined;
  const state = anchorStateOf(editor);
  return state.host.anchorInfo?.(key)?.data ?? state.carried.get(key);
};

export const findAnchorPath = (
  editor: PlateEditor,
  key: string
): Path | undefined =>
  anchorsIn(editor.children).find(([node]) => node[ANCHOR_KEY] === key)?.[1];
