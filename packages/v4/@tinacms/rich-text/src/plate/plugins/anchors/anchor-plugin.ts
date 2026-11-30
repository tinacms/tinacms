import {
  type Descendant,
  PathApi,
  RangeApi,
  type TElement,
} from '@udecode/plate';
import { type PlateEditor, createPlatePlugin } from '@udecode/plate/react';
import type React from 'react';
import {
  ANCHOR_KEY,
  type RichTextNode,
  anchorKeyOf,
  anchorKindOf,
  carriedDataOf,
  withCarriedData,
  withoutCarriedData,
} from '../../../value';
import {
  anchorDataOf,
  anchorStateOf,
  anchorsIn,
  isAnchorNode,
  liveKeysOf,
  mintKey,
} from './anchor-state';
import {
  isBlockAnchor,
  removeAnchor,
  selectAnchor,
  selectedAnchor,
} from './anchor-transforms';

/** Marks a copied anchor with the editor and key it came from. */
const ORIGIN = 'anchorOrigin';

interface Origin {
  editor: string;
  key: string | undefined;
}

const isOrigin = (value: unknown): value is Origin =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { editor?: unknown }).editor === 'string';

const mapAnchors = (
  nodes: Descendant[],
  map: (node: RichTextNode) => RichTextNode
): Descendant[] =>
  nodes.map((node) => {
    if (isAnchorNode(node)) return map(node) as Descendant;
    if ('children' in node && Array.isArray(node.children)) {
      return {
        ...node,
        children: mapAnchors(node.children, map),
      } as Descendant;
    }
    return node;
  });

// A field writes an embed through its own template, so an embed of a template
// the field lacks cannot be saved there. A paste leaves it out.
const withoutForeignEmbeds = (
  nodes: Descendant[],
  templates: readonly { name: string }[]
): Descendant[] =>
  nodes.flatMap((node): Descendant[] => {
    const kind = anchorKindOf(node);
    if (
      kind?.kind === 'embed' &&
      !templates.some((template) => template.name === kind.template)
    ) {
      return [];
    }
    if (isAnchorNode(node) || !('children' in node)) return [node];
    if (!Array.isArray(node.children)) return [node];
    const children = withoutForeignEmbeds(node.children, templates);
    return [
      {
        ...node,
        children: children.length > 0 ? children : [{ text: '' }],
      } as Descendant,
    ];
  });

const carriedFieldsOf = (node: RichTextNode) => {
  const kept = withoutCarriedData(node);
  return Object.keys(node).filter((name) => !(name in kept));
};

const plainKey = (event: React.KeyboardEvent, key: string) =>
  event.key === key &&
  !event.shiftKey &&
  !event.altKey &&
  !event.metaKey &&
  !event.ctrlKey;

const handled = (event: React.KeyboardEvent) => {
  event.preventDefault();
  return true;
};

/** Arrow Up or Down from the edge of a block onto a block embed selects it. */
const arrowOntoAnchor = (editor: PlateEditor, event: React.KeyboardEvent) => {
  const down = plainKey(event, 'ArrowDown');
  const up = plainKey(event, 'ArrowUp');
  if ((!down && !up) || !editor.selection || !editor.api.isCollapsed()) {
    return false;
  }
  const block = editor.api.block();
  if (!block) return false;
  const focus = editor.selection.focus;
  const atEdge = down
    ? editor.api.isEnd(focus, block[1])
    : editor.api.isStart(focus, block[1]);
  if (!atEdge) return false;
  const next = down ? editor.api.after(focus) : editor.api.before(focus);
  if (!next) return false;
  const anchor = editor.api.above({
    at: next,
    match: (node) => isAnchorNode(node),
  });
  if (!anchor || !isBlockAnchor(editor, anchor[0] as RichTextNode)) {
    return false;
  }
  selectAnchor(editor, anchor[1]);
  return handled(event);
};

// Slate reads a new DOM caret on a throttle. A key pressed right after a click
// off a selected card would still act on the card, so a DOM caret that moved
// after the card was selected wins. One that has not moved is stale.
const adoptDomCaret = (editor: PlateEditor) => {
  const dom = editor.api.toDOMNode(editor)?.ownerDocument.getSelection();
  if (!dom || dom.rangeCount === 0) return;
  const atSelect = anchorStateOf(editor).caretAtSelect;
  if (
    atSelect &&
    atSelect.node === dom.anchorNode &&
    atSelect.offset === dom.anchorOffset
  ) {
    return;
  }
  const range = editor.api.toSlateRange(dom, {
    exactMatch: false,
    suppressThrow: true,
  });
  if (!range) return;
  if (editor.selection && RangeApi.equals(range, editor.selection)) return;
  if (editor.api.above({ at: range, match: (node) => isAnchorNode(node) })) {
    return;
  }
  editor.tf.select(range);
};

const onAnchorKeyDown = (editor: PlateEditor, event: React.KeyboardEvent) => {
  if (selectedAnchor(editor)) adoptDomCaret(editor);
  const selected = selectedAnchor(editor);
  if (!selected) return arrowOntoAnchor(editor, event);
  const [node, path] = selected;
  const block = isBlockAnchor(editor, node);

  if (plainKey(event, 'Tab')) {
    const button = editor.api
      .toDOMNode(node as TElement)
      ?.querySelector<HTMLElement>(
        '[data-slot="rich-text-bar"] button:not(:disabled)'
      );
    if (!button) return false;
    button.focus();
    return handled(event);
  }
  if (event.key === 'Backspace' || event.key === 'Delete') {
    removeAnchor(editor, path);
    return handled(event);
  }
  if (block && plainKey(event, 'Enter')) {
    editor.tf.insertNodes(
      { type: 'p', children: [{ text: '' }] },
      { at: PathApi.next(path), select: true }
    );
    return handled(event);
  }
  if (!block && plainKey(event, ' ')) {
    const after = editor.api.after(path);
    if (!after) return false;
    editor.tf.select(after);
    editor.tf.insertText(' ');
    return handled(event);
  }
  if (block && (plainKey(event, 'ArrowDown') || plainKey(event, 'ArrowUp'))) {
    const point =
      event.key === 'ArrowDown'
        ? editor.api.after(path)
        : editor.api.before(path);
    if (point) editor.tf.select(point);
    return handled(event);
  }
  return false;
};

/**
 * Keeps one key per anchor (ADR-009 §5). In the same operation batch as an
 * insert or a paste, it gives a fresh key to an anchor with no key or with
 * a key that another anchor uses, so one Undo removes the insert and Redo
 * brings back the same key. Data a node carries moves into the editor's
 * carried map in the same step, so the host's entry is the only copy.
 *
 * Every key reaches this editor through its own key handling, so keys in
 * another field or on a card's bar never act on a card.
 */
export const AnchorPlugin = createPlatePlugin({
  key: 'anchors',
  priority: 1000,
  handlers: {
    onKeyDown: ({ editor, event }) => onAnchorKeyDown(editor, event),
  },
}).overrideEditor(
  ({
    editor,
    api: { getFragment },
    tf: { insertFragment, normalizeNode },
  }) => ({
    api: {
      getFragment() {
        const { instanceId } = anchorStateOf(editor);
        return mapAnchors(getFragment(), (node) => {
          const key = anchorKeyOf(node);
          const data = anchorDataOf(editor, key) ?? carriedDataOf(node) ?? {};
          const origin: Origin = { editor: instanceId, key };
          return { ...withCarriedData(node, data), [ORIGIN]: origin };
        });
      },
    },
    transforms: {
      insertFragment(fragment, options) {
        const state = anchorStateOf(editor);
        const live = liveKeysOf(editor.children);
        const reserved = state.host.reservedKeys?.() ?? new Set<string>();
        const kept = new Set<string>();
        const allowed = withoutForeignEmbeds(
          fragment,
          state.host.templates ?? []
        );
        if (allowed.length === 0) return;
        const pasted = mapAnchors(allowed, (node) => {
          const {
            [ORIGIN]: origin,
            [ANCHOR_KEY]: _key,
            ...rest
          } = node as RichTextNode & { [ORIGIN]?: unknown };
          const movedHere =
            isOrigin(origin) &&
            origin.editor === state.instanceId &&
            origin.key !== undefined &&
            !live.has(origin.key) &&
            !kept.has(origin.key) &&
            reserved.has(origin.key);
          if (!movedHere) return rest as RichTextNode;
          kept.add(origin.key as string);
          return {
            ...withoutCarriedData(rest as RichTextNode),
            [ANCHOR_KEY]: origin.key,
          };
        });
        insertFragment(pasted, options);
      },
      normalizeNode(entry) {
        const [node, path] = entry;
        if (!isAnchorNode(node)) {
          normalizeNode(entry);
          return;
        }
        const state = anchorStateOf(editor);
        const key = anchorKeyOf(node);
        const duplicate =
          key !== undefined &&
          anchorsIn(editor.children).some(
            ([other, otherPath]) =>
              other[ANCHOR_KEY] === key && !PathApi.equals(otherPath, path)
          );
        const carried = carriedDataOf(node);

        if (key !== undefined && !duplicate) {
          if (!carried) {
            normalizeNode(entry);
            return;
          }
          state.carried.set(key, structuredClone(carried));
          editor.tf.unsetNodes(carriedFieldsOf(node), { at: path });
          return;
        }

        const fresh = mintKey(editor);
        const data = carried ?? anchorDataOf(editor, key);
        if (data) state.carried.set(fresh, structuredClone(data));
        editor.tf.setNodes({ [ANCHOR_KEY]: fresh }, { at: path });
        if (carried) {
          editor.tf.unsetNodes(carriedFieldsOf(node), { at: path });
        }
      },
    },
  })
);
