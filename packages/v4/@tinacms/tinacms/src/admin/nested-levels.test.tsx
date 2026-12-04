import { render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import type { CollectionSchema } from '../core/schema/types';
import { toFieldAddress } from '../core/field/address';
import {
  FormProvider,
  type SaveHandler,
  TinaProvider,
  useActiveField,
} from '../editor';
import { t } from '../index';
import { required } from '../plugins/fields';
import arrayFieldPlugin from '../plugins/fields/array/array-field.plugin';
import objectFieldPlugin from '../plugins/fields/object/object-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { LevelHead } from '../test/level-head';
import { DocumentForm } from './document-form';

const collection: CollectionSchema = {
  name: 'page',
  label: 'Pages',
  format: 'mdx',
  fields: [
    t.string({ name: 'title', label: 'Title' }),
    t.object({
      name: 'one',
      label: 'One',
      fields: [
        t.object({
          name: 'two',
          label: 'Two',
          fields: [
            t.object({
              name: 'three',
              label: 'Three',
              fields: [
                t.string({
                  name: 'handle',
                  label: 'Handle',
                  validators: [required()],
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  ],
};

const groupCollection: CollectionSchema = {
  name: 'page',
  label: 'Pages',
  format: 'mdx',
  fields: [
    t.object({
      name: 'seo',
      label: 'SEO',
      fields: [
        t.string({ name: 'title', label: 'Title', validators: [required()] }),
        t.string({ name: 'desc', label: 'Desc' }),
      ],
    }),
    t.array({
      name: 'blocks',
      label: 'Blocks',
      fields: [
        t.object({
          name: 'meta',
          label: 'Meta',
          fields: [
            t.object({
              name: 'deep',
              label: 'Deep',
              fields: [t.string({ name: 'note', label: 'Note' })],
            }),
          ],
        }),
      ],
    }),
  ],
};

const renderGroups = () =>
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [
          objectFieldPlugin,
          arrayFieldPlugin,
          stringFieldPlugin,
          coreValidatorsPlugin,
        ],
        schema: { collections: [] },
      })}
    >
      <FormProvider
        collection={groupCollection}
        path='content/pages/groups.mdx'
        document={{
          seo: { title: '', desc: '' },
          blocks: [{ meta: { deep: { note: 'n' } } }],
        }}
      >
        <LevelHead />
        <DocumentForm />
      </FormProvider>
    </TinaProvider>
  );

const renderForm = (extra?: ReactNode, onSave?: SaveHandler) =>
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [
          objectFieldPlugin,
          arrayFieldPlugin,
          stringFieldPlugin,
          coreValidatorsPlugin,
        ],
        schema: { collections: [] },
      })}
    >
      <FormProvider
        collection={collection}
        path='content/pages/home.mdx'
        document={{ title: 'Home', one: { two: { three: { handle: 'hi' } } } }}
        onSave={onSave}
      >
        <LevelHead />
        <DocumentForm />
        {extra}
      </FormProvider>
    </TinaProvider>
  );

const trailStep = (name: string | RegExp) =>
  within(screen.getByRole('navigation', { name: 'Location' })).getByRole(
    'button',
    { name }
  );

const heading = (name: string) =>
  screen.getByRole('heading', { level: 2, name });

function Activate({ address, name }: { address: string; name: string }) {
  const { setActive } = useActiveField();
  return (
    <button type='button' onClick={() => setActive(toFieldAddress(address))}>
      {name}
    </button>
  );
}

describe('nested form levels', () => {
  it('expands levels 1 and 2 in place and opens level 3 as its own form level', async () => {
    const user = userEvent.setup();
    renderForm();
    expect(await screen.findByText('Two')).toBeVisible();
    expect(screen.queryByLabelText(/^Handle\b/)).toBeNull();
    expect(heading('Home')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Up to / })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Open Three' }));
    expect(await screen.findByLabelText(/^Handle\b/)).toHaveValue('hi');
    expect(heading('Three')).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'Field path' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Up to / })).toBeNull();

    await user.click(trailStep('Two'));
    expect(
      await screen.findByRole('button', { name: 'Open Three' })
    ).toBeVisible();
  });

  it('keeps a named object level open after a save rewrites a value in it', async () => {
    const user = userEvent.setup();
    const saved = vi.fn(() => ({
      path: 'content/pages/home.mdx',
      document: {
        title: 'Home',
        one: { two: { three: { handle: 'HI!' } } },
      },
    }));
    renderForm(undefined, saved);
    await user.click(await screen.findByRole('button', { name: 'Open Three' }));
    await user.type(await screen.findByLabelText(/^Handle\b/), '!');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(heading('Three')).toBeVisible();
    expect(screen.getByLabelText(/^Handle\b/)).toBeVisible();
  });

  it('shows every field on the way in the trail, and goes back to one of them', async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(await screen.findByRole('button', { name: 'Open Three' }));
    const trail = await screen.findByRole('navigation', { name: 'Location' });
    expect(heading('Three')).toBeVisible();
    await user.click(
      within(trail).getByRole('button', { name: 'Show 2 more levels' })
    );
    expect(
      (await screen.findAllByRole('menuitem')).map((item) => item.textContent)
    ).toEqual(['Pages', 'Home']);
    await user.keyboard('{Escape}');
    expect(
      within(trail)
        .getAllByRole('button')
        .map((step) => step.getAttribute('aria-label') ?? step.textContent)
    ).toEqual(['Collections', 'Show 2 more levels', 'One', 'Two']);

    await user.click(trailStep('One'));
    expect(
      await screen.findByRole('button', { name: 'Open Three' })
    ).toBeVisible();
  });

  it('shows an error under the field once it is left, and a red dot on each trail step above it', async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(await screen.findByRole('button', { name: 'Open Three' }));
    const handle = await screen.findByLabelText(/^Handle\b/);
    await user.clear(handle);
    expect(screen.queryByRole('alert')).toBeNull();

    await user.tab();
    expect(await screen.findAllByRole('alert')).not.toHaveLength(0);
    expect(trailStep(/^One.*has errors/)).toBeVisible();
    expect(trailStep(/^Two.*has errors/)).toBeVisible();
    await user.click(
      screen.getByRole('button', { name: 'Show 2 more levels' })
    );
    expect(
      await screen.findByRole('menuitem', { name: /^Home.*has errors/ })
    ).toBeVisible();
  });

  it('keeps showing the error of an edited field after a save is tried', async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(await screen.findByRole('button', { name: 'Open Three' }));
    await user.clear(await screen.findByLabelText(/^Handle\b/));
    await user.click(await screen.findByRole('button', { name: 'Two' }));
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.tab();
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await user.click(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    );
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
  });

  it('closes an open level when the edits are discarded', async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(await screen.findByRole('button', { name: 'Open Three' }));
    await user.type(await screen.findByLabelText(/^Handle\b/), '!');
    expect(heading('Three')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Discard unsaved edits' })
    );
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Discard',
      })
    );
    expect(heading('Home')).toBeVisible();
    expect(
      await screen.findByRole('button', { name: 'Open Three' })
    ).toBeVisible();
  });

  it('keeps a group quiet about a required child the editor never visited', async () => {
    const user = userEvent.setup();
    renderGroups();
    await user.type(await screen.findByLabelText(/^Desc\b/), 'x');
    await user.tab();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the exact message of an unvisited required field once a save is tried', async () => {
    const user = userEvent.setup();
    renderGroups();
    await user.type(await screen.findByLabelText(/^Desc\b/), 'x');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    const alerts = await screen.findAllByRole('alert');
    expect(alerts[0]).toHaveTextContent('Title is required');
  });

  it('opens level 3 of an array item as its own form level', async () => {
    const user = userEvent.setup();
    renderGroups();
    await user.click(await screen.findByRole('button', { name: /^Item 1:/ }));
    await user.click(await screen.findByRole('button', { name: 'Open Deep' }));
    expect(await screen.findByLabelText(/^Note\b/)).toHaveValue('n');
    expect(heading('Deep')).toBeVisible();
  });

  it('opens the levels on the way to a field activated from the preview', async () => {
    const user = userEvent.setup();
    renderForm(<Activate address='one.two.three.handle' name='preview' />);
    expect(await screen.findByText('Two')).toBeVisible();
    expect(screen.queryByLabelText(/^Handle\b/)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'preview' }));
    expect(await screen.findByLabelText(/^Handle\b/)).toHaveFocus();
  });

  it('closes an open level when a field outside it is activated from the preview', async () => {
    const user = userEvent.setup();
    renderForm(<Activate address='title' name='preview' />);
    await user.click(await screen.findByRole('button', { name: 'Open Three' }));
    expect(await screen.findByLabelText(/^Handle\b/)).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'preview' }));
    expect(await screen.findByLabelText(/^Title\b/)).toHaveFocus();
    expect(screen.queryByLabelText(/^Handle\b/)).toBeNull();
  });
});

const rowsCollection: CollectionSchema = {
  name: 'page',
  label: 'Pages',
  format: 'mdx',
  fields: [
    t.object({
      name: 'wrap',
      label: 'Wrap',
      fields: [
        t.array({
          name: 'rows',
          label: 'Rows',
          itemLabel: (item) => item.label,
          fields: [
            t.string({ name: 'label', label: 'Label' }),
            t.string({ name: 'note', label: 'Note' }),
          ],
        }),
      ],
    }),
  ],
};

const renderRows = (extra?: ReactNode) =>
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [objectFieldPlugin, arrayFieldPlugin, stringFieldPlugin],
        schema: { collections: [] },
      })}
    >
      <FormProvider
        collection={rowsCollection}
        path='content/pages/rows.mdx'
        document={{ wrap: { rows: [{ label: 'First', note: 'n1' }] } }}
      >
        <LevelHead />
        <DocumentForm />
        {extra}
      </FormProvider>
    </TinaProvider>
  );

describe('array items as form levels', () => {
  it('opens an item of a list at level 2 as the next form level, with its own trail step', async () => {
    const user = userEvent.setup();
    renderRows();
    expect(screen.queryByRole('textbox', { name: /^Note\b/ })).toBeNull();
    await user.click(await screen.findByRole('button', { name: /^Item 1:/ }));
    expect(await screen.findByRole('textbox', { name: /^Note\b/ })).toHaveValue(
      'n1'
    );
    expect(heading('First')).toBeVisible();
    expect(trailStep('Rows')).toBeVisible();
  });

  it('keeps the item level open while a field inside it is focused', async () => {
    const user = userEvent.setup();
    renderRows();
    await user.click(await screen.findByRole('button', { name: /^Item 1:/ }));
    const note = await screen.findByRole('textbox', { name: /^Note\b/ });
    await user.click(note);
    await user.type(note, '!');
    expect(screen.getByRole('textbox', { name: /^Note\b/ })).toHaveValue('n1!');
    expect(heading('First')).toBeVisible();
  });

  it('opens the item level when a field inside it is activated from the preview', async () => {
    const user = userEvent.setup();
    renderRows(<Activate address='wrap.rows.0.note' name='preview' />);
    await screen.findByRole('button', { name: /^Item 1:/ });
    await user.click(screen.getByRole('button', { name: 'preview' }));
    expect(
      await screen.findByRole('textbox', { name: /^Note\b/ })
    ).toHaveFocus();
  });

  it('goes back up from the item level to the list', async () => {
    const user = userEvent.setup();
    renderRows();
    await user.click(await screen.findByRole('button', { name: /^Item 1:/ }));
    await user.click(await screen.findByRole('button', { name: 'Rows' }));
    expect(screen.queryByRole('textbox', { name: /^Note\b/ })).toBeNull();
    expect(
      await screen.findByRole('button', { name: /^Item 1:/ })
    ).toBeVisible();
  });

  it('opens an item added at level 3 as its own form level', async () => {
    const user = userEvent.setup();
    renderRows();
    await user.click(await screen.findByRole('button', { name: 'Add item' }));
    expect(await screen.findByRole('textbox', { name: /^Note\b/ })).toHaveValue(
      ''
    );
    expect(trailStep('Rows')).toBeVisible();
    expect(
      screen.queryByRole('heading', { level: 2, name: 'rows.mdx' })
    ).toBeNull();
  });

  it('focuses the first field of the item level that Duplicate opens', async () => {
    const user = userEvent.setup();
    renderRows();
    await user.click(
      await screen.findByRole('button', { name: 'Actions for Item 1' })
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Duplicate' })
    );
    expect(
      await screen.findByRole('textbox', { name: /^Label\b/ })
    ).toHaveFocus();
  });
});

describe('a list at level 3', () => {
  const deepCollection: CollectionSchema = {
    name: 'page',
    label: 'Pages',
    format: 'mdx',
    fields: [
      t.object({
        name: 'one',
        label: 'One',
        fields: [
          t.object({
            name: 'two',
            label: 'Two',
            fields: [
              t.array({
                name: 'links',
                fields: [t.string({ name: 'url', label: 'URL' })],
              }),
            ],
          }),
        ],
      }),
    ],
  };

  it('shows a card named by the field, counts a missing list as empty, and counts what is added', async () => {
    const user = userEvent.setup();
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [objectFieldPlugin, arrayFieldPlugin, stringFieldPlugin],
          schema: { collections: [] },
        })}
      >
        <FormProvider
          collection={deepCollection}
          path='content/pages/deep.mdx'
          document={{ one: { two: {} } }}
        >
          <LevelHead />
          <DocumentForm />
        </FormProvider>
      </TinaProvider>
    );
    const card = await screen.findByRole('button', { name: /^Open links/ });
    expect(card).toHaveTextContent('No items');
    await user.click(card);
    expect(
      await screen.findByRole('button', { name: 'Add item' })
    ).toBeVisible();
    expect(heading('links')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Add item' }));
    await user.click(await screen.findByRole('button', { name: 'links' }));
    await user.click(trailStep('Two'));
    expect(
      await screen.findByRole('button', { name: /^Open links/ })
    ).toHaveTextContent('1 item');
  });
});

describe('an open level inside a locked field', () => {
  const lockedCollection: CollectionSchema = {
    name: 'page',
    label: 'Pages',
    format: 'mdx',
    fields: [
      t.array({
        name: 'blocks',
        label: 'Blocks',
        readOnly: true,
        templates: [
          {
            name: 'hero',
            label: 'Hero',
            fields: [t.string({ name: 'text', label: 'Text' })],
          },
        ],
      }),
    ],
  };

  it('keeps the fields of an opened block read-only', async () => {
    const user = userEvent.setup();
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [
            objectFieldPlugin,
            arrayFieldPlugin,
            stringFieldPlugin,
            coreValidatorsPlugin,
          ],
          schema: { collections: [] },
        })}
      >
        <FormProvider
          collection={lockedCollection}
          path='content/pages/locked.mdx'
          document={{ blocks: [{ _template: 'hero', text: 'first' }] }}
        >
          <LevelHead />
          <DocumentForm />
        </FormProvider>
      </TinaProvider>
    );
    await user.click(
      await screen.findByRole('button', { name: /^Item 1: Hero/ })
    );
    expect(await screen.findByLabelText(/^Text\b/)).toHaveAttribute('readonly');
  });
});
