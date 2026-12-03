import { describe, expect, it } from 'vitest';
import { t } from '../../../index';
import { isRecord } from '../../../utils/is-record';
import { resolveFieldPlugins } from '../../../core/field/registry';
import { corePlugins } from '../index';
import { splitAnchors } from './anchors';
import { mdxCodec } from './mdx.codec';
import { serializeRichText } from './rich-text-codecs';

const context = { registry: await resolveFieldPlugins(corePlugins) };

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

  it('leaves out a cleared item of a list of selects and keeps the others, at the top and inside an object and list item', () => {
    const value = splitAnchors(
      mdxCodec.parse(
        '<Callout tones={["info", "warn", "info"]} meta={{ level: "info" }} rows={[{ kind: "warn" }]} />\n',
        body
      ),
      body,
      context
    );
    const entry = value['anchor-0'];
    if (!isRecord(entry) || !Array.isArray(entry.tones)) {
      throw new Error('expected an embed with a list of tones');
    }
    entry.tones[1] = null;
    expect(serializeRichText(value, mdxCodec, body, context)).toBe(
      '<Callout tones={["info", "info"]} meta={{ level: "info" }} rows={[{ kind: "warn" }]} />\n'
    );
  });
});
