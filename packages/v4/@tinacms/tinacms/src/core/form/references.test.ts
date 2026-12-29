import { describe, expect, it } from 'vitest';
import type { CollectionSchema, FieldDefinition } from '../schema/types';
import { ABSENT_OBJECT_KEY } from './absent';
import { collectReferences, resolveReferences } from './references';

const collections: CollectionSchema[] = [
  { name: 'post', format: 'mdx', path: 'content/posts', fields: [] },
  { name: 'page', format: 'mdx', path: 'content/pages', fields: [] },
];

const pageReference: FieldDefinition = {
  name: 'page',
  type: 'reference',
  collections: ['page'],
};

const fields: FieldDefinition[] = [
  { name: 'title', type: 'string' },
  pageReference,
  {
    name: 'related',
    type: 'array',
    fields: [pageReference],
  } as FieldDefinition,
  {
    name: 'blocks',
    type: 'array',
    templates: [
      { name: 'hero', fields: [{ name: 'title', type: 'string' }] },
      { name: 'featured', fields: [pageReference] },
    ],
  },
  {
    name: 'pages',
    type: 'array',
    of: pageReference,
  } as FieldDefinition,
];

const page = { title: 'Test Title' };
const resolve = () => page;

describe('collectReferences', () => {
  it('names the collection that owns a stored path', () => {
    const targets = collectReferences(
      { page: 'content/pages/test.mdx' },
      fields,
      collections
    );
    expect(targets).toEqual([
      { collection: 'page', path: 'content/pages/test.mdx' },
    ]);
  });

  it('reaches references inside array items', () => {
    const targets = collectReferences(
      { related: [{ page: 'content/pages/test.mdx' }] },
      fields,
      collections
    );
    expect(targets).toEqual([
      { collection: 'page', path: 'content/pages/test.mdx' },
    ]);
  });

  it('reaches references inside template items', () => {
    const targets = collectReferences(
      {
        blocks: [
          { _template: 'hero', title: 'content/pages/test.mdx' },
          { _template: 'featured', page: 'content/pages/test.mdx' },
        ],
      },
      fields,
      collections
    );
    expect(targets).toEqual([
      { collection: 'page', path: 'content/pages/test.mdx' },
    ]);
  });

  it('reaches each reference in an `of` list', () => {
    const targets = collectReferences(
      { pages: ['content/pages/test.mdx', 'content/pages/other.mdx'] },
      fields,
      collections
    );
    expect(targets).toEqual([
      { collection: 'page', path: 'content/pages/test.mdx' },
      { collection: 'page', path: 'content/pages/other.mdx' },
    ]);
  });

  it('ignores an `of` value that is not a list', () => {
    expect(
      collectReferences(
        { pages: 'content/pages/test.mdx' },
        fields,
        collections
      )
    ).toEqual([]);
  });

  it('ignores a path that no listed collection owns', () => {
    expect(
      collectReferences(
        { page: 'content/posts/other.mdx' },
        fields,
        collections
      )
    ).toEqual([]);
  });

  it('ignores an empty reference', () => {
    expect(collectReferences({ page: '' }, fields, collections)).toEqual([]);
  });
});

describe('resolveReferences', () => {
  it('replaces the path with the document it points at', () => {
    expect(
      resolveReferences(
        { title: 'Hello', page: 'content/pages/test.mdx' },
        fields,
        collections,
        resolve
      )
    ).toEqual({ title: 'Hello', page });
  });

  it('resolves inside array items', () => {
    expect(
      resolveReferences(
        { related: [{ page: 'content/pages/test.mdx' }] },
        fields,
        collections,
        resolve
      )
    ).toEqual({ related: [{ page }] });
  });

  it('resolves inside template items', () => {
    expect(
      resolveReferences(
        {
          blocks: [
            { _template: 'hero', title: 'Hi' },
            { _template: 'featured', page: 'content/pages/test.mdx' },
          ],
        },
        fields,
        collections,
        resolve
      )
    ).toEqual({
      blocks: [
        { _template: 'hero', title: 'Hi' },
        { _template: 'featured', page },
      ],
    });
  });

  it('resolves each reference in an `of` list', () => {
    expect(
      resolveReferences(
        { pages: ['content/pages/test.mdx'] },
        fields,
        collections,
        resolve
      )
    ).toEqual({ pages: [page] });
  });

  it('keeps the path when the document is not available', () => {
    expect(
      resolveReferences(
        { page: 'content/pages/test.mdx' },
        fields,
        collections,
        () => undefined
      )
    ).toEqual({ page: 'content/pages/test.mdx' });
  });

  it('leaves out unset fields, as the saved document does', () => {
    expect(
      resolveReferences(
        { title: null, page: null, related: [{ page: null }] },
        fields,
        collections,
        resolve
      )
    ).toEqual({ related: [{}] });
  });

  it('leaves the values it was given alone', () => {
    const values = { page: 'content/pages/test.mdx' };
    resolveReferences(values, fields, collections, resolve);
    expect(values).toEqual({ page: 'content/pages/test.mdx' });
  });

  it('omits untouched absent objects and strips sentinels from edited objects everywhere', () => {
    const objectFields: FieldDefinition[] = [
      {
        name: 'seo',
        type: 'object',
        fields: [
          { name: 'title', type: 'string' },
          pageReference,
          {
            name: 'social',
            type: 'object',
            fields: [{ name: 'handle', type: 'string' }],
          } as FieldDefinition,
        ],
      } as FieldDefinition,
      {
        name: 'items',
        type: 'array',
        fields: [
          {
            name: 'meta',
            type: 'object',
            fields: [{ name: 'title', type: 'string' }, pageReference],
          } as FieldDefinition,
        ],
      } as FieldDefinition,
      {
        name: 'blocks',
        type: 'array',
        templates: [
          {
            name: 'card',
            fields: [
              {
                name: 'meta',
                type: 'object',
                fields: [{ name: 'title', type: 'string' }, pageReference],
              } as FieldDefinition,
            ],
          },
        ],
      },
    ];

    const resolved = resolveReferences(
      {
        seo: {
          [ABSENT_OBJECT_KEY]: true,
          title: null,
          page: null,
          social: { [ABSENT_OBJECT_KEY]: true, handle: null },
        },
        items: [
          {
            meta: {
              [ABSENT_OBJECT_KEY]: true,
              title: null,
              page: null,
            },
          },
          {
            meta: {
              [ABSENT_OBJECT_KEY]: true,
              title: 'Edited',
              page: 'content/pages/test.mdx',
            },
          },
        ],
        blocks: [
          {
            _template: 'card',
            meta: {
              [ABSENT_OBJECT_KEY]: true,
              title: null,
              page: null,
            },
          },
          {
            _template: 'card',
            meta: {
              [ABSENT_OBJECT_KEY]: true,
              title: 'Card',
              page: 'content/pages/test.mdx',
            },
          },
        ],
      },
      objectFields,
      collections,
      resolve
    );

    expect(resolved).toEqual({
      items: [{}, { meta: { title: 'Edited', page } }],
      blocks: [
        { _template: 'card' },
        { _template: 'card', meta: { title: 'Card', page } },
      ],
    });
    expect(JSON.stringify(resolved)).not.toContain(ABSENT_OBJECT_KEY);
  });

  it('omits untouched absent objects and strips sentinels inside referenced live documents', () => {
    const livePage = {
      title: 'Live Page',
      untouched: { [ABSENT_OBJECT_KEY]: true, note: null },
      edited: { [ABSENT_OBJECT_KEY]: true, note: 'Hi' },
    };
    const resolved = resolveReferences(
      {
        title: 'Hello',
        page: 'content/pages/test.mdx',
        pages: ['content/pages/test.mdx'],
      },
      fields,
      collections,
      () => livePage
    );
    expect(resolved).toEqual({
      title: 'Hello',
      page: { title: 'Live Page', edited: { note: 'Hi' } },
      pages: [{ title: 'Live Page', edited: { note: 'Hi' } }],
    });
    expect(JSON.stringify(resolved)).not.toContain(ABSENT_OBJECT_KEY);
  });
});
