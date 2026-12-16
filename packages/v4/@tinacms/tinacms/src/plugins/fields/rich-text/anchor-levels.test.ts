import { get } from 'react-hook-form';
import { describe, expect, it } from 'vitest';
import { resolveFieldPlugins } from '../../../core/field/registry';
import { ingestDocument } from '../../../core/form/ingest';
import { addressesWithValidators } from '../../../core/validation';
import { inDocumentOrder } from '../../../editor/field-errors';
import { fieldsAlong, lockAbove } from '../../../editor/form-view-state';
import { t } from '../../../index';
import { required } from '../index';
import arrayFieldPlugin from '../array/array-field.plugin';
import imageFieldPlugin from '../image/image-field.plugin';
import objectFieldPlugin from '../object/object-field.plugin';
import stringFieldPlugin from '../string/string-field.plugin';
import richTextFieldPlugin from './rich-text-field.plugin';

const cta = {
  name: 'Cta',
  label: 'Call to action',
  key: 'cta',
  fields: [
    t.string({ name: 'title', label: 'Title' }),
    t.string({
      name: 'link',
      label: 'Link',
      validators: [{ name: 'matchesTitle' }],
    }),
  ],
};

const fields = [
  t.string({ name: 'title', label: 'Title', validators: [required()] }),
  t.richText({ name: 'body', label: 'Body', templates: [cta], readOnly: true }),
];

const setup = async () => {
  const registry = await resolveFieldPlugins([
    stringFieldPlugin,
    objectFieldPlugin,
    imageFieldPlugin,
    richTextFieldPlugin,
  ]);
  const values = ingestDocument(
    {
      title: 'Hi',
      body: 'One.\n\n<Cta title="First" />\n\n![](/a.png)\n\n<Cta title="Second" />\n',
    },
    fields,
    { registry }
  );
  return { registry, values, valueAt: (path: string) => get(values, path) };
};

describe('the address walk through rich-text anchors', () => {
  it('opens an embed as an item level with its template fields and label', async () => {
    const { registry, valueAt } = await setup();
    const along = fieldsAlong('body.anchor-2.title', fields, valueAt, registry);
    expect(along.map((step) => step.label)).toEqual([
      'Body',
      'Call to action',
      'Title',
    ]);
    expect(along[1]).toMatchObject({ address: 'body.anchor-2', item: true });
  });

  it('names a picture level "Picture" with Image, Caption and Alt', async () => {
    const { registry, valueAt } = await setup();
    const along = fieldsAlong('body.anchor-1.url', fields, valueAt, registry);
    expect(along.map((step) => step.label)).toEqual([
      'Body',
      'Picture',
      'Image',
    ]);
  });

  it('stops at the field for a key with no live anchor', async () => {
    const { registry, valueAt } = await setup();
    expect(
      fieldsAlong('body.anchor-9.title', fields, valueAt, registry).map(
        (step) => step.address
      )
    ).toEqual(['body']);
  });

  it('inherits the read-only lock of the rich-text field', async () => {
    const { registry, valueAt } = await setup();
    expect(lockAbove('body.anchor-0', fields, valueAt, registry)).toEqual({
      disabled: false,
      readOnly: true,
    });
  });

  it('sorts embed fields at their anchor in the text', async () => {
    const { registry, valueAt } = await setup();
    const ordered = inDocumentOrder(
      [
        { address: 'body.anchor-2.title' },
        { address: 'body.anchor-0.link' },
        { address: 'title' },
        { address: 'body.anchor-0.title' },
      ],
      fields,
      valueAt,
      registry
    );
    expect(ordered.map((entry) => entry.address)).toEqual([
      'title',
      'body.anchor-0.title',
      'body.anchor-0.link',
      'body.anchor-2.title',
    ]);
  });

  it('lists embed fields whose validators read siblings', async () => {
    const { registry, values } = await setup();
    expect(
      addressesWithValidators(
        fields,
        values,
        new Set(['required']),
        '',
        registry
      )
    ).toEqual(['body.anchor-0.link', 'body.anchor-2.link']);
  });

  it('shows each level of rich text in a list item and inside an embed', async () => {
    const registry = await resolveFieldPlugins([
      stringFieldPlugin,
      objectFieldPlugin,
      arrayFieldPlugin,
      richTextFieldPlugin,
    ]);
    const box = {
      name: 'Box',
      label: 'Box',
      key: 'box',
      fields: [
        t.richText({ name: 'children', label: 'Inside', templates: [cta] }),
      ],
    };
    const listed = [
      t.array({
        name: 'items',
        label: 'Items',
        fields: [t.richText({ name: 'text', label: 'Text', templates: [box] })],
      }),
    ];
    const values = ingestDocument(
      { items: [{ text: '<Box>\n  <Cta title="Deep" />\n</Box>\n' }] },
      listed,
      { registry }
    );
    const along = fieldsAlong(
      'items.0.text.anchor-0.children.anchor-0.title',
      listed,
      (path) => get(values, path),
      registry
    );
    expect(along.map((step) => step.label)).toEqual([
      'Items',
      'Item 1',
      'Text',
      'Box',
      'Inside',
      'Call to action',
      'Title',
    ]);
  });
});
