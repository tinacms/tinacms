import type { Descendant, Value } from '@udecode/plate';
import { createPlateEditor } from '@udecode/plate/react';
import { describe, expect, it } from 'vitest';
import { createEditorPlugins } from './editor-plugins';

const table = (cellType: 'td' | 'th', leaves: Descendant[]): Value => [
  {
    type: 'table',
    children: [
      {
        type: 'tr',
        children: [
          { type: cellType, children: [{ type: 'p', children: leaves }] },
          {
            type: cellType,
            children: [{ type: 'p', children: [{ text: 'Total' }] }],
          },
        ],
      },
    ],
  },
];

const ROW = [0, 0];
const CELL = [...ROW, 0];

const editorInCell = ({
  cellType = 'td',
  leaves = [{ text: 'Price' }],
  leafIndex = 0,
  offset = 'Price'.length,
}: {
  cellType?: 'td' | 'th';
  leaves?: Descendant[];
  leafIndex?: number;
  offset?: number;
} = {}) => {
  const editor = createPlateEditor({
    plugins: createEditorPlugins(),
    value: table(cellType, leaves),
  });
  editor.tf.select({ path: [...CELL, 0, leafIndex], offset });
  return editor;
};

const cellBlocks = (editor: ReturnType<typeof editorInCell>) =>
  editor.api.node(CELL)?.[0].children;

describe('a table cell never holds more than the one block the serializer writes', () => {
  it.each(['td', 'th'] as const)(
    'Enter in a %s starts a new line in the same block',
    (cellType) => {
      const editor = editorInCell({ cellType });
      editor.tf.insertBreak();
      editor.tf.insertText('(incl. GST)');

      expect(cellBlocks(editor)).toMatchObject([
        { type: 'p', children: [{ text: 'Price\n(incl. GST)' }] },
      ]);
    }
  );

  it('a soft break (Shift+Enter) after inline code puts the new line outside the code', () => {
    const editor = editorInCell({
      leaves: [
        { text: 'a', code: true },
        { text: 'b', bold: true },
      ],
      offset: 1,
    });
    editor.tf.insertSoftBreak();
    editor.tf.insertText('X');

    expect(cellBlocks(editor)).toMatchObject([
      {
        type: 'p',
        children: [
          { text: 'a', code: true },
          { text: '\nX' },
          { text: 'b', bold: true },
        ],
      },
    ]);
  });

  it('Enter at the start of a cell keeps the caret before the text', () => {
    const editor = editorInCell({ offset: 0 });
    editor.tf.insertBreak();
    editor.tf.insertText('S');

    expect(cellBlocks(editor)).toMatchObject([
      { type: 'p', children: [{ text: '\nSPrice' }] },
    ]);
  });

  it('Enter after inline code puts the new line outside the code', () => {
    const editor = editorInCell({
      leaves: [{ text: 'npm i', code: true }],
      offset: 'npm i'.length,
    });
    editor.tf.insertBreak();
    editor.tf.insertText('then build');

    expect(cellBlocks(editor)).toMatchObject([
      {
        type: 'p',
        children: [{ text: 'npm i', code: true }, { text: '\nthen build' }],
      },
    ]);
  });

  it('Enter inside inline code keeps the caret in the code after the new line', () => {
    const editor = editorInCell({
      leaves: [{ text: 'npm i', code: true }],
      offset: 'npm'.length,
    });
    editor.tf.insertBreak();
    editor.tf.insertText('X');

    expect(cellBlocks(editor)).toMatchObject([
      {
        type: 'p',
        children: [
          { text: 'npm', code: true },
          { text: '\n' },
          { text: 'X i', code: true },
        ],
      },
    ]);
  });

  it('Enter at the start of inline code puts the new line before the code', () => {
    const editor = editorInCell({
      leaves: [{ text: 'Run ' }, { text: 'npm i', code: true }],
      leafIndex: 1,
      offset: 0,
    });
    editor.tf.insertBreak();
    editor.tf.insertText('X');

    expect(cellBlocks(editor)).toMatchObject([
      {
        type: 'p',
        children: [{ text: 'Run \n' }, { text: 'Xnpm i', code: true }],
      },
    ]);
  });

  it('Enter at the end of inline code types plain text, not the next mark', () => {
    const editor = editorInCell({
      leaves: [
        { text: 'a', code: true },
        { text: 'b', bold: true },
      ],
      offset: 1,
    });
    editor.tf.insertBreak();
    editor.tf.insertText('X');

    expect(cellBlocks(editor)).toMatchObject([
      {
        type: 'p',
        children: [
          { text: 'a', code: true },
          { text: '\nX' },
          { text: 'b', bold: true },
        ],
      },
    ]);
  });

  it('Enter after coloured text starts the next line without the colour', () => {
    const colours = { textColor: '#CC4141', highlight: true };
    const editor = editorInCell({
      leaves: [{ text: 'Price', bold: true, ...colours }],
    });
    editor.tf.insertBreak();
    editor.tf.insertText('X');

    expect(cellBlocks(editor)).toEqual([
      expect.objectContaining({
        children: [
          { text: 'Price', bold: true, ...colours },
          { text: '\n' },
          { text: 'X', bold: true },
        ],
      }),
    ]);
  });

  it('Enter with a selection across two cells clears them in place', () => {
    const editor = editorInCell({ offset: 2 });
    editor.tf.select({
      anchor: { path: [...CELL, 0, 0], offset: 2 },
      focus: { path: [...ROW, 1, 0, 0], offset: 2 },
    });
    editor.tf.insertBreak();

    expect([0, 1].map((cell) => editor.api.string([...ROW, cell]))).toEqual([
      '',
      '\n',
    ]);
  });

  it('a multi-paragraph paste joins its paragraphs with unmarked newlines', () => {
    const editor = editorInCell();
    editor.tf.insertFragment([
      { type: 'p', children: [{ text: ' A', code: true }] },
      { type: 'p', children: [{ text: 'B' }] },
      { type: 'h2', children: [{ text: 'C' }] },
    ]);

    expect(cellBlocks(editor)).toMatchObject([
      {
        type: 'p',
        children: [
          { text: 'Price' },
          { text: ' A', code: true },
          { text: '\nB\nC' },
        ],
      },
    ]);
  });
});
