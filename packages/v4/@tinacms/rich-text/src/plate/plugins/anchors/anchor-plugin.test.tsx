import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Descendant, Point } from '@udecode/plate';
import type { PlateEditor } from '@udecode/plate/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  anchorNodesOf,
  bannerTemplate,
  blockEmbed,
  inlineEmbed,
  blockValue,
  inlineValue,
  paragraph,
  picture,
  renderAnchorEditor,
  stubEditorDom,
  words,
} from '../../../test/embed-harness';
import {
  ANCHOR_KEY,
  EMBED_BLOCK_TYPE,
  EMBED_INLINE_TYPE,
  type RichTextNode,
  type RichTextValue,
  anchorKeyOf,
} from '../../../value';
import { insertMDX } from '../create-mdx-plugins';

stubEditorDom();

afterEach(() => {
  vi.restoreAllMocks();
});

const keysOf = (value: RichTextValue) =>
  anchorNodesOf(value).map((node) => anchorKeyOf(node));

const selectCard = async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /^Banner embed/ }));
  await screen.findByRole('toolbar', { name: 'Banner' });
};

describe('minting keys', () => {
  it('gives an inserted embed a fresh, non-numeric key and no values', async () => {
    const user = userEvent.setup();
    const { latest, onChange } = renderAnchorEditor({ value: blockValue });

    await user.click(screen.getByText('after'));
    await user.click(screen.getByRole('button', { name: 'Insert' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Banner' }));

    await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
    const fresh = keysOf(latest()).find((key) => key !== 'anchor-0');
    expect(fresh).toMatch(/^anchor-[a-z0-9]+$/);
    expect(Number.isNaN(Number(fresh))).toBe(true);
    const node = anchorNodesOf(latest()).find(
      (item) => anchorKeyOf(item) === fresh
    );
    expect(node).not.toHaveProperty('props');
    expect(onChange.mock.lastCall?.[0]).not.toHaveProperty(fresh as string);
  });

  it('avoids a key the host still holds for a removed anchor', async () => {
    const { latest, editor } = renderAnchorEditor({
      value: { ...blockValue, 'anchor-i': { heading: 'Removed' } },
    });
    let calls = 0;
    vi.spyOn(Math, 'random').mockImplementation(() =>
      calls++ < 2 ? 0.5 : 0.25
    );

    act(() => {
      editor().tf.insertNodes(
        { type: EMBED_BLOCK_TYPE, name: 'Banner', children: [{ text: '' }] },
        { at: [3] }
      );
    });

    await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
    expect(keysOf(latest())).toEqual(['anchor-0', 'anchor-9']);
  });

  describe('with a card selected', () => {
    const insertFromMenu = async (name: string) => {
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Insert' }));
      await user.click(await screen.findByRole('menuitem', { name }));
    };

    it('adds a block template as a new card after the selected card', async () => {
      const { latest } = renderAnchorEditor({ value: blockValue });
      await selectCard();
      await insertFromMenu('Banner');

      await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
      expect(latest().children[1]).toMatchObject({
        name: 'Banner',
        [ANCHOR_KEY]: 'anchor-0',
      });
      expect(latest().children[2]).toMatchObject({ type: EMBED_BLOCK_TYPE });
      expect(latest()['anchor-0']).toEqual({ heading: 'Hello' });
    });

    it('adds an inline template in a new paragraph after the selected card', async () => {
      const { latest } = renderAnchorEditor({ value: blockValue });
      await selectCard();
      await insertFromMenu('Call to action');

      await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
      expect(latest().children[1]).toMatchObject({
        name: 'Banner',
        [ANCHOR_KEY]: 'anchor-0',
      });
      expect(latest().children[2]).toMatchObject({ type: 'p' });
      expect(
        anchorNodesOf({ ...latest(), children: [latest().children[2]] })
      ).toMatchObject([{ type: EMBED_INLINE_TYPE, name: 'Cta' }]);
    });

    const pictureThenCard: RichTextValue = {
      type: 'root',
      children: [
        paragraph(words('Intro.')),
        paragraph(picture('anchor-p')),
        blockEmbed('anchor-1'),
      ],
      'anchor-p': { url: 'cat.png' },
      'anchor-1': { heading: 'Kept' },
    };
    const selectPicture = async () => {
      const user = userEvent.setup();
      await user.click(
        screen.getByRole('button', { name: 'cat.png, picture' })
      );
      await screen.findByRole('toolbar', { name: 'Picture' });
    };

    it.each([
      ['a block template', 'Banner'],
      ['an inline template', 'Call to action'],
    ])(
      'adds %s after a selected picture and keeps the card after it',
      async (_kind, name) => {
        const { latest } = renderAnchorEditor({ value: pictureThenCard });
        await selectPicture();
        await insertFromMenu(name);

        await waitFor(() => expect(keysOf(latest())).toHaveLength(3));
        const keys = keysOf(latest());
        expect(keys[0]).toBe('anchor-p');
        expect(keys[2]).toBe('anchor-1');
        expect(latest()['anchor-1']).toEqual({ heading: 'Kept' });
      }
    );

    it('keeps a selected picture that is the last block', async () => {
      const { latest } = renderAnchorEditor({
        value: {
          ...pictureThenCard,
          children: pictureThenCard.children.slice(0, 2),
        },
      });
      await selectPicture();
      await insertFromMenu('Banner');

      await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
      expect(keysOf(latest())[0]).toBe('anchor-p');
    });

    it('keeps a card after a selected chip at the end of a line', async () => {
      const user = userEvent.setup();
      const { latest } = renderAnchorEditor({
        value: {
          type: 'root',
          children: [
            paragraph(words('Text '), inlineEmbed('anchor-0')),
            blockEmbed('anchor-1'),
          ],
          'anchor-0': { heading: 'Chip' },
          'anchor-1': { heading: 'Kept' },
        },
      });
      await user.click(
        screen.getByRole('button', { name: /^Call to action embed/ })
      );
      await screen.findByRole('toolbar', { name: 'Call to action' });
      await insertFromMenu('Banner');

      await waitFor(() => expect(keysOf(latest())).toHaveLength(3));
      expect(keysOf(latest())[2]).toBe('anchor-1');
      expect(latest()['anchor-1']).toEqual({ heading: 'Kept' });
    });

    it('adds an inline template on the same line after a chip that ends it', async () => {
      const user = userEvent.setup();
      const { latest } = renderAnchorEditor({
        value: {
          type: 'root',
          children: [paragraph(words('Text '), inlineEmbed('anchor-0'))],
          'anchor-0': { heading: 'Chip' },
        },
      });
      await user.click(
        screen.getByRole('button', { name: /^Call to action embed/ })
      );
      await screen.findByRole('toolbar', { name: 'Call to action' });
      await insertFromMenu('Call to action');

      await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
      expect(latest().children).toHaveLength(1);
    });

    it('keeps a mark picked from a menu for the next typed text', async () => {
      const user = userEvent.setup();
      const { latest, editor } = renderAnchorEditor({ value: blockValue });
      act(() => {
        editor().tf.focus();
        editor().tf.select(editor().api.end([2]));
      });
      await user.click(screen.getByRole('button', { name: 'More formatting' }));
      await user.click(
        await screen.findByRole('menuitemcheckbox', { name: /Strikethrough/ })
      );
      act(() => editor().tf.insertText('XY'));

      await waitFor(() =>
        expect(latest().children[2]).toMatchObject({
          children: [{ text: 'after' }, { text: 'XY', strikethrough: true }],
        })
      );
    });

    it('selects a chip added after a selected block card, and Undo takes it out whole', async () => {
      const { latest, editor } = renderAnchorEditor({ value: blockValue });
      await selectCard();
      await insertFromMenu('Call to action');

      expect(
        await screen.findByRole('toolbar', { name: 'Call to action' })
      ).toBeInTheDocument();
      act(() => editor().undo());
      await waitFor(() => expect(latest().children).toHaveLength(3));
    });

    it('adds a template after a selected chip and keeps the chip', async () => {
      const user = userEvent.setup();
      const { latest } = renderAnchorEditor({ value: inlineValue });
      await user.click(
        screen.getByRole('button', { name: /^Call to action embed/ })
      );
      await screen.findByRole('toolbar', { name: 'Call to action' });
      await insertFromMenu('Call to action');

      await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
      expect(keysOf(latest())[0]).toBe('anchor-0');
      expect(latest()['anchor-0']).toEqual({ heading: 'Sign up' });
    });
  });

  it('reports no change for a click that only selects a card', async () => {
    const { onChange } = renderAnchorEditor({ value: blockValue });
    await selectCard();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('copy and paste', () => {
  const copyCard = (
    editor: ReturnType<ReturnType<typeof renderAnchorEditor>['editor']>
  ) => editor.api.getFragment();

  it('puts the card with its values, and no key, on the clipboard', async () => {
    const { editor } = renderAnchorEditor({ value: blockValue });
    await selectCard();

    const [copied] = copyCard(editor());
    expect(copied).toMatchObject({
      type: EMBED_BLOCK_TYPE,
      props: { heading: 'Hello' },
    });
    expect(copied).not.toHaveProperty(ANCHOR_KEY);
  });

  it('gives two pasted copies their own keys and their own values', async () => {
    const { latest, editor } = renderAnchorEditor({ value: blockValue });
    await selectCard();
    const fragment = copyCard(editor());

    for (const _ of [1, 2]) {
      act(() => {
        editor().tf.select(editor().api.end([0]));
        editor().tf.insertFragment(fragment);
      });
    }

    await waitFor(() => expect(keysOf(latest())).toHaveLength(3));
    const keys = keysOf(latest());
    expect(new Set(keys).size).toBe(3);
    const [, first, second] = keys as string[];
    expect(latest()[first]).toEqual({ heading: 'Hello' });
    expect(latest()[second]).toEqual({ heading: 'Hello' });
    expect(latest()[first]).not.toBe(latest()[second]);
  });

  it.each([
    ['at the end of a line', [0]],
    ['at the end of the body', [2]],
  ])(
    'leaves the caret after a pasted card %s, so a second paste adds a copy',
    async (_where, path) => {
      const { latest, editor } = renderAnchorEditor({ value: blockValue });
      await selectCard();
      const fragment = copyCard(editor());

      act(() => {
        editor().tf.select(editor().api.end(path));
        editor().tf.insertFragment(fragment);
      });
      act(() => {
        editor().tf.insertFragment(fragment);
      });

      await waitFor(() => expect(keysOf(latest())).toHaveLength(3));
    }
  );

  it.each([
    ['the last block', 2],
    ['a card with text after it', 3],
  ])(
    'pastes after a selected card that is %s, and Undo takes the paste out in one step',
    async (_where, count) => {
      const { latest, editor } = renderAnchorEditor({
        value: { ...blockValue, children: blockValue.children.slice(0, count) },
      });
      await selectCard();
      const fragment = copyCard(editor());

      act(() => {
        editor().tf.insertFragment(fragment);
      });

      await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
      expect(keysOf(latest())[0]).toBe('anchor-0');
      expect(latest().children[1]).toMatchObject({ [ANCHOR_KEY]: 'anchor-0' });
      expect(latest().children[2]).toMatchObject({ type: EMBED_BLOCK_TYPE });
      act(() => editor().undo());
      await waitFor(() => expect(keysOf(latest())).toEqual(['anchor-0']));
      expect(latest().children.slice(0, count)).toMatchObject(
        blockValue.children.slice(0, count)
      );
    }
  );

  it('pastes a copied chip from the clipboard right after a selected chip that ends its line', async () => {
    const user = userEvent.setup();
    const { latest, editor } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [paragraph(words('Text '), inlineEmbed('anchor-0'))],
        'anchor-0': { heading: 'Chip' },
      },
    });
    const chip = screen.getByRole('button', { name: /^Call to action embed/ });
    await user.click(chip);
    await screen.findByRole('toolbar', { name: 'Call to action' });
    const clipboard = new DataTransfer();
    clipboard.setData(
      'application/x-slate-fragment',
      window.btoa(encodeURIComponent(JSON.stringify(copyCard(editor()))))
    );

    fireEvent.paste(screen.getByRole('textbox', { name: 'Body' }), {
      clipboardData: clipboard,
    });

    await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
    expect(latest().children).toHaveLength(1);
    expect(keysOf(latest())[0]).toBe('anchor-0');
  });

  it('pastes a chip right after a selected chip on its line', async () => {
    const user = userEvent.setup();
    const { latest, editor } = renderAnchorEditor({ value: inlineValue });
    await user.click(
      screen.getByRole('button', { name: /^Call to action embed/ })
    );
    await screen.findByRole('toolbar', { name: 'Call to action' });
    const fragment = editor().api.getFragment();

    act(() => {
      editor().tf.insertFragment(fragment);
    });

    await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
    expect(latest().children).toHaveLength(1);
    expect(keysOf(latest())[0]).toBe('anchor-0');
  });

  it('keeps the key of a card cut and pasted in the same field', async () => {
    const { latest, onChange, editor } = renderAnchorEditor({
      value: blockValue,
    });
    await selectCard();
    const fragment = copyCard(editor());

    act(() => {
      editor().tf.removeNodes({ at: [1] });
      editor().tf.select(editor().api.end([1]));
      editor().tf.insertFragment(fragment);
    });

    await waitFor(() => expect(keysOf(latest())).toEqual(['anchor-0']));
    expect(onChange.mock.lastCall?.[0]).not.toHaveProperty('anchor-0');
  });

  it('seeds a card pasted from another document from its own values, not from a removed card with the same key', async () => {
    const { latest, editor } = renderAnchorEditor({ value: blockValue });
    const fromPostA = [
      {
        type: EMBED_BLOCK_TYPE,
        name: 'Banner',
        props: { heading: 'From post A' },
        anchorOrigin: { editor: 'post-a', key: 'anchor-0' },
        children: [{ text: '' }],
      },
    ] as Descendant[];

    act(() => {
      editor().tf.removeNodes({ at: [1] });
    });
    act(() => {
      editor().tf.select(editor().api.end([1]));
      editor().tf.insertFragment(fromPostA);
    });

    await waitFor(() => expect(keysOf(latest())).toHaveLength(1));
    const [pasted] = keysOf(latest()) as string[];
    expect(pasted).not.toBe('anchor-0');
    expect(latest()[pasted]).toEqual({ heading: 'From post A' });

    act(() => editor().undo());
    act(() => editor().undo());
    await waitFor(() => expect(keysOf(latest())).toEqual(['anchor-0']));
    expect(latest()['anchor-0']).toEqual({ heading: 'Hello' });
  });

  it('leaves out a pasted embed whose template this field lacks, and keeps the text', async () => {
    const { latest, editor } = renderAnchorEditor({ value: blockValue });
    const fromAnotherField = [
      {
        type: 'p',
        children: [
          { text: 'kept ' },
          {
            type: EMBED_INLINE_TYPE,
            name: 'Elsewhere',
            props: { label: 'x' },
            children: [{ text: '' }],
          },
          { text: ' text' },
        ],
      },
      {
        type: EMBED_BLOCK_TYPE,
        name: 'Elsewhere',
        props: { label: 'y' },
        children: [{ text: '' }],
      },
    ] as Descendant[];

    act(() => {
      editor().tf.select(editor().api.end([2]));
      editor().tf.insertFragment(fromAnotherField);
    });

    await waitFor(() =>
      expect(JSON.stringify(latest().children)).toContain('kept ')
    );
    expect(JSON.stringify(latest().children)).not.toContain('Elsewhere');
    expect(keysOf(latest())).toEqual(['anchor-0']);
  });

  it.each([
    ['alone on its line', paragraph(picture('anchor-p'))],
    [
      'inside a line',
      paragraph(words('A '), picture('anchor-p'), words(' line')),
    ],
  ])(
    'pastes a card after a selected picture %s, below that line',
    async (_, line) => {
      const user = userEvent.setup();
      const { latest, editor } = renderAnchorEditor({
        value: {
          type: 'root',
          children: [blockEmbed('anchor-0'), line, paragraph(words('tail'))],
          'anchor-0': { heading: 'Copied' },
          'anchor-p': { url: 'cat.png' },
        },
      });
      await selectCard();
      const fragment = copyCard(editor());
      await user.click(
        screen.getByRole('button', { name: 'cat.png, picture' })
      );
      await screen.findByRole('toolbar', { name: 'Picture' });

      act(() => editor().tf.insertFragment(fragment));

      await waitFor(() => expect(keysOf(latest())).toHaveLength(3));
      expect(latest().children[1]).toMatchObject({ type: 'p' });
      expect(JSON.stringify(latest().children[1])).toContain('"img"');
      expect(latest().children[2]).toMatchObject({ type: EMBED_BLOCK_TYPE });
      expect(JSON.stringify(latest().children[3])).toContain('tail');
    }
  );

  it.each([
    ['only embeds this field lacks', 'fragment'],
    ['an empty clipboard', 'empty'],
  ] as const)(
    'leaves no empty line after a selected card for a paste of %s',
    async (_, clipboardKind) => {
      const { latest, editor } = renderAnchorEditor({ value: blockValue });
      await selectCard();
      const clipboard = new DataTransfer();
      if (clipboardKind === 'fragment') {
        const foreign = [
          {
            type: EMBED_BLOCK_TYPE,
            name: 'Elsewhere',
            props: { label: 'y' },
            children: [{ text: '' }],
          },
        ];
        clipboard.setData(
          'application/x-slate-fragment',
          window.btoa(encodeURIComponent(JSON.stringify(foreign)))
        );
      }

      fireEvent.paste(screen.getByRole('textbox', { name: 'Body' }), {
        clipboardData: clipboard,
      });

      expect(editor().children).toHaveLength(3);
      expect(latest().children).toHaveLength(3);
      expect(
        screen.getByRole('toolbar', { name: 'Banner' })
      ).toBeInTheDocument();
    }
  );

  it.each([
    ['empty HTML', 'text/html', '<p></p>'],
    ['whitespace-only text', 'text/plain', '  \n'],
    [
      'an empty fragment',
      'application/x-slate-fragment',
      window.btoa(
        encodeURIComponent(
          JSON.stringify([{ type: 'p', children: [{ text: '' }] }])
        )
      ),
    ],
  ])(
    'adds no line for a paste of %s with a card selected',
    async (_, type, data) => {
      const { latest, editor } = renderAnchorEditor({ value: blockValue });
      await selectCard();
      const clipboard = new DataTransfer();
      clipboard.setData(type, data);

      fireEvent.paste(screen.getByRole('textbox', { name: 'Body' }), {
        clipboardData: clipboard,
      });

      expect(editor().children).toHaveLength(3);
      expect(latest().children).toHaveLength(3);
    }
  );

  it('pastes whole lines after the list item of a selected chip, inside the list', async () => {
    const user = userEvent.setup();
    const { latest } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [
          {
            type: 'ul',
            children: [
              {
                type: 'li',
                children: [
                  {
                    type: 'lic',
                    children: [
                      words('a '),
                      inlineEmbed('anchor-0', 'Banner'),
                      words(''),
                    ],
                  },
                ],
              },
              {
                type: 'li',
                children: [{ type: 'lic', children: [words('z')] }],
              },
            ],
          },
        ],
        'anchor-0': { heading: 'new' },
      },
    });
    await user.click(screen.getByRole('button', { name: /^Banner embed/ }));
    const clipboard = new DataTransfer();
    clipboard.setData('text/plain', 'l1\nl2');
    fireEvent.paste(screen.getByRole('textbox', { name: 'Body' }), {
      clipboardData: clipboard,
    });

    await waitFor(() =>
      expect(JSON.stringify(latest().children)).toContain('l2')
    );
    expect(JSON.stringify(latest().children.slice(1))).not.toContain('l1');
    const items = (latest().children[0]?.children ?? []) as RichTextNode[];
    expect(JSON.stringify(items[0])).not.toContain('l1');
    expect(JSON.stringify(items[1])).toContain('l1');
    expect(JSON.stringify(items[items.length - 1])).toContain('z');
  });

  it('pastes a copied card after the list, not into an empty bullet, when a chip in a list item is selected', async () => {
    const user = userEvent.setup();
    const { latest, editor } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [
          blockEmbed('anchor-1'),
          {
            type: 'ul',
            children: [
              {
                type: 'li',
                children: [
                  {
                    type: 'lic',
                    children: [
                      words('a '),
                      inlineEmbed('anchor-0', 'Banner'),
                      words(''),
                    ],
                  },
                ],
              },
            ],
          },
        ],
        'anchor-0': { heading: 'chip' },
        'anchor-1': { heading: 'Copied' },
      },
    });
    let fragment: Descendant[] = [];
    act(() => {
      editor().tf.select(editor().api.start([0]));
      fragment = copyCard(editor());
    });
    await user.click(
      screen.getAllByRole('button', { name: /^Banner embed/ })[1]
    );
    const clipboard = new DataTransfer();
    clipboard.setData(
      'application/x-slate-fragment',
      window.btoa(encodeURIComponent(JSON.stringify(fragment)))
    );
    fireEvent.paste(screen.getByRole('textbox', { name: 'Body' }), {
      clipboardData: clipboard,
    });

    const blockCards = () =>
      JSON.stringify(latest().children).split(EMBED_BLOCK_TYPE).length - 1;
    await waitFor(() => expect(blockCards()).toBe(2));
    const list = latest().children.find((node) => node.type === 'ul');
    expect(list?.children).toHaveLength(1);
  });

  const chipInList = (): RichTextValue => ({
    type: 'root',
    children: [
      {
        type: 'ul',
        children: [
          {
            type: 'li',
            children: [
              {
                type: 'lic',
                children: [
                  words('a '),
                  inlineEmbed('anchor-0', 'Banner'),
                  words(''),
                ],
              },
            ],
          },
        ],
      },
    ],
    'anchor-0': { heading: 'new' },
  });

  it('lands pasted HTML with a heading after the list, not in a new bullet, beside a chip in a list item', async () => {
    const user = userEvent.setup();
    const { latest } = renderAnchorEditor({ value: chipInList() });
    await user.click(screen.getByRole('button', { name: /^Banner embed/ }));
    const clipboard = new DataTransfer();
    clipboard.setData('text/html', '<h2>Head</h2><p>Body</p>');
    fireEvent.paste(screen.getByRole('textbox', { name: 'Body' }), {
      clipboardData: clipboard,
    });

    await waitFor(() => expect(latest().children.length).toBeGreaterThan(1));
    const list = latest().children[0];
    expect(list?.children).toHaveLength(1);
  });

  it('pastes lines after a quote, not into it, beside a chip in a blockquote', async () => {
    const user = userEvent.setup();
    const { latest } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [
          {
            type: 'blockquote',
            children: [
              {
                type: 'p',
                children: [
                  words('a '),
                  inlineEmbed('anchor-0', 'Banner'),
                  words(''),
                ],
              },
            ],
          },
        ],
        'anchor-0': { heading: 'new' },
      },
    });
    await user.click(screen.getByRole('button', { name: /^Banner embed/ }));
    const clipboard = new DataTransfer();
    clipboard.setData('text/plain', 'l1\nl2');
    fireEvent.paste(screen.getByRole('textbox', { name: 'Body' }), {
      clipboardData: clipboard,
    });

    await waitFor(() => expect(latest().children.length).toBeGreaterThan(1));
    expect(JSON.stringify(latest().children[0])).not.toContain('l1');
  });

  it('puts a typed character after a selected picture', async () => {
    const user = userEvent.setup();
    const { editor } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [paragraph(words('Text '), picture('anchor-p'), words(''))],
        'anchor-p': { url: 'cat.png' },
      },
    });
    await user.click(screen.getByRole('button', { name: 'cat.png, picture' }));
    await screen.findByRole('toolbar', { name: 'Picture' });

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Body' }), {
      key: 'C',
    });

    expect(editor().selection?.focus).toEqual({ path: [0, 2], offset: 0 });
  });

  describe('pasted text with a card selected', () => {
    const pasteText = (text: string) => {
      const clipboard = new DataTransfer();
      clipboard.setData('text/plain', text);
      fireEvent.paste(screen.getByRole('textbox', { name: 'Body' }), {
        clipboardData: clipboard,
      });
    };
    const texts = (value: RichTextValue) =>
      value.children.map((node) =>
        JSON.stringify(node)
          .match(/"text":"[^"]*"/g)
          ?.map((text) => text.slice(8, -1))
          .join('')
      );

    it('adds its lines after a selected block card', async () => {
      const { latest } = renderAnchorEditor({ value: blockValue });
      await selectCard();
      pasteText('one\ntwo');

      await waitFor(() => expect(texts(latest())).toContain('two'));
      expect(texts(latest())).toEqual(['before', '', 'one', 'two', 'after']);
    });

    it('adds its lines below the line of a selected picture, and keeps the line whole', async () => {
      const user = userEvent.setup();
      const { latest } = renderAnchorEditor({
        value: {
          type: 'root',
          children: [
            paragraph(words('Text '), picture('anchor-p'), words(' middle')),
          ],
          'anchor-p': { url: 'cat.png' },
        },
      });
      await user.click(
        screen.getByRole('button', { name: 'cat.png, picture' })
      );
      await screen.findByRole('toolbar', { name: 'Picture' });
      pasteText('one\ntwo');

      await waitFor(() => expect(texts(latest())).toContain('two'));
      expect(texts(latest()).slice(0, 3)).toEqual([
        'Text  middle',
        'one',
        'two',
      ]);
    });

    it('puts a word right after a selected picture on its line', async () => {
      const user = userEvent.setup();
      const { latest } = renderAnchorEditor({
        value: {
          type: 'root',
          children: [paragraph(words('Text '), picture('anchor-p'))],
          'anchor-p': { url: 'cat.png' },
        },
      });
      await user.click(
        screen.getByRole('button', { name: 'cat.png, picture' })
      );
      await screen.findByRole('toolbar', { name: 'Picture' });
      pasteText('word');

      await waitFor(() => expect(texts(latest())[0]).toBe('Text word'));
    });
  });

  it.each([
    ['a template this field lacks', 'Elsewhere'],
    ['a template this field has', 'Banner'],
  ])(
    'keeps a pasted unknown embed with its source, for %s',
    async (_, name) => {
      const { latest, editor } = renderAnchorEditor({ value: blockValue });
      const fromAnotherEditor = [
        {
          type: EMBED_BLOCK_TYPE,
          name,
          props: {},
          source: `<${name} heading="x" />`,
          children: [{ text: '' }],
        },
      ] as Descendant[];

      act(() => {
        editor().tf.select(editor().api.end([2]));
        editor().tf.insertFragment(fromAnotherEditor);
      });

      await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
      expect(anchorNodesOf(latest())).toContainEqual(
        expect.objectContaining({ name, source: `<${name} heading="x" />` })
      );
    }
  );

  it('keeps an unknown embed cut and pasted in its own field', async () => {
    const { latest, editor } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [
          paragraph(words('before')),
          {
            ...blockEmbed('anchor-0', 'Mystery'),
            source: '<Mystery foo="bar" />',
          },
          paragraph(words('after')),
        ],
        'anchor-0': {},
      },
    });
    let fragment: Descendant[] = [];
    act(() => {
      editor().tf.select(editor().api.start([1]));
      fragment = copyCard(editor());
      editor().tf.removeNodes({ at: [1] });
      editor().tf.select(editor().api.end([1]));
      editor().tf.insertFragment(fragment);
    });

    await waitFor(() => expect(keysOf(latest())).toEqual(['anchor-0']));
    expect(anchorNodesOf(latest())).toMatchObject([
      { name: 'Mystery', source: '<Mystery foo="bar" />' },
    ]);
  });

  it('undoes a paste in one step, and Redo brings back the same key', async () => {
    const { latest, editor } = renderAnchorEditor({ value: blockValue });
    await selectCard();
    const fragment = copyCard(editor());

    act(() => {
      editor().tf.select(editor().api.end([2]));
      editor().tf.insertFragment(fragment);
    });
    await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
    const pasted = keysOf(latest())[1];

    act(() => editor().undo());
    await waitFor(() => expect(keysOf(latest())).toEqual(['anchor-0']));

    act(() => editor().redo());
    await waitFor(() => expect(keysOf(latest())).toEqual(['anchor-0', pasted]));
  });
});

describe('Insert › Image', () => {
  const lineValue: RichTextValue = {
    type: 'root',
    children: [paragraph(words('hello world'))],
  };

  const openImage = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Insert' }));
    const menu = await screen.findByRole('menu', { name: 'Insert' });
    return within(menu).getByRole('menuitem', { name: 'Image' });
  };

  const choosing = (url: string) => {
    let choose: ((url: string) => void) | undefined;
    const pickImage = vi.fn((next: (url: string) => void) => {
      choose = next;
    });
    return {
      pickImage,
      choose: () => act(() => choose?.(url)),
    };
  };

  it('inserts the picture at the caret inside a line, selects it and carries its file', async () => {
    const user = userEvent.setup();
    const picker = choosing('/uploads/photo.png');
    const { latest, editor } = renderAnchorEditor({
      value: lineValue,
      pickImage: picker.pickImage,
    });
    act(() => editor().tf.select({ path: [0, 0], offset: 5 }));

    await user.click(await openImage(user));
    expect(picker.pickImage).toHaveBeenCalledTimes(1);
    picker.choose();

    await waitFor(() => expect(keysOf(latest())).toHaveLength(1));
    expect(JSON.stringify(latest().children)).toMatch(
      /"text":"hello"\},\{"type":"img".*"text":" world"\}\]/
    );
    const [key] = keysOf(latest()) as string[];
    expect(latest()[key]).toEqual({ url: '/uploads/photo.png' });
    expect(
      await screen.findByRole('toolbar', { name: 'Picture' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'photo.png, picture' })
    ).toBeInTheDocument();
  });

  it('replaces the text that was selected when Insert opened, even if the body changed while the picker was open', async () => {
    const user = userEvent.setup();
    const picker = choosing('/uploads/photo.png');
    const { latest, editor } = renderAnchorEditor({
      value: lineValue,
      pickImage: picker.pickImage,
    });
    act(() =>
      editor().tf.select({
        anchor: { path: [0, 0], offset: 6 },
        focus: { path: [0, 0], offset: 11 },
      })
    );

    await user.click(await openImage(user));
    act(() =>
      editor().tf.insertText('XXXX', { at: { path: [0, 0], offset: 0 } })
    );
    picker.choose();

    await waitFor(() => expect(keysOf(latest())).toHaveLength(1));
    const line = latest().children[0];
    expect(JSON.stringify(line)).toContain('"text":"XXXXhello "');
    expect(JSON.stringify(line)).not.toContain('world');
  });

  it('puts the picture at the caret when Insert is opened again while the picker is open', async () => {
    const user = userEvent.setup();
    const picker = choosing('/uploads/photo.png');
    const { latest, editor } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [
          paragraph(words('hello world')),
          paragraph(words('second line')),
        ],
      },
      pickImage: picker.pickImage,
    });
    act(() => editor().tf.select({ path: [0, 0], offset: 5 }));

    await user.click(await openImage(user));
    await user.click(screen.getByRole('button', { name: 'Insert' }));
    await user.keyboard('{Escape}');
    picker.choose();

    await waitFor(() => expect(keysOf(latest())).toHaveLength(1));
    expect(JSON.stringify(latest().children[0])).toContain('"img"');
    expect(JSON.stringify(latest().children[1])).not.toContain('"img"');
  });

  it('removes only the picture with one Undo, keeping text typed while the picker was open', async () => {
    const user = userEvent.setup();
    const picker = choosing('/uploads/photo.png');
    const { latest, editor } = renderAnchorEditor({
      value: lineValue,
      pickImage: picker.pickImage,
    });
    act(() => editor().tf.select({ path: [0, 0], offset: 5 }));

    await user.click(await openImage(user));
    act(() => {
      editor().tf.select({ path: [0, 0], offset: 0 });
      editor().tf.insertText('XX');
    });
    picker.choose();
    await waitFor(() => expect(keysOf(latest())).toHaveLength(1));

    act(() => editor().undo());
    await waitFor(() => expect(keysOf(latest())).toHaveLength(0));
    expect(editor().api.string([])).toBe('XXhello world');
  });

  const caretKeyUnread = (
    editor: () => PlateEditor,
    key: string,
    moveTo: Point,
    between: () => void = () => {}
  ) => {
    const body = screen.getByRole('textbox', { name: 'Body' });
    const unread = (event: Event) => event.stopImmediatePropagation();
    window.addEventListener('selectionchange', unread, true);
    try {
      fireEvent.keyDown(body, { key });
      const [node, offset] = editor().api.toDOMPoint(moveTo);
      act(() => {
        document.getSelection()?.collapse(node, offset);
        between();
      });
    } finally {
      window.removeEventListener('selectionchange', unread, true);
    }
    return body;
  };

  it('breaks the line where End put the caret, before Slate reads the move', () => {
    const { editor } = renderAnchorEditor({ value: lineValue });
    act(() => {
      editor().tf.focus();
      editor().tf.select({ path: [0, 0], offset: 5 });
    });
    const body = caretKeyUnread(editor, 'End', editor().api.end([0]));
    fireEvent.keyDown(body, { key: 'Enter' });
    act(() => editor().tf.insertBreak());

    expect(editor().api.string([0])).toBe('hello world');
    expect(editor().selection?.anchor.path).toEqual([1, 0]);
  });

  it('keeps a selection Slate or code set after the caret key', () => {
    const { editor } = renderAnchorEditor({ value: lineValue });
    act(() => {
      editor().tf.focus();
      editor().tf.select({ path: [0, 0], offset: 5 });
    });
    const body = caretKeyUnread(editor, 'End', editor().api.end([0]), () =>
      editor().tf.select({ path: [0, 0], offset: 2 })
    );
    fireEvent.keyDown(body, { key: 'Enter' });
    act(() => editor().tf.insertBreak());

    expect(editor().api.string([0])).toBe('he');
  });

  it('undoes a soft break after a caret key in its own step', async () => {
    const { editor } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [
          paragraph(words('hello world')),
          paragraph(words('second line')),
        ],
      },
    });
    await act(async () => {
      editor().tf.focus();
      editor().tf.select(editor().api.end([0]));
      editor().tf.insertText('abc');
    });
    await act(async () => {
      editor().tf.select(editor().api.start([1]));
    });
    const body = caretKeyUnread(editor, 'End', editor().api.end([1]));
    act(() => {
      fireEvent.keyDown(body, { key: 'Enter', shiftKey: true });
    });
    const breaks = () =>
      JSON.stringify(editor().children[1]).match(/"type":"break"/g) ?? [];
    expect(breaks()).toHaveLength(1);

    act(() => editor().undo());
    expect(breaks()).toHaveLength(0);
    expect(editor().api.string([0])).toBe('hello worldabc');
  });

  it('removes only the embed with one Undo, keeping text typed just before it', async () => {
    const { latest, editor } = renderAnchorEditor({ value: lineValue });
    act(() => {
      editor().tf.select({ path: [0, 0], offset: 0 });
      editor().tf.insertText('XX');
      insertMDX(editor(), bannerTemplate);
    });
    await waitFor(() => expect(keysOf(latest())).toHaveLength(1));

    act(() => editor().undo());
    await waitFor(() => expect(keysOf(latest())).toHaveLength(0));
    expect(editor().api.string([])).toBe('XXhello world');
  });

  it('puts the picture in a new paragraph when the caret is at the end of a line', async () => {
    const user = userEvent.setup();
    const picker = choosing('/uploads/photo.png');
    const { latest, editor } = renderAnchorEditor({
      value: lineValue,
      pickImage: picker.pickImage,
    });
    act(() => editor().tf.select(editor().api.end([0])));

    await user.click(await openImage(user));
    picker.choose();

    await waitFor(() => expect(keysOf(latest())).toHaveLength(1));
    expect(latest().children).toHaveLength(2);
    expect(JSON.stringify(latest().children[0])).not.toContain('img');
    expect(
      anchorNodesOf({ ...latest(), children: [latest().children[1]] })
    ).toHaveLength(1);
  });

  it('puts the picture on a new item at the end of a list item', async () => {
    const user = userEvent.setup();
    const picker = choosing('/uploads/photo.png');
    const { latest, editor } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [
          {
            type: 'ul',
            children: [
              {
                type: 'li',
                children: [{ type: 'lic', children: [words('one')] }],
              },
              {
                type: 'li',
                children: [{ type: 'lic', children: [words('two')] }],
              },
            ],
          },
        ],
      },
      pickImage: picker.pickImage,
    });
    act(() => editor().tf.select(editor().api.end([0, 0, 0])));

    await user.click(await openImage(user));
    picker.choose();

    await waitFor(() => expect(keysOf(latest())).toHaveLength(1));
    expect(JSON.stringify(latest().children.slice(1))).not.toContain('"img"');
    const list = latest().children[0];
    expect(list?.children).toHaveLength(3);
    expect(JSON.stringify(list?.children?.[1])).toContain('"img"');
  });

  it.each([
    ['a quote', { type: 'blockquote', children: [words('quoted')] }, [0]],
    [
      'a table cell',
      {
        type: 'table',
        children: [
          {
            type: 'tr',
            children: [{ type: 'td', children: [paragraph(words('cell'))] }],
          },
        ],
      },
      [0, 0, 0, 0],
    ],
  ] as const)(
    'keeps the picture on the line at the end of %s',
    async (_, block, linePath) => {
      const user = userEvent.setup();
      const picker = choosing('/uploads/photo.png');
      const { latest, editor } = renderAnchorEditor({
        value: { type: 'root', children: [block] } as RichTextValue,
        pickImage: picker.pickImage,
      });
      act(() => editor().tf.select(editor().api.end([...linePath])));

      await user.click(await openImage(user));
      picker.choose();

      await waitFor(() => expect(keysOf(latest())).toHaveLength(1));
      expect(JSON.stringify(latest().children[0])).toContain('"img"');
      expect(JSON.stringify(latest().children.slice(1))).not.toContain('"img"');
    }
  );

  it('leaves focus in the picker it opened', async () => {
    const user = userEvent.setup();
    const pickImage = vi.fn(() => {
      screen.getByLabelText('Title').focus();
    });
    const { editor } = renderAnchorEditor({ value: lineValue, pickImage });
    act(() => editor().tf.select({ path: [0, 0], offset: 5 }));

    await user.click(await openImage(user));
    await waitFor(() =>
      expect(screen.queryByRole('menu', { name: 'Insert' })).toBeNull()
    );
    expect(pickImage).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Title')).toHaveFocus();
  });

  describe('when the picker returns focus to the text', () => {
    const moveCaretUnread = (editor: () => PlateEditor, to: Point) => {
      const unread = (event: Event) => event.stopImmediatePropagation();
      window.addEventListener('selectionchange', unread, true);
      try {
        const [node, offset] = editor().api.toDOMPoint(to);
        document.getSelection()?.collapse(node, offset);
      } finally {
        window.removeEventListener('selectionchange', unread, true);
      }
    };
    const caretAt = (offset: number): Point => ({ path: [0, 0], offset });
    const reopenAndReturn = async (
      user: ReturnType<typeof userEvent.setup>,
      pressInText: boolean,
      picks = 1
    ) => {
      const pickImage = vi.fn();
      const { editor } = renderAnchorEditor({ value: lineValue, pickImage });
      act(() => editor().tf.select(caretAt(5)));
      for (let pick = 0; pick < picks; pick++) {
        await user.click(await openImage(user));
      }
      const body = screen.getByRole('textbox', { name: 'Body' });
      if (pressInText) fireEvent.pointerDown(body);
      moveCaretUnread(editor, caretAt(2));
      fireEvent.focus(body);
      return editor;
    };

    it('puts the caret back where it was when Insert opened', async () => {
      const editor = await reopenAndReturn(userEvent.setup(), false);

      expect(document.getSelection()?.anchorOffset).toBe(5);
      expect(editor().selection?.anchor.offset).toBe(5);
    });

    it('leaves the caret a press in the text placed while the picker was open', async () => {
      await reopenAndReturn(userEvent.setup(), true);

      expect(document.getSelection()?.anchorOffset).toBe(2);
    });

    it('waits on one focus at a time when Insert › Image is picked again with the first picker cancelled', async () => {
      const user = userEvent.setup();
      const { editor } = renderAnchorEditor({
        value: lineValue,
        pickImage: vi.fn(),
      });
      act(() => editor().tf.select(caretAt(5)));
      const body = screen.getByRole('textbox', { name: 'Body' });
      const added = vi.spyOn(body, 'addEventListener');
      const removed = vi.spyOn(body, 'removeEventListener');

      await user.click(await openImage(user));
      await user.click(await openImage(user));

      const focusCalls = (spy: typeof added) =>
        spy.mock.calls.filter(([type]) => type === 'focus').length;
      expect(focusCalls(added) - focusCalls(removed)).toBe(1);
    });
  });

  it('puts the picture in its own paragraph after a selected picture', async () => {
    const user = userEvent.setup();
    const picker = choosing('/uploads/photo.png');
    const { latest } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [paragraph(picture('anchor-p')), paragraph(words('After.'))],
        'anchor-p': { url: 'cat.png' },
      },
      pickImage: picker.pickImage,
    });
    await user.click(screen.getByRole('button', { name: 'cat.png, picture' }));
    await screen.findByRole('toolbar', { name: 'Picture' });

    await user.click(await openImage(user));
    picker.choose();

    await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
    expect(latest().children).toHaveLength(3);
    expect(JSON.stringify(latest().children[2])).not.toContain('img');
  });

  it('puts the picture in a new paragraph at the end of a heading', async () => {
    const user = userEvent.setup();
    const picker = choosing('/uploads/photo.png');
    const { latest, editor } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [{ type: 'h2', children: [words('A heading')] }],
      },
      pickImage: picker.pickImage,
    });
    act(() => editor().tf.select(editor().api.end([0])));

    await user.click(await openImage(user));
    picker.choose();

    await waitFor(() => expect(keysOf(latest())).toHaveLength(1));
    expect(JSON.stringify(latest().children[0])).not.toContain('img');
    expect(latest().children[1]).toMatchObject({ type: 'p' });
  });

  it('replaces a selected range', async () => {
    const user = userEvent.setup();
    const picker = choosing('/uploads/photo.png');
    const { latest, editor } = renderAnchorEditor({
      value: lineValue,
      pickImage: picker.pickImage,
    });
    act(() =>
      editor().tf.select({
        anchor: { path: [0, 0], offset: 6 },
        focus: { path: [0, 0], offset: 11 },
      })
    );

    await user.click(await openImage(user));
    picker.choose();

    await waitFor(() => expect(keysOf(latest())).toHaveLength(1));
    expect(JSON.stringify(latest().children)).not.toContain('world');
  });

  it('puts the picture in a new paragraph after a selected block card', async () => {
    const user = userEvent.setup();
    const picker = choosing('/uploads/photo.png');
    const { latest } = renderAnchorEditor({
      value: blockValue,
      pickImage: picker.pickImage,
    });
    await selectCard();

    await user.click(await openImage(user));
    picker.choose();

    await waitFor(() => expect(keysOf(latest())).toHaveLength(2));
    expect(latest().children[1]).toMatchObject({ type: EMBED_BLOCK_TYPE });
    expect(latest().children[2]).toMatchObject({ type: 'p' });
    expect(
      anchorNodesOf({ ...latest(), children: [latest().children[2]] })
    ).toHaveLength(1);
  });

  it('inserts nothing when the picker is cancelled', async () => {
    const user = userEvent.setup();
    const picker = choosing('/uploads/photo.png');
    const { onChange } = renderAnchorEditor({
      value: lineValue,
      pickImage: picker.pickImage,
    });

    await user.click(await openImage(user));
    expect(picker.pickImage).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('is disabled without a picker', async () => {
    const user = userEvent.setup();
    renderAnchorEditor({ value: lineValue });
    expect(await openImage(user)).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
  });

  it('is out of reach inside a code block', async () => {
    const picker = choosing('/uploads/photo.png');
    const { editor } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [
          {
            type: 'code_block',
            children: [{ type: 'code_line', children: [words('x')] }],
          },
        ],
      },
      pickImage: picker.pickImage,
    });
    act(() => editor().tf.select({ path: [0, 0, 0], offset: 0 }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Insert' })).toBeDisabled()
    );
  });
});
