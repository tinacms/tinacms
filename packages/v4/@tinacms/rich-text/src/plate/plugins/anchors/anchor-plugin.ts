import {
  type Descendant,
  type Path,
  PathApi,
  RangeApi,
  type TElement,
  TextApi,
} from '@udecode/plate';
import { type PlateEditor, createPlatePlugin } from '@udecode/plate/react';
import type React from 'react';
import {
  ANCHOR_KEY,
  type RichTextNode,
  anchorKeyOf,
  anchorKindOf,
  carriedDataOf,
  unknownEmbedSourceOf,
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
  pathAfterCard,
  removeAnchor,
  selectAnchor,
  selectedAnchor,
} from './anchor-transforms';

const SLATE_FRAGMENT = 'application/x-slate-fragment';
const HTML_BLOCK = /<(p|div|h[1-6]|ul|ol|li|blockquote|pre|table|tr|hr)[\s>/]/i;

// More than one block, or any block but a paragraph, goes on new lines.
const holdsBlocks = (nodes: Descendant[]) =>
  nodes.length > 1 || nodes.some((node) => 'type' in node && node.type !== 'p');

const slateFragmentOf = (data: DataTransfer): Descendant[] | undefined => {
  const encoded = data.getData(SLATE_FRAGMENT);
  if (!encoded) return undefined;
  try {
    const nodes: unknown = JSON.parse(decodeURIComponent(window.atob(encoded)));
    return Array.isArray(nodes) ? (nodes as Descendant[]) : undefined;
  } catch {
    return undefined;
  }
};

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
// the field lacks cannot be saved there. A paste leaves it out. An unknown
// embed carries its source and is written as it is, so it always stays.
const withoutForeignEmbeds = (
  nodes: Descendant[],
  templates: readonly { name: string }[]
): Descendant[] =>
  nodes.flatMap((node): Descendant[] => {
    const kind = anchorKindOf(node);
    if (
      kind?.kind === 'embed' &&
      unknownEmbedSourceOf(node) === undefined &&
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

// Slate's join of two lines leaves the caret inside a chip that sits at the
// join, and the next key is lost. The caret goes back to the join.
const keepCaretAtJoin = (
  editor: PlateEditor,
  direction: 'backward' | 'forward',
  remove: () => void
) => {
  const block =
    editor.selection && editor.api.isCollapsed() && !selectedAnchor(editor)
      ? editor.api.block()
      : undefined;
  const focus = editor.selection?.focus;
  const atEdge =
    block &&
    focus &&
    (direction === 'forward'
      ? editor.api.isEnd(focus, block[1])
      : editor.api.isStart(focus, block[1]));
  const join = atEdge ? editor.api.pointRef(focus) : undefined;
  remove();
  const point = join?.unref();
  const inChip = selectedAnchor(editor);
  if (point && inChip && !isBlockAnchor(editor, inChip[0])) {
    editor.tf.select(point);
  }
};

// A paste of empty lines adds nothing. Anything but a plain paragraph, and any
// card, counts as content.
const holdsContent = (nodes: Descendant[]): boolean =>
  nodes.some((node) => {
    if (TextApi.isText(node)) return node.text !== '';
    if (isAnchorNode(node)) return true;
    const element = node as TElement;
    return element.type !== 'p' || holdsContent(element.children);
  });

// Plain lines can sit in a list item. A card or heading goes after the list.
const isOnlyLines = (nodes: Descendant[]): boolean =>
  nodes.every(
    (node) =>
      !isAnchorNode(node) &&
      (TextApi.isText(node) || (node as TElement).type === 'p') &&
      (TextApi.isText(node) || isOnlyLines((node as TElement).children))
  );

// HTML from a page: a heading, list, table or quote is more than plain lines.
const HTML_BEYOND_LINES =
  /<(h[1-6]|ul|ol|li|blockquote|pre|table|tr|hr)[\s>/]/i;

const pastesOnlyLines = (data: DataTransfer): boolean => {
  const fragment = slateFragmentOf(data);
  if (fragment) return isOnlyLines(fragment);
  return !HTML_BEYOND_LINES.test(data.getData('text/html'));
};

const BLANK_HTML_EXCEPTIONS = /<(img|hr)[\s>/]/i;
const isBlankHtml = (html: string) =>
  !BLANK_HTML_EXCEPTIONS.test(html) &&
  (
    new DOMParser().parseFromString(html, 'text/html').body.textContent ?? ''
  ).trim() === '';

const pastedShape = (
  editor: PlateEditor,
  data: DataTransfer
): 'none' | 'inline' | 'blocks' => {
  const fragment = slateFragmentOf(data);
  if (fragment) {
    const state = anchorStateOf(editor);
    const allowed = withoutForeignEmbeds(fragment, state.host.templates ?? []);
    if (allowed.length === 0 || !holdsContent(allowed)) return 'none';
    return holdsBlocks(allowed) ? 'blocks' : 'inline';
  }
  const html = data.getData('text/html');
  if (html && !isBlankHtml(html)) {
    return HTML_BLOCK.test(html) ? 'blocks' : 'inline';
  }
  const text = data.getData('text/plain');
  if (text.trim() === '') return 'none';
  return /[\r\n]/.test(text) ? 'blocks' : 'inline';
};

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

// A heading, quote or list line is not a plain paragraph: Backspace at its
// start resets it first (ResetNodePlugin), so the card above stays.
const isPlainParagraph = ([node, path]: [TElement, Path]) =>
  node.type === 'p' &&
  path.length === 1 &&
  !('listStyleType' in node) &&
  !('indent' in node);

// A line that starts or ends with a picture keeps an empty text at that edge.
const anchorBesideEmptyText = (
  editor: PlateEditor,
  path: Path,
  forward: boolean
) => {
  const leaf = editor.api.node(path);
  if (!leaf || !TextApi.isText(leaf[0]) || leaf[0].text !== '') return;
  const index = path.at(-1) ?? 0;
  if (!forward && index === 0) return;
  const sibling = forward ? PathApi.next(path) : PathApi.previous(path);
  if (!sibling) return;
  const entry = editor.api.node(sibling);
  if (!entry || !isAnchorNode(entry[0])) return;
  return entry;
};

/**
 * Selects a card or picture before a key would act on it. Arrow Up or Down,
 * Backspace or Delete from the edge of a line selects a block card or a
 * picture beside it. Backspace or Delete next to a chip or picture inside a
 * line selects it.
 */
const keyOntoAnchor = (editor: PlateEditor, event: React.KeyboardEvent) => {
  const backspace = plainKey(event, 'Backspace');
  const forward = plainKey(event, 'ArrowDown') || plainKey(event, 'Delete');
  const backward = plainKey(event, 'ArrowUp') || backspace;
  if (
    (!forward && !backward) ||
    !editor.selection ||
    !editor.api.isCollapsed()
  ) {
    return false;
  }
  const block = editor.api.block();
  if (!block) return false;
  const focus = editor.selection.focus;
  const deleteForward = plainKey(event, 'Delete');
  const next = forward ? editor.api.after(focus) : editor.api.before(focus);
  if (!next) return false;
  const anchor =
    editor.api.above({ at: next, match: (node) => isAnchorNode(node) }) ??
    anchorBesideEmptyText(editor, next.path, forward);
  if (!anchor) return false;
  const card = anchor[0] as RichTextNode;
  if (PathApi.isAncestor(block[1], anchor[1])) {
    if (!backspace && !deleteForward) return false;
  } else {
    if (
      !isBlockAnchor(editor, card) &&
      anchorKindOf(card)?.kind !== 'picture'
    ) {
      return false;
    }
    const atEdge = forward
      ? editor.api.isEnd(focus, block[1])
      : editor.api.isStart(focus, block[1]);
    if (!atEdge) return false;
    if (backspace && !isPlainParagraph(block as [TElement, Path])) {
      return false;
    }
  }
  selectAnchor(editor, anchor[1]);
  return handled(event);
};

// Slate reads a new DOM caret on a throttle. A key pressed right after a click
// off a selected card would still act on the card, so the caret the DOM holds wins.
// An edit the same key makes starts its own Undo step, as it would after Slate
// read the caret itself.
const adoptDomCaret = (editor: PlateEditor) => {
  const dom = editor.api.toDOMNode(editor)?.ownerDocument.getSelection();
  if (!dom || dom.rangeCount === 0) return;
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
  editor.tf.setSplittingOnce(true);
};

// Between two block cards there is no text, so the caret gets a new paragraph.
const caretAfter = (editor: PlateEditor, path: Path) => {
  const after = editor.api.after(path);
  if (
    after &&
    !editor.api.above({ at: after, match: (node) => isAnchorNode(node) })
  ) {
    editor.tf.select(after);
    return;
  }
  editor.tf.insertNodes(
    { type: 'p', children: [{ text: '' }] },
    { at: PathApi.next(path), select: true }
  );
};

// A paste never replaces a selected card: inline content goes right after an
// inline card or picture on its line, and anything else in a new paragraph
// after the card. A line read from a file holds no text after its last card
// until something edits it.
const caretBesideCard = (
  editor: PlateEditor,
  [node, path]: [RichTextNode, Path],
  { blocks, lines }: { blocks: boolean; lines: boolean }
) => {
  if (!blocks && !isBlockAnchor(editor, node)) {
    const after = PathApi.next(path);
    const next = editor.api.node(after);
    if (!next || !TextApi.isText(next[0])) {
      editor.tf.insertNodes({ text: '' }, { at: after });
    }
    editor.tf.select({ path: after, offset: 0 });
    return;
  }
  const inListItem = editor.api.block({ at: path })?.[0].type === 'lic';
  const at = pathAfterCard(editor, [node, path], {
    lowest: lines && inListItem,
  });
  const line = editor.api.node(PathApi.previous(at) ?? at);
  if (lines && line?.[0].type === 'lic') {
    editor.tf.insertNodes(
      { type: 'li', children: [{ type: 'lic', children: [{ text: '' }] }] },
      { at: PathApi.next(PathApi.parent(line[1])), select: true }
    );
    return;
  }
  editor.tf.insertNodes(
    { type: 'p', children: [{ text: '' }] },
    { at, select: true }
  );
};

const CARET_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);
const beforeCaretKey = new WeakMap<PlateEditor, PlateEditor['selection']>();

// The browser moves the caret for a caret key, and Chrome can run the next
// key before it tells Slate. Keydown handlers then read the old caret, and
// Slate's beforeinput edits at the browser's caret but puts the old caret back
// after the edit. A selection that changed since the caret key came from Slate
// or from code, so it wins over the DOM.
const catchUpCaret = (editor: PlateEditor, event: React.KeyboardEvent) => {
  if (beforeCaretKey.has(editor)) {
    const before = beforeCaretKey.get(editor);
    beforeCaretKey.delete(editor);
    const unchanged =
      before && editor.selection
        ? RangeApi.equals(before, editor.selection)
        : before === editor.selection;
    if (unchanged) adoptDomCaret(editor);
  }
  if (CARET_KEYS.has(event.key) && !event.nativeEvent.isComposing) {
    beforeCaretKey.set(editor, editor.selection);
  }
};

const onAnchorKeyDown = (editor: PlateEditor, event: React.KeyboardEvent) => {
  catchUpCaret(editor, event);
  if (selectedAnchor(editor)) adoptDomCaret(editor);
  const selected = selectedAnchor(editor);
  if (!selected) return keyOntoAnchor(editor, event);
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
  // A typed character goes after a selected chip or picture, not into nothing.
  if (
    !block &&
    event.key.length === 1 &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    event.key !== ' '
  ) {
    const after = editor.api.after(path);
    if (after) editor.tf.select(after);
    return false;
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
 * Keeps one key per anchor (ADR-009 §5). Keys are minted in the same
 * operation batch as the insert or paste, so one Undo removes it and Redo
 * brings back the same key.
 */
export const AnchorPlugin = createPlatePlugin({
  key: 'anchors',
  priority: 1000,
  handlers: {
    onKeyDown: ({ editor, event }) => onAnchorKeyDown(editor, event),
    // Slate drops a paste whose target sits inside a card, so the caret moves
    // beside it first, and only for a paste that adds something.
    onPaste: ({ editor, event }) => {
      const selected = selectedAnchor(editor);
      if (!selected) return false;
      event.preventDefault();
      const shape = pastedShape(editor, event.clipboardData);
      if (shape === 'none') return true;
      caretBesideCard(editor, selected, {
        blocks: shape === 'blocks',
        lines: pastesOnlyLines(event.clipboardData),
      });
      editor.tf.insertData(event.clipboardData);
      return true;
    },
  },
}).overrideEditor(
  ({
    editor,
    api: { getFragment },
    tf: { insertFragment, normalizeNode, deleteBackward, deleteForward },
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
      deleteBackward(unit) {
        keepCaretAtJoin(editor, 'backward', () => deleteBackward(unit));
      },
      deleteForward(unit) {
        keepCaretAtJoin(editor, 'forward', () => deleteForward(unit));
      },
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
        const selected = selectedAnchor(editor);
        if (selected) {
          caretBesideCard(editor, selected, {
            blocks: holdsBlocks(pasted),
            lines: isOnlyLines(pasted),
          });
        }
        const before = editor.children;
        insertFragment(pasted, options);
        if (editor.children === before) return;
        // The caret goes after a pasted card, so a second paste adds a copy.
        const landed = selectedAnchor(editor);
        if (landed) caretAfter(editor, landed[1]);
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
