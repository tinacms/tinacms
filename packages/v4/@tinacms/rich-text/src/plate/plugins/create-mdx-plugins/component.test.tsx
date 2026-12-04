import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  anchorNodesOf,
  bannerTemplate,
  blockEmbed,
  blockValue,
  inlineEmbed,
  inlineValue,
  paragraph,
  picture,
  renderAnchorEditor,
  stubEditorDom,
  words,
} from '../../../test/embed-harness';
import { ANCHOR_KEY } from '../../../value';

const card = (name: RegExp | string) => screen.getByRole('button', { name });
const bar = () =>
  screen.queryByRole('toolbar', { name: /Banner|Call to action|Unknown/ });

stubEditorDom();

describe('embed cards', () => {
  it('shows a block embed as a card with its label and first field', () => {
    renderAnchorEditor({ value: blockValue });

    const banner = card('Banner embed, Hello');
    expect(banner).toHaveTextContent('Banner');
    expect(banner).toHaveTextContent('Hello');
    expect(banner.closest('[contenteditable="false"]')?.tagName).toBe('DIV');
  });

  it('shows an inline embed as a chip made of inline boxes inside its line', () => {
    renderAnchorEditor({ value: inlineValue });

    const chip = card('Call to action embed, Sign up');
    const island = chip.closest('[contenteditable="false"]');
    expect(island?.tagName).toBe('SPAN');
    expect(island?.closest('p, div[data-slate-node="element"]')).not.toBeNull();
  });

  it('shows only the label when the first field is empty or not text', () => {
    renderAnchorEditor({
      value: { ...blockValue, 'anchor-0': { heading: '' } },
    });
    expect(card('Banner embed')).toHaveTextContent(/^Banner$/);
  });

  it('gives no summary for a first field that is not text or a number', () => {
    renderAnchorEditor({
      value: { ...blockValue, 'anchor-0': { heading: true } },
      templates: [
        {
          ...bannerTemplate,
          fields: [{ name: 'heading', type: 'boolean' }],
        },
      ],
    });
    expect(card('Banner embed')).toBeInTheDocument();
  });

  it('keeps a long summary whole in the accessible name and truncates it on screen', () => {
    const long = 'A heading that runs on well past the width of the card';
    renderAnchorEditor({
      value: { ...blockValue, 'anchor-0': { heading: long } },
    });

    const summary = within(card(`Banner embed, ${long}`)).getByText(long);
    expect(summary).toHaveClass('truncate');
  });

  it('names the errors and draws a red edge and the count', () => {
    renderAnchorEditor({ value: blockValue, errorCounts: { 'anchor-0': 2 } });

    const banner = card('Banner embed, Hello, 2 errors');
    expect(banner).toHaveClass('border-destructive');
    expect(banner).toHaveTextContent('2');
  });

  it('says "1 error" for a single error', () => {
    renderAnchorEditor({ value: blockValue, errorCounts: { 'anchor-0': 1 } });
    expect(card('Banner embed, Hello, 1 error')).toBeInTheDocument();
  });

  it('shows a node that carries its source as unknown, even when the field has its template', async () => {
    const user = userEvent.setup();
    const { openAnchor } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [
          paragraph(words('x')),
          { ...blockEmbed('anchor-0', 'Banner'), source: '<Banner />' },
        ],
        'anchor-0': {},
      },
    });

    const unknown = card('Unknown embed Banner');
    await user.click(unknown);
    await user.click(unknown);
    expect(openAnchor).not.toHaveBeenCalled();
  });

  it('shows an unknown template as "Unknown embed <name>" that does not open but still removes', async () => {
    const user = userEvent.setup();
    const { openAnchor, latest } = renderAnchorEditor({
      value: {
        type: 'root',
        children: [paragraph(words('x')), blockEmbed('anchor-0', 'Gone')],
        'anchor-0': { a: 1 },
      },
    });

    const unknown = card('Unknown embed Gone');
    await user.click(unknown);
    await user.click(unknown);
    expect(openAnchor).not.toHaveBeenCalled();

    const toolbar = await screen.findByRole('toolbar', {
      name: 'Unknown embed Gone',
    });
    expect(
      within(toolbar).getByRole('button', { name: 'Edit Unknown embed Gone' })
    ).toBeDisabled();
    await user.click(
      within(toolbar).getByRole('button', { name: 'Remove Unknown embed Gone' })
    );
    await waitFor(() => expect(anchorNodesOf(latest())).toHaveLength(0));
  });
});

describe('selecting and opening', () => {
  it('selects on the first click and shows the bar, and opens on the second', async () => {
    const user = userEvent.setup();
    const { openAnchor } = renderAnchorEditor({ value: blockValue });

    expect(bar()).toBeNull();
    await user.click(card(/^Banner embed/));
    expect(openAnchor).not.toHaveBeenCalled();
    expect(card(/^Banner embed/)).toHaveClass('border-ring');
    const toolbar = await screen.findByRole('toolbar', { name: 'Banner' });
    expect(
      within(toolbar)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label'))
    ).toEqual(['Edit Banner', 'Remove Banner']);

    await user.click(card(/^Banner embed/));
    expect(openAnchor).toHaveBeenCalledWith('anchor-0');
  });

  it('keeps the red edge while the card is selected', async () => {
    const user = userEvent.setup();
    renderAnchorEditor({ value: blockValue, errorCounts: { 'anchor-0': 3 } });

    await user.click(card(/^Banner embed/));
    expect(card(/^Banner embed/)).toHaveClass('border-destructive');
  });

  it('opens from Edit on the bar', async () => {
    const user = userEvent.setup();
    const { openAnchor } = renderAnchorEditor({ value: inlineValue });

    await user.click(card(/^Call to action embed/));
    await user.click(
      await screen.findByRole('button', { name: 'Edit Call to action' })
    );
    expect(openAnchor).toHaveBeenCalledWith('anchor-0');
  });

  it('hides the bar when the caret moves off the card', async () => {
    const user = userEvent.setup();
    renderAnchorEditor({ value: blockValue });

    await user.click(card(/^Banner embed/));
    await screen.findByRole('toolbar', { name: 'Banner' });
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(bar()).toBeNull());
  });

  it('selects on a tap without focusing the text, and opens on a second tap', async () => {
    const user = userEvent.setup();
    const { openAnchor } = renderAnchorEditor({ value: blockValue });
    const tap = () =>
      user.pointer({ keys: '[TouchA]', target: card(/^Banner embed/) });

    await tap();
    expect(
      await screen.findByRole('toolbar', { name: 'Banner' })
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Body' })).not.toHaveFocus();
    expect(openAnchor).not.toHaveBeenCalled();

    await tap();
    expect(openAnchor).toHaveBeenCalledWith('anchor-0');
  });

  it('hides the bar while its card is scrolled out of view', async () => {
    const user = userEvent.setup();
    renderAnchorEditor({ value: blockValue });
    await user.click(card(/^Banner embed/));
    await screen.findByRole('toolbar', { name: 'Banner' });

    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: Element) {
        return this.matches('[data-slot="rich-text-embed"]')
          ? new DOMRect(24, 2000, 280, 32)
          : new DOMRect(0, 0, 1024, 768);
      }
    );
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });

    await waitFor(() => expect(bar()).toBeNull());
  });

  it('selects the anchor named by returnTo when it mounts, and scrolls it into view', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    renderAnchorEditor({ value: blockValue, returnTo: 'anchor-0' });
    expect(
      await screen.findByRole('toolbar', { name: 'Banner' })
    ).toBeInTheDocument();
    expect(
      scrolled.mock.contexts.some((element) =>
        (element as Element).contains(card(/^Banner embed/))
      )
    ).toBe(true);
    scrolled.mockRestore();
  });
});

describe('keys on a selected card', () => {
  const selectBanner = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(card(/^Banner embed/));
    await screen.findByRole('toolbar', { name: 'Banner' });
  };

  it('moves focus to Edit then Remove on Tab, and back to the editor on Escape', async () => {
    const user = userEvent.setup();
    renderAnchorEditor({ value: blockValue });
    await selectBanner(user);

    await user.keyboard('{Tab}');
    expect(screen.getByRole('button', { name: 'Edit Banner' })).toHaveFocus();
    await user.keyboard('{Tab}');
    expect(screen.getByRole('button', { name: 'Remove Banner' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('textbox', { name: 'Body' })).toHaveFocus();
    expect(bar()).not.toBeNull();
  });

  it('opens on Enter on the bar Edit instead of adding a paragraph', async () => {
    const user = userEvent.setup();
    const { openAnchor, latest } = renderAnchorEditor({ value: blockValue });
    await selectBanner(user);

    await user.keyboard('{Tab}{Enter}');
    expect(openAnchor).toHaveBeenCalledWith('anchor-0');
    expect(latest().children).toHaveLength(3);
  });

  it.each(['{Backspace}', '{Delete}'])(
    'removes the card on %s',
    async (key) => {
      const user = userEvent.setup();
      const { latest } = renderAnchorEditor({ value: blockValue });
      await selectBanner(user);

      await user.keyboard(key);
      await waitFor(() => expect(anchorNodesOf(latest())).toHaveLength(0));
      expect(latest()['anchor-0']).toEqual({ heading: 'Hello' });
    }
  );

  it.each([
    ['{Backspace}', 'at the start of the paragraph after it', 'start'],
    ['{Delete}', 'at the end of the paragraph before it', 'end'],
  ] as const)(
    'selects the card on %s %s, and removes it on the next press',
    async (key, _where, edge) => {
      const user = userEvent.setup();
      const { latest, editor } = renderAnchorEditor({ value: blockValue });
      const path = edge === 'start' ? [2] : [0];
      act(() => {
        editor().tf.focus();
        editor().tf.select(
          edge === 'start' ? editor().api.start(path) : editor().api.end(path)
        );
      });

      await user.keyboard(key);
      expect(
        await screen.findByRole('toolbar', { name: 'Banner' })
      ).toBeInTheDocument();
      expect(anchorNodesOf(latest())).toHaveLength(1);

      await user.keyboard(key);
      await waitFor(() => expect(anchorNodesOf(latest())).toHaveLength(0));
    }
  );

  it.each([
    ['{Backspace}', 'start', [2]],
    ['{Delete}', 'end', [0]],
  ] as const)(
    'selects a picture on %s at the %s of the paragraph beside it, and removes it on the next press',
    async (key, edge, [block]) => {
      const user = userEvent.setup();
      const { latest, editor } = renderAnchorEditor({
        value: {
          type: 'root',
          children: [
            paragraph(words('before')),
            paragraph(picture('anchor-p')),
            paragraph(words('after')),
          ],
          'anchor-p': { url: 'cat.png' },
        },
      });
      act(() => {
        editor().tf.focus();
        editor().tf.select(
          edge === 'start'
            ? editor().api.start([block])
            : editor().api.end([block])
        );
      });

      await user.keyboard(key);
      expect(
        await screen.findByRole('toolbar', { name: 'Picture' })
      ).toBeInTheDocument();
      expect(anchorNodesOf(latest())).toHaveLength(1);

      await user.keyboard(key);
      await waitFor(() => expect(anchorNodesOf(latest())).toHaveLength(0));
    }
  );

  it.each(['h2', 'blockquote'])(
    'turns a %s after a card into a paragraph on Backspace at its start, and keeps the card',
    async (type) => {
      const { latest, editor } = renderAnchorEditor({
        value: {
          ...blockValue,
          children: [
            blockValue.children[0],
            blockValue.children[1],
            { type, children: [words('Section')] },
          ],
        },
      });
      act(() => {
        editor().tf.focus();
        editor().tf.select(editor().api.start([2]));
      });

      // is-hotkey reads `which`, which user-event leaves out.
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Body' }), {
        key: 'Backspace',
        which: 8,
        keyCode: 8,
      });
      await waitFor(() =>
        expect(latest().children[2]).toMatchObject({ type: 'p' })
      );
      expect(bar()).toBeNull();
      expect(anchorNodesOf(latest())).toHaveLength(1);
    }
  );

  it.each([
    ['{Backspace}', 'after', { path: [0, 2], offset: 0 }],
    ['{Delete}', 'before', { path: [0, 0], offset: 7 }],
  ] as const)(
    'selects a chip on %s right %s it, and removes it on the next press',
    async (key, _where, at) => {
      const user = userEvent.setup();
      const { latest, editor } = renderAnchorEditor({ value: inlineValue });
      act(() => {
        editor().tf.focus();
        editor().tf.select({ path: [...at.path], offset: at.offset });
      });

      await user.keyboard(key);
      expect(
        await screen.findByRole('toolbar', { name: 'Call to action' })
      ).toBeInTheDocument();
      expect(anchorNodesOf(latest())).toHaveLength(1);

      await user.keyboard(key);
      await waitFor(() => expect(anchorNodesOf(latest())).toHaveLength(0));
    }
  );

  it.each([
    [
      'deleteBackward',
      'a paragraph after a line that ends with a chip',
      [
        paragraph(words('Line '), inlineEmbed('anchor-0')),
        paragraph(words('Next')),
      ],
      1,
    ],
    [
      'deleteBackward',
      'a heading after a line that ends with a chip',
      [
        paragraph(words('Line '), inlineEmbed('anchor-0')),
        { type: 'h2', children: [words('Next')] },
      ],
      1,
    ],
    [
      'deleteBackward',
      'a line that starts with a chip',
      [
        paragraph(words('Line')),
        paragraph(inlineEmbed('anchor-0'), words(' next')),
      ],
      1,
    ],
    [
      'deleteForward',
      'the line before a line that starts with a chip',
      [
        paragraph(words('Line')),
        paragraph(inlineEmbed('anchor-0'), words(' next')),
      ],
      0,
    ],
  ] as const)(
    '%s on %s joins the lines, keeps the chip and leaves the caret outside it',
    async (transform, _where, children, line) => {
      const { latest, editor } = renderAnchorEditor({
        value: {
          type: 'root',
          children: [...children],
          'anchor-0': { heading: 'Sign up' },
        },
      });
      act(() => {
        editor().tf.focus();
        editor().tf.select(
          transform === 'deleteBackward'
            ? editor().api.start([line])
            : editor().api.end([line])
        );
      });

      act(() => editor().tf[transform]('character'));
      await waitFor(() => expect(latest().children).toHaveLength(1));
      expect(bar()).toBeNull();
      expect(anchorNodesOf(latest())).toHaveLength(1);

      act(() => editor().tf.insertText('Q'));
      await waitFor(() =>
        expect(JSON.stringify(latest().children[0])).toMatch(/Q/)
      );
      expect(anchorNodesOf(latest())).toHaveLength(1);
    }
  );

  it('removes the card from Remove on the bar and keeps its entry for Undo', async () => {
    const user = userEvent.setup();
    const { latest } = renderAnchorEditor({ value: blockValue });
    await selectBanner(user);

    await user.click(screen.getByRole('button', { name: 'Remove Banner' }));
    await waitFor(() => expect(anchorNodesOf(latest())).toHaveLength(0));
    expect(latest().children).toHaveLength(2);
  });

  it('adds a paragraph after a block card on Enter', async () => {
    const user = userEvent.setup();
    const { latest } = renderAnchorEditor({ value: blockValue });
    await selectBanner(user);

    await user.keyboard('{Enter}');
    await waitFor(() => expect(latest().children).toHaveLength(4));
    expect(latest().children[2]).toMatchObject({ type: 'p' });
    expect(anchorNodesOf(latest())).toHaveLength(1);
  });

  it('adds a space after a selected inline chip on Space', async () => {
    const user = userEvent.setup();
    const { latest } = renderAnchorEditor({ value: inlineValue });
    await user.click(card(/^Call to action embed/));
    await screen.findByRole('toolbar', { name: 'Call to action' });

    await user.keyboard(' ');
    await waitFor(() =>
      expect(JSON.stringify(latest().children)).toContain('"  after"')
    );
    expect(anchorNodesOf(latest())).toHaveLength(1);
  });

  it('leaves the card alone for keys typed in another field', async () => {
    const user = userEvent.setup();
    const { latest } = renderAnchorEditor({ value: blockValue });
    await selectBanner(user);

    await user.click(screen.getByLabelText('Title'));
    await user.keyboard('{Backspace}{Delete}{Enter} ');
    expect(screen.getByLabelText('Title')).toHaveValue(' ');
    expect(anchorNodesOf(latest())).toHaveLength(1);
    expect(latest().children).toHaveLength(3);
  });

  it('acts on the text, not the card, for a key pressed before Slate reads a new caret', async () => {
    const user = userEvent.setup();
    const { latest } = renderAnchorEditor({ value: blockValue });
    await selectBanner(user);

    const after = screen.getByText('after').firstChild;
    if (!after) throw new Error('no text node');
    document.getSelection()?.collapse(after, 3);
    await user.keyboard('{Backspace}');
    expect(anchorNodesOf(latest())).toHaveLength(1);
    await waitFor(() => expect(bar()).toBeNull());
  });

  it('leaves a block card with Arrow Up and selects it again with Arrow Down', async () => {
    const user = userEvent.setup();
    renderAnchorEditor({ value: blockValue });
    await selectBanner(user);

    await user.keyboard('{ArrowUp}');
    await waitFor(() => expect(bar()).toBeNull());
    await user.keyboard('{ArrowDown}');
    expect(
      await screen.findByRole('toolbar', { name: 'Banner' })
    ).toBeInTheDocument();
  });
});

describe('read-only and disabled', () => {
  it('opens a read-only card on click, with no bar, and keeps it on Backspace', async () => {
    const user = userEvent.setup();
    const { openAnchor, latest } = renderAnchorEditor({
      value: blockValue,
      readOnly: true,
      errorCounts: { 'anchor-0': 2 },
    });

    const banner = card('Banner embed, Hello');
    expect(banner).not.toHaveClass('border-destructive');
    await user.click(banner);
    expect(openAnchor).toHaveBeenCalledWith('anchor-0');
    expect(bar()).toBeNull();
    await user.keyboard('{Backspace}');
    expect(latest()).toBe(blockValue);
  });

  it('opens a read-only card from the keyboard', async () => {
    const user = userEvent.setup();
    const { openAnchor } = renderAnchorEditor({
      value: blockValue,
      readOnly: true,
    });

    card(/^Banner embed/).focus();
    await user.keyboard('{Enter}');
    expect(openAnchor).toHaveBeenCalledWith('anchor-0');
  });

  it('keeps a disabled card closed and out of the Tab order', () => {
    renderAnchorEditor({ value: blockValue, disabled: true });

    const banner = card(/^Banner embed/);
    expect(banner).toBeDisabled();
    expect(banner).not.toHaveClass('border-destructive');
  });
});

describe('Undo after a remove', () => {
  it('brings the card back with the same key and its values, and Redo removes it again', async () => {
    const user = userEvent.setup();
    const { latest, editor } = renderAnchorEditor({ value: blockValue });
    await user.click(card(/^Banner embed/));
    await screen.findByRole('toolbar', { name: 'Banner' });

    await user.keyboard('{Backspace}');
    await waitFor(() => expect(anchorNodesOf(latest())).toHaveLength(0));
    act(() => editor().undo());

    await waitFor(() => expect(anchorNodesOf(latest())).toHaveLength(1));
    expect(anchorNodesOf(latest())[0][ANCHOR_KEY]).toBe('anchor-0');
    expect(card('Banner embed, Hello')).toBeInTheDocument();

    act(() => editor().redo());
    await waitFor(() => expect(anchorNodesOf(latest())).toHaveLength(0));
  });
});
