import { describe, expect, it } from 'vitest';
import { t } from '../../../index';
import { foldAnchors, liveAnchorKeys, splitAnchors } from './anchors';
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
    expect(mdxCodec.serialize(foldAnchors(value, body), body)).toBe(
      mdxCodec.serialize(mdxCodec.parse(MDX, body), body)
    );
    expect(serializeRichText(value, mdxCodec, body)).toBe(
      mdxCodec.serialize(mdxCodec.parse(MDX, body), body)
    );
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

  it('writes an embed whose template the field lacks with its props unchanged', () => {
    const plain = t.richText({ name: 'summary' });
    const pasted = {
      type: 'root' as const,
      children: [
        {
          type: 'mdxJsxFlowElement',
          name: 'Cta',
          anchor: 'anchor-k1',
          children: [{ type: 'text', text: '' }],
        },
      ],
      'anchor-k1': { title: 'Buy', count: 3, open: true, tags: ['a', 'b'] },
    };
    expect(serializeRichText(pasted, mdxCodec, plain)).toBe(
      '<Cta title="Buy" count={3} open={true} tags={["a", "b"]} />\n'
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
