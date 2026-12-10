import type { Value } from '@udecode/plate';
import { createPlateEditor } from '@udecode/plate/react';
import type { KeyboardEvent } from 'react';
import { describe, expect, it } from 'vitest';
import { createEditorPlugins } from './editor-plugins';

const table = (cellType: 'td' | 'th'): Value => [
  {
    type: 'table',
    children: [
      {
        type: 'tr',
        children: [
          {
            type: cellType,
            children: [{ type: 'p', children: [{ text: 'Price' }] }],
          },
        ],
      },
    ],
  },
];

const CELL = [0, 0, 0];
const TEXT = [...CELL, 0, 0];

const editorAtEndOfCell = (cellType: 'td' | 'th' = 'td') => {
  const editor = createPlateEditor({
    plugins: createEditorPlugins(),
    value: table(cellType),
  });
  editor.tf.select({ path: TEXT, offset: 'Price'.length });
  return editor;
};

const cellBlocks = (editor: ReturnType<typeof editorAtEndOfCell>) =>
  editor.api.node(CELL)?.[0].children;

describe('a table cell never holds more than the one block the serializer writes', () => {
  it.each(['td', 'th'] as const)(
    'Enter in a %s starts a new line in the same block',
    (cellType) => {
      const editor = editorAtEndOfCell(cellType);
      editor.currentKeyboardEvent = { key: 'Enter' } as KeyboardEvent;
      editor.tf.insertBreak();
      editor.tf.insertText('(incl. GST)');

      expect(cellBlocks(editor)).toMatchObject([
        { type: 'p', children: [{ text: 'Price\n(incl. GST)' }] },
      ]);
    }
  );

  it('a multi-paragraph paste joins its paragraphs with newlines', () => {
    const editor = editorAtEndOfCell();
    editor.tf.insertFragment([
      { type: 'p', children: [{ text: ' A' }] },
      { type: 'p', children: [{ text: 'B' }] },
      { type: 'h2', children: [{ text: 'C' }] },
    ]);

    expect(cellBlocks(editor)).toMatchObject([
      { type: 'p', children: [{ text: 'Price A\nB\nC' }] },
    ]);
  });
});
