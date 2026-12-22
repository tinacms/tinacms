import type { RichTextField } from '@tinacms/schema-tools';
import { expect, it } from 'vitest';
import { parseMDX, serializeMDX } from '../index';

const field: RichTextField = {
  name: 'body',
  type: 'rich-text',
  templates: [{ name: 'Cta', fields: [{ name: 'title', type: 'string' }] }],
};
const passthrough = (url: string) => url;

it.each(['<Cta title="t">\nkids\n</Cta>', 'a <Cta title="t">kids</Cta> b'])(
  'keeps the source when the template has no children field in %s',
  (embed) => {
    const source = `# Heading\n\n${embed}\n`;
    const tree = parseMDX(source, field, passthrough);
    expect(tree.children[0]).toMatchObject({
      type: 'invalid_markdown',
      message: expect.stringContaining('Cta'),
    });
    expect(serializeMDX(tree, field, passthrough)).toBe(source);
  }
);
