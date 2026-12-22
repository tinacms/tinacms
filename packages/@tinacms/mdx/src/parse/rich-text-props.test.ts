import type { RichTextField } from '@tinacms/schema-tools';
import { expect, it } from 'vitest';
import { parseMDX, serializeMDX } from '..';

const field: RichTextField = {
  name: 'body',
  type: 'rich-text',
  templates: [
    { name: 'Holder', fields: [{ name: 'content', type: 'rich-text' }] },
    {
      name: 'Badge',
      inline: true,
      fields: [
        { name: 'text', type: 'string' },
        { name: 'tip', type: 'rich-text' },
      ],
    },
  ],
};

const passthrough = (value: string) => value;
it.each(['<p>hi</p>', '<>hi</>'])(
  'keeps the source of a block prop written as %s',
  (prop) => {
    const source = `First.\n\n<Holder content={${prop}} />\n`;
    const doc = parseMDX(source, field, passthrough);
    expect(doc.children[0]).toMatchObject({
      type: 'invalid_markdown',
      message: expect.stringContaining('Holder'),
      value: source,
    });
    expect(serializeMDX(doc, field, passthrough)).toBe(source);
  }
);

it.each(['<>\n  hi\n</>', '<>\nhi\n</>', '<>\n hi\n</>', '<>hi</>'])(
  'reopens an inline rich-text prop written as %s',
  (prop) => {
    const source = `a <Badge text="x" tip={${prop}} /> b\n`;
    const doc = parseMDX(source, field, passthrough);
    expect(doc.children[0]).toMatchObject({
      children: [
        { text: 'a ' },
        {
          name: 'Badge',
          props: { tip: { children: [{ children: [{ text: 'hi' }] }] } },
        },
        { text: ' b' },
      ],
    });
    const paragraph = doc.children[0];
    if (paragraph?.type !== 'p') throw new Error('Expected a paragraph');
    paragraph.children[0] = { type: 'text', text: 'edited ' };
    const written = serializeMDX(doc, field, passthrough);
    if (typeof written !== 'string') throw new Error('Missing MDX');
    expect(written).toBe(
      source.replace('a ', 'edited ').replace('<>hi</>', '<>\n  hi\n</>')
    );
    expect(parseMDX(written, field, passthrough)).toEqual(doc);
  }
);

it.each(['first\n\nsecond', '* one\n* two'])(
  'reopens inline embeds after adding block content: %s',
  (markdown) => {
    const doc = parseMDX('a <Badge text="x" /> b', field, passthrough);
    const paragraph = doc.children[0];
    if (paragraph?.type !== 'p') throw new Error('Expected a paragraph');
    const badge = paragraph.children[1];
    if (badge?.type !== 'mdxJsxTextElement')
      throw new Error('Expected a badge');
    badge.props.tip = parseMDX(
      markdown,
      { name: 'tip', type: 'rich-text' },
      passthrough
    );
    const written = serializeMDX(doc, field, passthrough);
    if (typeof written !== 'string') throw new Error('Missing MDX');
    expect(parseMDX(written, field, passthrough)).toEqual(doc);
  }
);

it('keeps an emptied rich-text prop through repeated saves', () => {
  const once = serializeMDX(
    parseMDX('<Holder content={<></>} />\n', field, (url) => url),
    field,
    (url) => url
  );
  expect(once).toBe('<Holder\n  content={<>\n\n  </>}\n/>\n');
  expect(
    serializeMDX(
      parseMDX(once, field, (url) => url),
      field,
      (url) => url
    )
  ).toBe(once);
});
