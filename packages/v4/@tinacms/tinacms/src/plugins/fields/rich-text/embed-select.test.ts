import { describe, expect, it } from 'vitest';
import { t } from '../../../index';
import { mdxCodec } from './mdx.codec';

const options = [{ value: 'info' }, { value: 'warn' }];

const body = t.richText({
  name: 'body',
  templates: [
    {
      name: 'Callout',
      label: 'Callout',
      key: 'callout',
      fields: [
        t.select({ name: 'tone', label: 'Tone', options }),
        t.object({
          name: 'meta',
          label: 'Meta',
          fields: [t.select({ name: 'level', label: 'Level', options })],
        }),
        t.array({
          name: 'rows',
          label: 'Rows',
          fields: [t.select({ name: 'kind', label: 'Kind', options })],
        }),
        t.array({
          name: 'tones',
          label: 'Tones',
          of: t.select({ name: 'tone', label: 'Tone', options }),
        }),
      ],
    },
  ],
});

const source =
  '<Callout tone="warn" meta={{ level: "info" }} rows={[{ kind: "warn" }]} tones={["info", "warn"]} />\n';

describe('an embed holding a select', () => {
  it('reads and writes it byte for byte, at the top and inside an object, list item and list', () => {
    const value = mdxCodec.parse(source, body);
    expect(JSON.stringify(value)).toContain('"tone":"warn"');
    expect(mdxCodec.serialize(value, body)).toBe(source);
  });
});
