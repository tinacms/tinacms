'use client';

import type React from 'react';

import { TablePlugin } from '@udecode/plate-table/react';
import { useEditorPlugin } from '@udecode/plate/react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Trash2Icon,
  XIcon,
} from 'lucide-react';

import {
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '../dropdown-menu';
import type { ActiveTableCell } from './table-active-cell';

const menuContentClass =
  'max-h-(--radix-dropdown-menu-content-available-height) w-max min-w-44 overflow-y-auto! [&_[role=menuitem]]:whitespace-nowrap [&_[role=menuitem]_svg]:size-4 [&_[role=menuitem]_svg]:shrink-0';

// The menu renders inside the table's React tree, so a press in it would reach the table's
// own mouse-down handler, which collapses a cell range before the action runs.
const keepSelection = (event: React.MouseEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

const destructiveClass =
  'text-destructive focus:bg-status-failed-subtle focus:text-destructive';

type Axis = 'row' | 'column';

export function TableActionsMenuContent({
  axis,
  active,
}: {
  axis: Axis;
  active: ActiveTableCell;
}) {
  const { editor, tf } = useEditorPlugin(TablePlugin);
  const isRow = axis === 'row';
  const last = isRow ? active.rowCount <= 2 : active.colCount <= 1;

  const run = (action: () => void) => () => {
    editor.tf.collapse({ edge: 'focus' });
    action();
    editor.tf.focus();
  };

  return (
    <DropdownMenuContent
      align='start'
      collisionPadding={8}
      onMouseDown={keepSelection}
      className={menuContentClass}
      aria-label={`${isRow ? 'Row' : 'Column'} ${(isRow ? active.row : active.col) + 1} actions`}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        editor.tf.focus();
      }}
    >
      <DropdownMenuGroup>
        <DropdownMenuItem
          onSelect={run(() =>
            isRow
              ? tf.insert.tableRow({ before: true })
              : tf.insert.tableColumn({ before: true })
          )}
        >
          {isRow ? <ArrowUp /> : <ArrowLeft />}
          <span className='ml-2'>
            {isRow ? 'Insert row above' : 'Insert column left'}
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={run(() =>
            isRow ? tf.insert.tableRow() : tf.insert.tableColumn()
          )}
        >
          {isRow ? <ArrowDown /> : <ArrowRight />}
          <span className='ml-2'>
            {isRow ? 'Insert row below' : 'Insert column right'}
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem
          className={destructiveClass}
          disabled={last}
          onSelect={run(() =>
            isRow ? tf.remove.tableRow() : tf.remove.tableColumn()
          )}
        >
          <XIcon />
          <span className='ml-2'>{isRow ? 'Delete row' : 'Delete column'}</span>
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        className={destructiveClass}
        onSelect={run(() => tf.remove.table())}
      >
        <Trash2Icon />
        <span className='ml-2'>Delete table</span>
      </DropdownMenuItem>
    </DropdownMenuContent>
  );
}
