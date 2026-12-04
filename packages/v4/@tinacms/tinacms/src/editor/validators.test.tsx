import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { DocumentForm } from '../admin/document-form';
import { DocumentErrorPane } from '../admin/error-summary';
import { defineClientPlugin } from '../client';
import { asResolvedConfig } from '../config';
import { toFieldAddress } from '../core/field/address';
import type { ValidatorFactory } from '../core/field/contract';
import { definePlugin } from '../core/plugin';
import type { CollectionSchema } from '../core/schema/types';
import { t } from '../index';
import { min } from '../plugins/fields';
import arrayFieldPlugin from '../plugins/fields/array/array-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { LabelledFields } from '../test/labelled-fields';
import { useFieldErrors } from './hooks';
import { FormProvider, TinaProvider, useFormId, useFormSave } from './index';

const matches: ValidatorFactory =
  (pattern, message = 'Invalid format') =>
  (value) =>
    typeof value === 'string' && !new RegExp(String(pattern)).test(value)
      ? String(message)
      : null;

const sameAs: ValidatorFactory =
  (other) =>
  (value, { siblings }) =>
    value === siblings[String(other)] ? null : `Must equal ${other}`;

const validatorsPlugin = definePlugin({
  name: 'test:validators',
  provides: ['validator'],
  validators: ['matches', 'sameAs'],
  client: async () => ({
    default: defineClientPlugin({ validators: { matches, sameAs } }),
  }),
});

const collection: CollectionSchema = {
  name: 'post',
  format: 'mdx',
  fields: [
    t.string({
      name: 'title',
      label: 'Title',
      validators: [
        min(3),
        { name: 'matches', args: ['^[A-Z]', 'Must start with a capital'] },
      ],
    }),
    t.string({
      name: 'slug',
      label: 'Slug',
      validators: [{ name: 'sameAs', args: ['title'] }],
    }),
  ],
};

const renderForm = (document: Record<string, string>) =>
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [stringFieldPlugin, validatorsPlugin, coreValidatorsPlugin],
        schema: { collections: [] },
      })}
    >
      <FormProvider
        collection={collection}
        path='content/posts/validators.mdx'
        document={document}
      >
        <LabelledFields />
      </FormProvider>
    </TinaProvider>
  );

describe('field-level validators in the editor', () => {
  it('shows a registered validator message beside the Zod one', async () => {
    renderForm({ title: 'Hello', slug: 'hi' });
    const title = await screen.findByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await userEvent.type(title, 'hi');
    await userEvent.tab();
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.map((alert) => alert.textContent)).toEqual([
      'Title must be at least 3 characters',
      'Must start with a capital',
    ]);
  });

  it('clears a sibling rule when the sibling changes, not only the field', async () => {
    renderForm({ title: 'Hello', slug: 'Hello' });
    const slug = await screen.findByRole('textbox', { name: 'Slug' });
    await userEvent.type(slug, '!');
    await userEvent.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Must equal title'
    );
    const title = await screen.findByRole('textbox', { name: 'Title' });
    await userEvent.type(title, '!');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('shows a sibling rule message at its own field, not at the sibling', async () => {
    renderForm({ title: 'Hello', slug: 'Hello' });
    const title = await screen.findByRole('textbox', { name: 'Title' });
    const slug = screen.getByRole('textbox', { name: 'Slug' });
    await userEvent.click(slug);
    await userEvent.tab();
    await userEvent.type(title, '!');
    const slugWrapper = slug.closest<HTMLElement>(
      '[data-slot="field-wrapper"]'
    );
    const titleWrapper = title.closest<HTMLElement>(
      '[data-slot="field-wrapper"]'
    );
    if (!slugWrapper || !titleWrapper) throw new Error('No field wrapper');
    expect(await within(slugWrapper).findByRole('alert')).toHaveTextContent(
      'Must equal title'
    );
    expect(within(titleWrapper).queryByRole('alert')).toBeNull();
  });

  it('gives a validator the sibling values of its field', async () => {
    renderForm({ title: 'Hello', slug: 'Hello' });
    const slug = await screen.findByRole('textbox', { name: 'Slug' });
    await userEvent.type(slug, '!');
    await userEvent.tab();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Must equal title'
    );
  });
});

function SaveProbe() {
  const save = useFormSave();
  return (
    <button type='button' onClick={() => save().catch(() => {})}>
      probe-save
    </button>
  );
}

function ListErrorsProbe() {
  const messages = useFieldErrors(toFieldAddress('items'));
  return <span data-testid='list-errors'>{messages.join('|')}</span>;
}

describe('a list-level message while its items are edited', () => {
  const listCollection: CollectionSchema = {
    name: 'page',
    label: 'Pages',
    format: 'mdx',
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.array({
        name: 'items',
        label: 'Items',
        validators: [min(2)],
        fields: [t.string({ name: 'heading', label: 'Heading' })],
      }),
    ],
  };

  const renderListForm = (document: Record<string, unknown>) =>
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [stringFieldPlugin, arrayFieldPlugin, coreValidatorsPlugin],
          schema: { collections: [] },
        })}
      >
        <FormProvider
          collection={listCollection}
          path='content/pages/list.mdx'
          document={document}
        >
          <DocumentForm />
          <DocumentErrorPane />
          <ListErrorsProbe />
          <SaveProbe />
        </FormProvider>
      </TinaProvider>
    );

  it('keeps the list own message after a keystroke inside a list item', async () => {
    renderListForm({ title: 'T', items: [{ heading: 'Only' }] });
    await userEvent.click(
      await screen.findByRole('button', { name: 'probe-save' })
    );
    await waitFor(() =>
      expect(screen.getByTestId('list-errors').textContent).toMatch(
        /must be at least 2 items/
      )
    );
    expect(
      (await screen.findAllByText(/must be at least 2 items/)).length
    ).toBeGreaterThan(0);
    const card = screen
      .getAllByRole('button', { expanded: false })
      .find(
        (button) =>
          !/^(Actions for|Move|Add)/.test(
            button.getAttribute('aria-label') ?? button.textContent ?? ''
          )
      );
    if (card) await userEvent.click(card);
    await userEvent.type(screen.getByRole('textbox', { name: 'Heading' }), '!');
    // The list address never joins the re-trigger, so nothing re-validates
    // the keystroke away from the message.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.getByTestId('list-errors').textContent).toMatch(
      /must be at least 2 items/
    );
    expect(
      screen.getAllByText(/must be at least 2 items/).length
    ).toBeGreaterThan(0);
  });
});
