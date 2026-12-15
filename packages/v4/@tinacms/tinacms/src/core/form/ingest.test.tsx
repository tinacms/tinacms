import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../../config';
import { FormProvider, TinaProvider, useFormSave } from '../../editor';
import { t } from '../../index';
import { formatAdapterFor } from '../../plugins/content/local/adapters/format-adapters';
import arrayFieldPlugin from '../../plugins/fields/array/array-field.plugin';
import objectFieldPlugin from '../../plugins/fields/object/object-field.plugin';
import stringFieldPlugin from '../../plugins/fields/string/string-field.plugin';
import { LabelledFields } from '../../test/labelled-fields';
import type { CollectionSchema, TinaDocument } from '../schema/types';

const PLUGINS = [arrayFieldPlugin, objectFieldPlugin, stringFieldPlugin];

const collection: CollectionSchema = {
  name: 'post',
  format: 'mdx',
  fields: [
    t.string({ name: 'title', label: 'Title' }),
    t.object({
      name: 'seo',
      label: 'SEO',
      fields: [t.string({ name: 'title', label: 'SEO title' })],
    }),
    t.array({
      name: 'links',
      label: 'Links',
      fields: [t.string({ name: 'label', label: 'Label' })],
    }),
    t.array({
      name: 'blocks',
      label: 'Blocks',
      templates: [
        {
          name: 'hero',
          label: 'Hero',
          fields: [t.string({ name: 'headline', label: 'Headline' })],
        },
      ],
    }),
  ],
};

const SCHEMA_KEYS = collection.fields.map((field) => field.name);

const STORED = {
  title: 'Hello',
  seo: { canonical: '/a', title: 'SEO' },
  links: [
    { label: 'A', rel: 'nofollow' },
    { label: 'B', target: '_blank' },
    { label: 'C', meta: { weight: 3 } },
  ],
  blocks: [
    { _template: 'hero', headline: 'One', theme: 'dark' },
    { _template: 'hero', headline: 'Two', anchor: 'two' },
  ],
} satisfies TinaDocument;

function SaveButton() {
  const save = useFormSave();
  return (
    <button type='button' onClick={() => save().catch(() => {})}>
      save
    </button>
  );
}

const renderPost = (onSave: (values: TinaDocument) => void) =>
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: PLUGINS,
        schema: { collections: [] },
      })}
    >
      <FormProvider
        collection={collection}
        path='content/posts/hello.mdx'
        document={structuredClone(STORED)}
        onSave={onSave}
      >
        <LabelledFields />
        <SaveButton />
      </FormProvider>
    </TinaProvider>
  );

const saveMock = () => vi.fn<(values: TinaDocument) => void>();

const saveAndRead = async (onSave: ReturnType<typeof saveMock>) => {
  await userEvent.click(screen.getByText('save'));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  return onSave.mock.calls[0][0];
};

const chooseAction = async (list: string, item: number, action: string) => {
  const group = await screen.findByRole('group', { name: list });
  const trigger = Array.from(
    group.querySelectorAll<HTMLElement>('[aria-label^="Actions for"]')
  )[item - 1];
  await userEvent.click(trigger);
  await userEvent.click(
    await screen.findByRole('menuitem', { name: new RegExp(`^${action}`) })
  );
};

describe('keys the schema does not name inside objects and list items', () => {
  it.each(['md', 'json'] as const)(
    'survive a %s save that edits a sibling field',
    async (format) => {
      const onSave = saveMock();
      renderPost(onSave);
      await userEvent.type(await screen.findByLabelText(/^Title\b/), '!');
      const saved = await saveAndRead(onSave);
      const adapter = formatAdapterFor(format);
      const written = adapter.serialize(
        saved,
        adapter.serialize(STORED),
        undefined,
        SCHEMA_KEYS
      );
      expect(adapter.parse(written)).toEqual({ ...STORED, title: 'Hello!' });
      expect(screen.queryByText(/canonical|nofollow|anchor/)).toBeNull();
    }
  );

  it('follow their item through a reorder and the removal of other items', async () => {
    const onSave = saveMock();
    renderPost(onSave);
    const grip = await screen.findByRole('button', { name: 'Move Item 3' });
    grip.focus();
    await userEvent.keyboard('{ArrowUp}');
    await chooseAction('Links', 1, 'Remove');
    await chooseAction('Blocks', 1, 'Remove');
    const blocks = await screen.findByRole('group', { name: 'Blocks' });
    await waitFor(() =>
      expect(within(blocks).getAllByText(/^Hero$/)).toHaveLength(1)
    );
    const saved = await saveAndRead(onSave);
    expect(saved.links).toEqual([STORED.links[2], STORED.links[1]]);
    expect(saved.blocks).toEqual([STORED.blocks[1]]);
    expect(saved.seo).toEqual(STORED.seo);
  });
});
