import { Button } from '@tinacms/ui/components/button';
import { cn } from '@tinacms/ui/lib/utils';
import type { TElement } from '@udecode/plate';
import {
  autoUpdate,
  flip,
  hide,
  offset,
  shift,
  useFloating,
} from '@udecode/plate-floating';
import {
  useEditorRef,
  useEditorSelector,
  useReadOnly,
  useSelected,
} from '@udecode/plate/react';
import React from 'react';
import { anchorKeyOf } from '../../../value';
import { useEditorContext } from '../../editor-context';
import { focusEditor, removeAnchor, selectAnchor } from './anchor-transforms';

/** Field state the editor's own read-only flag does not tell apart. */
export const AnchorFieldContext = React.createContext({ disabled: false });

/** The outline of a card or chip. Selected wins over hover; invalid wins over both. */
export const anchorLook = ({
  readOnly,
  selected,
  invalid,
}: {
  readOnly: boolean;
  selected: boolean;
  invalid: boolean;
}) =>
  cn(
    readOnly
      ? 'border-border bg-card'
      : 'border-border-subtle bg-embed-ground cursor-pointer outline-none',
    !readOnly && !selected && !invalid && 'hover:border-input-hover',
    !readOnly && selected && 'border-ring shadow-focus-field',
    !readOnly && invalid && 'border-destructive hover:border-destructive',
    readOnly && 'focus-visible:shadow-focus-ring outline-none'
  );

/**
 * The gestures of a card (ADR-009 §5 anchors). A click or tap selects an
 * unselected card and a second one opens it. A tap does not focus the
 * editor, so the on-screen keyboard stays down. A read-only card opens on
 * the first click, and a disabled card does nothing.
 */
export const useAnchorCard = (element: TElement, canOpen: boolean) => {
  const editor = useEditorRef();
  const readOnly = useReadOnly();
  const { disabled } = React.useContext(AnchorFieldContext);
  const selected = useSelected();
  const collapsed = useEditorSelector((e) => e.api.isCollapsed(), []);
  const { openAnchor } = useEditorContext();
  const pointerType = React.useRef('mouse');
  const [card, setCard] = React.useState<HTMLElement | null>(null);
  const key = anchorKeyOf(element);

  const open =
    canOpen && key !== undefined && openAnchor !== undefined && !disabled
      ? () => openAnchor(key)
      : undefined;

  const remove = () => {
    const path = editor.api.findPath(element);
    if (!path) return;
    const fromKeyboard = card?.parentElement?.contains(document.activeElement);
    removeAnchor(editor, path, { focus: fromKeyboard === true });
  };

  const cardProps = {
    ref: setCard,
    type: 'button' as const,
    disabled,
    tabIndex: readOnly ? undefined : -1,
    onPointerDown: (event: React.PointerEvent) => {
      pointerType.current = event.pointerType;
    },
    onMouseDown: (event: React.MouseEvent) => {
      if (!readOnly) event.preventDefault();
    },
    onClick: () => {
      if (disabled) return;
      if (readOnly) {
        open?.();
        return;
      }
      if (selected && collapsed) {
        open?.();
        return;
      }
      const path = editor.api.findPath(element);
      if (!path) return;
      // Slate defers a focus that follows an edit in the same tick, so focus first.
      if (pointerType.current !== 'touch') focusEditor(editor);
      selectAnchor(editor, path);
    },
  };

  return {
    card,
    cardProps,
    readOnly,
    disabled,
    selected: selected && !readOnly && !disabled,
    showBar: selected && collapsed && !readOnly && !disabled,
    open,
    remove,
  };
};

/**
 * The bar over a selected card: Edit and Remove. It stays inside the field
 * and the visible area, follows the card when the text scrolls, and hides
 * when the card leaves the view. Escape returns focus to the editor with
 * the card still selected.
 */
export const AnchorBar = ({
  card,
  label,
  name,
  onEdit,
  onRemove,
}: {
  card: HTMLElement | null;
  label: string;
  name: string;
  onEdit: (() => void) | undefined;
  onRemove: () => void;
}) => {
  const editor = useEditorRef();
  const { refs, floatingStyles, middlewareData } = useFloating({
    elements: { reference: card },
    strategy: 'fixed',
    placement: 'top-start',
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(4),
      flip({ padding: 4 }),
      shift({ padding: 4 }),
      hide(),
    ],
  });
  const keepFocus = (event: React.MouseEvent) => event.preventDefault();

  return (
    <span
      ref={refs.setFloating}
      data-slot='rich-text-bar-over'
      style={{
        ...floatingStyles,
        visibility: middlewareData.hide?.referenceHidden ? 'hidden' : undefined,
      }}
      className='z-40 block'
    >
      <span
        role='toolbar'
        aria-label={name}
        data-slot='rich-text-bar'
        // Capture, so the open tooltip of a focused button does not take Escape.
        onKeyDownCapture={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          focusEditor(editor);
        }}
        className='inline-flex h-10 max-w-full items-stretch gap-0.5 rounded-md bg-popover p-1 font-sans shadow-popover'
      >
        <span className='flex max-w-48 min-w-0 items-center px-1.5 text-xs text-muted-foreground'>
          <span className='truncate'>{label}</span>
        </span>
        <Button
          variant='icon'
          icon='edit'
          size='sm'
          disabled={!onEdit}
          onMouseDown={keepFocus}
          onClick={onEdit}
          className='flex-none'
        >
          {`Edit ${name}`}
        </Button>
        <span
          aria-hidden='true'
          className='mx-0.5 my-1.5 w-px flex-none bg-border'
        />
        <Button
          variant='icon'
          destructive
          size='sm'
          onMouseDown={keepFocus}
          onClick={onRemove}
          className='flex-none'
        >
          {`Remove ${name}`}
        </Button>
      </span>
    </span>
  );
};
