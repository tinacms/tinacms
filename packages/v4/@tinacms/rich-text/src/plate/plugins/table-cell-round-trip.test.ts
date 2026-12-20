import { parseMDX, serializeMDX } from '@tinacms/mdx';
import {
  type Descendant,
  ElementApi,
  NodeApi,
  type TElement,
} from '@udecode/plate';
import { createPlateEditor } from '@udecode/plate/react';
import { describe, expect, it } from 'vitest';
import { createEditorPlugins } from './editor-plugins';

type Field = Parameters<typeof parseMDX>[1];
type Root = Parameters<typeof serializeMDX>[0];
type CellType = 'th' | 'td';

const MDX: Field = { name: 'body', type: 'rich-text' };
const MARKDOWN: Field = { ...MDX, parser: { type: 'markdown' } };

const CELL = { th: [0, 0, 0], td: [0, 1, 0] };

const load = (source: string, field: Field) =>
  parseMDX(source, field, (url) => url).children as TElement[];

const editorInCell = (cellType: CellType, content: string, field: Field) => {
  const contentOf = (type: CellType) => (type === cellType ? content : 'A');
  const editor = createPlateEditor({
    plugins: createEditorPlugins(),
    value: load(
      `| ${contentOf('th')} | B |\n| --- | --- |\n| ${contentOf('td')} | C |\n`,
      field
    ),
  });
  editor.tf.select(CELL[cellType], { edge: 'end' });
  return editor;
};

type CellEditor = ReturnType<typeof editorInCell>;

const type = (editor: CellEditor, keys: string) => {
  for (const key of keys) {
    if (key === '\n') editor.tf.insertBreak();
    else editor.tf.insertText(key);
  }
};

const save = (children: Descendant[], field: Field) => {
  const saved = serializeMDX(
    { type: 'root', children } as Root,
    field,
    (url) => url
  );
  if (typeof saved !== 'string') throw new Error('nothing was written');
  return saved;
};

const cellTexts = ([table]: Descendant[]) =>
  ElementApi.isElement(table)
    ? table.children.map((row) =>
        ElementApi.isElement(row) ? row.children.map(NodeApi.string) : []
      )
    : [];

interface Case {
  name: string;
  content?: string;
  edit: (editor: CellEditor) => void;
  saved: string;
}

const CASES: Case[] = [
  {
    name: 'Enter with code turned on and nothing typed yet',
    content: 'Run',
    edit: (editor) => {
      editor.tf.addMark('code', true);
      type(editor, '\nit');
    },
    saved: 'Run&#xA;it',
  },
  {
    name: 'backticks typed around two lines',
    edit: (editor) => type(editor, '`npm i\nnpm t`'),
    saved: '`npm i`&#xA;`npm t`',
  },
  {
    name: 'code applied to a selection that spans a new line',
    content: 'npm i&#xA;npm t',
    edit: (editor) => {
      editor.tf.select(editor.api.block()?.[1]);
      editor.tf.addMark('code', true);
    },
    saved: '`npm i`&#xA;`npm t`',
  },
  {
    name: 'a paste with new lines at the start, middle and end of code',
    edit: (editor) =>
      editor.tf.insertFragment([
        { type: 'p', children: [{ text: '\na\n\nb\n', code: true }] },
      ]),
    saved: '&#xA;`a`&#xA;&#xA;`b`&#xA;',
  },
  {
    name: 'Enter inside code, then more code',
    content: '`npm i`',
    edit: (editor) => {
      editor.tf.move({ distance: ' i'.length, reverse: true });
      type(editor, '\n\nx');
    },
    saved: '`npm`&#xA;&#xA;`x i`',
  },
  {
    name: 'Enter at the end of bold text',
    content: '**Price**',
    edit: (editor) => type(editor, '\n'),
    saved: '**Price**&#xA;',
  },
  {
    name: 'Enter at the start of bold text',
    content: '**Price**',
    edit: (editor) => {
      editor.tf.move({ distance: 'Price'.length, reverse: true });
      type(editor, '\n');
    },
    saved: '&#xA;**Price**',
  },
  {
    name: 'Enter twice in bold text, then more text',
    content: '**Price**',
    edit: (editor) => type(editor, '\n\nmore'),
    saved: '**Price**&#xA;&#xA;**more**',
  },
  {
    name: 'Enter in text that is bold and code',
    content: '**`ab`**',
    edit: (editor) => {
      editor.tf.move({ reverse: true });
      type(editor, '\n');
    },
    saved: '**`a`**&#xA;**`b`**',
  },
  {
    name: 'Enter at the end of text that is italic and struck through',
    content: '*~~old~~*',
    edit: (editor) => type(editor, '\n'),
    saved: '*~~old~~*&#xA;',
  },
  {
    name: 'Enter in the code of a link',
    content: 'see [`ab`](/x)',
    edit: (editor) => {
      editor.tf.move({ reverse: true });
      type(editor, '\n');
    },
    saved: 'see [`a`&#xA;`b`](/x)',
  },
];

describe.each([
  ['.mdx', MDX],
  ['.md', MARKDOWN],
])('a new line in a table cell survives a save to %s', (_format, field) => {
  describe.each(['th', 'td'] as const)('in a %s', (cellType) => {
    it.each(CASES)('$name', ({ content = '', edit, saved }) => {
      const editor = editorInCell(cellType, content, field);
      edit(editor);

      const source = save(editor.children, field);
      expect(source).toContain(`| ${saved} `);

      const reloaded = load(source, field);
      expect(cellTexts(reloaded)).toEqual(cellTexts(editor.children));
      expect(save(reloaded, field)).toBe(source);
    });
  });
});

describe('undo after a new line leaves a mark', () => {
  it('restores the cell and redo writes the same table', () => {
    const editor = editorInCell('td', 'Run', MDX);
    const before = cellTexts(editor.children);
    type(editor, ' `npm i\nnpm t`');
    const after = save(editor.children, MDX);

    while (editor.history.undos.length > 0) editor.tf.undo();
    expect(cellTexts(editor.children)).toEqual(before);

    while (editor.history.redos.length > 0) editor.tf.redo();
    expect(save(editor.children, MDX)).toBe(after);
  });
});
