import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../../core/schema/types';
import { t } from './index';

// `pnpm types` checks this file, so each literal here also proves that its
// options type-check without a `t` helper.
const PAIRS: [FieldDefinition, FieldDefinition][] = [
  [
    { type: 'string', name: 'a', multiline: true, mono: true },
    t.string({ name: 'a', multiline: true, mono: true }),
  ],
  [{ type: 'boolean', name: 'a' }, t.boolean({ name: 'a' })],
  [{ type: 'number', name: 'a', step: 2 }, t.number({ name: 'a', step: 2 })],
  [
    { type: 'datetime', name: 'a', placeholder: 'When' },
    t.datetime({ name: 'a', placeholder: 'When' }),
  ],
  [
    { type: 'select', name: 'a', options: [{ value: 'x' }] },
    t.select({ name: 'a', options: [{ value: 'x' }] }),
  ],
  [
    { type: 'image', name: 'a', cover: 'wide' },
    t.image({ name: 'a', cover: 'wide' }),
  ],
  [
    { type: 'reference', name: 'a', collections: ['post'] },
    t.reference({ name: 'a', collections: ['post'] }),
  ],
  [
    {
      type: 'rich-text',
      name: 'a',
      isBody: true,
      overrides: { toolbar: ['bold'] },
      templates: [
        {
          name: 'Cta',
          label: 'CTA',
          key: 'cta',
          inline: true,
          fields: [{ type: 'string', name: 'b', multiline: true }],
        },
      ],
    },
    t.richText({
      name: 'a',
      isBody: true,
      overrides: { toolbar: ['bold'] },
      templates: [
        {
          name: 'Cta',
          label: 'CTA',
          key: 'cta',
          inline: true,
          fields: [t.string({ name: 'b', multiline: true })],
        },
      ],
    }),
  ],
  [
    {
      type: 'object',
      name: 'a',
      display: 'drillIn',
      fields: [{ type: 'number', name: 'b', step: 2 }],
    },
    t.object({
      name: 'a',
      display: 'drillIn',
      fields: [t.number({ name: 'b', step: 2 })],
    }),
  ],
  [
    {
      type: 'array',
      name: 'a',
      display: 'drillIn',
      fields: [{ type: 'image', name: 'b', cover: 'tall' }],
    },
    t.array({
      name: 'a',
      display: 'drillIn',
      fields: [t.image({ name: 'b', cover: 'tall' })],
    }),
  ],
  [
    {
      type: 'array',
      name: 'a',
      picker: 'grid',
      templates: [
        { name: 'hero', group: 'Top', fields: [{ type: 'string', name: 'b' }] },
      ],
    },
    t.array({
      name: 'a',
      picker: 'grid',
      templates: [
        { name: 'hero', group: 'Top', fields: [t.string({ name: 'b' })] },
      ],
    }),
  ],
  [
    {
      type: 'array',
      name: 'a',
      of: { type: 'select', name: 'b', options: [{ value: 'x' }] },
    },
    t.array({
      name: 'a',
      of: t.select({ name: 'b', options: [{ value: 'x' }] }),
    }),
  ],
];

const typed = (field: FieldDefinition): FieldDefinition => field;

describe('a field written as a plain object', () => {
  it.each(PAIRS)('$type is the field its helper builds', (plain, built) => {
    expect(plain).toEqual(built);
  });

  it('covers every built-in type', () => {
    const covered = new Set(PAIRS.map(([plain]) => plain.type));
    const builtIn = [
      'string',
      'boolean',
      'number',
      'datetime',
      'select',
    ].concat(['image', 'reference', 'rich-text', 'object', 'array']);
    expect([...covered].sort()).toEqual(builtIn.sort());
  });

  it('types the item an itemLabel reads', () => {
    const field = typed({
      type: 'array',
      name: 'authors',
      itemLabel: (item) => item.name,
      fields: [{ type: 'string', name: 'name' }],
    });
    expect(field).toHaveProperty('itemLabel');
  });

  it('takes every single-value helper as the item of a list', () => {
    const items = [
      t.array({ name: 'a', of: t.string({ name: 'b', label: 'B' }) }),
      t.array({ name: 'a', of: t.boolean({ name: 'b' }) }),
      t.array({ name: 'a', of: t.number({ name: 'b', step: 2 }) }),
      t.array({ name: 'a', of: t.datetime({ name: 'b' }) }),
      t.array({ name: 'a', of: t.image({ name: 'b' }) }),
      t.array({ name: 'a', of: t.reference({ name: 'b', collections: [] }) }),
    ];
    expect(items.map((item) => item.of.type)).toEqual([
      'string',
      'boolean',
      'number',
      'datetime',
      'image',
      'reference',
    ]);
  });

  it('refuses a field its type does not allow', () => {
    // @ts-expect-error `multiline` belongs to string
    typed({ type: 'boolean', name: 'a', multiline: true });
    // @ts-expect-error select needs `options`
    typed({ type: 'select', name: 'a' });
    // @ts-expect-error object needs `fields`
    typed({ type: 'object', name: 'a' });
    // @ts-expect-error no plugin adds this type
    typed({ type: 'strng', name: 'a' });
    typed({
      type: 'array',
      name: 'a',
      fields: [],
      // @ts-expect-error a list holds one kind of item
      of: { type: 'string', name: 'b' },
    });
    typed({
      type: 'array',
      name: 'a',
      // @ts-expect-error `of` holds single values
      of: { type: 'object', name: 'b', fields: [] },
    });
    typed({
      type: 'array',
      name: 'a',
      // @ts-expect-error `hidden` goes on the array
      of: { type: 'string', name: 'b', hidden: true },
    });
    typed({
      type: 'array',
      name: 'a',
      // @ts-expect-error `description` goes on the array
      of: { type: 'string', name: 'b', description: 'c' },
    });
    // @ts-expect-error `hidden` goes on the array
    t.array({ name: 'a', of: t.string({ name: 'b', hidden: true }) });
    // @ts-expect-error `description` goes on the array
    t.array({ name: 'a', of: t.string({ name: 'b', description: 'c' }) });
    typed({
      type: 'array',
      name: 'a',
      templates: [],
      // @ts-expect-error the build refuses the key, even as `undefined`
      defaultItem: undefined,
    });
    // @ts-expect-error a helper refuses an option its type does not have
    t.boolean({ name: 'a', multiline: true });
  });
});
