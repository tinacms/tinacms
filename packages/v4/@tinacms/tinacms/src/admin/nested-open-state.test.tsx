import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { asResolvedConfig } from '../config';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { FormProvider, TinaProvider, useFormId } from '../editor';
import { formStatus, useFormStore } from '../form/form-store';
import { t } from '../index';
import arrayFieldPlugin from '../plugins/fields/array/array-field.plugin';
import type { ListDisplay } from '../plugins/fields/array/array-field.schema';
import objectFieldPlugin from '../plugins/fields/object/object-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import { LevelHead } from '../test/level-head';
import { DocumentForm } from './document-form';

const collectionFor = (display?: ListDisplay): CollectionSchema => ({
  name: 'page',
  label: 'Pages',
  format: 'mdx',
  fields: [
    t.string({ name: 'title', label: 'Title' }),
    t.array({
      name: 'cards',
      label: 'Cards',
      display,
      fields: [
        t.string({ name: 'heading', label: 'Heading' }),
        t.object({
          name: 'extra',
          label: 'Extra',
          display: 'collapsible',
          fields: [t.string({ name: 'note', label: 'Note' })],
        }),
        t.array({
          name: 'links',
          label: 'Links',
          fields: [t.string({ name: 'label', label: 'Label' })],
        }),
      ],
    }),
  ],
});

const DOCUMENT: TinaDocument = {
  title: 'Home',
  cards: [
    { heading: 'First', extra: { note: 'one' } },
    { heading: 'Second', extra: { note: 'two' } },
  ],
};

function Controls() {
  const formId = useFormId();
  const dirty = useFormStore(
    (state) => formStatus(state.forms[formId]) === 'dirty'
  );
  return <output aria-label='Form state'>{dirty ? 'Unsaved' : 'Saved'}</output>;
}

const renderForm = (
  display: ListDisplay | undefined,
  document: TinaDocument = DOCUMENT
) => {
  const writes: TinaDocument[] = [];
  const collection = collectionFor(display);
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [objectFieldPlugin, arrayFieldPlugin, stringFieldPlugin],
        schema: { collections: [collection] },
      })}
    >
      <FormProvider
        collection={collection}
        path='content/pages/home.mdx'
        document={document}
        onSave={(value) => {
          writes.push(value);
          return { path: 'content/pages/home.mdx', document: value };
        }}
      >
        <LevelHead />
        <DocumentForm />
        <Controls />
      </FormProvider>
    </TinaProvider>
  );
  return writes;
};

type User = ReturnType<typeof userEvent.setup>;

// A card head is named "Item N: <summary>".
const card = (name: RegExp) => screen.getByRole('button', { name });

const toggleFirst = async (user: User) => {
  await screen.findByLabelText(/^Title\b/);
  await user.click(card(/^Item 1: First/));
};

const save = async (user: User) => {
  await user.click(screen.getByRole('button', { name: /^Save/ }));
};

describe.each([
  ['no display', undefined],
  ['collapsible', 'collapsible' as const],
])('a list nested in a list item, %s', (_, display) => {
  it('stays saved when its card closes and opens again', async () => {
    const user = userEvent.setup();
    renderForm(display);
    await toggleFirst(user);
    await toggleFirst(user);
    await toggleFirst(user);
    expect(
      screen.getByRole('status', { name: 'Form state' })
    ).toHaveTextContent('Saved');
  });

  it('is not written to a file that has no key for it', async () => {
    const user = userEvent.setup();
    const writes = renderForm(display);
    await toggleFirst(user);
    await user.type(screen.getByLabelText(/^Title\b/), '!');
    await save(user);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toStrictEqual({ ...DOCUMENT, title: 'Home!' });
    await waitFor(() =>
      expect(
        screen.getByRole('status', { name: 'Form state' })
      ).toHaveTextContent('Saved')
    );
  });

  it('keeps an empty list that the file holds', async () => {
    const user = userEvent.setup();
    const document = {
      title: 'Home',
      cards: [{ heading: 'First', extra: { note: 'one' }, links: [] }],
    };
    const writes = renderForm(display, document);
    await toggleFirst(user);
    await user.type(screen.getByLabelText(/^Title\b/), '!');
    await save(user);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toStrictEqual({ ...document, title: 'Home!' });
  });
});
