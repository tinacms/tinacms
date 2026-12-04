import { describe, expect, it } from 'vitest';
import { required, t } from '../../../index';
import type { FieldSchema, TemplateSchema } from '../../../core/schema/types';
import {
  foldAnchors,
  liveAnchorKeys,
  resolveAnchor,
  splitAnchors,
} from './anchors';
import { resolveFieldPlugins } from '../../../core/field/registry';
import { digestDocument } from '../../../core/form/ingest';
import { corePlugins } from '../index';
import { markdownCodec } from './markdown.codec';
import { mdxCodec } from './mdx.codec';
import type { RichTextTemplate } from './rich-text-field.schema';
import { writeRoot } from './root-writer';
import {
  serializeRichText,
  withInsertableTemplates,
  writesSameSource,
} from './rich-text-codecs';

const context = { registry: await resolveFieldPlugins(corePlugins) };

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
    const value = splitAnchors(mdxCodec.parse(MDX, body), body, context);
    const canonical = mdxCodec.serialize(
      foldAnchors(mdxCodec.parse(MDX, body), body, context),
      body
    );
    expect(mdxCodec.serialize(foldAnchors(value, body, context), body)).toBe(
      canonical
    );
    expect(serializeRichText(value, mdxCodec, body, context)).toBe(canonical);
  });

  it('round-trips a markdown picture with its caption as the title', () => {
    const source = '![Alt text](/uploads/a.png "A caption")\n';
    const value = splitAnchors(
      markdownCodec.parse(source, body),
      body,
      context
    );
    expect(value['anchor-0']).toEqual({
      url: '/uploads/a.png',
      alt: 'Alt text',
      caption: 'A caption',
    });
    expect(serializeRichText(value, markdownCodec, body, context)).toBe(source);
  });

  it('gives the same keys to two parses of the same source', () => {
    const first = splitAnchors(mdxCodec.parse(MDX, body), body, context);
    const second = splitAnchors(mdxCodec.parse(MDX, body), body, context);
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
    const value = splitAnchors(mdxCodec.parse(MDX, body), body, context);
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
      body,
      context
    );
    const note = (value['anchor-0'] as { children: Record<string, unknown> })
      .children;
    expect(note['anchor-0']).toEqual({ text: 'inner' });
  });

  it('writes an edited entry into the node, and drops an orphan entry', () => {
    const value = splitAnchors(
      mdxCodec.parse('<Cta title="Old" />\n', body),
      body,
      context
    );
    const edited = {
      ...value,
      'anchor-0': { title: 'New' },
      'anchor-orphan': { title: 'Gone' },
    };
    const source = serializeRichText(edited, mdxCodec, body, context);
    expect(source).toContain('title="New"');
    expect(source).not.toContain('Gone');
  });

  it('writes no prop for a field left empty or cleared', () => {
    const value = splitAnchors(
      mdxCodec.parse('<Cta title="Old" />\n', body),
      body,
      context
    );
    const edited = {
      ...value,
      'anchor-0': { title: 'Old', icon: undefined, link: null },
    };
    expect(serializeRichText(edited, mdxCodec, body, context)).toBe(
      '<Cta title="Old" />\n'
    );
  });

  it('keeps an empty string prop when another embed changes', () => {
    const value = splitAnchors(
      mdxCodec.parse('<Badge text="" />\n\n<Cta title="Old" />\n', body),
      body,
      context
    );
    const edited = { ...value, 'anchor-1': { title: 'New' } };
    expect(serializeRichText(edited, mdxCodec, body, context)).toBe(
      '<Badge text="" />\n\n<Cta title="New" />\n'
    );
  });

  it('compares the folded source, so keys never make two documents differ', () => {
    const parsed = splitAnchors(mdxCodec.parse(MDX, body), body, context);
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
      writesSameSource(parsed, rekeyed, body, {
        documentPath: 'a.mdx',
        registry: context.registry,
      })
    ).toBe(true);
  });

  it('sees an edit written into an entry in place', () => {
    const value = splitAnchors(
      mdxCodec.parse('<Cta title="Old" />\n', body),
      body,
      context
    );
    const before = serializeRichText(value, mdxCodec, body, context);
    (value['anchor-0'] as Record<string, unknown>).title = 'New';
    expect(serializeRichText(value, mdxCodec, body, context)).not.toBe(before);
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
    const value = splitAnchors(
      mdxCodec.parse(SOURCE, withLists),
      withLists,
      context
    );
    expect(value['anchor-0']).toEqual({
      links: [{ href: 'x' }],
      tags: ['a', 'b'],
      meta: { rows: [{ n: '1' }] },
    });
    const edited = {
      ...value,
      'anchor-0': {
        links: [{ href: 'x' }, { href: 'y' }],
        tags: ['c'],
        meta: { rows: [{ n: '2' }] },
      },
    };
    const source = serializeRichText(edited, mdxCodec, withLists, context);
    expect(source).toContain('n: 2 ');
    expect(
      splitAnchors(mdxCodec.parse(source, withLists), withLists, context)[
        'anchor-0'
      ]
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
      const value = splitAnchors(
        mdxCodec.parse('<Feature />\n', field),
        field,
        context
      );
      const edited = { ...value, 'anchor-0': data };
      expect(() => serializeRichText(edited, mdxCodec, field, context)).toThrow(
        expect.objectContaining({
          cause: expect.objectContaining({
            embed: 'Feature',
            field: expect.any(String),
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
    const value = splitAnchors(mdxCodec.parse(source, field), field, context);
    expect(value['anchor-0']).toEqual(data);
    expect(serializeRichText(value, mdxCodec, field, context)).toBe(source);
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
    const value = splitAnchors(mdxCodec.parse(source, field), field, context);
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
    const value = splitAnchors(mdxCodec.parse(SOURCE, body), body, context);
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
    expect(serializeRichText(value, mdxCodec, body, context)).toBe(SOURCE);
  });

  it.each([
    ['.mdx', mdxCodec],
    ['.md', markdownCodec],
  ])(
    'writes its source, never the props, in a %s field even where the template is known',
    (_, codec) => {
      const value = splitAnchors(
        mdxCodec.parse('<Cta title="x" />\n', body),
        body,
        context
      );
      const [card] = value.children;
      const key = String(card?.anchor);
      const pasted = {
        ...value,
        children: [{ ...card, source: '<Cta title="x" />' }],
        [key]: { title: 'Edited' },
      };
      expect(serializeRichText(pasted, codec, body, context)).toBe(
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
      withRequired,
      context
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
    expect(serializeRichText(value, mdxCodec, body, context)).toBe('<Cta />\n');
  });
});

describe('a filled blocks list inside an embed, read from a file', () => {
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
  const boxed = (field: FieldSchema) =>
    t.richText({
      name: 'body',
      templates: [
        { name: 'Boxed', label: 'Boxed', key: 'boxed', fields: [field] },
      ],
    });

  it.each([
    [
      'on the embed',
      boxed(items),
      '<Boxed items={[{ _template: "card", s: "a" }]} />\n',
    ],
    [
      'in an object',
      boxed(t.object({ name: 'box', label: 'Box', fields: [items] })),
      '<Boxed box={{ items: [{ _template: "card", s: "a" }] }} />\n',
    ],
  ])('stays raw source and saves unchanged, %s', (_, field, source) => {
    const parsed = mdxCodec.parse(source, field);
    expect(parsed.children.map((child) => child.type)).toEqual([
      'invalid_markdown',
    ]);
    const value = splitAnchors(parsed, field, context);
    expect(serializeRichText(value, mdxCodec, field, context)).toBe(source);
  });
});

describe('field values inside an embed level', () => {
  const field = t.richText({
    name: 'body',
    templates: [
      {
        name: 'Stat',
        label: 'Stat',
        key: 'stat',
        fields: [
          t.number({ name: 'value', label: 'Value' }),
          t.select({
            name: 'tone',
            label: 'Tone',
            options: [{ value: 'a', label: 'A' }],
          }),
          t.object({
            name: 'meta',
            label: 'Meta',
            fields: [t.number({ name: 'n', label: 'N' })],
          }),
        ],
      },
    ],
  });
  const open = (source: string) =>
    splitAnchors(mdxCodec.parse(source, field), field, context);

  it('opens a number as the form holds it, and writes a number back', () => {
    const value = open('<Stat value={42} meta={{ n: 3 }} />\n');
    expect(value['anchor-0']).toEqual({ value: '42', meta: { n: '3' } });
    const edited = {
      ...value,
      'anchor-0': { value: '7', meta: { n: '3' } },
    };
    expect(serializeRichText(edited, mdxCodec, field, context)).toBe(
      '<Stat value={7} meta={{ n: 3 }} />\n'
    );
  });

  it('writes an unchanged embed byte for byte, adding no field', () => {
    const source = '<Stat value={42} tone="a" />\n';
    expect(serializeRichText(open(source), mdxCodec, field, context)).toBe(
      source
    );
  });

  it('writes a cleared number the way a top-level number writes', async () => {
    const cleared = {
      ...open('<Stat value={42} />\n'),
      'anchor-0': { value: '' },
    };
    const topLevel = digestDocument(
      { value: '' },
      [t.number({ name: 'value', label: 'Value' })],
      context
    );
    const source = serializeRichText(cleared, mdxCodec, field, context);
    expect(source).toBe(
      topLevel.value === 0 ? '<Stat value={0} />\n' : '<Stat />\n'
    );
  });
});

describe('keys an embed level does not declare', () => {
  const field = t.richText({
    name: 'body',
    templates: [
      {
        name: 'Stat',
        label: 'Stat',
        key: 'stat',
        fields: [
          t.object({
            name: 'meta',
            label: 'Meta',
            fields: [t.number({ name: 'n', label: 'N' })],
          }),
        ],
      },
    ],
  });

  it('writes an object with an undeclared key back unchanged', () => {
    const source = '<Stat meta={{ n: 3, extra: 1 }} />\n';
    const value = splitAnchors(mdxCodec.parse(source, field), field, context);
    expect(serializeRichText(value, mdxCodec, field, context)).toBe(source);
  });

  it('still drops a declared number that was cleared', () => {
    const value = splitAnchors(
      mdxCodec.parse('<Stat meta={{ n: 3, extra: 1 }} />\n', field),
      field,
      context
    );
    const cleared = {
      ...value,
      'anchor-0': { meta: { n: null, extra: 1 } },
    };
    expect(serializeRichText(cleared, mdxCodec, field, context)).toBe(
      '<Stat meta={{ extra: 1 }} />\n'
    );
  });
});

describe('a list of rich text inside an embed (AC37)', () => {
  const richTextList = (extra: Record<string, unknown> = {}) =>
    ({
      type: 'array',
      name: 'notes',
      label: 'Notes',
      of: { type: 'rich-text', name: 'note' },
      ...extra,
    }) as unknown as FieldSchema;
  const notes = richTextList({
    description: 'Shown below',
    validators: [required()],
  });
  const embedWith = (...fields: FieldSchema[]) =>
    t.richText({
      name: 'body',
      templates: [
        {
          name: 'Cta',
          label: 'Call to action',
          key: 'cta',
          fields: [t.string({ name: 'title', label: 'Title' }), ...fields],
        },
      ],
    });
  const level = (field: FieldSchema) => {
    const value = splitAnchors(
      mdxCodec.parse('<Cta title="x" />\n', field),
      field,
      context
    );
    return resolveAnchor(value, field, 'anchor-0')?.fields ?? [];
  };

  it('shows the list disabled with a note beside its description, and no required check', () => {
    const [, list] = level(embedWith(notes));
    expect(list).toMatchObject({
      disabled: true,
      validators: undefined,
      description: 'Shown below',
      disabledNote:
        "Can't be edited in an embed: a list of rich text can't be saved here",
    });
  });

  it('disables it inside an object and a list of objects, and names a blocks list as blocks', () => {
    const blocks = t.array({
      name: 'blocks',
      label: 'Blocks',
      templates: [{ name: 'a', label: 'A', fields: [] }],
    });
    const [, box, rows, direct] = level(
      embedWith(
        t.object({ name: 'box', label: 'Box', fields: [notes] }),
        t.array({ name: 'rows', label: 'Rows', fields: [notes] }),
        blocks
      )
    );
    const innerOf = (field: unknown) =>
      (field as { fields: FieldSchema[] }).fields[0];
    expect(innerOf(box)).toMatchObject({ disabled: true });
    expect(innerOf(rows)).toMatchObject({ disabled: true });
    expect(direct).toMatchObject({
      disabled: true,
      disabledNote: expect.stringContaining('a list of blocks'),
    });
  });

  it('keeps a new item of an object list from carrying the disabled list in its defaultItem', () => {
    const [, rows] = level(
      embedWith(
        t.array({
          name: 'rows',
          label: 'Rows',
          defaultItem: { s: 'x', notes: [{ type: 'root', children: [] }] },
          fields: [t.string({ name: 's', label: 'S' }), richTextList()],
        })
      )
    );
    expect(rows).toHaveProperty('defaultItem', { s: 'x' });
  });

  it('keeps the disabled list out of an object field defaultValue inside a list item', () => {
    const [, rows] = level(
      embedWith(
        t.array({
          name: 'rows',
          label: 'Rows',
          fields: [
            t.object({
              name: 'val',
              label: 'Val',
              defaultValue: { s: 'x', notes: [{ type: 'root', children: [] }] },
              fields: [t.string({ name: 's', label: 'S' }), richTextList()],
            }),
          ],
        })
      )
    );
    const innerOf = (field: unknown) =>
      (field as { fields: FieldSchema[] }).fields[0];
    expect(innerOf(rows)).toHaveProperty('defaultValue', { s: 'x' });
  });

  it('never fills it from defaultItem or defaultValue', () => {
    const field = t.richText({
      name: 'body',
      templates: [
        {
          name: 'Cta',
          label: 'Cta',
          key: 'cta',
          defaultItem: { title: 'T', notes: [{ type: 'root', children: [] }] },
          fields: [
            t.string({ name: 'title', label: 'Title' }),
            richTextList({ defaultValue: [] }),
          ],
        },
      ],
    });
    const next = splitAnchors(
      mdxCodec.parse('<Cta title="x" />\n', field),
      field,
      context
    );
    const written = writeRoot(
      { type: 'root', children: next.children },
      { type: 'root', children: [] },
      field
    );
    expect(written['anchor-0']).toEqual({ title: 'T' });
  });

  it('saves the other fields with no attribute for the list, even when its key is undefined', () => {
    const field = embedWith(notes);
    const value = splitAnchors(
      mdxCodec.parse('<Cta title="x" />\n', field),
      field,
      context
    );
    const edited = {
      ...value,
      'anchor-0': { title: 'y', notes: undefined },
    };
    expect(serializeRichText(edited, mdxCodec, field, context)).toBe(
      '<Cta title="y" />\n'
    );
    const emptied = { ...value, 'anchor-0': { title: 'y', notes: [] } };
    expect(serializeRichText(emptied, mdxCodec, field, context)).toBe(
      '<Cta title="y" />\n'
    );
  });

  it.each([
    ['a filled list', '<Cta title="x" notes={["a"]} />\n'],
    ['an empty list', '<Cta title="x" notes={[]} />\n'],
  ])(
    'opens a file with %s in raw mode and saves it byte-identical',
    (_, source) => {
      const field = embedWith(notes);
      const parsed = mdxCodec.parse(source, field);
      expect(parsed.children.map((child) => child.type)).toEqual([
        'invalid_markdown',
      ]);
      const value = splitAnchors(parsed, field, context);
      expect(serializeRichText(value, mdxCodec, field, context)).toBe(source);
    }
  );

  it('opens a file with a rich-text list inside an object in raw mode', () => {
    const field = embedWith(
      t.object({ name: 'box', label: 'Box', fields: [notes] })
    );
    const source = '<Cta title="x" box={{ notes: ["a"] }} />\n';
    expect(
      mdxCodec.parse(source, field).children.map((child) => child.type)
    ).toEqual(['invalid_markdown']);
  });

  const nestedIn = (attr: string) =>
    `First.\n\n<Lists\n  title="a"\n  content={<>\n    Inside\n\n    <Leaf title="t" ${attr} />\n  </>}\n/>\n`;

  it.each([
    ['a rich-text list', nestedIn('notes={["a"]}')],
    ['an empty rich-text list', nestedIn('notes={[]}')],
    [
      'a filled blocks list',
      nestedIn('blocks={[{ _template: "Para", text: "p" }]}'),
    ],
  ])(
    'opens an embed holding %s, nested in another embed, in raw mode',
    (_, source) => {
      const para = {
        name: 'Para',
        label: 'Para',
        fields: [t.string({ name: 'text', label: 'Text' })],
      };
      const blocks = t.array({
        name: 'blocks',
        label: 'Blocks',
        templates: [para],
      });
      const leaf = {
        name: 'Leaf',
        label: 'Leaf',
        key: 'leaf',
        fields: [
          t.string({ name: 'title', label: 'Leaf title' }),
          notes,
          blocks,
        ],
      };
      const field = t.richText({
        name: 'body',
        templates: [
          {
            name: 'Lists',
            label: 'Lists',
            key: 'lists',
            fields: [
              t.string({ name: 'title', label: 'Title' }),
              notes,
              blocks,
              t.richText({
                name: 'content',
                label: 'Content',
                templates: [leaf],
              }),
            ],
          },
        ],
      });
      const parsed = mdxCodec.parse(source, field);
      expect(parsed.children.map((child) => child.type)).toEqual([
        'invalid_markdown',
      ]);
      const value = splitAnchors(parsed, field, context);
      expect(serializeRichText(value, mdxCodec, field, context)).toBe(source);
    }
  );

  it('refuses a value that reaches Save, naming the embed and the field', () => {
    const field = embedWith(notes);
    const value = splitAnchors(
      mdxCodec.parse('<Cta title="x" />\n', field),
      field,
      context
    );
    const edited = { ...value, 'anchor-0': { title: 'x', notes: ['a'] } };
    expect(() => serializeRichText(edited, mdxCodec, field, context)).toThrow(
      expect.objectContaining({
        cause: expect.objectContaining({
          embed: 'Call to action',
          field: 'Notes',
        }),
      })
    );
  });
});

describe('templates offered to Insert', () => {
  it('are left out of a .md body, whose codec writes no embed', () => {
    expect(
      withInsertableTemplates(body, { documentPath: 'posts/a.md' }).templates
    ).toBeUndefined();
    expect(
      withInsertableTemplates(body, { documentPath: 'posts/a.mdx' }).templates
    ).toBe(body.templates);
  });

  it('are dropped by the markdown codec when written anyway', () => {
    const value = splitAnchors(
      mdxCodec.parse('<Cta title="x" />\n', body),
      body,
      context
    );
    expect(
      serializeRichText(value, markdownCodec, body, context)
    ).not.toContain('Cta');
  });
});

describe('a rich-text value with no children list', () => {
  it.each([
    ['an empty object', {}],
    ['a root with no children', { type: 'root' }],
    ['a root whose children is not a list', { type: 'root', children: 'x' }],
  ])('reads %s as a body with no embeds, and never throws', (_shape, raw) => {
    const value = raw as never;
    expect(liveAnchorKeys(value)).toEqual([]);
    expect(resolveAnchor(value, body, 'anchor-0')).toBeUndefined();
    expect(splitAnchors(value, body, context).children).toEqual([]);
    expect(foldAnchors(value, body, context).children).toEqual([]);
  });

  it('opens an embed whose nested rich text holds no children list', () => {
    const value = splitAnchors(
      mdxCodec.parse('<Cta title="A" />\n', body),
      body,
      context
    );
    const folded = foldAnchors(
      { ...value, 'anchor-0': { title: 'A', children: {} } },
      body,
      context
    );
    expect(mdxCodec.serialize(folded, body)).toBe('<Cta title="A" />\n');
  });
});

describe('a rich-text prop that is not a fragment', () => {
  const inner = {
    name: 'Inner',
    label: 'Inner',
    key: 'inner',
    fields: [t.richText({ name: 'content', label: 'Content' })],
  };
  const holder = t.richText({
    name: 'body',
    templates: [
      {
        name: 'Holder',
        label: 'Holder',
        key: 'holder',
        fields: [
          t.string({ name: 'title', label: 'Title' }),
          t.number({ name: 'n', label: 'N' }),
          t.string({ name: 'type', label: 'Type' }),
          t.string({ name: 'message', label: 'Message' }),
          t.richText({ name: 'content', label: 'Content', templates: [inner] }),
        ],
      },
    ],
  });

  it.each([
    ['at the top level', 'First.\n\n<Holder content={<p>hi</p>} />\n'],
    [
      'inside a fragment',
      'First.\n\n<Holder content={<>\n  <Inner content={<p>hi</p>} />\n</>} />\n',
    ],
  ])(
    'keeps the body raw %s, and writes it back unchanged',
    (_where, source) => {
      const value = mdxCodec.parse(source, holder);
      expect(value.children.map((child) => child.type)).toEqual([
        'invalid_markdown',
      ]);
      expect(mdxCodec.serialize(value, holder)).toBe(source);
    }
  );

  it.each([
    ['the writer gives an emptied prop', '<Holder content={<>\n\n  </>} />\n'],
    [
      'beside an embed with no such prop',
      '<Holder content={<>\n\n  </>} />\n\n<Holder />\n',
    ],
  ])('reads the empty fragment %s as an embed, not raw', (_case, source) => {
    const value = mdxCodec.parse(source, holder);
    expect(value.children[0]?.type).toBe('mdxJsxFlowElement');
  });

  it.each([
    ['a fragment closes on a text line', '<Holder content={<>\n  x</>} />\n'],
    [
      'a fragment closes after two lines',
      '<Holder content={<>\n  hi\n  more</>} />\n',
    ],
    [
      'a bare element sits beside an empty fragment',
      '<Holder content={<>\n\n  </>} />\n\n<Holder content={<p>x</p>} />\n',
    ],
    [
      'a bare element spans several lines',
      'First.\n\n<Holder content={<p>\n    Hi\n  </p>} />\n',
    ],
    [
      'a split element spans several lines',
      '<Holder\n  content={<Inner content={<>\n    Hi\n  </>}>\n    Body\n  </Inner>}\n/>\n',
    ],
    [
      'a bare embed repeats one named elsewhere',
      '<Holder content={<Holder />} />\n\n<Holder />\n',
    ],
    [
      'a code block holds an empty fragment',
      '```\n<Holder content={<></>} />\n```\n\n<Holder content={<p>x</p>} />\n',
    ],
    ['marks alone are lost', '<Holder content={<>\n  x\n  !!!</>} />\n'],
    ['a rule is lost', '<Holder content={<>\n  x\n\n  ---</>} />\n'],
    ['a code block is lost', '<Holder content={<>\n  x\n\n  ```</>} />\n'],
    [
      'a rule under a heading is lost',
      '<Holder content={<>\n  # H\n  ---</>} />\n',
    ],
    [
      'a rule after a code block is lost',
      '<Holder content={<>\n  ```\n  a\n  ```\n  ---</>} />\n',
    ],
    [
      'a ticked empty item is lost',
      '<Holder content={<>\n  x\n\n  - [x]</>} />\n',
    ],
    [
      'the last line is an emoji',
      '<Holder title="x" content={<>\n  First\n\n  🚀</>} />\n',
    ],
    [
      'the last line is an ellipsis',
      '<Holder content={<>\n  First\n\n  ...</>} />\n',
    ],
    [
      'the last line is a dash and a smiley',
      '<Holder content={<>\n  First\n\n  — :)</>} />\n',
    ],
    [
      'the last line is an entity',
      '<Holder content={<>\n  First\n\n  &copy;</>} />\n',
    ],
    [
      'the last line is an empty item',
      '<Holder content={<>\n  - a\n  -</>} />\n',
    ],
    [
      'the lost word is one an autolink adds',
      'www.example.com\n\n<Holder content={<>\n  First\n\n  http</>} />\n',
    ],
    [
      'a Prettier-split element holds text',
      '<Holder\n  title="x"\n  content={\n    <Callout type="info">\n      Hi\n    </Callout>\n  }\n/>\n',
    ],
    ['a bare element is on one line', '<Holder content={<p>hi</p>} />\n'],
    ['spaces sit around the equals', '<Holder content = {<p>hi</p>} />\n'],
    ['a space sits before the brace', '<Holder content ={<>\n  🚀</>} />\n'],
    ['the equals ends its line', '<Holder content=\n  {<>\n  a\n  b</>} />\n'],
    [
      'no space comes before the prop',
      '<Holder title="x"content={<p>hi</p>} />\n',
    ],
    [
      'a closing brace in a string comes before it',
      '<Holder title={"}"} content={<>hi</>} />\n',
    ],
    [
      'an opening brace in a string comes before it',
      "<Holder title={'{'} content={<>hi</>} />\n",
    ],
    [
      'a comment with a brace comes before it',
      '<Holder n={1 /* } */} content={<>hi</>} />\n',
    ],
    [
      'a line comment with an apostrophe comes before it',
      "<Holder n={1 // don't\n} content={<>hi</>} />\n",
    ],
    [
      'a regex with a brace comes before it',
      '<Holder n={/}/} content={<>hi</>} />\n',
    ],
    [
      'a nested template literal comes before it',
      '<Holder n={`${`}`}`} content={<>hi</>} />\n',
    ],
    [
      'JSX text with an apostrophe comes before it',
      "<Holder x={<b>don't</b>} content={<>hi</>} />\n",
    ],
    [
      'stray quotes in its text surround a lost prop',
      '<Holder title="a" content={<>\n  a = "b\n  <Holder content={<p>x</p>} />\n  c = "d\n</>} />\n',
    ],
    [
      'stray backticks in its text surround a lost prop',
      '<Holder content={<>\n  use ` here\n  <Holder content={<p>x</p>} />\n  and ` there\n</>} />\n',
    ],
    [
      'stray backticks around it hide a lost prop',
      'a ` b\n<Holder content={<p>hi</p>} />\nc ` d\n',
    ],
    [
      'a lost word names a node key',
      '<Holder content={<>\n  hello\n  **text**</>} />\n',
    ],
    [
      'a double-quoted value over two lines comes before it',
      '<Holder title="a\nb" content={<p>hi</p>} />\n',
    ],
    [
      'a single-quoted value over two lines comes before it',
      "<Holder title='a\nb' content={<p>hi</p>} />\n",
    ],
    [
      'a multi-line string comes before a one-line fragment',
      '<Holder title="line one\n  line two" content={<>hi</>} />\n',
    ],
    [
      'a list item holds it after a multi-line string',
      '* <Holder title="line one\n  line two" content={<>hi</>} />\n',
    ],
    [
      'a backtick pair spans its attributes',
      '<Holder title="`" content={<p>hi</p>} n={1} message="`" />\n',
    ],
  ])(
    'keeps the body raw when %s, and writes it back unchanged',
    (_case, source) => {
      const value = mdxCodec.parse(source, holder);
      expect(value.children.map((child) => child.type)).toEqual([
        'invalid_markdown',
      ]);
      expect(mdxCodec.serialize(value, holder)).toBe(source);
    }
  );

  it.each([
    [
      'a code block mentions the prop',
      '```\n<Holder content={<p>x</p>} />\n```\n\n<Holder content={<>\n\n  </>} />\n',
    ],
    [
      'a code block holds an empty fragment',
      '```\n<Holder content={<></>} />\n```\n\n<Holder content={<>\n  x\n</>} />\n',
    ],
    [
      'a string prop mentions the prop',
      '<Holder title="see content={x} here" content={<>\n  y\n</>} />\n',
    ],
    [
      'a CRLF code block mentions the prop',
      '```\r\n<Holder content={x} />\r\n```\r\n\r\n<Holder content={<>\r\n  y\r\n</>} />\r\n',
    ],
    [
      'its text holds an apostrophe',
      "<Holder content={<>\n  it's here\n</>} title={'a'} />\n",
    ],
    [
      'inline code mentions the prop',
      'See `<Holder content={x} />` here.\n\n<Holder content={<>\n  y\n</>} />\n',
    ],
  ])('opens the embed as a card when %s', (_case, source) => {
    const types = mdxCodec.parse(source, holder).children.map((c) => c.type);
    expect(types).toContain('mdxJsxFlowElement');
    expect(types).not.toContain('invalid_markdown');
  });

  it.each([
    ['an emoji last line', ['First', '🚀']],
    ['punctuation and an entity', ['...', '— :)', '©']],
  ])(
    'writes %s so the body opens again as a card, unchanged',
    (_case, lines) => {
      const value = {
        type: 'root' as const,
        children: [
          {
            type: 'mdxJsxFlowElement',
            name: 'Holder',
            props: {
              title: 'x',
              content: {
                type: 'root',
                children: lines.map((text) => ({
                  type: 'p',
                  children: [{ type: 'text', text }],
                })),
              },
            },
            children: [{ type: 'text', text: '' }],
          },
        ],
      };
      const written = mdxCodec.serialize(value, holder);
      const read = mdxCodec.parse(written, holder);
      expect(read.children.map((child) => child.type)).toEqual([
        'mdxJsxFlowElement',
      ]);
      expect(read.children[0]?.props).toEqual(value.children[0]?.props);
      expect(mdxCodec.serialize(read, holder)).toBe(written);
    }
  );

  const filled = '<Holder content={<>\n  y\n</>} />\n';
  it.each([
    ['a task list', `- [x] done\n- [X] also\n- [ ] todo\n\n${filled}`],
    ['a nested ordered list', `- 1. one\n  - 2. two\n\n1.\n\n${filled}`],
    [
      'a rule and a code block',
      `Title\n---\n\n***\n\n\`\`\`\n---\n\`\`\`\n\nWhy? Yes!\n\n${filled}`,
    ],
    [
      'fences that hold other fence lines',
      `~~~\n\`\`\`\n~~~\n\n\`\`\`\`\n\`\`\`\nx\n\`\`\`\`\n\n${filled}`,
    ],
    [
      'an embed with type and message props',
      '<Holder title="warning" type="note" message="careful" content={<>\n  y\n</>} />\n',
    ],
    [
      'a hex number and escaped strings',
      '<Holder n={0xFF} title={"a\\nb\\t\\x41"} content={<>\n  y\n</>} />\n',
    ],
    [
      'a number and a string it writes another way',
      '<Holder n={9.50} title={"caf\\u00e9"} content={<>\n  y 1e3\n</>} />\n',
    ],
  ])('opens a body with %s beside an embed', (_case, source) => {
    expect(
      mdxCodec.parse(source, holder).children.map((c) => c.type)
    ).not.toContain('invalid_markdown');
  });

  it('reads an empty fragment beside a filled one as two embeds', () => {
    const value = mdxCodec.parse(
      '<Holder content={<>\n\n  </>} />\n\n<Holder content={<>\n  x\n</>} />\n',
      holder
    );
    expect(value.children.map((child) => child.type)).toEqual([
      'mdxJsxFlowElement',
      'mdxJsxFlowElement',
    ]);
  });

  it('keeps a one-line fragment raw, and asks for its own lines', () => {
    const value = mdxCodec.parse('<Holder content={<>x</>} />\n', holder);
    expect(value.children[0]).toMatchObject({
      type: 'invalid_markdown',
      message: expect.stringContaining('on their own lines'),
    });
  });

  it('still reads a fragment', () => {
    const value = mdxCodec.parse(
      '<Holder content={<>\n  <Inner content={<>\n    hi\n  </>} />\n</>} />\n',
      holder
    );
    expect(value.children[0]?.type).toBe('mdxJsxFlowElement');
  });
});

describe('content between an embed’s tags', () => {
  const plain = {
    name: 'Plain',
    label: 'Plain',
    key: 'plain',
    fields: [t.string({ name: 'title', label: 'Title' })],
  };
  const kid = {
    name: 'Kid',
    label: 'Kid',
    key: 'kid',
    fields: [t.richText({ name: 'children', label: 'Children' })],
  };
  const holder = t.richText({
    name: 'body',
    templates: [
      {
        name: 'Holder',
        label: 'Holder',
        key: 'holder',
        fields: [
          t.string({ name: 'title', label: 'Title' }),
          t.richText({ name: 'content', label: 'Content' }),
        ],
      },
      plain,
      kid,
    ],
  });
  const typesOf = (source: string) =>
    mdxCodec.parse(source, holder).children.map((child) => child.type);

  it.each([
    [
      'Holder',
      'a block embed',
      '<Holder content={<>\n  a\n</>}>\n  kids\n</Holder>\n',
    ],
    [
      'Plain',
      'an embed with no rich text',
      '<Plain title="x">\n  kids\n</Plain>\n',
    ],
    ['Holder', 'an inline embed', 'Hi <Holder title="x">kids</Holder> there\n'],
    [
      'Plain',
      'a fragment',
      '<Holder content={<>\n  <Plain>x</Plain>\n</>} />\n',
    ],
    [
      'Plain',
      "a children field's content",
      '<Kid>\n  <Plain>x</Plain>\n</Kid>\n',
    ],
  ])(
    'keeps the body raw, naming <%s>, when %s holds it, and writes it back unchanged',
    (embed, _case, source) => {
      const value = mdxCodec.parse(source, holder);
      expect(value.children).toEqual([
        expect.objectContaining({
          type: 'invalid_markdown',
          message: `<${embed}> holds content between its tags, which can't be edited here.`,
        }),
      ]);
      expect(mdxCodec.serialize(value, holder)).toBe(source);
    }
  );

  it.each([
    ['empty', '<Holder content={<>\n  a\n</>}></Holder>\n'],
    ['blank lines', '<Holder content={<>\n  a\n</>}>\n\n</Holder>\n'],
    ['self-closing', '<Holder content={<>\n  a\n</>} />\n'],
    ['a space, inline', 'Hi <Holder title="x"> </Holder> there\n'],
    ['a children field', '<Kid>\n  kids\n</Kid>\n'],
  ])('opens a card when the embed is %s', (_case, source) => {
    expect(typesOf(source)).not.toContain('invalid_markdown');
  });
});

describe('templates that share a name at different depths', () => {
  const body = t.richText({
    name: 'body',
    templates: [
      {
        name: 'Dup',
        label: 'Dup',
        key: 'dup',
        fields: [t.richText({ name: 'children', label: 'Children' })],
      },
      {
        name: 'Wrap',
        label: 'Wrap',
        key: 'wrap',
        fields: [
          t.richText({
            name: 'content',
            label: 'Content',
            templates: [
              {
                name: 'Dup',
                label: 'Inner dup',
                key: 'inner-dup',
                fields: [t.string({ name: 'title', label: 'Title' })],
              },
            ],
          }),
        ],
      },
    ],
  });

  it('opens the one that keeps its children as a card, and writes it back unchanged', () => {
    const source = '<Dup>\n  hi\n</Dup>\n';
    const value = mdxCodec.parse(source, body);
    expect(value.children.map((child) => child.type)).toEqual([
      'mdxJsxFlowElement',
    ]);
    expect(mdxCodec.serialize(value, body)).toBe(source);
  });

  it('keeps the body raw when the one with no children field holds content', () => {
    const source =
      '<Wrap content={<>\n  <Dup title="a">\n    k\n  </Dup>\n</>} />\n';
    const value = mdxCodec.parse(source, body);
    expect(value.children).toEqual([
      expect.objectContaining({
        type: 'invalid_markdown',
        message:
          "<Dup> holds content between its tags, which can't be edited here.",
      }),
    ]);
    expect(mdxCodec.serialize(value, body)).toBe(source);
  });
});

describe("a nested embed's prop holds a template named like a top-level one", () => {
  const wrap = (inner: RichTextTemplate) => ({
    name: 'Wrap',
    label: 'Wrap',
    key: 'wrap',
    fields: [
      t.richText({ name: 'content', label: 'Content', templates: [inner] }),
    ],
  });
  const schema = (top: 'children' | 'title') =>
    t.richText({
      name: 'body',
      templates: [
        {
          name: 'Dup',
          label: 'Dup',
          key: 'dup',
          fields: [
            top === 'children'
              ? t.richText({ name: 'children', label: 'Children' })
              : t.string({ name: 'title', label: 'Title' }),
          ],
        },
        {
          name: 'Box',
          label: 'Box',
          key: 'box',
          fields: [
            t.richText({
              name: 'children',
              label: 'Children',
              templates: [
                wrap(
                  top === 'children'
                    ? {
                        name: 'Dup',
                        label: 'Inner dup',
                        key: 'inner-dup',
                        fields: [t.string({ name: 'title', label: 'Title' })],
                      }
                    : {
                        name: 'Dup',
                        label: 'Inner dup',
                        key: 'inner-dup',
                        fields: [
                          t.richText({ name: 'children', label: 'Children' }),
                        ],
                      }
                ),
              ],
            }),
          ],
        },
      ],
    });
  const source =
    '<Box>\n  <Wrap\n    content={<>\n      <Dup>\n        hi\n      </Dup>\n    </>}\n  />\n</Box>\n';

  it("keeps the body raw when the prop's own template has no children field", () => {
    const body = schema('children');
    const value = mdxCodec.parse(source, body);
    expect(value.children).toEqual([
      expect.objectContaining({
        type: 'invalid_markdown',
        message:
          "<Dup> holds content between its tags, which can't be edited here.",
      }),
    ]);
    expect(mdxCodec.serialize(value, body)).toBe(source);
  });

  it("opens a card when the prop's own template keeps its children", () => {
    const value = mdxCodec.parse(source, schema('title'));
    expect(value.children.map((child) => child.type)).toEqual([
      'mdxJsxFlowElement',
    ]);
  });
});

describe('a block embed in a list item', () => {
  const holder = t.richText({
    name: 'body',
    templates: [
      {
        name: 'Holder',
        label: 'Holder',
        key: 'holder',
        fields: [
          t.string({ name: 'title', label: 'Title' }),
          t.richText({ name: 'content', label: 'Content' }),
        ],
      },
    ],
  });
  const typesOf = (source: string) =>
    mdxCodec.parse(source, holder).children.map((child) => child.type);

  it.each([
    ['a bullet', '* <Holder content={<>\n    a\n  </>} />\n'],
    ['a numbered item', '1. <Holder content={<>\n     a\n   </>} />\n'],
    ['a second paragraph', '* x\n\n  <Holder content={<>\n    a\n  </>} />\n'],
    [
      "a fragment's list",
      '<Holder content={<>\n  * <Holder content={<>\n      a\n    </>} />\n</>} />\n',
    ],
  ])(
    'keeps filled rich text raw in %s, as for a chip, on the first open and the reopen',
    (_case, source) => {
      const value = mdxCodec.parse(source, holder);
      expect(value.children).toEqual([
        expect.objectContaining({
          type: 'invalid_markdown',
          message:
            'The "content" value of <Holder> can\'t be read. Rich text can\'t be edited in an inline embed.',
        }),
      ]);
      const saved = mdxCodec.serialize(value, holder);
      expect(saved).toBe(source);
      expect(typesOf(saved)).toEqual(['invalid_markdown']);
    }
  );

  it.each([
    ['an emptied prop', '* <Holder content={<>\n\n  </>} />\n'],
    ['no rich text', '* <Holder title="x" />\n'],
  ])(
    'opens a chip with %s, and the saved body opens the same',
    (_case, source) => {
      const value = mdxCodec.parse(source, holder);
      expect(typesOf(source)).toEqual(['ul']);
      expect(typesOf(mdxCodec.serialize(value, holder))).toEqual(['ul']);
    }
  );
});

describe('a rich-text field name another element also uses', () => {
  const field = t.richText({
    name: 'body',
    templates: [
      {
        name: 'Holder',
        label: 'Holder',
        key: 'holder',
        fields: [t.richText({ name: 'content', label: 'Content' })],
      },
      {
        name: 'Stat',
        label: 'Stat',
        key: 'stat',
        fields: [t.number({ name: 'content', label: 'Content' })],
      },
    ],
  });
  const holder = '<Holder\n  content={<>\n    Kept\n  </>}\n/>\n';

  it.each([
    ['a number field of another template', '<Stat content={3} />\n'],
    ['an HTML element', '<meta content={x} />\n'],
    ['an unknown embed', '<Chart content={data} />\n'],
    ['a link', '[a](https://x.io?content={x})\n'],
  ])(
    'opens the embeds as cards beside %s, and saves it unchanged',
    (_case, other) => {
      const source = `${holder}\n${other}`;
      const value = splitAnchors(mdxCodec.parse(source, field), field, context);
      expect(value.children.map((child) => child.type)).not.toContain(
        'invalid_markdown'
      );
      expect(value.children[0]?.type).toBe('mdxJsxFlowElement');
      expect(serializeRichText(value, mdxCodec, field, context)).toBe(source);
    }
  );

  it('keeps the body raw for a misshapen prop on the template that declares it', () => {
    const source = `<Stat content={3} />\n\n<Holder content={<p>hi</p>} />\n`;
    const value = mdxCodec.parse(source, field);
    expect(value.children[0]).toMatchObject({
      type: 'invalid_markdown',
      message: expect.stringContaining('<Holder>'),
    });
    expect(mdxCodec.serialize(value, field)).toBe(source);
  });
});

describe('the MDX parse that checks rich-text props', () => {
  const note = {
    name: 'Note',
    label: 'Note',
    key: 'note',
    match: { start: '{{<', end: '>}}', name: 'Note' },
    fields: [
      t.string({ name: 'kind', label: 'Kind' }),
      t.richText({ name: 'children', label: 'Children' }),
    ],
  };
  const holder = {
    name: 'Holder',
    label: 'Holder',
    key: 'holder',
    fields: [t.richText({ name: 'content', label: 'Content' })],
  };
  const field = t.richText({ name: 'body', templates: [note, holder] });
  const shortcode =
    'Hello\n\n{{< Note kind="a" >}}\nbody *text*\n{{< /Note >}}\n';

  it.each([
    ['an .mdx body', mdxCodec, shortcode],
    ['an .md body', markdownCodec, shortcode],
    [
      'an .md body with an HTML comment',
      markdownCodec,
      `<!-- c -->\n\n${shortcode}`,
    ],
    [
      'an .md body with an HTML element',
      markdownCodec,
      `<div>x</div>\n\n${shortcode}`,
    ],
  ])('opens a shortcode embed in %s as a card', (_case, codec, source) => {
    const types = codec
      .parse(source, field)
      .children.map((child) => child.type);
    expect(types).not.toContain('invalid_markdown');
  });

  it('still checks the props beside a shortcode', () => {
    const source = `${shortcode}\n<Holder content={<p>hi</p>} />\n`;
    expect(mdxCodec.parse(source, field).children[0]?.type).toBe(
      'invalid_markdown'
    );
  });

  it.each([
    [
      'a tag start and end on other lines',
      'use `{{< Note` then\n\n<Holder content={<p>hi</p>} />\n\nand `>}}` end\n',
    ],
    [
      'a shortcode inside a fragment',
      '<Holder content={<>\n  {{< Note kind="a" >}}\n  x\n  {{< /Note >}}\n</>} />\n',
    ],
  ])('keeps the body raw for %s', (_case, source) => {
    const value = mdxCodec.parse(source, field);
    expect(value.children[0]?.type).toBe('invalid_markdown');
    expect(mdxCodec.serialize(value, field)).toBe(source);
  });

  it('keeps the body raw when a rich-text prop is given twice', () => {
    const source = '<Holder content={<>\n  a\n</>} content={<>\n  b\n</>} />\n';
    const value = mdxCodec.parse(source, field);
    expect(value.children[0]?.type).toBe('invalid_markdown');
    expect(mdxCodec.serialize(value, field)).toBe(source);
  });

  const nested = (depth: number): string =>
    depth === 0 ? 'hi' : `<Holder content={<>\n${nested(depth - 1)}\n</>} />`;
  const nesting = t.richText({
    name: 'body',
    templates: [
      {
        ...holder,
        fields: [
          t.richText({ name: 'content', label: 'C', templates: [holder] }),
        ],
      },
    ],
  });

  it('opens fragments nested a few deep as a card', () => {
    const types = mdxCodec
      .parse(`${nested(8)}\n`, nesting)
      .children.map((child) => child.type);
    expect(types).toEqual(['mdxJsxFlowElement']);
  });

  it('keeps a body nested past any real one raw, without a slow open', () => {
    const started = performance.now();
    const value = mdxCodec.parse(`${nested(60)}\n`, nesting);
    expect(value.children[0]?.type).toBe('invalid_markdown');
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('a rich-text field inside an inline embed', () => {
  const NOTE = "Rich text can't be edited in an inline embed";
  const chip = (inline: boolean) =>
    t.richText({
      name: 'body',
      templates: [
        {
          name: 'Chip',
          label: 'Chip',
          key: 'chip',
          inline,
          defaultItem: {
            title: 'New',
            note: { type: 'root', children: [{ type: 'p', children: [] }] },
          },
          fields: [
            t.string({ name: 'title', label: 'Title' }),
            t.richText({ name: 'note', label: 'Note' }),
            t.object({
              name: 'box',
              label: 'Box',
              fields: [t.richText({ name: 'deep', label: 'Deep' })],
            }),
          ],
        },
      ],
    });
  const inlineChip = chip(true);
  const source = 'A <Chip title="c" /> b.\n';
  const open = (text: string, field = inlineChip) =>
    splitAnchors(mdxCodec.parse(text, field), field, context);

  it('shows the rich text of a chip disabled with a note, at any depth', () => {
    const [, note, box] =
      resolveAnchor(open(source), inlineChip, 'anchor-0')?.fields ?? [];
    expect(note).toMatchObject({ disabled: true, disabledNote: NOTE });
    expect(box).toMatchObject({
      fields: [{ disabled: true, disabledNote: NOTE }],
    });
  });

  it('leaves the same field editable in a block embed', () => {
    const field = chip(false);
    const [, note] =
      resolveAnchor(open('<Chip title="c" />\n', field), field, 'anchor-0')
        ?.fields ?? [];
    expect(note).not.toHaveProperty('disabled');
  });

  it('saves an edit to another field and reopens as a card, unchanged otherwise', () => {
    const value = open(source);
    const edited = { ...value, 'anchor-0': { title: 'd' } };
    const written = serializeRichText(edited, mdxCodec, inlineChip, context);
    expect(written).toBe('A <Chip title="d" /> b.\n');
    const reopened = mdxCodec.parse(written, inlineChip);
    expect(reopened.children[0]?.children).toContainEqual(
      expect.objectContaining({ type: 'mdxJsxTextElement', name: 'Chip' })
    );
  });

  it('seeds a new chip without the rich text in its defaults', () => {
    const value = open(source);
    const written = writeRoot(
      { type: 'root', children: value.children },
      { type: 'root', children: [] },
      inlineChip
    );
    expect(written['anchor-0']).toEqual({ title: 'New' });
  });

  it.each([
    ['on one line', 'A <Chip title="c" note={<>in</>} /> b.\n'],
    ['over several lines', 'a <Chip title="c" note={<>\n  x\n</>} /> b\n'],
    ['as an element', 'a <Chip title="c" note={<p>x</p>} /> b\n'],
    [
      'after a title over two lines',
      'a <Chip title="c\nd" note={<p>x</p>} /> b\n',
    ],
  ])(
    'still opens a file that holds filled inline rich text %s as raw source',
    (_case, filled) => {
      const value = mdxCodec.parse(filled, inlineChip);
      expect(value.children[0]).toMatchObject({
        type: 'invalid_markdown',
        message: expect.stringContaining(NOTE),
      });
      expect(mdxCodec.serialize(value, inlineChip)).toBe(filled);
    }
  );

  it('opens a chip with empty rich text as a card', () => {
    const value = mdxCodec.parse('a <Chip note={<></>} /> b\n', inlineChip);
    expect(value.children[0]?.children).toContainEqual(
      expect.objectContaining({ type: 'mdxJsxTextElement', name: 'Chip' })
    );
  });

  it('saves a block embed with rich text and a chip so they reopen as cards, unchanged', () => {
    const field = t.richText({
      name: 'body',
      templates: [
        {
          name: 'Holder',
          label: 'Holder',
          key: 'holder',
          fields: [
            t.string({ name: 'title', label: 'Title' }),
            t.richText({ name: 'content', label: 'Content' }),
          ],
        },
        {
          name: 'Chip',
          label: 'Chip',
          key: 'chip',
          inline: true,
          fields: [
            t.string({ name: 'title', label: 'Title' }),
            t.richText({ name: 'note', label: 'Note' }),
          ],
        },
      ],
    });
    const edited = {
      type: 'root' as const,
      children: [
        {
          type: 'mdxJsxFlowElement',
          name: 'Holder',
          props: {
            title: 'line one\nline two',
            content: {
              type: 'root',
              children: [
                { type: 'p', children: [{ type: 'text', text: 'hi' }] },
              ],
            },
          },
          children: [{ type: 'text', text: '' }],
        },
        {
          type: 'p',
          children: [
            { type: 'text', text: 'a ' },
            {
              type: 'mdxJsxTextElement',
              name: 'Chip',
              props: { title: 'c' },
              children: [{ type: 'text', text: '' }],
            },
            { type: 'text', text: ' b' },
          ],
        },
      ],
    };
    const written = mdxCodec.serialize(edited, field);
    const reopened = splitAnchors(
      mdxCodec.parse(written, field),
      field,
      context
    );
    expect(reopened.children.map((child) => child.type)).toEqual([
      'mdxJsxFlowElement',
      'p',
    ]);
    expect(reopened.children[1]?.children).toContainEqual(
      expect.objectContaining({ type: 'mdxJsxTextElement', name: 'Chip' })
    );
    expect(serializeRichText(reopened, mdxCodec, field, context)).toBe(written);
  });
});

describe('content between a shortcode’s tags', () => {
  const holder = {
    name: 'Holder',
    label: 'Holder',
    key: 'holder',
    fields: [t.richText({ name: 'content', label: 'Content' })],
  };
  const x = (field: FieldSchema) => ({
    name: 'X',
    label: 'X',
    key: 'x',
    fields: [field],
  });
  const sc = (templates: RichTextTemplate[]) => ({
    name: 'sc',
    label: 'Shortcode',
    key: 'sc',
    match: { start: '{{<', end: '>}}' },
    fields: [t.richText({ name: 'children', label: 'Children', templates })],
  });
  const fieldWith = (top: FieldSchema, inner: FieldSchema) =>
    t.richText({
      name: 'body',
      templates: [x(top), sc([x(inner)]), holder] as RichTextTemplate[],
    });
  const opened = (source: string, field: FieldSchema) =>
    mdxCodec.parse(source, field).children.map((child) => child.type);

  const richBody = () =>
    fieldWith(
      t.string({ name: 'body', label: 'Body' }),
      t.richText({ name: 'body', label: 'Body' })
    );

  it("keeps the body raw when a prop is misshapen for the shortcode's own template", () => {
    const field = richBody();
    const source =
      '<Holder />\n\n{{< sc >}}\n<X body={<>hi</>} />\n{{< /sc >}}\n';
    const value = mdxCodec.parse(source, field);
    expect(value.children).toEqual([
      expect.objectContaining({ type: 'invalid_markdown' }),
    ]);
    expect(mdxCodec.serialize(value, field)).toBe(source);
  });

  it("reads a writer-shaped prop with the shortcode's own template", () => {
    const field = richBody();
    const source =
      '<Holder />\n\n{{< sc >}}\n<X body={<>\n  hi\n</>} />\n{{< /sc >}}\n';
    expect(opened(source, field)).not.toContain('invalid_markdown');
    const value = splitAnchors(mdxCodec.parse(source, field), field, context);
    expect(serializeRichText(value, mdxCodec, field, context)).toContain('hi');
  });

  it("keeps the body raw when the shortcode's own template drops the content", () => {
    const field = fieldWith(
      t.richText({ name: 'children', label: 'Children' }),
      t.string({ name: 'a', label: 'A' })
    );
    const source = '<Holder />\n\n{{< sc >}}\n<X a="1">kept</X>\n{{< /sc >}}\n';
    const value = mdxCodec.parse(source, field);
    expect(value.children).toEqual([
      expect.objectContaining({ type: 'invalid_markdown' }),
    ]);
    expect(mdxCodec.serialize(value, field)).toBe(source);
  });

  it('opens a shortcode the writer put in a rich-text prop raw', () => {
    const note = {
      name: 'note',
      label: 'Note',
      key: 'note',
      match: { start: '{{<', end: '>}}' },
      fields: [
        t.string({ name: 'kind', label: 'Kind' }),
        t.richText({ name: 'children', label: 'Children' }),
      ],
    };
    const field = t.richText({
      name: 'body',
      templates: [
        note,
        {
          ...holder,
          fields: [
            t.richText({
              name: 'content',
              label: 'Content',
              templates: [note],
            }),
          ],
        },
      ] as RichTextTemplate[],
    });
    const source =
      '<Holder\n  content={<>\n    {{< note kind="a" >}}\n    inside\n    {{< /note >}}\n  </>}\n/>\n';
    expect(opened(source, field)).toEqual(['invalid_markdown']);
  });
});

describe('what the writer writes, the reader opens the same', () => {
  const badge = {
    name: 'Badge',
    label: 'Badge',
    key: 'badge',
    inline: true,
    fields: [t.string({ name: 'text', label: 'Text' })],
  };
  const chip = {
    name: 'Chip',
    label: 'Chip',
    key: 'chip',
    inline: true,
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.richText({ name: 'note', label: 'Note' }),
    ],
  };
  const pin = {
    name: 'pin',
    label: 'Pin',
    key: 'pin',
    match: { start: '{{<', end: '>}}' },
    fields: [t.string({ name: 'kind', label: 'Kind' })],
  };
  const note = {
    name: 'note',
    label: 'Note',
    key: 'note',
    match: { start: '{{<', end: '>}}' },
    fields: [
      t.string({ name: 'kind', label: 'Kind' }),
      t.richText({ name: 'children', label: 'Children', templates: [badge] }),
    ],
  };
  const cta = {
    name: 'Cta',
    label: 'Cta',
    key: 'cta',
    fields: [t.string({ name: 'title', label: 'Title' })],
  };
  const holder = {
    name: 'Holder',
    label: 'Holder',
    key: 'holder',
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.richText({
        name: 'content',
        label: 'Content',
        templates: [cta, badge, note, pin],
      }),
    ],
  };
  const field = t.richText({
    name: 'body',
    templates: [holder, cta, badge, chip, note, pin] as RichTextTemplate[],
  });

  const text = (value: string) => ({ type: 'text', text: value });
  const p = (...children: object[]) => ({ type: 'p', children });
  const root = (...children: object[]) => ({ type: 'root', children });
  const block = (name: string, props: object) => ({
    type: 'mdxJsxFlowElement',
    name,
    props,
    children: [text('')],
  });
  const inline = (name: string, props: object) => ({
    type: 'mdxJsxTextElement',
    name,
    props,
    children: [text('')],
  });
  const listItem = (child: object) => ({
    type: 'ul',
    children: [{ type: 'li', children: [{ type: 'lic', children: [child] }] }],
  });

  const strings = ['plain', 'two\nlines', 'say "hi"', ''];
  const richTexts = [
    root(p(text('one'))),
    root(p(text('bold'), { ...text(' **x**') }), p(text('second'))),
    root(p(text('a '), inline('Badge', { text: 'b' }), text(' c'))),
  ];

  const cards: [string, object][] = [
    ...strings.flatMap((s): [string, object][] => [
      [`a JSX block, title ${JSON.stringify(s)}`, block('Cta', { title: s })],
      [
        `a JSX inline, text ${JSON.stringify(s)}`,
        p(text('a '), inline('Badge', { text: s }), text(' b')),
      ],
      [
        `a chip, title ${JSON.stringify(s)}`,
        p(text('a '), inline('Chip', { title: s }), text(' b')),
      ],
      [`a shortcode, kind ${JSON.stringify(s)}`, block('pin', { kind: s })],
      [
        `a block in a list item, title ${JSON.stringify(s)}`,
        listItem(inline('Holder', { title: s })),
      ],
    ]),
    ...richTexts.flatMap((rich, index): [string, object][] => [
      [
        `a shortcode with children #${index}`,
        block('note', { kind: 'a', children: rich }),
      ],
      [
        `a rich-text prop #${index}`,
        block('Holder', { title: 't', content: rich }),
      ],
      [
        `a JSX block in a rich-text prop #${index}`,
        block('Holder', {
          content: root(block('Cta', { title: 'in' }), ...rich.children),
        }),
      ],
    ]),
  ];

  const typesIn = (value: { children: readonly { type: string }[] }) =>
    value.children.map((child) => child.type);

  it.each(cards)(
    'saves %s so it reopens as a card and saves the same',
    (_case, node) => {
      const written = mdxCodec.serialize(root(node) as never, field);
      const reopened = splitAnchors(
        mdxCodec.parse(written, field),
        field,
        context
      );
      expect(typesIn(reopened)).not.toContain('invalid_markdown');
      expect(liveAnchorKeys(reopened).length).toBeGreaterThan(0);
      expect(serializeRichText(reopened, mdxCodec, field, context)).toBe(
        written
      );
    }
  );

  it.each([
    [
      'a chip with filled rich text',
      p(inline('Chip', { title: 'c', note: richTexts[0] })),
    ],
    [
      'a block with filled rich text in a list item',
      listItem(inline('Holder', { content: richTexts[0] })),
    ],
    ['a shortcode in a list item', listItem(inline('pin', { kind: 'x' }))],
    ...richTexts.flatMap((rich, index): [string, object][] => [
      [
        `a shortcode in a rich-text prop #${index}`,
        block('Holder', {
          content: root(block('note', { kind: 'a', children: rich })),
        }),
      ],
      [
        `a shortcode without children in a rich-text prop #${index}`,
        block('Holder', {
          content: root(block('pin', { kind: 'a' }), ...rich.children),
        }),
      ],
    ]),
  ])(
    'saves %s so it reopens raw, as specified, and saves the same',
    (_case, node) => {
      const written = mdxCodec.serialize(root(node) as never, field);
      const reopened = mdxCodec.parse(written, field);
      expect(typesIn(reopened)).toEqual(['invalid_markdown']);
      expect(serializeRichText(reopened, mdxCodec, field, context)).toBe(
        written
      );
    }
  );
});

describe('shortcodes the writer writes with other names and delimiters', () => {
  const shortcode = (
    name: string,
    match: { start: string; end: string; name?: string },
    children: boolean
  ) => ({
    name,
    label: name,
    key: name,
    match,
    fields: [
      t.string({ name: 'kind', label: 'Kind' }),
      ...(children ? [t.richText({ name: 'children', label: 'C' })] : []),
    ],
  });
  const cases: [string, ReturnType<typeof shortcode>, object, boolean][] = [
    [
      'a match name shorter than its template name, with children',
      shortcode('longname', { start: '{{<', end: '>}}', name: 'n' }, true),
      {
        kind: 'a',
        children: {
          type: 'root',
          children: [{ type: 'p', children: [{ type: 'text', text: 'one' }] }],
        },
      },
      true,
    ],
    [
      'a match name shorter than its template name, with no arguments',
      shortcode('longname', { start: '{{<', end: '>}}', name: 'n' }, false),
      {},
      true,
    ],
    [
      'square-bracket delimiters, no children',
      shortcode('otherlong', { start: '[', end: ']' }, false),
      { kind: 'a' },
      false,
    ],
  ];

  it.each(cases)(
    'reopens %s as cards, and raw in a rich-text prop',
    (_case, template, props, inProp) => {
      const holder = {
        name: 'Holder',
        label: 'Holder',
        key: 'holder',
        fields: [
          t.richText({
            name: 'content',
            label: 'Content',
            templates: [template],
          }),
        ],
      };
      const field = t.richText({
        name: 'body',
        templates: [template, holder] as RichTextTemplate[],
      });
      const element = {
        type: 'mdxJsxFlowElement',
        name: template.name,
        props,
        children: [{ type: 'text', text: '' }],
      };
      const paragraph = {
        type: 'p',
        children: [{ type: 'text', text: 'after' }],
      };
      const inHolder = {
        type: 'mdxJsxFlowElement',
        name: 'Holder',
        props: { content: { type: 'root', children: [element, paragraph] } },
        children: [{ type: 'text', text: '' }],
      };
      const bodies: [object[], boolean][] = [
        [[element, paragraph], false],
        ...(inProp ? [[[inHolder], true] as [object[], boolean]] : []),
      ];
      for (const [children, raw] of bodies) {
        const written = mdxCodec.serialize(
          { type: 'root', children } as never,
          field
        );
        const reopened = splitAnchors(
          mdxCodec.parse(written, field),
          field,
          context
        );
        const types = reopened.children.map((child) => child.type);
        if (raw) expect(types).toEqual(['invalid_markdown']);
        else expect(types).not.toContain('invalid_markdown');
        expect(serializeRichText(reopened, mdxCodec, field, context)).toBe(
          written
        );
      }
    }
  );
});

describe('shortcodes the codec reads only in the top-level body', () => {
  const pin = (match = { start: '{{<', end: '>}}' }) => ({
    name: 'pin',
    label: 'Pin',
    key: 'pin',
    match,
    fields: [t.string({ name: 'kind', label: 'Kind' })],
  });
  const badge = {
    name: 'Badge',
    label: 'Badge',
    key: 'badge',
    inline: true,
    fields: [t.string({ name: 'text', label: 'Text' })],
  };
  const note = (children: FieldSchema) => ({
    name: 'note',
    label: 'Note',
    key: 'note',
    match: { start: '{{<', end: '>}}' },
    fields: [t.string({ name: 'kind', label: 'Kind' }), children],
  });
  const box = (templates: object[]) => ({
    name: 'Box',
    label: 'Box',
    key: 'box',
    fields: [
      t.richText({
        name: 'children',
        label: 'Children',
        templates: templates as RichTextTemplate[],
      }),
    ],
  });
  const holder = (templates: object[]) => ({
    name: 'Holder',
    label: 'Holder',
    key: 'holder',
    fields: [
      t.richText({
        name: 'content',
        label: 'Content',
        templates: templates as RichTextTemplate[],
      }),
    ],
  });
  const richNote = note(t.richText({ name: 'children', label: 'Children' }));
  const leafNote = {
    name: 'note',
    label: 'Note',
    key: 'note',
    fields: [t.string({ name: 'kind', label: 'Kind' })],
  };
  const fieldOf = (templates: object[]) =>
    t.richText({ name: 'body', templates: templates as RichTextTemplate[] });

  const raw: [string, FieldSchema, string][] = [
    [
      'a shortcode whose children field is a string, holding text',
      fieldOf([
        note(t.string({ name: 'children', label: 'Children' })),
        { ...leafNote, name: 'Cta', key: 'cta' },
      ]),
      '<Cta />\n\n{{< note >}}\nkept text\n{{< /note >}}\n',
    ],
    [
      "a shortcode declared only in an embed's children field",
      fieldOf([box([pin(), badge])]),
      '<Box>\n  {{< pin kind="x" >}}\n</Box>\n',
    ],
    [
      "a shortcode with other delimiters declared only in an embed's field",
      fieldOf([box([pin({ start: '[[', end: ']]' }), badge])]),
      '<Box>\n  [[ pin kind="x" ]]\n</Box>\n',
    ],
    [
      "a shortcode declared only in a top-level shortcode's children",
      fieldOf([
        note(t.richText({ name: 'children', label: 'C', templates: [pin()] })),
        badge,
      ]),
      '{{< note kind="a" >}}\n{{< pin kind="x" >}}\n{{< /note >}}\n',
    ],
    [
      "a top-level shortcode inside a top-level shortcode's children",
      fieldOf([richNote, pin()]),
      '{{< note kind="a" >}}\n{{< pin kind="x" >}}\n{{< /note >}}\n',
    ],
    [
      'a top-level shortcode inside a rich-text prop',
      fieldOf([pin(), holder([pin()])]),
      '<Holder\n  content={<>\n    {{< pin kind="x" >}}\n  </>}\n/>\n',
    ],
    [
      'a shortcode named like a template in an embed’s field',
      fieldOf([richNote, box([leafNote])]),
      '<Box>\n  {{< note kind="b" >}}\n  kept\n  {{< /note >}}\n</Box>\n',
    ],
    [
      'the same, in a rich-text prop',
      fieldOf([richNote, holder([leafNote])]),
      '<Holder\n  content={<>\n    {{< note kind="b" >}}\n    kept\n    {{< /note >}}\n  </>}\n/>\n',
    ],
    [
      'a JSX element named like a shortcode, in an embed’s field',
      fieldOf([richNote, box([leafNote])]),
      '<Box>\n  <note kind="b" />\n</Box>\n',
    ],
    [
      'a JSX element named like a shortcode, in a rich-text prop',
      fieldOf([richNote, holder([leafNote])]),
      '<Holder\n  content={<>\n    <note kind="b" />\n  </>}\n/>\n',
    ],
    [
      'a top-level shortcode inside an element no template declares',
      fieldOf([pin(), badge]),
      '<Foo>\n  {{< pin kind="x" >}}\n</Foo>\n',
    ],
    [
      'a shortcode in an embed inside an element no template declares',
      fieldOf([pin(), box([pin(), badge])]),
      '<Foo>\n  <Box>\n    {{< pin kind="x" >}}\n  </Box>\n</Foo>\n',
    ],
  ];

  it.each(raw)(
    'opens %s raw and saves it unchanged',
    (_case, field, source) => {
      const value = mdxCodec.parse(source, field);
      expect(value.children).toEqual([
        expect.objectContaining({ type: 'invalid_markdown' }),
      ]);
      expect(serializeRichText(value, mdxCodec, field, context)).toBe(source);
    }
  );

  it.each([
    [
      'a shortcode whose children field is a string, empty',
      fieldOf([note(t.string({ name: 'children', label: 'C' })), badge]),
      '<Badge text="b" />\n\n{{< note >}}\n{{< /note >}}\n',
    ],
    [
      'a top-level shortcode beside an embed whose field shares no name',
      fieldOf([richNote, box([badge])]),
      '<Box>\n  a <Badge text="b" /> c\n</Box>\n\n{{< note kind="a" >}}\nin\n{{< /note >}}\n',
    ],
  ])('still opens %s as cards', (_case, field, source) => {
    const types = mdxCodec.parse(source, field).children.map((c) => c.type);
    expect(types).not.toContain('invalid_markdown');
  });

  it("leaves shortcodes, and templates named like one, out of an embed field's Insert menu, at any depth", () => {
    const inner = {
      name: 'Inner',
      label: 'Inner',
      key: 'inner',
      fields: [
        t.richText({
          name: 'body',
          label: 'Body',
          templates: [pin(), leafNote, badge] as RichTextTemplate[],
        }),
      ],
    };
    const field = fieldOf([richNote, box([pin(), leafNote, badge, inner])]);
    const value = splitAnchors(
      mdxCodec.parse('<Box>\n  <Inner />\n</Box>\n', field),
      field,
      context
    );
    const [boxKey] = liveAnchorKeys(value);
    const children = resolveAnchor(value, field, boxKey as string)?.fields[0];
    const offered = children?.templates?.map((template) => template.name);
    expect(offered).toEqual(['Badge', 'Inner']);
    const innerBody = children?.templates?.[1]?.fields[0];
    expect(innerBody?.templates?.map((template) => template.name)).toEqual([
      'Badge',
    ]);
  });
});
