import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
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
      emptyMessage='Enter a file name.'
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

  it('starts again with no template when the dialog reopens', async () => {
    const user = userEvent.setup();
    function Reopening() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type='button' onClick={() => setOpen(true)}>
            Reopen
          </button>
          <NameDialog
            open={open}
            title='New document in Pages'
            label='File name'
            confirmLabel='Create document'
            emptyMessage='Enter a file name.'
            initialName=''
            extension='.mdx'
            templates={templates}
            onSubmit={async () => {}}
            onClose={() => setOpen(false)}
            focusAfter={() => false}
          />
        </>
      );
    }
    render(<Reopening />);
    let dialog = await screen.findByRole('dialog');
    await user.click(
      within(dialog).getByRole('combobox', { name: 'Template' })
    );
    await user.click(await screen.findByRole('option', { name: 'Event' }));
    expect(
      within(dialog).getByRole('combobox', { name: 'Template' })
    ).toHaveTextContent('Event');

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Reopen' }));

    dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('combobox', { name: 'Template' })
    ).toHaveTextContent('Choose a template');
  });
});

describe('a refusal that arrives while the user keeps editing', () => {
  const deferred = () => {
    let reject: (cause: unknown) => void = () => {};
    const promise = new Promise<void>((_, fail) => {
      reject = fail;
    });
    return { promise, reject };
  };

  const startCreate = async (onSubmit: () => Promise<void>) => {
    const user = userEvent.setup();
    renderDialog(onSubmit);
    const dialog = await screen.findByRole('dialog');
    const select = within(dialog).getByRole('combobox', { name: 'Template' });
    await user.click(select);
    await user.click(await screen.findByRole('option', { name: 'Article' }));
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'doc'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    return { user, dialog, select };
  };

  it('still shows a name-taken refusal after the template changes', async () => {
    const pending = deferred();
    const { user, dialog, select } = await startCreate(() => pending.promise);
    await user.click(select);
    await user.click(await screen.findByRole('option', { name: 'Event' }));
    pending.reject(new ContentError('name-taken'));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'A document or folder with that name already exists.'
    );
  });

  it('drops a name-taken refusal after the name changes', async () => {
    const pending = deferred();
    const { user, dialog } = await startCreate(() => pending.promise);
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'x'
    );
    pending.reject(new ContentError('name-taken'));
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: 'Create document' })
      ).toBeEnabled()
    );
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('shows a failure that is not about the name, even after the name changes', async () => {
    const pending = deferred();
    const { user, dialog } = await startCreate(() => pending.promise);
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'x'
    );
    pending.reject(new ContentError('draft-not-stored'));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This browser cannot keep the new document.'
    );
  });

  it('runs one create for a second press and disables Cancel meanwhile', async () => {
    const pending = deferred();
    const onSubmit = vi.fn(() => pending.promise);
    const { user, dialog } = await startCreate(onSubmit);
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(
      within(dialog).getByRole('button', { name: 'Cancel' })
    ).toBeDisabled();
    pending.reject(new ContentError('name-taken'));
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: 'Cancel' })
      ).toBeEnabled()
    );
  });
});
