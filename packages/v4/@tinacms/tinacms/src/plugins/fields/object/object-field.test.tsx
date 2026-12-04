import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { asResolvedConfig } from '../../../config';
import { toFieldAddress } from '../../../core/field/address';
import {
  type FieldRegistry,
  resolveFieldPlugins,
} from '../../../core/field/registry';
import { isAbsentObject } from '../../../core/form/absent';
import { digestDocument, ingestDocument } from '../../../core/form/ingest';
import type {
  CollectionSchema,
  FieldSchema,
  TinaDocument,
} from '../../../core/schema/types';
import { validateField } from '../../../core/validation';
import { FormProvider, TinaProvider } from '../../../editor';
import { formStatus, toFormId, useFormStore } from '../../../form/form-store';
import { t } from '../../../index';
import { required } from '../../../plugins/fields';
import coreValidatorsPlugin from '../../../plugins/validators/core-validators.plugin';
import { coreValidatorRegistry } from '../../../test/core-validators';
import { LabelledFields } from '../../../test/labelled-fields';
import arrayFieldPlugin from '../array/array-field.plugin';
import numberFieldPlugin from '../number/number-field.plugin';
import stringFieldPlugin from '../string/string-field.plugin';
import objectFieldPlugin from './object-field.plugin';
import { asObjectFieldSchema } from './object-field.schema';

const NO_COLLECTIONS = { collections: [] };
const DOCUMENT_PATH = 'content/pages/home.mdx';
const PLUGINS = [
  objectFieldPlugin,
  arrayFieldPlugin,
  stringFieldPlugin,
  numberFieldPlugin,
  coreValidatorsPlugin,
];

const valueOf = (name: string) =>
  useFormStore.getState().forms[toFormId(DOCUMENT_PATH)]?.values[
    toFieldAddress(name)
  ];

const status = () =>
  formStatus(useFormStore.getState().forms[toFormId(DOCUMENT_PATH)]);

const collection: CollectionSchema = {
  name: 'page',
  label: 'Pages',
  format: 'mdx',
  fields: [
    t.object({
      name: 'seo',
      label: 'SEO',
      validators: [required()],
      fields: [
        t.string({ name: 'title', label: 'Title', validators: [required()] }),
        t.number({ name: 'views', label: 'Views' }),
      ],
    }),
    t.object({
      name: 'meta',
      label: 'Meta',
      fields: [
        t.object({
          name: 'social',
          label: 'Social',
          fields: [
            t.string({
              name: 'handle',
              label: 'Handle',
              validators: [required()],
            }),
          ],
        }),
      ],
    }),
    t.array({
      name: 'blocks',
      label: 'Blocks',
      fields: [
        t.object({
          name: 'hero',
          label: 'Hero',
          fields: [t.number({ name: 'height', label: 'Height' })],
        }),
      ],
    }),
    t.object({
      name: 'layout',
      label: 'Layout',
      fields: [
        t.array({
          name: 'rows',
          label: 'Rows',
          fields: [
            t.string({
              name: 'label',
              label: 'Label',
              validators: [required()],
            }),
          ],
        }),
      ],
    }),
  ],
};

const [seoNode, metaNode] = collection.fields;
const layoutNode = collection.fields[3];

const resolveRegistry = (): Promise<FieldRegistry> =>
  resolveFieldPlugins(PLUGINS);

const renderField = (document?: TinaDocument) =>
  render(
    <TinaProvider
      config={asResolvedConfig({ plugins: PLUGINS, schema: NO_COLLECTIONS })}
    >
      <FormProvider
        collection={collection}
        path={DOCUMENT_PATH}
        document={document}
      >
        <LabelledFields />
      </FormProvider>
    </TinaProvider>
  );

describe('ObjectField rendering', () => {
  it('renders each nested field with its own label and value', async () => {
    renderField({ seo: { title: 'Home', views: 10 } });
    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    const views = (await screen.findByLabelText(
      /^Views\b/
    )) as HTMLInputElement;
    expect(title.value).toBe('Home');
    expect(views.value).toBe('10');
  });

  it('renders the nested fields even when the object is absent', async () => {
    renderField();
    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    expect(title.value).toBe('');
  });

  it('shows a stored value that is not an object read-only, and clears it', async () => {
    renderField({ seo: 'Home' });
    expect(
      await screen.findByText(/not a group of fields/)
    ).toBeInTheDocument();
    expect(valueOf('seo')).toBe('Home');
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(isAbsentObject(valueOf('seo'))).toBe(true);
    const registry = await resolveRegistry();
    expect(
      digestDocument({ seo: valueOf('seo') }, [seoNode], { registry })
    ).toEqual({});
    expect(await screen.findByLabelText(/^Title\b/)).toBeInTheDocument();
  });

  it('renders an object nested inside an object', async () => {
    renderField({ meta: { social: { handle: '@tina' } } });
    const handle = (await screen.findByLabelText(
      /^Handle\b/
    )) as HTMLInputElement;
    expect(handle.value).toBe('@tina');
  });
});

describe('ObjectField value updates', () => {
  it('writes a nested field edit back through the store', async () => {
    renderField({ seo: { title: 'Home' } });
    const title = await screen.findByLabelText(/^Title\b/);
    await userEvent.clear(title);
    await userEvent.type(title, 'About');
    expect(valueOf('seo')).toEqual({ title: 'About', views: null });
  });
});

describe('ObjectField dirty tracking', () => {
  it('goes dirty on a nested edit, then back to clean once it is undone', async () => {
    renderField({ seo: { title: 'Home' } });
    const title = await screen.findByLabelText(/^Title\b/);
    expect(status()).toBe('pristine');

    await userEvent.type(title, '!');
    expect(status()).toBe('dirty');

    await userEvent.clear(title);
    await userEvent.type(title, 'Home');
    expect(valueOf('seo')).toEqual({ title: 'Home', views: null });
    expect(status()).toBe('clean');
  });
});

describe('ObjectField validation', () => {
  it('rejects a value that is not an object', async () => {
    const descriptor = (await resolveRegistry()).get('object');
    for (const bad of ['Home', 42, ['Home']]) {
      expect(validateFieldWithCore(metaNode, descriptor, bad)).toEqual([
        'Meta must be a group of fields',
      ]);
    }
  });

  it('rejects an empty value on a required object field', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('object');
    expect(
      validateFieldWithCore(seoNode, descriptor, { title: 'Home' })
    ).toEqual([]);
    expect(validateFieldWithCore(seoNode, descriptor, {})).toEqual([
      'SEO is required',
    ]);
    expect(validateFieldWithCore(seoNode, descriptor, undefined)).toEqual([
      'SEO is required',
    ]);
  });

  it("validates each nested field and keys messages by the field's nested address", async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('object');
    const errors = descriptor?.validateChildren?.(
      { title: '', views: 10 },
      seoNode,
      'seo',
      registry,
      { validators: coreValidatorRegistry }
    );
    expect(errors).toEqual({ 'seo.title': ['Title is required'] });
  });

  it('recurses into an object nested inside an object', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('object');
    const errors = descriptor?.validateChildren?.(
      { social: { handle: '' } },
      metaNode,
      'meta',
      registry,
      { validators: coreValidatorRegistry }
    );
    expect(errors).toEqual({ 'meta.social.handle': ['Handle is required'] });
  });

  it('shows a nested field error once, on the field and not repeated on the object frame', async () => {
    renderField({ seo: { title: 'Home' } });
    const title = await screen.findByLabelText(/^Title\b/);
    await userEvent.clear(title);
    await userEvent.tab();
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1));
    expect(screen.getByRole('alert')).toHaveTextContent('Title is required');
  });
});

describe('ObjectField ingest and digest', () => {
  it('recurses into nested fields, including one with its own parse/serialize', async () => {
    const registry = await resolveRegistry();
    const stored = { seo: { title: 'Home', views: 10 } };
    const ingested = ingestDocument(stored, collection.fields, { registry });
    expect(ingested.seo).toEqual({ title: 'Home', views: '10' });
    expect(isAbsentObject(ingested.meta)).toBe(true);
    expect(ingested.blocks).toBeNull();
    expect(isAbsentObject(ingested.layout)).toBe(true);
    expect(digestDocument(ingested, collection.fields, { registry })).toEqual(
      stored
    );
  });

  it('holds an absent object as an absent skeleton and digests it as absent', async () => {
    const registry = await resolveRegistry();
    const ingested = ingestDocument({}, collection.fields, { registry });
    expect(isAbsentObject(ingested.seo)).toBe(true);
    expect(isAbsentObject(ingested.meta)).toBe(true);
    expect(isAbsentObject((ingested.meta as TinaDocument).social)).toBe(true);
    expect(ingested.blocks).toBeNull();
    expect(isAbsentObject(ingested.layout)).toBe(true);
    expect(digestDocument(ingested, collection.fields, { registry })).toEqual(
      {}
    );
  });

  it('reads null as an empty object', async () => {
    const registry = await resolveRegistry();
    const ingested = ingestDocument({ meta: null }, collection.fields, {
      registry,
    });
    expect(isAbsentObject(ingested.seo)).toBe(true);
    expect(isAbsentObject(ingested.meta)).toBe(false);
    expect(isAbsentObject((ingested.meta as TinaDocument).social)).toBe(true);
    expect(ingested.blocks).toBeNull();
    expect(isAbsentObject(ingested.layout)).toBe(true);
    expect(digestDocument(ingested, collection.fields, { registry })).toEqual({
      meta: {},
    });
  });

  it('falls back to defaultValue ?? null for field descriptors without absentValue', () => {
    const customRegistry = new Map([
      ['withDefault', { Component: () => null, defaultValue: 'fallback' }],
      ['withoutDefault', { Component: () => null }],
    ]) as FieldRegistry;
    const customFields: FieldSchema[] = [
      { name: 'a', type: 'withDefault' },
      { name: 'b', type: 'withoutDefault' },
    ];
    expect(
      ingestDocument({}, customFields, { registry: customRegistry })
    ).toEqual({ a: 'fallback', b: null });
  });

  it('keeps stored content that is not an object unchanged', async () => {
    const registry = await resolveRegistry();
    for (const bad of ['oops', 42, true, ['Home']]) {
      const ingested = ingestDocument({ seo: bad }, collection.fields, {
        registry,
      });
      expect(ingested.seo).toEqual(bad);
      expect(
        digestDocument(ingested, collection.fields, { registry }).seo
      ).toEqual(bad);
    }
  });
});

describe('ObjectField composed with array', () => {
  it('round-trips an object nested inside an array', async () => {
    const registry = await resolveRegistry();
    const stored = { blocks: [{ hero: { height: 10 } }] };
    const ingested = ingestDocument(stored, collection.fields, { registry });
    expect(ingested.blocks).toEqual([{ hero: { height: '10' } }]);
    expect(isAbsentObject(ingested.seo)).toBe(true);
    expect(isAbsentObject(ingested.meta)).toBe(true);
    expect(isAbsentObject(ingested.layout)).toBe(true);
    expect(digestDocument(ingested, collection.fields, { registry })).toEqual(
      stored
    );
  });

  it('round-trips an array nested inside an object', async () => {
    const registry = await resolveRegistry();
    const stored = {
      layout: { rows: [{ label: 'top' }, { label: 'bottom' }] },
    };
    const ingested = ingestDocument(stored, collection.fields, { registry });
    expect(ingested.layout).toEqual(stored.layout);
    expect(isAbsentObject(ingested.seo)).toBe(true);
    expect(isAbsentObject(ingested.meta)).toBe(true);
    expect(ingested.blocks).toBeNull();
    expect(digestDocument(ingested, collection.fields, { registry })).toEqual(
      stored
    );
  });

  it('recurses validation through an array nested inside an object', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('object');
    const errors = descriptor?.validateChildren?.(
      { rows: [{ label: 'ok' }, { label: '' }] },
      layoutNode,
      'layout',
      registry,
      { validators: coreValidatorRegistry }
    );
    expect(errors).toEqual({ 'layout.rows.1.label': ['Label is required'] });
  });
});

describe('asObjectFieldSchema', () => {
  it('throws on an object node with no fields rather than passing it through', () => {
    const node = { name: 'seo', type: 'object' } as FieldSchema;
    expect(() => asObjectFieldSchema(node)).toThrow(/needs a "fields" array/);
  });

  it('returns the narrowed node when fields is present', () => {
    const node = { name: 'seo', type: 'object', fields: [] } as FieldSchema;
    expect(asObjectFieldSchema(node).fields).toEqual([]);
  });
});

describe('ObjectField metadata', () => {
  it('registers the object descriptor with its declared metadata', async () => {
    const registry = await resolveRegistry();
    const descriptor = registry.get('object');
    expect(descriptor?.metadata).toEqual({
      layout: 'block',
      labelable: false,
      drillable: true,
      drillsIn: expect.any(Function),
    });
    expect(descriptor?.defaultValue).toBeUndefined();
  });
});

const validateFieldWithCore: typeof validateField = (
  node,
  descriptor,
  value,
  options
) =>
  validateField(node, descriptor, value, {
    validators: coreValidatorRegistry,
    ...options,
  });
