import { describe, expect, it } from 'vitest';
import { type ResolvedConfig, asResolvedConfig } from '../config';
import {
  defineHook,
  defineHooksPlugin,
  defineServerHook,
} from '../core/form/hooks';
import { definePlugin } from '../core/plugin';
import {
  defineSearchPlugin,
  searchIndex,
} from '../plugins/search/search.plugin';
import type { SearchFields } from '../core/search/index-contract';
import type {
  CollectionSchema,
  FieldDefinition,
  TemplateSchema,
} from '../core/schema/types';
import { HELP_URL_PATTERN } from '../core/schema/types';
import { tinaCloud } from '../plugins/tinacloud/tinacloud.plugin';
import { LOCK_VERSION, checkLock, compileSchema } from './compile-schema';

const fieldPlugin = (type: string, contractVersion: number) =>
  definePlugin({
    name: `test:field:${type}`,
    provides: ['field'],
    field: { type, contractVersion },
  });

const configWith = (
  fields: FieldDefinition[],
  plugins = [fieldPlugin('string', 1), fieldPlugin('rich-text', 1)]
): ResolvedConfig =>
  asResolvedConfig({
    plugins,
    schema: {
      collections: [
        { name: 'post', path: 'content/posts', format: 'md', fields },
      ],
    },
  });

describe('compileSchema', () => {
  it('pins each field type the schema uses to its plugin contract version', () => {
    const lock = compileSchema(
      configWith([
        { name: 'title', type: 'string' },
        { name: 'body', type: 'rich-text' },
      ])
    );
    expect(lock).toEqual({
      version: LOCK_VERSION,
      schema: expect.anything(),
      primitives: { 'rich-text': 1, string: 1 },
    });
  });

  it('pins a numeric plugin used only inside nested fields', () => {
    const review = {
      name: 'review',
      type: 'object',
      fields: [{ name: 'score', type: 'rating', storageType: 'number' }],
    } as unknown as FieldDefinition;
    const lock = compileSchema(
      configWith([review], [fieldPlugin('object', 1), fieldPlugin('rating', 1)])
    );
    expect(lock.primitives).toEqual({ object: 1, rating: 1 });
  });

  it('stamps schema.version with the package version, in the v3 shape', () => {
    const lock = compileSchema(configWith([{ name: 'title', type: 'string' }]));
    const { fullVersion, major, minor, patch } = lock.schema.version;
    expect(fullVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(fullVersion.startsWith(`${major}.${minor}.${patch}`)).toBe(true);
    expect([major, minor].every((part) => /^\d+$/.test(part))).toBe(true);
  });

  it('references primitives by key and version without inlining them', () => {
    const lock = compileSchema(configWith([{ name: 'title', type: 'string' }]));
    expect(lock.primitives).toEqual({ string: 1 });
    expect(typeof lock.primitives.string).toBe('number');
  });

  it('omits installed field types the schema does not use', () => {
    const lock = compileSchema(configWith([{ name: 'title', type: 'string' }]));
    expect(lock.primitives).not.toHaveProperty('rich-text');
  });

  it('orders primitives stably', () => {
    const lock = compileSchema(
      configWith([
        { name: 'body', type: 'rich-text' },
        { name: 'title', type: 'string' },
      ])
    );
    expect(Object.keys(lock.primitives)).toEqual(['rich-text', 'string']);
  });

  it('rejects a field type no installed plugin provides', () => {
    expect(() =>
      compileSchema(configWith([{ name: 'hero', type: 'image' }]))
    ).toThrow(/uses the field type "image"/);
  });
});

describe('compileSchema field-level validators', () => {
  const validatorPlugin = definePlugin({
    name: 'test:validators',
    provides: ['validator'],
    validators: ['matches'],
    client: async () => ({ default: {} }),
  });
  const slug: FieldDefinition = {
    name: 'slug',
    type: 'string',
    validators: [{ name: 'matches', args: ['^[a-z]+$'] }],
  };

  it('accepts a validator an installed plugin registers', () => {
    const lock = compileSchema(
      configWith([slug], [fieldPlugin('string', 1), validatorPlugin])
    );
    expect(lock.schema.collections[0].fields[0]).toEqual(slug);
  });

  it('rejects a validator no installed plugin registers', () => {
    expect(() =>
      compileSchema(configWith([slug], [fieldPlugin('string', 1)]))
    ).toThrow(/uses the validator "matches"/);
  });

  it('rejects an unregistered validator nested inside a template', () => {
    expect(() =>
      compileSchema(
        configWith(
          [
            {
              name: 'blocks',
              type: 'rich-text',
              templates: [
                { name: 'hero', label: 'Hero', key: 'hero', fields: [slug] },
              ],
            },
          ],
          [fieldPlugin('string', 1), fieldPlugin('rich-text', 1)]
        )
      )
    ).toThrow(/uses the validator "matches"/);
  });
});

describe('compileSchema with an array of scalar items', () => {
  const tags = (of: FieldDefinition) =>
    ({ name: 'tags', type: 'array', of }) as FieldDefinition;

  it('pins the type of the of field', () => {
    const lock = compileSchema(
      configWith(
        [tags({ name: 'tag', type: 'datetime' })],
        [fieldPlugin('array', 1), fieldPlugin('datetime', 2)]
      )
    );
    expect(lock.primitives).toEqual({ array: 1, datetime: 2 });
  });

  it('pins the type of an of field inside a template', () => {
    const lock = compileSchema(
      configWith(
        [
          {
            name: 'blocks',
            type: 'array',
            templates: [
              {
                name: 'gallery',
                fields: [tags({ name: 'at', type: 'datetime' })],
              },
            ],
          },
        ],
        [fieldPlugin('array', 1), fieldPlugin('datetime', 2)]
      )
    );
    expect(lock.primitives).toEqual({ array: 1, datetime: 2 });
  });

  it('rejects an unregistered validator on the of field', () => {
    expect(() =>
      compileSchema(
        configWith(
          [
            tags({
              name: 'tag',
              type: 'string',
              validators: [{ name: 'matches', args: ['^[a-z]+$'] }],
            }),
          ],
          [fieldPlugin('array', 1), fieldPlugin('string', 1)]
        )
      )
    ).toThrow(/uses the validator "matches"/);
  });
});

describe('compileSchema collection-level hooks', () => {
  it('accepts a form hook an installed plugin registers', () => {
    const hookPlugin = definePlugin({
      name: 'test:hooks',
      provides: ['hooks'],
      hooks: ['logSave'],
      client: async () => ({ default: { hooks: { logSave: () => ({}) } } }),
    });
    const lock = compileSchema(
      asResolvedConfig({
        plugins: [fieldPlugin('string', 1), hookPlugin],
        schema: {
          collections: [
            {
              name: 'post',
              format: 'mdx',
              hooks: [{ name: 'logSave', args: ['saved'] }],
              fields: [{ name: 'title', type: 'string' }],
            },
          ],
        },
      })
    );
    expect(lock.schema.collections[0].hooks).toEqual([
      { name: 'logSave', args: ['saved'] },
    ]);
  });

  it('accepts a hook that only has a server side', () => {
    const slug = defineHook('slug', {
      server: async () => ({ default: defineServerHook(() => ({})) }),
    });
    const lock = compileSchema(
      asResolvedConfig({
        plugins: [
          fieldPlugin('string', 1),
          defineHooksPlugin('test:hooks', [slug]),
        ],
        schema: {
          collections: [
            {
              name: 'post',
              format: 'mdx',
              hooks: [slug()],
              fields: [{ name: 'title', type: 'string' }],
            },
          ],
        },
      })
    );
    expect(lock.schema.collections[0].hooks).toEqual([{ name: 'slug' }]);
  });

  it('rejects a form hook no installed plugin registers', () => {
    expect(() =>
      compileSchema(
        asResolvedConfig({
          plugins: [fieldPlugin('string', 1)],
          schema: {
            collections: [
              {
                name: 'post',
                format: 'mdx',
                hooks: [{ name: 'logSave' }],
                fields: [{ name: 'title', type: 'string' }],
              },
            ],
          },
        })
      )
    ).toThrow(/form hook "logSave"/);
  });
});

describe('checkLock', () => {
  const config = configWith([{ name: 'title', type: 'string' }]);

  it('passes a lock that matches the installed plugins', () => {
    expect(checkLock(compileSchema(config), config)).toEqual({
      status: 'current',
    });
  });

  it('reports a lock that lags the schema as stale', () => {
    const lock = compileSchema(config);
    const check = checkLock(
      lock,
      configWith([
        { name: 'title', type: 'string' },
        { name: 'subtitle', type: 'string' },
      ])
    );
    expect(check.status).toBe('stale');
  });

  it('reports a lock stamped by an older tinacms as stale', () => {
    const lock = compileSchema(config);
    const stamped = {
      ...lock,
      schema: {
        ...lock.schema,
        version: {
          fullVersion: '4.0.0-alpha.-1',
          major: '4',
          minor: '0',
          patch: '0-alpha',
        },
      },
    };
    expect(checkLock(stamped, config).status).toBe('stale');
  });

  it('stops on a pinned contract version the installed plugin no longer matches', () => {
    const lock = compileSchema(config);
    const check = checkLock(
      lock,
      configWith(
        [{ name: 'title', type: 'string' }],
        [fieldPlugin('string', 2)]
      )
    );
    expect(check.status).toBe('incompatible');
    expect(check).toHaveProperty(
      'message',
      expect.stringContaining('tinacms migrate')
    );
  });
});

const withFields = (fields: FieldDefinition[]): ResolvedConfig =>
  asResolvedConfig({
    plugins: [fieldPlugin('rich-text', 1), fieldPlugin('string', 3)],
    schema: {
      collections: [
        { name: 'post', path: 'content/posts', format: 'md', fields },
      ],
    },
  });

const withTemplate = (nestedType: string): ResolvedConfig =>
  withFields([
    {
      name: 'body',
      type: 'rich-text',
      templates: [
        {
          name: 'cta',
          label: 'CTA',
          key: 'cta',
          fields: [{ name: 'label', type: nestedType } as FieldDefinition],
        },
      ],
    },
  ]);

describe('compileSchema with nested template fields', () => {
  it('pins a type that only a template uses', () => {
    expect(compileSchema(withTemplate('string')).primitives).toEqual({
      'rich-text': 1,
      string: 3,
    });
  });

  it('rejects a template field type no plugin provides', () => {
    expect(() => compileSchema(withTemplate('image'))).toThrow(
      /uses the field type "image"/
    );
  });

  it('rejects a field type nested inside a template of a template', () => {
    expect(() =>
      compileSchema(
        withFields([
          {
            name: 'body',
            type: 'rich-text',
            templates: [
              {
                name: 'cta',
                label: 'CTA',
                key: 'cta',
                fields: [
                  {
                    name: 'blurb',
                    type: 'rich-text',
                    templates: [
                      {
                        name: 'note',
                        label: 'Note',
                        key: 'note',
                        fields: [{ name: 'icon', type: 'image' }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ])
      )
    ).toThrow(/uses the field type "image"/);
  });
});

describe('compileSchema provider conflicts', () => {
  it('rejects two plugins providing the same field type', () => {
    expect(() =>
      compileSchema(
        configWith(
          [{ name: 'title', type: 'string' }],
          [fieldPlugin('string', 1), fieldPlugin('string', 2)]
        )
      )
    ).toThrow(/Two plugins provide/);
  });
});

describe('checkLock across lock formats', () => {
  const config = configWith([{ name: 'title', type: 'string' }]);

  it('refuses a lock written in a newer format instead of downgrading it', () => {
    const lock = { ...compileSchema(config), version: LOCK_VERSION + 1 };
    const check = checkLock(lock, config);
    expect(check.status).toBe('unreadable');
    expect(check).toHaveProperty('message', expect.stringContaining('Upgrade'));
  });

  it('reports a lock written in an older format as stale', () => {
    const lock = { ...compileSchema(config), version: LOCK_VERSION - 1 };
    expect(checkLock(lock, config).status).toBe('stale');
  });

  it('does not read prototype keys as pinned versions', () => {
    const lock = compileSchema(
      configWith(
        [{ name: 'title', type: 'constructor' } as unknown as FieldDefinition],
        [fieldPlugin('constructor', 1)]
      )
    );
    expect(
      checkLock(
        lock,
        configWith(
          [
            {
              name: 'title',
              type: 'constructor',
            } as unknown as FieldDefinition,
          ],
          [fieldPlugin('constructor', 1)]
        )
      )
    ).toEqual({ status: 'current' });
  });
});

describe('compileSchema dropped v3 options', () => {
  const plugins = [
    fieldPlugin('string', 1),
    fieldPlugin('object', 1),
    fieldPlugin('array', 1),
  ];
  const dropped = [
    'ui',
    'component',
    'parse',
    'format',
    'validate',
    'min',
    'max',
  ];
  const placements: Record<string, (extra: object) => FieldDefinition[]> = {
    'a top-level field': (extra) => [{ name: 'a', type: 'string', ...extra }],
    'a field inside fields': (extra) => [
      {
        name: 'o',
        type: 'object',
        fields: [{ name: 'a', type: 'string', ...extra }],
      } as FieldDefinition,
    ],
    'a field inside templates': (extra) => [
      {
        name: 'l',
        type: 'array',
        templates: [
          { name: 't', fields: [{ name: 'a', type: 'string', ...extra }] },
        ],
      } as FieldDefinition,
    ],
    'a template': (extra) => [
      {
        name: 'l',
        type: 'array',
        templates: [{ name: 't', fields: [], ...extra }],
      } as FieldDefinition,
    ],
    'an of field': (extra) => [
      {
        name: 'l',
        type: 'array',
        of: { name: 'a', type: 'string', ...extra },
      } as FieldDefinition,
    ],
  };

  for (const option of dropped) {
    it(`rejects "${option}" at any depth, naming the option`, () => {
      for (const make of Object.values(placements)) {
        expect(() =>
          compileSchema(configWith(make({ [option]: 1 }), plugins))
        ).toThrow(new RegExp(`sets "${option}", which v4 does not have`));
      }
    });
  }

  it('allows a collection format and other plugin-defined keys', () => {
    expect(() =>
      compileSchema(
        configWith(
          [{ name: 'a', type: 'string', pluginOption: 1 } as FieldDefinition],
          plugins
        )
      )
    ).not.toThrow();
  });

  it('rejects hidden and description on a scalar array item', () => {
    for (const option of ['hidden', 'description']) {
      expect(() =>
        compileSchema(
          configWith(
            [
              {
                name: 'l',
                type: 'array',
                of: { name: 'a', type: 'string', [option]: true },
              } as FieldDefinition,
            ],
            plugins
          )
        )
      ).toThrow(new RegExp(`sets "${option}" on its "of" field`));
    }
  });
});

describe('compileSchema collection actions', () => {
  const configFor = (extra: object) =>
    asResolvedConfig({
      plugins: [fieldPlugin('string', 1)],
      schema: {
        collections: [
          {
            name: 'post',
            path: 'content/posts',
            format: 'md',
            fields: [{ name: 'title', type: 'string' }],
            ...extra,
          },
        ],
      },
    });

  it('carries allowedActions and description into the lock', () => {
    const allowedActions = {
      canCreate: true,
      canDelete: false,
      canDuplicate: false,
      canCreateFolder: true,
      canCreateNestedFolder: false,
    };
    const lock = compileSchema(
      configFor({ allowedActions, description: 'All posts.' })
    );
    expect(lock.schema.collections[0]).toMatchObject({
      allowedActions,
      description: 'All posts.',
    });
  });

  it('refuses an allowedActions key v4 does not have', () => {
    expect(() =>
      compileSchema(configFor({ allowedActions: { delete: false } }))
    ).toThrow(/allowedActions\.delete, which v4 does not have/);
  });

  it('carries hidden into the lock, and adds no key when it is unset', () => {
    expect(
      compileSchema(configFor({ hidden: true })).schema.collections[0]
    ).toMatchObject({ hidden: true });
    expect(
      compileSchema(configFor({ hidden: false })).schema.collections[0]
    ).toMatchObject({ hidden: false });
    expect(
      compileSchema(configFor({})).schema.collections[0]
    ).not.toHaveProperty('hidden');
  });

  it('refuses a hidden that is not true or false', () => {
    const fromJs: Partial<CollectionSchema> = {
      // @ts-expect-error hidden takes true or false
      hidden: 'yes',
    };
    expect(() => compileSchema(configFor(fromJs))).toThrow(
      'schema-collection-hidden-not-boolean: Collection "post" sets "hidden" to "yes". "hidden" takes true or false.'
    );
    expect(() => compileSchema(configFor({ hidden: 1 }))).toThrow(
      /^schema-collection-hidden-not-boolean: Collection "post" sets "hidden" to 1\./
    );
  });
});

describe('compileSchema collection help', () => {
  const configFor = (extra: object) =>
    asResolvedConfig({
      plugins: [fieldPlugin('string', 1)],
      schema: {
        collections: [
          {
            name: 'post',
            path: 'content/posts',
            format: 'md',
            fields: [{ name: 'title', type: 'string' }],
            ...extra,
          },
        ],
      },
    });

  it('carries help into the lock exactly as written, and adds no key when it is unset', () => {
    const help = {
      url: 'https://wiki.example.com/posts',
      label: 'How to write posts',
    };
    expect(
      compileSchema(configFor({ help })).schema.collections[0]
    ).toMatchObject({ help });
    expect(
      compileSchema(configFor({ help: { url: 'HTTPS://WIKI.EXAMPLE.COM' } }))
        .schema.collections[0]
    ).toMatchObject({ help: { url: 'HTTPS://WIKI.EXAMPLE.COM' } });
    expect(
      compileSchema(configFor({})).schema.collections[0]
    ).not.toHaveProperty('help');
  });

  it('refuses every invalid help, naming the collection and the value', () => {
    const cases: [unknown, RegExp][] = [
      [
        'https://wiki.example.com',
        /sets "help" to "https:\/\/wiki\.example\.com"\. "help" takes \{ url, label\? \}/,
      ],
      [{ label: 'Docs' }, /sets "url" to undefined inside "help"/],
      [{ url: 1 }, /sets "url" to 1 inside "help"/],
      [{ url: '' }, /sets "url" to "" inside "help"/],
      [{ url: '   ' }, /sets "url" to "   " inside "help"/],
      [
        { url: 'example.com/docs' },
        /sets "url" to "example\.com\/docs" inside "help"\. A url is a non-empty string that starts with "https:\/\/" or "http:\/\/"/,
      ],
      [
        { url: 'javascript:alert(1)' },
        /sets "url" to "javascript:alert\(1\)" inside "help"/,
      ],
      [{ url: 'https://' }, /sets "url" to "https:\/\/" inside "help"/],
      [{ url: 'http://' }, /sets "url" to "http:\/\/" inside "help"/],
      [
        { url: 'https://wiki.example.com', label: 1 },
        /sets "label" to 1 inside "help"/,
      ],
      [
        { url: 'https://wiki.example.com', labl: 'Docs' },
        /sets "labl" inside "help", which v4 does not have/,
      ],
    ];
    for (const [help, message] of cases) {
      expect(() => compileSchema(configFor({ help }))).toThrow(message);
    }
  });

  it('accepts exactly the urls the shared HELP_URL_PATTERN accepts', () => {
    const urls: unknown[] = [
      'https://wiki.example.com',
      'http://wiki.example.com',
      'HTTPS://wiki.example.com',
      'wiki.example.com',
      'javascript:alert(1)',
      'https://',
      '',
      '   ',
      42,
      null,
    ];
    for (const url of urls) {
      const config = configFor({ help: { url, label: 'Docs' } });
      if (typeof url === 'string' && HELP_URL_PATTERN.test(url)) {
        expect(() => compileSchema(config)).not.toThrow();
      } else {
        expect(() => compileSchema(config)).toThrow(
          'schema-collection-help-url'
        );
      }
    }
  });

  it('refuses a ui key on the collection, pointing at the top level', () => {
    expect(() =>
      compileSchema(
        configFor({ ui: { help: { url: 'https://wiki.example.com' } } })
      )
    ).toThrow(
      /Collection "post" sets "ui", which v4 does not have\. Put collection options such as description, hidden and help at the top level/
    );
  });

  it('treats a ui key set to undefined as unset, like help and hidden', () => {
    expect(() => compileSchema(configFor({ ui: undefined }))).not.toThrow();
  });

  it('checks a lock compiled without ui against a config carrying ui: undefined as current', () => {
    expect(
      checkLock(compileSchema(configFor({})), configFor({ ui: undefined }))
        .status
    ).toBe('current');
  });

  it('reports a lock that lacks help as stale once a collection gains help', () => {
    const withHelp = configFor({ help: { url: 'https://wiki.example.com' } });
    expect(checkLock(compileSchema(configFor({})), withHelp).status).toBe(
      'stale'
    );
    expect(checkLock(compileSchema(withHelp), withHelp)).toEqual({
      status: 'current',
    });
    const without = configFor({});
    expect(checkLock(compileSchema(without), without)).toEqual({
      status: 'current',
    });
  });
});

describe('compileSchema array options', () => {
  const plugins = [fieldPlugin('string', 1), fieldPlugin('array', 1)];
  const blocks = (extra: object): FieldDefinition[] => [
    {
      name: 'blocks',
      type: 'array',
      templates: [
        {
          name: 'hero',
          fields: [],
          itemLabel: () => 'x',
          previewImage: 'a.png',
        },
      ],
      ...extra,
    } as unknown as FieldDefinition,
  ];

  it('rejects defaultItem on a templates array', () => {
    expect(() =>
      compileSchema(configWith(blocks({ defaultItem: {} }), plugins))
    ).toThrow(/sets "defaultItem" on the array/);
  });

  it('rejects an unknown picker, and a picker on an array without templates', () => {
    expect(() =>
      compileSchema(configWith(blocks({ picker: 'carousel' }), plugins))
    ).toThrow(/"picker" takes "list" or "grid"/);
    expect(() =>
      compileSchema(
        configWith(
          [
            {
              name: 'l',
              type: 'array',
              picker: 'grid',
              fields: [],
            } as FieldDefinition,
          ],
          plugins
        )
      )
    ).toThrow(/"picker" takes/);
  });

  it('rejects a list display it does not know, and a display on a list of values', () => {
    for (const display of ['collapsible', 'drillIn']) {
      expect(() =>
        compileSchema(configWith(blocks({ display, of: undefined }), plugins))
      ).not.toThrow();
    }
    expect(() =>
      compileSchema(configWith(blocks({ display: 'fieldset' }), plugins))
    ).toThrow(/array "blocks".*"display" to "fieldset"/);
    expect(() =>
      compileSchema(
        configWith(
          [
            {
              name: 'tags',
              type: 'array',
              display: 'collapsible',
              of: { name: 'tag', type: 'string' },
            } as FieldDefinition,
          ],
          plugins
        )
      )
    ).toThrow(/array "tags".*"display"/);
  });

  it('rejects an object display it does not know, naming the object', () => {
    const objectPlugins = [...plugins, fieldPlugin('object', 1)];
    const object = (extra: object) => [
      { name: 'seo', type: 'object', fields: [], ...extra } as FieldDefinition,
    ];
    expect(() =>
      compileSchema(configWith(object({ display: 'tabs' }), objectPlugins))
    ).toThrow(/object "seo".*"display" to "tabs"/);
    for (const display of ['fieldset', 'collapsible', 'drillIn']) {
      expect(() =>
        compileSchema(configWith(object({ display }), objectPlugins))
      ).not.toThrow();
    }
  });

  it('treats an omitted or undefined object display as unset', () => {
    const objectPlugins = [...plugins, fieldPlugin('object', 1)];
    for (const extra of [{}, { display: undefined }] satisfies object[]) {
      expect(() =>
        compileSchema(
          configWith(
            [
              {
                name: 'seo',
                type: 'object',
                fields: [],
                ...extra,
              } as unknown as FieldDefinition,
            ],
            objectPlugins
          )
        )
      ).not.toThrow();
    }
  });

  it('leaves picker and of to a non-array field that defines them', () => {
    expect(() =>
      compileSchema(
        configWith(
          [
            {
              name: 'w',
              type: 'wheel',
              picker: 'spin',
              of: { name: 'a', type: 'string', description: 'x' },
            } as unknown as FieldDefinition,
          ],
          [...plugins, fieldPlugin('wheel', 1)]
        )
      )
    ).not.toThrow();
  });

  it('writes no itemLabel, and no picker when unset, to the lock', () => {
    const lock = JSON.parse(
      JSON.stringify(compileSchema(configWith(blocks({}), plugins)))
    );
    const [template] = lock.schema.collections[0].fields[0].templates;
    expect(template).not.toHaveProperty('itemLabel');
    expect(lock.schema.collections[0].fields[0]).not.toHaveProperty('picker');
  });
});

describe('compileSchema tinaCloud() search fields', () => {
  const withTinaCloud = (
    fields: SearchFields,
    hooks: { name: string }[] = []
  ): ResolvedConfig =>
    asResolvedConfig({
      plugins: [
        fieldPlugin('string', 1),
        tinaCloud({ clientId: 'abc', search: { fields } }),
      ],
      schema: {
        collections: [
          {
            name: 'post',
            path: 'content/posts',
            format: 'md',
            hooks,
            fields: [{ name: 'title', type: 'string' }],
          },
        ],
      },
    });

  it('names tina:tinacloud for an unknown field', () => {
    expect(() => compileSchema(withTinaCloud({ post: { nope: 1 } }))).toThrow(
      /tina:tinacloud.*"nope".*"post"/
    );
  });

  it('refuses searchIndex() on a collection tinaCloud() does not list', () => {
    expect(() => compileSchema(withTinaCloud({}, [searchIndex()]))).toThrow(
      /"post".*searchIndex/
    );
  });

  it('refuses searchIndex() on a listed collection, as no plugin registers the hook', () => {
    expect(() =>
      compileSchema(withTinaCloud({ post: { title: 1 } }, [searchIndex()]))
    ).toThrow(/form hook "searchIndex"/);
  });
});

describe('compileSchema search fields', () => {
  const searchable = (fields: SearchFields) =>
    defineSearchPlugin({
      name: 'test:search',
      fields,
      server: () => import('../test/in-memory-search.server'),
    });
  const fieldTypes = [
    'string',
    'rich-text',
    'boolean',
    'image',
    'reference',
    'object',
    'select',
    'datetime',
    'number',
    'array',
  ];
  const withSearch = (
    fields: SearchFields,
    hooks: { name: string }[] = []
  ): ResolvedConfig =>
    asResolvedConfig({
      plugins: [
        ...fieldTypes.map((type) => fieldPlugin(type, 1)),
        searchable(fields),
      ],
      schema: {
        collections: [
          {
            name: 'post',
            path: 'content/posts',
            format: 'md',
            hooks,
            fields: fieldTypes.map(
              (type) => ({ name: `${type}Field`, type }) as FieldDefinition
            ),
          },
        ],
      },
    });

  it('accepts string and rich-text fields', () => {
    expect(() =>
      compileSchema(
        withSearch({ post: { stringField: 3, ['rich-textField']: 1 } })
      )
    ).not.toThrow();
  });

  it('names the plugin and the collection for an unknown collection', () => {
    expect(() => compileSchema(withSearch({ blog: { title: 1 } }))).toThrow(
      /test:search.*"blog"/
    );
  });

  it('names the field for an unknown field', () => {
    expect(() => compileSchema(withSearch({ post: { nope: 1 } }))).toThrow(
      /test:search.*"nope".*"post"/
    );
  });

  it.each(
    fieldTypes.filter((type) => type !== 'string' && type !== 'rich-text')
  )('refuses a %s field', (type) => {
    expect(() =>
      compileSchema(withSearch({ post: { [`${type}Field`]: 1 } }))
    ).toThrow(new RegExp(`"${type}Field".*"post".*"${type}"`));
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses the weight %s',
    (weight) => {
      expect(() =>
        compileSchema(withSearch({ post: { stringField: weight } }))
      ).toThrow(/"stringField".*"post"/);
    }
  );

  it('refuses a collection that lists searchIndex() without fields', () => {
    expect(() => compileSchema(withSearch({}, [searchIndex()]))).toThrow(
      /"post".*searchIndex/
    );
  });

  it('allows fields for a collection that does not list searchIndex()', () => {
    expect(() =>
      compileSchema(withSearch({ post: { stringField: 1 } }))
    ).not.toThrow();
  });

  it('writes a lock identical to the same project without the search plugin', () => {
    const plain = asResolvedConfig({
      ...withSearch({ post: { stringField: 1 } }),
      plugins: fieldTypes.map((type) => fieldPlugin(type, 1)),
    });
    expect(
      JSON.stringify(compileSchema(withSearch({ post: { stringField: 1 } })))
    ).toBe(JSON.stringify(compileSchema(plain)));
  });

  it.each([
    ['loser then winner', false],
    ['winner then loser', true],
  ])(
    'checks only the fields of a defineSearchPlugin that overrides another (%s)',
    (_order, reversed) => {
      const base = withSearch({});
      const plugins = (winnerFields: SearchFields) => {
        const search = [
          searchable({ missing: { title: 1 } }),
          defineSearchPlugin({
            name: 'test:winner',
            fields: winnerFields,
            server: () => import('../test/in-memory-search.server'),
            overrides: [{ capability: 'search' }],
          }),
        ];
        return [
          ...fieldTypes.map((type) => fieldPlugin(type, 1)),
          ...(reversed ? search.reverse() : search),
        ];
      };
      expect(() =>
        compileSchema(
          asResolvedConfig({
            ...base,
            plugins: plugins({ post: { stringField: 1 } }),
          })
        )
      ).not.toThrow();
      expect(() =>
        compileSchema(
          asResolvedConfig({ ...base, plugins: plugins({ post: { nope: 1 } }) })
        )
      ).toThrow(/test:winner.*"nope"/);
    }
  );

  it('does not check the fields of a plugin that lost search to an override', () => {
    const config = asResolvedConfig({
      ...withSearch({}),
      plugins: [
        ...fieldTypes.map((type) => fieldPlugin(type, 1)),
        searchable({ missing: { title: 1 } }),
        definePlugin({
          name: 'test:winner',
          provides: ['search'],
          overrides: [{ capability: 'search' }],
        }),
      ],
    });
    expect(() => compileSchema(config)).not.toThrow();
  });
});

describe('compileSchema collection templates', () => {
  const plugins = [
    fieldPlugin('string', 1),
    fieldPlugin('rich-text', 1),
    fieldPlugin('number', 4),
    fieldPlugin('boolean', 1),
  ];
  const withTemplates = (
    templates: { name: string; fields: FieldDefinition[] }[],
    extra: Pick<ResolvedConfig, 'plugins'>['plugins'] = []
  ): ResolvedConfig =>
    asResolvedConfig({
      plugins: [...plugins, ...extra],
      schema: {
        collections: [
          { name: 'doc', path: 'content/docs', format: 'mdx', templates },
        ],
      },
    });

  it('writes the templates to the lock verbatim and pins a type only a template uses', () => {
    const templates: TemplateSchema[] = [
      { name: 'a', fields: [{ name: 'title', type: 'string' }] },
      { name: 'b', fields: [{ name: 'count', type: 'number' }] },
    ];
    const lock = compileSchema(withTemplates(templates));
    expect(lock.schema.collections[0]).toMatchObject({ templates });
    expect(lock.primitives).toEqual({ number: 4, string: 1 });
  });

  it('refuses an unknown field type, a dropped option and an unknown validator inside a template', () => {
    expect(() =>
      compileSchema(
        withTemplates([{ name: 'a', fields: [{ name: 'x', type: 'image' }] }])
      )
    ).toThrow(/uses the field type "image"/);
    expect(() =>
      compileSchema(
        withTemplates([
          {
            name: 'a',
            fields: [{ name: 'x', type: 'string', ui: {} } as FieldDefinition],
          },
        ])
      )
    ).toThrow(/field "x" in collection "doc" sets "ui"/);
    expect(() =>
      compileSchema(
        withTemplates([
          {
            name: 'a',
            fields: [
              { name: 'x', type: 'string', validators: [{ name: 'nope' }] },
            ],
          },
        ])
      )
    ).toThrow(/nope/);
  });

  describe('search fields', () => {
    const search = (fields: SearchFields) => [
      defineSearchPlugin({
        name: 'test:search',
        fields,
        server: () => import('../test/in-memory-search.server'),
      }),
    ];
    const templates: TemplateSchema[] = [
      { name: 'a', fields: [{ name: 'title', type: 'string' }] },
      {
        name: 'b',
        fields: [
          { name: 'title', type: 'boolean' },
          { name: 'summary', type: 'string' },
        ],
      },
    ];

    it('accepts a field that one template has', () => {
      expect(() =>
        compileSchema(withTemplates(templates, search({ doc: { summary: 1 } })))
      ).not.toThrow();
    });

    it('refuses a field that no template has', () => {
      expect(() =>
        compileSchema(withTemplates(templates, search({ doc: { nope: 1 } })))
      ).toThrow(/"nope" of collection "doc"/);
    });

    it('checks the type in every template that has the field', () => {
      expect(() =>
        compileSchema(withTemplates(templates, search({ doc: { title: 1 } })))
      ).toThrow(/"title" of collection "doc".*"boolean"/);
    });
  });
});
