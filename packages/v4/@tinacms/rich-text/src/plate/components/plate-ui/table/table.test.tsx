import type React from 'react';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TElement, Value } from '@udecode/plate';
import { Plate, PlateContent, usePlateEditor } from '@udecode/plate/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditorPlugins } from '../../../plugins/editor-plugins';
import { Components } from '../../../plugins/ui/components';
import { ToolbarProvider } from '../../../toolbar/toolbar-provider';
import { TooltipProvider } from '../tooltip';
import { DropdownMenu, DropdownMenuContent } from '../dropdown-menu';
import { TableInsertSubMenu } from './table-dropdown-menu';

type HarnessEditor = ReturnType<typeof usePlateEditor>;

const cell = (text: string, type: 'td' | 'th' = 'td') => ({
  type,
  children: [{ type: 'p', children: [{ text }] }],
});

const grid = (rows: number, cols: number): Value => [
  {
    type: 'table',
    children: Array.from({ length: rows }, (_, r) => ({
      type: 'tr',
      children: Array.from({ length: cols }, (_, c) =>
        cell(`r${r + 1}c${c + 1}`)
      ),
    })),
  },
  { type: 'p', children: [{ text: 'after' }] },
];

const Harness = ({
  value,
  readOnly,
  onEditor,
  extra,
}: {
  extra?: React.ReactNode;
  value: Value;
  readOnly: boolean;
  onEditor: (editor: HarnessEditor) => void;
}) => {
  const editor = usePlateEditor({
    plugins: createEditorPlugins({}),
    value,
    components: Components(),
  });
  onEditor(editor);
  return (
    <TooltipProvider>
      <ToolbarProvider templates={[]} overrides={undefined}>
        <Plate editor={editor} readOnly={readOnly}>
          <PlateContent />
          {extra}
        </Plate>
      </ToolbarProvider>
    </TooltipProvider>
  );
};

const mount = (value: Value, readOnly = false, extra?: React.ReactNode) => {
  const ref: { editor?: HarnessEditor } = {};
  render(
    <Harness
      value={value}
      readOnly={readOnly}
      extra={extra}
      onEditor={(editor) => {
        ref.editor = editor;
      }}
    />
  );
  if (!ref.editor) throw new Error('harness did not expose an editor');
  return ref.editor;
};

const caretIn = async (editor: HarnessEditor, path: number[], offset = 0) => {
  await act(async () => {
    editor.tf.select({ path, offset });
  });
};

const rowCount = () => document.querySelectorAll('tr').length;
const colCount = () => document.querySelectorAll('tr:first-child > td').length;

afterEach(cleanup);

describe('table handles', () => {
  it('names the caret row and column', async () => {
    const editor = mount(grid(3, 3));
    await caretIn(editor, [0, 1, 0, 0, 0]);
    expect(
      await screen.findByRole('button', { name: 'Row 2 actions' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Column 1 actions' })
    ).toBeInTheDocument();
  });

  it('inserts a row below from the row menu', async () => {
    const user = userEvent.setup();
    const editor = mount(grid(3, 3));
    await caretIn(editor, [0, 1, 0, 0, 0]);
    await user.click(
      await screen.findByRole('button', { name: 'Row 2 actions' })
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Insert row below' })
    );
    expect(rowCount()).toBe(4);
  });

  it('adds a row and a column from the dashed buttons', async () => {
    const user = userEvent.setup();
    const editor = mount(grid(3, 3));
    await caretIn(editor, [0, 0, 0, 0, 0]);
    await user.click(await screen.findByRole('button', { name: 'Add a row' }));
    expect(rowCount()).toBe(4);
    await user.click(screen.getByRole('button', { name: 'Add a column' }));
    expect(colCount()).toBe(4);
  });

  it('disables deleting the last row and the last column', async () => {
    const user = userEvent.setup();
    const editor = mount(grid(1, 1));
    await caretIn(editor, [0, 0, 0, 0, 0]);
    await user.click(
      await screen.findByRole('button', { name: 'Row 1 actions' })
    );
    expect(
      await screen.findByRole('menuitem', { name: 'Delete row' })
    ).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Column 1 actions' }));
    expect(
      await screen.findByRole('menuitem', { name: 'Delete column' })
    ).toHaveAttribute('aria-disabled', 'true');
  });

  it('disables Delete row when deleting would leave only the header row', async () => {
    const user = userEvent.setup();
    const editor = mount(grid(2, 2));
    await caretIn(editor, [0, 1, 0, 0, 0]);
    await user.click(
      await screen.findByRole('button', { name: 'Row 2 actions' })
    );
    expect(
      await screen.findByRole('menuitem', { name: 'Delete row' })
    ).toHaveAttribute('aria-disabled', 'true');
  });

  it('keeps Delete row enabled with two body rows', async () => {
    const user = userEvent.setup();
    const editor = mount(grid(3, 2));
    await caretIn(editor, [0, 1, 0, 0, 0]);
    await user.click(
      await screen.findByRole('button', { name: 'Row 2 actions' })
    );
    expect(
      await screen.findByRole('menuitem', { name: 'Delete row' })
    ).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('pins Add a column beside the table scroll box, not inside the scrolling content', async () => {
    const editor = mount(grid(2, 3));
    await caretIn(editor, [0, 0, 0, 0, 0]);
    const add = await screen.findByRole('button', { name: 'Add a column' });
    const scrollBox = document.querySelector('[data-slot=table-scroll]');
    expect(scrollBox).not.toBeNull();
    expect(scrollBox).not.toContainElement(add);
    expect(scrollBox?.parentElement).toContainElement(add);
    expect(scrollBox).toContainElement(document.querySelector('table'));
  });

  it('marks selected cells with aria-selected, colSpan and rowSpan', async () => {
    const editor = mount(grid(2, 2));
    await caretIn(editor, [0, 0, 0, 0, 0]);
    await act(async () => {
      editor.tf.select({
        anchor: { path: [0, 0, 0, 0, 0], offset: 0 },
        focus: { path: [0, 1, 1, 0, 0], offset: 1 },
      });
    });
    const tds = document.querySelectorAll('td');
    expect(tds[0]).toHaveAttribute('aria-selected', 'true');
    expect(tds[0]).toHaveAttribute('colspan', '1');
    expect(tds[0]).toHaveAttribute('rowspan', '1');
  });

  it('hides the handles when the caret leaves the table', async () => {
    const editor = mount(grid(2, 2));
    await caretIn(editor, [0, 0, 0, 0, 0]);
    await screen.findByRole('button', { name: 'Row 1 actions' });
    await caretIn(editor, [1, 0]);
    expect(screen.queryByRole('button', { name: /actions$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a row' })).toBeNull();
  });

  it('draws no handles when read-only', async () => {
    const editor = mount(grid(2, 2), true);
    await caretIn(editor, [0, 0, 0, 0, 0]);
    expect(screen.queryByRole('button', { name: /actions$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a row' })).toBeNull();
  });
});

const selectRange = async (
  editor: HarnessEditor,
  anchor: number[],
  focus: number[]
) => {
  await act(async () => {
    editor.tf.select({
      anchor: { path: anchor, offset: 0 },
      focus: { path: focus, offset: 1 },
    });
  });
};

const menuItemNames = () =>
  screen.getAllByRole('menuitem').map((item) => item.textContent);

describe('table actions markdown can save', () => {
  it('offers no cell action that a markdown table cannot store', async () => {
    const user = userEvent.setup();
    const editor = mount(grid(3, 3));
    await selectRange(editor, [0, 0, 0, 0, 0], [0, 1, 0, 0, 0]);
    await user.click(
      await screen.findByRole('button', { name: /^Row \d+ actions$/ })
    );
    await screen.findByRole('menuitem', { name: 'Delete table' });
    expect(menuItemNames()).toEqual([
      'Insert row above',
      'Insert row below',
      'Delete row',
      'Delete table',
    ]);
    await user.keyboard('{Escape}');
    await user.click(
      screen.getByRole('button', { name: /^Column \d+ actions$/ })
    );
    await screen.findByRole('menuitem', { name: 'Delete table' });
    expect(menuItemNames()).toEqual([
      'Insert column left',
      'Insert column right',
      'Delete column',
      'Delete table',
    ]);
  });

  it('keeps every row a full set of single cells after row and column actions on a range', async () => {
    const user = userEvent.setup();
    const editor = mount(grid(3, 3));
    await selectRange(editor, [0, 0, 0, 0, 0], [0, 1, 1, 0, 0]);
    await user.click(
      await screen.findByRole('button', { name: /^Row \d+ actions$/ })
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Insert row below' })
    );
    await selectRange(editor, [0, 0, 0, 0, 0], [0, 1, 1, 0, 0]);
    await user.click(
      await screen.findByRole('button', { name: /^Column \d+ actions$/ })
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Insert column right' })
    );
    const [table] = editor.children;
    expect(table.children).toHaveLength(4);
    for (const row of table.children as TElement[]) {
      expect(row.children).toHaveLength(4);
      for (const cell of row.children) {
        expect(cell).not.toHaveProperty('colSpan');
        expect(cell).not.toHaveProperty('rowSpan');
      }
    }
  });
});

describe('table size grid', () => {
  it('inserts a table of the size the arrow keys pick', async () => {
    const user = userEvent.setup();
    const editor = mount([{ type: 'p', children: [{ text: 'x' }] }]);
    await caretIn(editor, [0, 0]);
    const Menu = () => (
      <DropdownMenu open modal={false}>
        <DropdownMenuContent>
          <TableInsertSubMenu />
        </DropdownMenuContent>
      </DropdownMenu>
    );
    render(<Menu />);
    const trigger = await screen.findByRole('menuitem', { name: 'Table' });
    trigger.focus();
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowDown}');
    expect(
      await within(document.body).findByRole('menuitem', {
        name: 'Insert a 3 by 3 table',
      })
    ).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(rowCount()).toBe(3);
    expect(colCount()).toBe(3);
  });

  it('puts the grid inside the menu on a phone instead of a side submenu', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      mount(
        [{ type: 'p', children: [{ text: 'x' }] }],
        false,
        <DropdownMenu open modal={false}>
          <DropdownMenuContent>
            <TableInsertSubMenu />
          </DropdownMenuContent>
        </DropdownMenu>
      );
      expect(
        await screen.findByRole('menuitem', { name: 'Insert a 2 by 2 table' })
      ).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Table' })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
