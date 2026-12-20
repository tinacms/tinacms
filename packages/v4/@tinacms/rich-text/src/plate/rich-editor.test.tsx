import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SlateEditor } from '@udecode/plate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RichTextValue } from '../value';
import type { useCreateEditor } from './hooks/use-create-editor';
import { RichEditor, type RichEditorProps } from './index';

const created = vi.hoisted((): { editor?: SlateEditor } => ({}));

vi.mock('./hooks/use-create-editor', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('./hooks/use-create-editor')>();
  return {
    useCreateEditor: (options: Parameters<typeof useCreateEditor>[0]) => {
      const editor = original.useCreateEditor(options);
      created.editor = editor ?? undefined;
      return editor;
    },
  };
});

const value: RichTextValue = {
  type: 'root',
  children: [{ type: 'p', children: [{ type: 'text', text: 'Hello' }] }],
};

const mount = (props: Partial<RichEditorProps> = {}) =>
  render(
    <RichEditor
      input={{ value, onChange: vi.fn() }}
      field={{ templates: [] }}
      ariaLabelledBy='body-label'
      {...props}
    />
  );

const editor = () =>
  screen.findByLabelText('', { selector: '[aria-labelledby]' });

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('RichEditor frame props', () => {
  it('shows the toolbar and an editable text box by default', async () => {
    const { container } = mount();
    await editor();
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
    expect(container.querySelector('[contenteditable=true]')).not.toBeNull();
    expect(container.querySelector('[inert]')).toBeNull();
  });

  it('hides the toolbar and locks the text when read-only', async () => {
    const { container } = mount({ readOnly: true });
    await editor();
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(container.querySelector('[contenteditable=false]')).not.toBeNull();
  });

  it('keeps the toolbar but makes everything inert when disabled', async () => {
    const { container } = mount({ disabled: true });
    await editor();
    const inert = container.querySelector('[inert][aria-disabled=true]');
    expect(inert?.contains(screen.getByRole('toolbar'))).toBe(true);
    expect(container.querySelector('[contenteditable=false]')).not.toBeNull();
  });

  it('passes the invalid and described-by state to the text box', async () => {
    mount({ ariaInvalid: true, ariaDescribedBy: 'help-id' });
    const box = await editor();
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(box).toHaveAttribute('aria-describedby', 'help-id');
  });

  it('omits aria-invalid when valid', async () => {
    mount();
    expect(await editor()).not.toHaveAttribute('aria-invalid');
  });

  it('sizes the text box by layout', async () => {
    const framed = mount();
    expect((await editor()).className).toContain('max-h-60');
    framed.unmount();
    mount({ layout: 'body' });
    const body = (await editor()).className;
    expect(body).toContain('min-h-56');
    expect(body).toContain('max-h-[min(70vh,640px)]');
    expect(body).toContain('overflow-y-auto');
    expect(body).not.toContain('max-h-60');
    expect(body).not.toMatch(/overflow-y-visible|overscroll-/);
  });
});

describe('RichEditor change events', () => {
  const start = { path: [0, 0], offset: 0 };

  it('reports an edit that moves the caret first', async () => {
    const onChange = vi.fn();
    mount({ input: { value, onChange } });
    await editor();
    await act(async () => {
      created.editor?.tf.select(start);
      created.editor?.tf.insertText('X');
    });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.lastCall?.[0]).toMatchObject({
      children: [{ type: 'p', children: [{ text: 'XHello' }] }],
    });
  });

  it('stays silent when only the caret moves', async () => {
    const onChange = vi.fn();
    mount({ input: { value, onChange } });
    await editor();
    await act(async () => created.editor?.tf.select(start));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('RichEditor toolbar tooltips', () => {
  it('opens after the half second the rest of the admin uses, with the name and the keycap', async () => {
    const user = userEvent.setup();
    mount();
    await editor();
    const tip = () => document.querySelector('[data-slot="tooltip-content"]');
    await user.hover(screen.getByRole('button', { name: 'Bold' }));
    expect(tip()).toBeNull();
    await waitFor(() => expect(tip()).not.toBeNull());
    expect(tip()).toHaveTextContent('Bold');
    expect(tip()?.querySelector('kbd')).not.toBeNull();
  });
});
