import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContentError } from '../../core/content/contract';
import { NameDialog } from './dialogs';

const templates = [
  { name: 'article', label: 'Article' },
  { name: 'event', label: 'Event' },
];

const renderDialog = (
  onSubmit: (name: string, template?: string) => Promise<void>
) =>
  render(
    <NameDialog
      open
      title='New document in Pages'
      label='File name'
      confirmLabel='Create document'
      initialName=''
      extension='.mdx'
      templates={templates}
      onSubmit={onSubmit}
      onClose={() => {}}
      focusAfter={() => false}
    />
  );

afterEach(cleanup);

describe('the Template select of the New document dialog', () => {
  it('opens, moves and picks with the keyboard alone', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async (_name: string, _template?: string) => {});
    renderDialog(onSubmit);
    const dialog = await screen.findByRole('dialog');
    const select = within(dialog).getByRole('combobox', { name: 'Template' });

    select.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('listbox')).toBeVisible();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(select).toHaveTextContent(/Article|Event/);
    expect(screen.queryByRole('listbox')).toBeNull();

    await user.tab();
    await user.keyboard('doc{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toBe('doc');
    expect(['article', 'event']).toContain(onSubmit.mock.calls[0]?.[1]);
  });

  it('closes the list on Escape and keeps the dialog open', async () => {
    const user = userEvent.setup();
    renderDialog(async () => {});
    const dialog = await screen.findByRole('dialog');
    const select = within(dialog).getByRole('combobox', { name: 'Template' });
    select.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('listbox');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('dialog')).toBeVisible();
    expect(select).toHaveTextContent('Choose a template');
  });

  it('shows an invalid-template refusal under the select, not under the name', async () => {
    const user = userEvent.setup();
    renderDialog(async () => {
      throw new ContentError('invalid-template');
    });
    const dialog = await screen.findByRole('dialog');
    const select = within(dialog).getByRole('combobox', { name: 'Template' });
    await user.click(select);
    await user.click(await screen.findByRole('option', { name: 'Article' }));
    const name = within(dialog).getByRole('textbox', { name: 'File name' });
    await user.type(name, 'doc');
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Choose a template of this collection.');
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAttribute('aria-describedby', alert.id);
    expect(name).not.toHaveAttribute('aria-invalid');
    expect(within(dialog).getAllByRole('alert')).toHaveLength(1);
  });
});
