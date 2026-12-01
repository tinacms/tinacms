import { describe, expect, it } from 'vitest';
import { required, t } from '../../../index';
import type { FieldSchema } from '../../../core/schema/types';
import {
  foldAnchors,
  liveAnchorKeys,
  resolveAnchor,
  splitAnchors,
} from './anchors';
import { markdownCodec } from './markdown.codec';
import { mdxCodec } from './mdx.codec';
import { serializeRichText, writesSameSource } from './rich-text-codecs';

const body = t.richText({
  name: 'body',
  templates: [
    {
      name: 'Cta',
      label: 'Call to action',
      key: 'cta',
      fields: [
        t.string({ name: 'title', label: 'Title' }),
        t.richText({
          name: 'children',
          label: 'Note',
          templates: [
            {
              name: 'Badge',
              label: 'Badge',
              key: 'badge',
              inline: true,
              fields: [t.string({ name: 'text', label: 'Text' })],
            },
          ],
        }),
      ],
    },
    {
      name: 'Badge',
      label: 'Badge',
      key: 'badge',
      inline: true,
      fields: [t.string({ name: 'text', label: 'Text' })],
    },
  ],
});

const MDX = `Intro with a <Badge text="new" /> badge.

<Cta title="Buy now">
  Read **this** first
</Cta>

![A cat](/uploads/cat.png "The cat")

<Cta title="Second" />

Unknown <Mystery size={3} /> stays.
`;

describe('anchor split and fold', () => {
  it('writes an unchanged document back byte-identical', () => {
    const value = splitAnchors(mdxCodec.parse(MDX, body), body);
    const canonical = mdxCodec.serialize(
      foldAnchors(mdxCodec.parse(MDX, body), body),
      body
    );
    expect(mdxCodec.serialize(foldAnchors(value, body), body)).toBe(canonical);
    expect(serializeRichText(value, mdxCodec, body)).toBe(canonical);
  });

  it('round-trips a markdown picture with its caption as the title', () => {
    const source = '![Alt text](/uploads/a.png "A caption")\n';
    const value = splitAnchors(markdownCodec.parse(source, body), body);
    expect(value['anchor-0']).toEqual({
      url: '/uploads/a.png',
      alt: 'Alt text',
      caption: 'A caption',
    });
    expect(serializeRichText(value, markdownCodec, body)).toBe(source);
  });

  it('gives the same keys to two parses of the same source', () => {
    const first = splitAnchors(mdxCodec.parse(MDX, body), body);
    const second = splitAnchors(mdxCodec.parse(MDX, body), body);
    expect(liveAnchorKeys(first)).toEqual(liveAnchorKeys(second));
    expect(liveAnchorKeys(first)).toEqual([
      'anchor-0',
      'anchor-1',
      'anchor-2',
      'anchor-3',
      'anchor-4',
    ]);
  });

  it('keeps no data in the tree, only the key', () => {
    const value = splitAnchors(mdxCodec.parse(MDX, body), body);
    expect(JSON.stringify(value.children)).not.toContain('Buy now');
    expect(value['anchor-1']).toMatchObject({ title: 'Buy now' });
    expect(value['anchor-2']).toMatchObject({ url: '/uploads/cat.png' });
  });

  it('splits rich text inside an embed with its own keys', () => {
    const value = splitAnchors(
      mdxCodec.parse(
        '<Cta title="x">\n  Hi <Badge text="inner" />\n</Cta>\n',
        body
      ),
      body
    );
    const note = (value['anchor-0'] as { children: Record<string, unknown> })
      .children;
    expect(note['anchor-0']).toEqual({ text: 'inner' });
  });

  it('writes an edited entry into the node, and drops an orphan entry', () => {
    const value = splitAnchors(
      mdxCodec.parse('<Cta title="Old" />\n', body),
      body
    );
    const edited = {
      ...value,
      'anchor-0': { title: 'New' },
      'anchor-orphan': { title: 'Gone' },
    };
    const source = serializeRichText(edited, mdxCodec, body);
    expect(source).toContain('title="New"');
    expect(source).not.toContain('Gone');
  });

  it('writes no prop for a field left empty or cleared', () => {
    const value = splitAnchors(
      mdxCodec.parse('<Cta title="Old" />\n', body),
      body
    );
    const edited = {
      ...value,
      'anchor-0': { title: 'Old', icon: undefined, link: null },
    };
    expect(serializeRichText(edited, mdxCodec, body)).toBe(
      '<Cta title="Old" />\n'
    );
  });

  it('keeps an empty string prop when another embed changes', () => {
    const value = splitAnchors(
      mdxCodec.parse('<Badge text="" />\n\n<Cta title="Old" />\n', body),
      body
    );
    const edited = { ...value, 'anchor-1': { title: 'New' } };
    expect(serializeRichText(edited, mdxCodec, body)).toBe(
      '<Badge text="" />\n\n<Cta title="New" />\n'
    );
  });

  it('compares the folded source, so keys never make two documents differ', () => {
    const parsed = splitAnchors(mdxCodec.parse(MDX, body), body);
    const rekeyed = {
      type: 'root' as const,
      children: parsed.children.map((node) =>
        node.type === 'mdxJsxFlowElement' && node.anchor === 'anchor-1'
          ? { ...node, anchor: 'anchor-x7' }
          : node
      ),
      ...Object.fromEntries(
        Object.entries(parsed)
          .filter(([key]) => key !== 'type' && key !== 'children')
          .map(([key, entry]) => [
            key === 'anchor-1' ? 'anchor-x7' : key,
            entry,
          ])
      ),
    };
    expect(
      writesSameSource(parsed, rekeyed, body, { documentPath: 'a.mdx' })
    ).toBe(true);
  });

  it('sees an edit written into an entry in place', () => {
    const value = splitAnchors(
      mdxCodec.parse('<Cta title="Old" />\n', body),
      body
    );
    const before = serializeRichText(value, mdxCodec, body);
    (value['anchor-0'] as Record<string, unknown>).title = 'New';
    expect(serializeRichText(value, mdxCodec, body)).not.toBe(before);
  });
});

describe('a list prop inside an embed', () => {
  const withLists = t.richText({
    name: 'body',
    templates: [
      {
        name: 'Feature',
        label: 'Feature',
        key: 'feature',
        fields: [
          t.array({
            name: 'links',
            label: 'Links',
            fields: [t.string({ name: 'href', label: 'Href' })],
          }),
          t.array({
            name: 'tags',
            label: 'Tags',
            of: t.string({ name: 'tag' }),
          }),
          t.object({
            name: 'meta',
            label: 'Meta',
            fields: [
              t.array({
                name: 'rows',
                label: 'Rows',
                fields: [t.number({ name: 'n', label: 'N' })],
              }),
            ],
          }),
        ],
      },
    ],
  });

  const SOURCE =
    '<Feature links={[{ href: "x" }]} tags={["a", "b"]} meta={{ rows: [{ n: 1 }] }} />\n';

  it('reads, edits and writes list data', () => {
    const value = splitAnchors(mdxCodec.parse(SOURCE, withLists), withLists);
    expect(value['anchor-0']).toEqual({
      links: [{ href: 'x' }],
      tags: ['a', 'b'],
      meta: { rows: [{ n: 1 }] },
    });
    const edited = {
      ...value,
      'anchor-0': {
        links: [{ href: 'x' }, { href: 'y' }],
        tags: ['c'],
        meta: { rows: [{ n: 2 }] },
      },
    };
    const source = serializeRichText(edited, mdxCodec, withLists);
    expect(
      splitAnchors(mdxCodec.parse(source, withLists), withLists)['anchor-0']
    ).toEqual(edited['anchor-0']);
  });
});

describe('a blocks list inside an embed', () => {
  const items = t.array({
    name: 'items',
    label: 'Items',
    templates: [
      {
        name: 'card',
        label: 'Card',
        fields: [
          t.string({ name: 'title', label: 'Title' }),
          t.array({
            name: 'tags',
            label: 'Tags',
            of: t.string({ name: 'tag' }),
          }),
        ],
      },
    ],
  });
  const card = { _template: 'card', title: 'A', tags: ['x'] };
  const featureWith = (field: FieldSchema) =>
    t.richText({
      name: 'body',
      templates: [
        { name: 'Feature', label: 'Feature', key: 'feature', fields: [field] },
      ],
    });

  it.each([
    ['on the embed', featureWith(items), { items: [card] }],
    [
      'inside an object',
      featureWith(t.object({ name: 'box', label: 'Box', fields: [items] })),
      { box: { items: [card] } },
    ],
    [
      'inside a list of objects',
      featureWith(t.array({ name: 'rows', label: 'Rows', fields: [items] })),
      { rows: [{ items: [card] }] },
    ],
  ])(
    'refuses to write it %s, so no file it cannot read back is saved',
    (_, field, data) => {
      const value = splitAnchors(mdxCodec.parse('<Feature />\n', field), field);
      const edited = { ...value, 'anchor-0': data };
      expect(() => serializeRichText(edited, mdxCodec, field)).toThrow(
        expect.objectContaining({
          cause: expect.objectContaining({
            message: expect.stringMatching(/can't be saved as markdown yet/),
          }),
        })
      );
    }
  );
});

describe('a blocks list inside an embed, read from a file', () => {
  const items = t.array({
    name: 'items',
    label: 'Items',
    templates: [
      {
        name: 'card',
        label: 'Card',
        fields: [t.string({ name: 's', label: 'S' })],
      },
    ],
  });
  const boxed = (name: string, field: FieldSchema) =>
    t.richText({
      name: 'body',
      templates: [{ name, label: name, key: name, fields: [field] }],
    });

  it.each([
    [
      'an object',
      boxed(
        'Boxed',
        t.object({
          name: 'box',
          label: 'Box',
          fields: [t.string({ name: 's', label: 'S' })],
        })
      ),
      '<Boxed box={{ s: "hi" }} />\n',
      { box: { s: 'hi' } },
    ],
    [
      'an empty object',
      boxed(
        'Boxed',
        t.object({
          name: 'box',
          label: 'Box',
          fields: [t.string({ name: 's', label: 'S' })],
        })
      ),
      '<Boxed box={{}} />\n',
      { box: {} },
    ],
    [
      'a list of objects that holds blocks',
      boxed('Boxed', t.array({ name: 'rows', label: 'Rows', fields: [items] })),
      '<Boxed rows={[{ items: [] }]} />\n',
      { rows: [{ items: [] }] },
    ],
    [
      'an object that holds blocks',
      boxed('Boxed', t.object({ name: 'box', label: 'Box', fields: [items] })),
      '<Boxed box={{ items: [] }} />\n',
      { box: { items: [] } },
    ],
  ])('opens, edits and saves %s', (_, field, source, data) => {
    const value = splitAnchors(mdxCodec.parse(source, field), field);
    expect(value['anchor-0']).toEqual(data);
    expect(serializeRichText(value, mdxCodec, field)).toBe(source);
  });

  it("reads a blocks-holding embed nested in another embed's rich text", () => {
    const field = t.richText({
      name: 'body',
      templates: [
        {
          name: 'Outer',
          label: 'Outer',
          key: 'outer',
          fields: [
            t.richText({
              name: 'children',
              label: 'Inner',
              templates: [
                {
                  name: 'Boxed',
                  label: 'Boxed',
                  key: 'boxed',
                  fields: [
                    t.object({ name: 'box', label: 'Box', fields: [items] }),
                  ],
                },
              ],
            }),
          ],
        },
      ],
    });
    const source = '<Outer>\n  <Boxed box={{ items: [] }} />\n</Outer>\n';
    const value = splitAnchors(mdxCodec.parse(source, field), field);
    expect(JSON.stringify(value)).toContain('"items":[]');
  });
});

describe('an embed whose template the field lacks', () => {
  const SOURCE = `Hi <Mystery size={3} /> there.

<Mystery foo="bar" n={3} />

<Mystery a="1">
  Inner **text**
</Mystery>

<Cta title="x">
  Note <Mystery deep={[1, 2]} />
</Cta>

<div class="html">kept</div>
`;

  it('reads as an unknown embed and writes its source back unchanged', () => {
    const value = splitAnchors(mdxCodec.parse(SOURCE, body), body);
    const block = value.children[1];
    expect(block).toMatchObject({
      type: 'mdxJsxFlowElement',
      name: 'Mystery',
      source: '<Mystery foo="bar" n={3} />',
    });
    expect(value[String(block?.anchor)]).toEqual({});
    expect(value.children[0]?.children).toContainEqual(
      expect.objectContaining({
        type: 'mdxJsxTextElement',
        name: 'Mystery',
        source: '<Mystery size={3} />',
      })
    );
    expect(value.children[4]).toMatchObject({ type: 'html' });
    expect(serializeRichText(value, mdxCodec, body)).toBe(SOURCE);
  });

  it.each([
    ['.mdx', mdxCodec],
    ['.md', markdownCodec],
  ])(
    'writes its source, never the props, in a %s field even where the template is known',
    (_, codec) => {
      const value = splitAnchors(
        mdxCodec.parse('<Cta title="x" />\n', body),
        body
      );
      const [card] = value.children;
      const key = String(card?.anchor);
      const pasted = {
        ...value,
        children: [{ ...card, source: '<Cta title="x" />' }],
        [key]: { title: 'Edited' },
      };
      expect(serializeRichText(pasted, codec, body)).toBe(
        '<Cta title="x" />\n'
      );
    }
  );

  it('is not an embed with fields: it does not open and is not validated', () => {
    const withRequired = t.richText({
      name: 'body',
      templates: [
        {
          name: 'Cta',
          label: 'Cta',
          key: 'cta',
          fields: [
            t.string({
              name: 'title',
              label: 'Title',
              validators: [required()],
            }),
          ],
        },
      ],
    });
    const value = splitAnchors(
      mdxCodec.parse('<Cta title="x" />\n', withRequired),
      withRequired
    );
    const [card] = value.children;
    const key = String(card?.anchor);
    const pasted = {
      ...value,
      children: [{ ...card, source: '<Cta title="x" />' }],
    };
    expect(resolveAnchor(pasted, withRequired, key)).toBeUndefined();
    expect(resolveAnchor(value, withRequired, key)).toBeDefined();
  });

  it('stays raw HTML in a .md body', () => {
    const value = markdownCodec.parse('<Mystery foo="bar" />\n', body);
    expect(value.children[0]).toMatchObject({ type: 'html' });
  });
});

describe('an embed with a key but no entry', () => {
  it('writes the embed with no props instead of throwing', () => {
    const value = {
      type: 'root' as const,
      children: [
        {
          type: 'mdxJsxFlowElement',
          name: 'Cta',
          anchor: 'anchor-0',
          children: [{ type: 'text', text: '' }],
        },
      ],
    };
    expect(serializeRichText(value, mdxCodec, body)).toBe('<Cta />\n');
  });
});
