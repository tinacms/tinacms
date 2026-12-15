import type { RangeRef, TRange } from '@udecode/plate';
import { type PlateEditor, useEditorRef } from '@udecode/plate/react';
import React from 'react';
import { useEditorContext } from '../editor-context';
import { insertPicture } from '../plugins/anchors/anchor-transforms';
import { insertMDX } from '../plugins/create-mdx-plugins';
import { useMenuCloseFocus } from './use-menu-close-focus';
import type { InsertTool } from '../toolbar/toolbar-layout';
import { useToolbarContext } from '../toolbar/toolbar-provider';
import { insertCodeBlock } from './plate-ui/code-block-toolbar-button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useOpenState,
} from './plate-ui/dropdown-menu';
import { insertHorizontalRule } from './plate-ui/hr-toolbar-button';
import { Icons } from './plate-ui/icons';
import { MenuIcon } from './plate-ui/menu-icon';
import { insertMermaid } from './plate-ui/mermaid-toolbar-button';
import { TableInsertSubMenu } from './plate-ui/table/table-dropdown-menu';
import { ToolbarButton } from './plate-ui/toolbar';
import { useToolBlocked } from './use-tool-blocked';

const TEMPLATE_COUNT_NEEDING_FILTER = 10;

// The picker focuses the editor when it closes, and the browser then puts its
// caret at the start of the text. Slate draws its own selection only after a
// render, so a key typed at once would land at the start: the caret moves now.
// A press in the text places its own caret, so it ends the wait. Returns what
// ends it early.
const keepSelectionOnReturn = (editor: PlateEditor, saved: TRange | null) => {
  const root = editor.api.toDOMNode(editor);
  if (!root) return () => {};
  const stop = () => {
    root.removeEventListener('focus', restore);
    root.removeEventListener('pointerdown', stop, true);
  };
  const restore = () => {
    stop();
    const range = editor.selection ?? saved;
    if (!range) return;
    const dom = editor.api.toDOMRange(range);
    const selection = root.ownerDocument.getSelection();
    if (dom && selection) {
      selection.removeAllRanges();
      selection.addRange(dom);
    }
    editor.tf.deselect();
    editor.tf.select(range);
  };
  root.addEventListener('focus', restore);
  root.addEventListener('pointerdown', stop, true);
  return stop;
};

export function InsertMenu({
  inserts,
  templates: showTemplates,
  disabled = false,
}: {
  inserts: readonly InsertTool[];
  templates: boolean;
  disabled?: boolean;
}) {
  const { templates } = useToolbarContext();
  const { requestImage } = useEditorContext();
  const editor = useEditorRef();
  const { open, onOpenChange } = useOpenState();
  const savedSelection = React.useRef<TRange | null>(null);
  // The pending Image pick owns this RangeRef, so it follows the body's edits
  // while the picker is open. Reopening the menu does not touch it.
  const pendingPick = React.useRef<RangeRef | null>(null);
  const stopReturn = React.useRef<(() => void) | null>(null);
  React.useEffect(
    () => () => {
      pendingPick.current?.unref();
      stopReturn.current?.();
    },
    []
  );
  const pickerOpened = React.useRef(false);
  const closeFocus = useMenuCloseFocus(pickerOpened);
  const { isBlocked } = useToolBlocked();
  const [filterText, setFilterText] = React.useState('');

  const visibleTemplates = showTemplates
    ? templates.filter((template) =>
        (template.label || template.name)
          .toLowerCase()
          .includes(filterText.toLowerCase())
      )
    : [];
  const hasTemplates = showTemplates && templates.length > 0;
  const hasInserts = inserts.length > 0;

  return (
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (next) savedSelection.current = editor.selection;
        else setFilterText('');
        onOpenChange(next);
      }}
    >
      <DropdownMenuTrigger asChild disabled={disabled}>
        <ToolbarButton
          open={open}
          showArrow
          disabled={disabled}
          tooltip='Insert'
          className='px-2'
        >
          Insert
        </ToolbarButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' aria-label='Insert' {...closeFocus}>
        {hasTemplates && templates.length > TEMPLATE_COUNT_NEEDING_FILTER ? (
          <input
            type='search'
            aria-label='Filter templates'
            placeholder='Filter templates...'
            className='mb-1 box-border h-9 w-full rounded-sm border border-input bg-card px-2.5 text-base outline-none focus-visible:border-ring focus-visible:shadow-focus-field'
            value={filterText}
            onChange={(event) => setFilterText(event.target.value)}
            onKeyDown={(event) => event.stopPropagation()}
          />
        ) : null}
        {hasTemplates && visibleTemplates.length === 0 ? (
          <div className='px-2.5 py-2 text-sm text-muted-foreground'>
            No templates match
          </div>
        ) : null}
        {visibleTemplates.map((template) => (
          <DropdownMenuItem
            key={template.name}
            onSelect={() => insertMDX(editor, template)}
          >
            {template.label || template.name}
          </DropdownMenuItem>
        ))}
        {hasTemplates && hasInserts ? <DropdownMenuSeparator /> : null}
        {inserts.map((key) => {
          switch (key) {
            case 'image':
              return (
                <DropdownMenuItem
                  key={key}
                  disabled={!requestImage || isBlocked(key)}
                  onSelect={() => {
                    const at = savedSelection.current;
                    pendingPick.current?.unref();
                    const pick = at ? editor.api.rangeRef(at) : null;
                    pendingPick.current = pick;
                    pickerOpened.current = true;
                    stopReturn.current?.();
                    stopReturn.current = keepSelectionOnReturn(editor, at);
                    requestImage?.((url) => {
                      insertPicture(editor, url, pick?.current ?? null);
                      pick?.unref();
                      if (pendingPick.current === pick) {
                        pendingPick.current = null;
                      }
                    });
                  }}
                >
                  <MenuIcon>
                    <Icons.image />
                  </MenuIcon>
                  Image
                </DropdownMenuItem>
              );
            case 'table':
              return <TableInsertSubMenu key={key} />;
            case 'codeBlock':
              return (
                <DropdownMenuItem
                  key={key}
                  disabled={isBlocked(key)}
                  onSelect={() => insertCodeBlock(editor)}
                >
                  <MenuIcon>
                    <Icons.codeBlock />
                  </MenuIcon>
                  Code block
                </DropdownMenuItem>
              );
            case 'mermaid':
              return (
                <DropdownMenuItem
                  key={key}
                  disabled={isBlocked(key)}
                  onSelect={() => insertMermaid(editor)}
                >
                  <MenuIcon>
                    <Icons.mermaid />
                  </MenuIcon>
                  Mermaid
                </DropdownMenuItem>
              );
            case 'hr':
              return (
                <DropdownMenuItem
                  key={key}
                  disabled={isBlocked(key)}
                  onSelect={() => insertHorizontalRule(editor)}
                >
                  <MenuIcon>
                    <Icons.horizontalRule />
                  </MenuIcon>
                  Horizontal rule
                </DropdownMenuItem>
              );
          }
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
