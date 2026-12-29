import { describe, expect, it } from 'vitest';
import { composeConfig, defineConfig } from './config';
import { definePlugin } from './core/plugin';
import type { CollectionSchema, FieldDefinition } from './core/schema/types';
import { corePlugins, t } from './plugins/fields';

const contentPlugin = definePlugin({
  name: 'test:content',
  provides: ['content'],
});

const mediaPlugin = definePlugin({ name: 'test:media', provides: ['media'] });

const schema = { collections: [] };

const namesOf = (plugins: { name: string }[]) =>
  plugins.map((plugin) => plugin.name);

describe('defineConfig', () => {
  it('installs the built-in field plugins without being asked', () => {
    const { plugins } = defineConfig({
      plugins: [contentPlugin, mediaPlugin],
      schema,
    });
    expect(namesOf(plugins)).toEqual([
      ...namesOf(corePlugins),
      'test:content',
      'test:media',
    ]);
  });

  it('lets a plugin of the same name replace a built-in', () => {
    const customString = definePlugin({
      name: 'tina:field:string',
      provides: ['field'],
      field: { type: 'string', contractVersion: 1 },
    });
    const { plugins } = defineConfig({
      plugins: [contentPlugin, customString],
      schema,
    });
    expect(
      plugins.filter((plugin) => plugin.name === 'tina:field:string')
    ).toEqual([customString]);
  });

  it('rejects a config with no content provider', () => {
    expect(() => defineConfig({ schema })).toThrow(
      /provides the "content" capability/
    );
  });

  it('rejects a capability conflict at config time', () => {
    const second = definePlugin({
      name: 'other:content',
      provides: ['content'],
    });
    expect(() =>
      defineConfig({ plugins: [contentPlugin, second], schema })
    ).toThrow(/Two plugins provide the "content" capability/);
  });

  it('rejects a dependency no installed plugin provides', () => {
    const needsMedia = definePlugin({
      name: 'test:image',
      provides: ['field'],
      field: { type: 'image', contractVersion: 1 },
      dependsOn: ['media'],
    });
    expect(() =>
      defineConfig({ plugins: [contentPlugin, needsMedia], schema })
    ).toThrow(/depends on the "media" capability/);
  });
});

describe('core plugins with unmet dependencies', () => {
  const imageCore = definePlugin({
    name: 'test:field:image',
    provides: ['field'],
    field: { type: 'image', contractVersion: 1 },
    dependsOn: ['media'],
  });

  const schemaWith = (fields: FieldDefinition[]) => ({
    collections: [{ name: 'post', format: 'md' as const, fields }],
  });

  it('leaves out a core plugin whose dependency nothing provides', () => {
    const { plugins } = composeConfig({ plugins: [contentPlugin], schema }, [
      imageCore,
    ]);
    expect(namesOf(plugins)).toEqual(['test:content']);
  });

  it('keeps a core plugin once a plugin provides its dependency', () => {
    const { plugins } = composeConfig(
      { plugins: [contentPlugin, mediaPlugin], schema },
      [imageCore]
    );
    expect(namesOf(plugins)).toEqual([
      'test:field:image',
      'test:content',
      'test:media',
    ]);
  });

  it('leaves out a core plugin that needs one left out before it', () => {
    const searchCore = definePlugin({
      name: 'test:search',
      provides: ['search'],
      dependsOn: ['media'],
    });
    const needsSearch = definePlugin({
      name: 'test:needs-search',
      dependsOn: ['search'],
    });
    const { plugins } = composeConfig({ plugins: [contentPlugin], schema }, [
      needsSearch,
      searchCore,
    ]);
    expect(namesOf(plugins)).toEqual(['test:content']);
  });

  it('accepts a used field type that a user plugin provides', () => {
    const cloudImage = definePlugin({
      name: 'acme:field:image',
      provides: ['field'],
      field: { type: 'image', contractVersion: 1 },
    });
    const { plugins } = composeConfig(
      {
        plugins: [contentPlugin, cloudImage],
        schema: schemaWith([{ name: 'hero', type: 'image' }]),
      },
      [imageCore]
    );
    expect(namesOf(plugins)).toEqual(['test:content', 'acme:field:image']);
  });

  it.each([
    ['without media', [contentPlugin]],
    ['with media', [contentPlugin, mediaPlugin]],
  ])('lets a user plugin replace the core one by name, %s', (_label, base) => {
    const replacement = definePlugin({
      name: 'test:field:image',
      provides: ['field'],
      field: { type: 'image', contractVersion: 1 },
    });
    const { plugins } = composeConfig(
      {
        plugins: [...base, replacement],
        schema: schemaWith([{ name: 'hero', type: 'image' }]),
      },
      [imageCore]
    );
    expect(plugins.filter((plugin) => plugin.field?.type === 'image')).toEqual([
      replacement,
    ]);
  });

  it.each<[string, FieldDefinition[]]>([
    ['at the top level', [{ name: 'hero', type: 'image' }]],
    [
      'inside an object',
      [t.object({ name: 'hero', fields: [{ name: 'src', type: 'image' }] })],
    ],
    [
      'inside an array',
      [t.array({ name: 'gallery', fields: [{ name: 'src', type: 'image' }] })],
    ],
    [
      'inside a template',
      [
        {
          name: 'body',
          type: 'rich-text',
          templates: [
            {
              name: 'figure',
              label: 'Figure',
              key: 'figure',
              fields: [{ name: 'src', type: 'image' }],
            },
          ],
        },
      ],
    ],
  ])(
    'names the missing capability for a field type used %s',
    (_where, fields) => {
      expect(() =>
        composeConfig(
          { plugins: [contentPlugin], schema: schemaWith(fields) },
          [imageCore]
        )
      ).toThrow(
        '`image` fields need a media plugin, e.g. localMediaPlugin(). Add a ' +
          'plugin that provides the "media" capability to `plugins`.'
      );
    }
  );
});

describe('the built-in image field', () => {
  const imageSchema = {
    collections: [
      {
        name: 'post',
        format: 'md' as const,
        fields: [t.image({ name: 'hero' })],
      },
    ],
  };

  it('installs only alongside a media plugin', () => {
    expect(
      namesOf(defineConfig({ plugins: [contentPlugin], schema }).plugins)
    ).not.toContain('tina:field:image');
    expect(
      namesOf(
        defineConfig({ plugins: [contentPlugin, mediaPlugin], schema }).plugins
      )
    ).toContain('tina:field:image');
  });

  it('asks for a media plugin when the schema uses t.image', () => {
    expect(() =>
      defineConfig({ plugins: [contentPlugin], schema: imageSchema })
    ).toThrow(
      /`image` fields need a media plugin, e\.g\. localMediaPlugin\(\)/
    );
  });
});

describe('defineConfig schema validation', () => {
  it.each([
    ['a schema with no collections', {} as never],
    ['collections that are not an array', { collections: {} } as never],
  ])('rejects %s', (_label, badSchema) => {
    expect(() =>
      defineConfig({ plugins: [contentPlugin], schema: badSchema })
    ).toThrow(/collections` must be an array/);
  });
});

describe('defineConfig collection templates', () => {
  const body = { name: 'body', type: 'rich-text', isBody: true };
  const templated = (
    templates: unknown,
    extra: Record<string, unknown> = {}
  ): { collections: CollectionSchema[] } => ({
    collections: [
      { name: 'doc', format: 'mdx', templates, ...extra } as CollectionSchema,
    ],
  });
  const configOf = (schema: { collections: CollectionSchema[] }) =>
    defineConfig({ plugins: [contentPlugin], schema });

  it('accepts templates with a shared body name and one label twice', () => {
    expect(() =>
      configOf(
        templated([
          { name: 'a', label: 'Same', fields: [t.string({ name: 'x' }), body] },
          { name: 'b', label: 'Same', fields: [body] },
          { name: 'c', fields: [t.string({ name: 'y' })] },
        ])
      )
    ).not.toThrow();
  });

  it('refuses both fields and templates, and neither, naming the collection', () => {
    expect(() =>
      configOf(templated([{ name: 'a', fields: [] }], { fields: [] }))
    ).toThrow(/Collection "doc" sets both/);
    expect(() =>
      configOf({
        collections: [{ name: 'doc', format: 'md' } as CollectionSchema],
      })
    ).toThrow(/Collection "doc" sets neither/);
  });

  it('types refuse both and neither', () => {
    // @ts-expect-error a collection takes `fields` or `templates`, not both
    const _both: CollectionSchema = {
      name: 'doc',
      format: 'md',
      fields: [],
      templates: [],
    };
    // @ts-expect-error a collection needs `fields` or `templates`
    const _neither: CollectionSchema = { name: 'doc', format: 'md' };
    expect([_both, _neither]).toHaveLength(2);
  });

  it.each([
    ['an empty templates list', [], /Collection "doc" has an empty/],
    [
      'a template with no name',
      [{ fields: [] }],
      /template of collection "doc" has no/,
    ],
    [
      'two templates with one name',
      [
        { name: 'a', fields: [] },
        { name: 'a', fields: [] },
      ],
      /Collection "doc" has two templates named "a"/,
    ],
    [
      'a field named _template',
      [{ name: 'a', fields: [t.string({ name: '_template' })] }],
      /Template "a" of collection "doc" has a field named "_template"/,
    ],
    [
      'two isBody fields in one template',
      [{ name: 'a', fields: [body, { ...body, name: 'other' }] }],
      /Template "a" of collection "doc" has more than one `isBody`/,
    ],
    [
      'isBody fields with different names',
      [
        { name: 'a', fields: [body] },
        { name: 'b', fields: [{ ...body, name: 'text' }] },
      ],
      /templates of collection "doc" name their `isBody` field differently/,
    ],
    [
      'a non-body field with the body name',
      [
        { name: 'a', fields: [body] },
        { name: 'b', fields: [t.string({ name: 'body' })] },
      ],
      /Template "b" of collection "doc" has a field named "body" that is not `isBody`/,
    ],
  ])('refuses %s', (_label, templates, message) => {
    expect(() => configOf(templated(templates))).toThrow(message);
  });

  it('sees a field type used only inside a template', () => {
    expect(() =>
      configOf(
        templated([{ name: 'a', fields: [{ name: 'p', type: 'image' }] }])
      )
    ).toThrow(/`image` fields need a media plugin/);
  });
});

describe('reserved internal field names', () => {
  const reservedSchema = (name: string) => ({
    collections: [
      {
        name: 'page',
        label: 'Pages',
        format: 'mdx' as const,
        fields: [
          t.string({ name: 'title', label: 'Title' }),
          t.object({
            name: 'seo',
            fields: [t.string({ name, label: 'Reserved' })],
          }),
          t.array({
            name: 'items',
            fields: [t.string({ name, label: 'Reserved' })],
          }),
          t.richText({
            name: 'body',
            templates: [
              {
                name: 'Callout',
                label: 'Callout',
                key: 'callout',
                fields: [{ name, type: 'string' }],
              },
            ],
          }),
        ],
      },
    ],
  });

  it.each(['__tina_absent__', '_template'])(
    'rejects a field named %s, nested and inside a template',
    (name) => {
      expect(() =>
        defineConfig({
          plugins: [contentPlugin, mediaPlugin],
          schema: reservedSchema(name),
        })
      ).toThrow(
        new RegExp(`The field "${name}" in "page" uses a reserved name`)
      );
    }
  );

  it.each(['__tina_absent__', '_template'])(
    'rejects a nested field named %s inside a collection template',
    (name) => {
      expect(() =>
        defineConfig({
          plugins: [contentPlugin],
          schema: {
            collections: [
              {
                name: 'doc',
                format: 'mdx',
                templates: [
                  {
                    name: 'article',
                    fields: [
                      t.object({
                        name: 'seo',
                        fields: [t.string({ name })],
                      }),
                    ],
                  },
                ],
              },
            ],
          },
        })
      ).toThrow(
        new RegExp(`The field "${name}" in "doc" uses a reserved name`)
      );
    }
  );

  it('rejects a top-level __tina_absent__ field inside a collection template', () => {
    expect(() =>
      defineConfig({
        plugins: [contentPlugin],
        schema: {
          collections: [
            {
              name: 'doc',
              format: 'mdx',
              templates: [
                {
                  name: 'article',
                  fields: [t.string({ name: '__tina_absent__' })],
                },
              ],
            },
          ],
        },
      })
    ).toThrow(/The field "__tina_absent__" in "doc" uses a reserved name/);
  });
});
