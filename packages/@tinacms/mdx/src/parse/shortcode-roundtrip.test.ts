import type { RichTextField, RichTextTemplate } from '@tinacms/schema-tools';
import { expect, it } from 'vitest';
import { parseMDX, serializeMDX } from '..';

const match = { start: '{{<', end: '>}}' };
const pin: RichTextTemplate = {
  name: 'pin',
  match,
  fields: [{ type: 'string', name: 'kind' }],
};
const passthrough = (url: string) => url;

it.each<{ source: string; template: RichTextTemplate; name: string }>([
  {
    source: '{{< note >}}\nkept text\n{{< /note >}}',
    template: {
      name: 'note',
      match,
      fields: [{ type: 'string', name: 'children' }],
    },
    name: 'note',
  },
  {
    source: '<Foo>{{< pin kind="x" >}}</Foo>',
    template: pin,
    name: 'Foo',
  },
  {
    source: '<Box>{{< pin kind="x" >}}</Box>',
    template: {
      name: 'Box',
      fields: [{ type: 'rich-text', name: 'children', templates: [pin] }],
    },
    name: 'Box',
  },
])('preserves the original source for $name', ({ source, template, name }) => {
  const field: RichTextField = {
    type: 'rich-text',
    name: 'body',
    templates: [template],
  };
  const tree = parseMDX(source, field, passthrough);
  expect(tree.children[0]).toMatchObject({
    type: 'invalid_markdown',
    message: expect.stringContaining(name),
  });
  expect(serializeMDX(tree, field, passthrough)).toBe(source);
});

it('reopens consecutive block shortcodes as separate embeds', () => {
  const field: RichTextField = {
    type: 'rich-text',
    name: 'body',
    templates: [
      {
        name: 'note',
        match,
        fields: [{ type: 'rich-text', name: 'children' }],
      },
    ],
  };
  const source =
    '{{< note >}}\none\n{{< /note >}}\n\n{{< note >}}\ntwo\n{{< /note >}}\n';
  const tree = parseMDX(source, field, passthrough);
  expect(tree.children.map((node) => node.type)).toEqual([
    'mdxJsxFlowElement',
    'mdxJsxFlowElement',
  ]);
  expect(serializeMDX(tree, field, passthrough)).toBe(source);
});
