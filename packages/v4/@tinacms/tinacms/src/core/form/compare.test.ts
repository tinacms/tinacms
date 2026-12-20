import { describe, expect, it } from 'vitest';
import { t } from '../../index';
import arrayFieldPlugin from '../../plugins/fields/array/array-field.plugin';
import objectFieldPlugin from '../../plugins/fields/object/object-field.plugin';
import richTextFieldPlugin from '../../plugins/fields/rich-text/rich-text-field.plugin';
import stringFieldPlugin from '../../plugins/fields/string/string-field.plugin';
import { toFieldAddress } from '../field/address';
import type { FieldDescriptor } from '../field/contract';
import { type FieldRegistry, resolveFieldPlugins } from '../field/registry';
import type { FieldSchema } from '../schema/types';
import { ABSENT_OBJECT_KEY } from './absent';
import { fieldEqualityFor, sameValue } from './compare';
import { ingestDocument } from './ingest';

const title = toFieldAddress('title');
const body = toFieldAddress('body');

const fields: FieldSchema[] = [
  { name: 'title', type: 'string' },
  { name: 'body', type: 'rich-text' },
];

const sourceOnly: FieldDescriptor = {
  Component: () => null,
  isEqual: (a, b) =>
    (a as { source: string }).source === (b as { source: string }).source,
};

const registryWith = (descriptors: Record<string, FieldDescriptor>) =>
  new Map(Object.entries(descriptors)) as FieldRegistry;

describe('fieldEqualityFor', () => {
  it('asks the descriptor of the field that declares one', () => {
    const equal = fieldEqualityFor(fields, {
      registry: registryWith({ 'rich-text': sourceOnly }),
    });
    expect(
      equal(body, { source: 'Prose.', editorOnly: 1 }, { source: 'Prose.' })
    ).toBe(true);
    expect(equal(body, { source: 'Prose.' }, { source: 'Edited.' })).toBe(
      false
    );
  });

  it('compares every other field as structure', () => {
    const equal = fieldEqualityFor(fields, {
      registry: registryWith({ 'rich-text': sourceOnly }),
    });
    expect(equal(title, 'Hello', 'Hello')).toBe(true);
    expect(equal(title, 'Hello', 'Goodbye')).toBe(false);
    expect(equal(title, { source: 'x', editorOnly: 1 }, { source: 'x' })).toBe(
      false
    );
  });

  it('compares as structure when no field declares an equality', () => {
    const equal = fieldEqualityFor(fields, { registry: registryWith({}) });
    expect(equal(body, { source: 'Prose.' }, { source: 'Prose.' })).toBe(true);
    expect(
      equal(body, { source: 'Prose.', editorOnly: 1 }, { source: 'Prose.' })
    ).toBe(false);
  });

  it('answers an address that belongs to no field', () => {
    const unknown = toFieldAddress('unknown');
    const equal = fieldEqualityFor(fields, {
      registry: registryWith({ 'rich-text': sourceOnly }),
    });
    expect(equal(unknown, 'same', 'same')).toBe(true);
    expect(equal(unknown, 'same', 'other')).toBe(false);
  });

  it('compares a compound field by what it writes, and a scalar field as structure', () => {
    const toNumber: FieldDescriptor = {
      Component: () => null,
      serialize: (value) => (typeof value === 'string' ? Number(value) : value),
    };
    const stats = {
      name: 'stats',
      type: 'object',
      fields: [{ name: 'count', type: 'number' }],
    };
    const equal = fieldEqualityFor([{ name: 'count', type: 'number' }, stats], {
      registry: registryWith({
        number: toNumber,
        object: {
          Component: () => null,
          serialize: (value) => ({
            count: Number((value as { count: string }).count),
          }),
        },
      }),
    });
    expect(equal(toFieldAddress('count'), '05', '5')).toBe(false);
    expect(
      equal(toFieldAddress('stats'), { count: '05' }, { count: '5' })
    ).toBe(true);
  });
});

describe('fieldEqualityFor with real field plugins', () => {
  const cta = {
    name: 'Cta',
    label: 'Call to action',
    key: 'cta',
    fields: [t.string({ name: 'title', label: 'Title' })],
  };
  const lists: Record<string, FieldSchema> = {
    'a list of items with rich text': t.array({
      name: 'items',
      label: 'Items',
      fields: [t.richText({ name: 'text', label: 'Text', templates: [cta] })],
    }),
    'a list of rich text': {
      name: 'items',
      label: 'Items',
      type: 'array',
      of: { name: 'text', label: 'Text', type: 'rich-text' },
    } as FieldSchema,
    'a list of templates with rich text': t.array({
      name: 'items',
      label: 'Items',
      templates: [
        {
          name: 'Note',
          label: 'Note',
          fields: [
            t.richText({ name: 'text', label: 'Text', templates: [cta] }),
          ],
        },
      ],
    }),
  };

  it.each(Object.entries(lists))(
    'treats %s as unchanged when an undone embed leaves an orphan entry',
    async (_name, list) => {
      const registry = await resolveFieldPlugins([
        stringFieldPlugin,
        objectFieldPlugin,
        arrayFieldPlugin,
        richTextFieldPlugin,
      ]);
      const context = { registry, documentPath: 'a.mdx' };
      const hello = 'Hello\n';
      const stored = {
        items: [
          list === lists['a list of rich text']
            ? hello
            : { text: hello, _template: 'Note' },
        ],
      };
      const saved = ingestDocument(stored, [list], context);
      const withOrphan = structuredClone(saved);
      const [item] = withOrphan.items as Record<string, unknown>[];
      const rich = item.type === 'root' ? item : (item.text as typeof item);
      rich['anchor-orphan'] = { title: 'Gone' };

      const equal = fieldEqualityFor([list], context);
      expect(
        equal(toFieldAddress('items'), withOrphan.items, saved.items)
      ).toBe(true);
    }
  );
});

describe('sameValue with absent-object sentinels', () => {
  it('ignores the absent sentinel on edited objects at any nesting depth', () => {
    expect(
      sameValue(
        { [ABSENT_OBJECT_KEY]: true, title: 'Hello', views: null },
        { title: 'Hello', views: null }
      )
    ).toBe(true);

    expect(
      sameValue(
        [
          {
            [ABSENT_OBJECT_KEY]: true,
            social: { [ABSENT_OBJECT_KEY]: true, handle: '@tina' },
            other: { [ABSENT_OBJECT_KEY]: true, note: null },
          },
        ],
        [
          {
            social: { handle: '@tina' },
            other: { [ABSENT_OBJECT_KEY]: true, note: null },
          },
        ]
      )
    ).toBe(true);
  });

  it('keeps untouched absent objects unequal to present empty objects', () => {
    expect(
      sameValue({ [ABSENT_OBJECT_KEY]: true, views: null }, { views: null })
    ).toBe(false);
    expect(sameValue({ [ABSENT_OBJECT_KEY]: true }, {})).toBe(false);
    expect(
      sameValue(
        { [ABSENT_OBJECT_KEY]: true, views: null },
        { [ABSENT_OBJECT_KEY]: true, views: null }
      )
    ).toBe(true);
    expect(
      sameValue(
        {
          social: { handle: '@tina' },
          other: { [ABSENT_OBJECT_KEY]: true, note: null },
        },
        {
          social: { handle: '@tina' },
          other: { note: null },
        }
      )
    ).toBe(false);
  });
});
