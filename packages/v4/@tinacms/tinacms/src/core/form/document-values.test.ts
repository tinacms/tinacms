import { describe, expect, it } from 'vitest';
import { resolveFieldPlugins } from '../field/registry';
import { t } from '../../index';
import objectFieldPlugin from '../../plugins/fields/object/object-field.plugin';
import arrayFieldPlugin from '../../plugins/fields/array/array-field.plugin';
import richTextFieldPlugin from '../../plugins/fields/rich-text/rich-text-field.plugin';
import stringFieldPlugin from '../../plugins/fields/string/string-field.plugin';
import { ingestDocument } from './ingest';
import { documentValuesOf } from './document-values';

const cta = {
  name: 'Cta',
  label: 'Call to action',
  key: 'cta',
  fields: [t.string({ name: 'title', label: 'Title' })],
};

const fields = [
  t.string({ name: 'title', label: 'Title' }),
  t.richText({ name: 'body', label: 'Body', templates: [cta] }),
  t.object({
    name: 'section',
    label: 'Section',
    fields: [t.richText({ name: 'notes', label: 'Notes', templates: [cta] })],
  }),
  t.array({
    name: 'items',
    label: 'Items',
    fields: [t.richText({ name: 'text', label: 'Text', templates: [cta] })],
  }),
];

describe('the document the preview reads', () => {
  it('folds anchor data back into each node at any depth, with no keys or orphans', async () => {
    const registry = await resolveFieldPlugins([
      stringFieldPlugin,
      objectFieldPlugin,
      arrayFieldPlugin,
      richTextFieldPlugin,
    ]);
    const context = { registry, documentPath: 'a.mdx' };
    const values = ingestDocument(
      {
        title: 'Hi',
        body: '<Cta title="Top" />\n',
        section: { notes: '<Cta title="In object" />\n' },
        items: [{ text: '<Cta title="In list" />\n' }],
      },
      fields,
      context
    );
    (values.body as Record<string, unknown>)['anchor-0'] = { title: 'Live' };
    (values.body as Record<string, unknown>)['anchor-orphan'] = { title: 'x' };

    const document = documentValuesOf(values, fields, context);
    const posted = JSON.stringify(document);
    expect(posted).not.toContain('anchor');
    expect(document.body).toMatchObject({
      children: [{ type: 'mdxJsxFlowElement', props: { title: 'Live' } }],
    });
    expect(posted).toContain('"props":{"title":"In object"}');
    expect(posted).toContain('"props":{"title":"In list"}');
    expect(document.title).toBe('Hi');
  });

  it('converts rich text inside a list of templates, so a picture keeps its url, caption and alt', async () => {
    const listFields = [
      t.array({
        name: 'blocks',
        label: 'Blocks',
        templates: [
          {
            name: 'Note',
            label: 'Note',
            fields: [t.richText({ name: 'text', label: 'Text' })],
          },
        ],
      }),
    ];
    const registry = await resolveFieldPlugins([
      stringFieldPlugin,
      arrayFieldPlugin,
      richTextFieldPlugin,
    ]);
    const context = { registry, documentPath: 'a.mdx' };
    const values = ingestDocument(
      {
        blocks: [{ _template: 'Note', text: '![A cat](/cat.png "Sleepy")\n' }],
      },
      listFields,
      context
    );
    const posted = JSON.stringify(
      documentValuesOf(values, listFields, context)
    );
    expect(posted).toContain(
      '"url":"/cat.png","caption":"Sleepy","alt":"A cat"'
    );
    expect(posted).not.toContain('anchor');
  });

  it('converts the rich-text items of a list whose `of` is a plain rich-text object', async () => {
    const listFields = [
      t.array({
        name: 'notes',
        label: 'Notes',
        of: { type: 'rich-text', name: 'note', label: 'Note' },
      }),
    ];
    const registry = await resolveFieldPlugins([
      stringFieldPlugin,
      arrayFieldPlugin,
      richTextFieldPlugin,
    ]);
    const context = { registry, documentPath: 'a.mdx' };
    const values = ingestDocument(
      { notes: ['![A cat](/cat.png "Sleepy")\n'] },
      listFields,
      context
    );
    const posted = JSON.stringify(
      documentValuesOf(values, listFields, context)
    );
    expect(posted).toContain(
      '"url":"/cat.png","caption":"Sleepy","alt":"A cat"'
    );
    expect(posted).not.toContain('anchor');
  });
});
