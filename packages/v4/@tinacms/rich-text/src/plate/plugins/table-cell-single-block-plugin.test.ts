import type { Descendant, Value } from '@udecode/plate';
import { createPlateEditor } from '@udecode/plate/react';
import { describe, expect, it } from 'vitest';
import { createEditorPlugins } from './editor-plugins';

const table = (cellType: 'td' | 'th', leaf: Descendant): Value => [
  {
    type: 'table',
    children: [
      {
        type: 'tr',
        children: [
          { type: cellType, children: [{ type: 'p', children: [leaf] }] },
        ],
      },
    ],
  },
];

const CELL = [0, 0, 0];
const TEXT = [...CELL, 0, 0];

const editorInCell = ({
  cellType = 'td',
  leaf = { text: 'Price' },
  offset = 'Price'.length,
}: {
  cellType?: 'td' | 'th';
  leaf?: Descendant;
  offset?: number;
} = {}) => {
  const editor = createPlateEditor({
    plugins: createEditorPlugins(),
    value: table(cellType, leaf),
  });
  editor.tf.select({ path: TEXT, offset });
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
      leaf: { text: 'npm i', code: true },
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
      leaf: { text: 'npm i', code: true },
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
