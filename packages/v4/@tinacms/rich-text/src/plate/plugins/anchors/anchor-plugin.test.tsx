import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Descendant } from '@udecode/plate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  anchorNodesOf,
  blockValue,
  paragraph,
  renderAnchorEditor,
  stubEditorDom,
  words,
} from '../../../test/embed-harness';
import {
  ANCHOR_KEY,
  EMBED_BLOCK_TYPE,
  EMBED_INLINE_TYPE,
  type RichTextValue,
  anchorKeyOf,
} from '../../../value';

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
      screen.getByRole('button', { name: 'Picture, photo.png' })
    ).toBeInTheDocument();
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
