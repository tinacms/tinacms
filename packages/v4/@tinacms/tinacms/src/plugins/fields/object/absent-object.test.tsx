import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { DocumentForm } from '../../../admin/document-form';
import { DocumentErrorPane } from '../../../admin/error-summary';
import { asResolvedConfig } from '../../../config';
import type { ContentProvider } from '../../../core/content/contract';
import { toFieldAddress } from '../../../core/field/address';
import { resolveFieldPlugins } from '../../../core/field/registry';
import {
  ABSENT_OBJECT_KEY,
  isAbsentObject,
  normalizeSubmittedForAdoption,
  reconcileSavedAbsentSentinels,
  reconcileSavedAbsentValues,
  reconcileSavedDocumentValues,
  writesForReconciled,
} from '../../../core/form/absent';
import { digestDocument, ingestDocument } from '../../../core/form/ingest';
import type { MediaProvider } from '../../../core/media/contract';
import {
  definePlugin,
  type PluginManifest,
  resolveClientSegments,
} from '../../../core/plugin';
import type {
  CollectionSchema,
  TinaDocument,
} from '../../../core/schema/types';
import { createValidatorRegistry } from '../../../core/validator/registry';
import {
  FormProvider,
  type SaveHandler,
  TinaProvider,
  useFormId,
  useFormSave,
  useFormSeedKey,
  useFormStatus,
  useStaleDraft,
} from '../../../editor';
import type { SavedDocument } from '../../../editor/context';
import { validateDocument } from '../../../editor/resolver';
import { readDraft } from '../../../form/drafts';
import {
  formStatus,
  syncDrafts,
  toFormId,
  useFormStore,
} from '../../../form/form-store';
import { corePlugins, required, t } from '../../../plugins/fields';
import { connectionOf } from '../../../test/connection';
import { LabelledFields } from '../../../test/labelled-fields';
import { simulateReload } from '../../../test/simulate-reload';

const DOCUMENT_PATH = 'content/pages/absent-test.mdx';
const SCHEMA = {
  collections: [
    {
      name: 'author',
      label: 'Authors',
      path: 'content/authors',
      format: 'mdx' as const,
      fields: [t.string({ name: 'name', label: 'Name' })],
    },
  ],
};

const stubContentPlugin: PluginManifest = definePlugin({
  name: 'test:content:stub',
  provides: ['content'],
  client: async () => ({
    default: {
      slice: () =>
        ({
          list: async () => connectionOf([]),
          get: async () => null,
          update: async (_collection, path, value) => ({
            path,
            document: value,
          }),
        }) satisfies ContentProvider,
    },
  }),
});

const stubMediaPlugin: PluginManifest = definePlugin({
  name: 'test:media:stub',
  provides: ['media'],
  client: async () => ({
    default: {
      slice: () =>
        ({
          upload: async (file: File) => `uploads/${file.name}`,
          list: async () => ({ items: [] }),
          delete: async () => {},
          resolveUrl: (path: string) => `/uploads/${path}`,
        }) satisfies MediaProvider,
    },
  }),
});

const PLUGINS = [...corePlugins, stubContentPlugin, stubMediaPlugin];

function SaveProbe() {
  const save = useFormSave();
  const currentStatus = useFormStatus(useFormId());
  const stale = useStaleDraft();
  return (
    <div>
      <button type='button' onClick={() => save().catch(() => {})}>
        probe-save
      </button>
      {stale ? (
        <button type='button' onClick={stale.resume}>
          probe-resume
        </button>
      ) : null}
      <span data-testid='form-status'>{currentStatus}</span>
    </div>
  );
}

const openItems = async () => {
  await screen.findAllByRole('group');
  for (const head of screen.queryAllByRole('button', { expanded: false })) {
    if (
      !/^(Actions for|Move|Add a block|SEO|Meta)/.test(
        head.getAttribute('aria-label') ?? head.textContent ?? ''
      )
    ) {
      await userEvent.click(head);
    }
  }
};

const chooseAction = async (item: number, action: string) => {
  await userEvent.click(
    await screen.findByRole('button', { name: `Actions for Item ${item}` })
  );
  await userEvent.click(
    await screen.findByRole('menuitem', { name: new RegExp(`^${action}`) })
  );
};

function SeededFields() {
  return <LabelledFields key={useFormSeedKey()} />;
}

const renderForm = (
  collection: CollectionSchema,
  document?: TinaDocument,
  options?: {
    onSave?: SaveHandler;
    useDocumentForm?: boolean;
    useSeededFields?: boolean;
    path?: string;
  }
) => {
  const path = options?.path ?? DOCUMENT_PATH;
  return render(
    <TinaProvider
      config={asResolvedConfig({ plugins: PLUGINS, schema: SCHEMA })}
    >
      <FormProvider
        collection={collection}
        path={path}
        document={document}
        onSave={options?.onSave}
      >
        {options?.useDocumentForm ? (
          <>
            <DocumentForm />
            <DocumentErrorPane />
          </>
        ) : options?.useSeededFields ? (
          <SeededFields />
        ) : (
          <LabelledFields />
        )}
        <SaveProbe />
      </FormProvider>
    </TinaProvider>
  );
};

const statusOf = (path = DOCUMENT_PATH) =>
  formStatus(useFormStore.getState().forms[toFormId(path)]);

const itemsCollection = (): CollectionSchema => ({
  name: 'page',
  label: 'Pages',
  format: 'mdx',
  fields: [
    t.string({ name: 'title', label: 'Title' }),
    t.array({
      name: 'items',
      label: 'Items',
      fields: [
        t.string({ name: 'heading', label: 'Heading' }),
        t.object({
          name: 'seo',
          label: 'SEO',
          fields: [
            t.string({ name: 'title', label: 'SEO title' }),
            t.string({ name: 'description', label: 'SEO description' }),
            t.boolean({ name: 'featured', label: 'Featured' }),
          ],
        }),
      ],
    }),
  ],
});

const twoItems: TinaDocument = {
  title: 'Two items',
  items: [
    { heading: 'First', seo: { title: 'Populated SEO' } },
    { heading: 'Second' },
  ],
};

const absentSeo = (overrides: Record<string, unknown> = {}): TinaDocument => ({
  [ABSENT_OBJECT_KEY]: true,
  title: null,
  description: null,
  featured: null,
  ...overrides,
});

const editedSkeleton = { heading: 'A', seo: absentSeo({ title: 'A edit' }) };
const untouchedSkeleton = { heading: 'B', seo: absentSeo() };

const seoTitleAt = (index: number) =>
  screen.getAllByLabelText(/^SEO title\b/)[index] as HTMLInputElement;

const reconcileDocuments = async (
  current: TinaDocument,
  saved: TinaDocument,
  submitted: TinaDocument
): Promise<TinaDocument> => {
  const registry = await resolveFieldPlugins(corePlugins);
  return reconcileSavedDocumentValues(
    current,
    saved,
    submitted,
    itemsCollection().fields,
    registry
  );
};

const reconcileItems = async (
  current: unknown[],
  saved: unknown[],
  submitted: unknown[]
): Promise<unknown> => {
  const registry = await resolveFieldPlugins(corePlugins);
  const items = itemsCollection().fields.find(
    (field) => field.name === 'items'
  );
  return reconcileSavedAbsentValues(current, saved, submitted, items, registry);
};

afterEach(() => {
  localStorage.clear();
});

describe('AC1: removing a list item with a populated object never leaks into the next absent item', () => {
  it('clears every subfield type in a fields array when item 0 is removed', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.array({
          name: 'items',
          label: 'Items',
          fields: [
            t.object({
              name: 'seo',
              label: 'SEO',
              fields: [
                t.string({ name: 'title', label: 'Title' }),
                t.boolean({ name: 'draft', label: 'Draft' }),
                t.richText({ name: 'summary', label: 'Summary' }),
                t.number({ name: 'views', label: 'Views' }),
                t.select({
                  name: 'category',
                  label: 'Category',
                  options: [
                    { label: 'News', value: 'news' },
                    { label: 'Docs', value: 'docs' },
                  ],
                }),
                t.datetime({ name: 'publishedAt', label: 'Published At' }),
                t.image({ name: 'cover', label: 'Cover' }),
                t.reference({
                  name: 'author',
                  label: 'Author',
                  collections: ['author'],
                }),
                t.array({
                  name: 'tags',
                  label: 'Tags',
                  fields: [t.string({ name: 'label', label: 'Tag Label' })],
                }),
              ],
            }),
          ],
        }),
      ],
    };

    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      {
        items: [
          {
            seo: {
              title: 'Removed Title',
              draft: true,
              summary: 'Removed body',
              views: 42,
              category: 'news',
              publishedAt: '2025-05-01T12:00:00.000Z',
              cover: '/uploads/removed.png',
              author: 'content/authors/alice.mdx',
              tags: [{ label: 'stale-tag' }],
            },
          },
          {},
        ],
      },
      {
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
      }
    );

    await chooseAction(1, 'Remove');
    await openItems();

    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    const draft = screen.getByRole('checkbox', { name: /^Draft\b/ });
    const views = screen.getByLabelText(/^Views\b/) as HTMLInputElement;
    const category = screen.getByLabelText(/^Category\b/);
    const publishedAt = screen.getByLabelText(
      /^Published At\b/
    ) as HTMLInputElement;

    expect(title.value).toBe('');
    expect(draft).toHaveAttribute('aria-checked', 'false');
    expect(views.value).toBe('');
    expect(category).not.toHaveTextContent('news');
    expect(publishedAt.value).toBe('');
    expect(screen.queryByDisplayValue('/uploads/removed.png')).toBeNull();
    expect(screen.queryByText('content/authors/alice.mdx')).toBeNull();
    expect(screen.queryByText('Removed body')).toBeNull();
    expect(screen.queryByDisplayValue('stale-tag')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({ items: [{}] });
    expect(JSON.stringify(savedDocs[0])).not.toContain(ABSENT_OBJECT_KEY);
  });

  it('clears subfields in a templates blocks array across same and different templates', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.array({
          name: 'blocks',
          label: 'Blocks',
          templates: [
            {
              name: 'card',
              label: 'Card',
              fields: [
                t.object({
                  name: 'meta',
                  label: 'Meta',
                  fields: [
                    t.string({ name: 'heading', label: 'Heading' }),
                    t.boolean({ name: 'pinned', label: 'Pinned' }),
                    t.number({ name: 'rank', label: 'Rank' }),
                  ],
                }),
              ],
            },
            {
              name: 'hero',
              label: 'Hero',
              fields: [
                t.object({
                  name: 'meta',
                  label: 'Meta',
                  fields: [
                    t.string({ name: 'heading', label: 'Heading' }),
                    t.number({ name: 'rank', label: 'Rank' }),
                  ],
                }),
              ],
            },
          ],
        }),
      ],
    };

    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      {
        blocks: [
          {
            _template: 'card',
            meta: { heading: 'Stale Card', pinned: true, rank: 7 },
          },
          { _template: 'hero' },
          { _template: 'card' },
        ],
      },
      {
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
        useDocumentForm: true,
      }
    );

    await chooseAction(1, 'Remove');
    await userEvent.click(await screen.findByRole('button', { name: /Hero/ }));

    const heading = (await screen.findByLabelText(
      /^Heading\b/
    )) as HTMLInputElement;
    const rank = screen.getByLabelText(/^Rank\b/) as HTMLInputElement;
    expect(heading.value).toBe('');
    expect(rank.value).toBe('');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({
      blocks: [{ _template: 'hero' }, { _template: 'card' }],
    });
  });
});

describe('AC2: nested absent objects in a list item', () => {
  const collection: CollectionSchema = {
    name: 'page',
    label: 'Pages',
    format: 'mdx',
    fields: [
      t.array({
        name: 'items',
        label: 'Items',
        fields: [
          t.object({
            name: 'meta',
            label: 'Meta',
            fields: [
              t.object({
                name: 'social',
                label: 'Social',
                fields: [t.string({ name: 'handle', label: 'Handle' })],
              }),
              t.object({
                name: 'other',
                label: 'Other',
                fields: [t.string({ name: 'note', label: 'Note' })],
              }),
            ],
          }),
        ],
      }),
    ],
  };

  it('shows empty nested handle after removing populated item 0 and omits absent parents on save', async () => {
    const savedDocs: TinaDocument[] = [];
    const { unmount } = renderForm(
      collection,
      {
        items: [{ meta: { social: { handle: '@alice' } } }, {}],
      },
      {
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
        useDocumentForm: true,
      }
    );

    await chooseAction(1, 'Remove');
    await userEvent.click(
      await screen.findByRole('button', { name: /^Item 1\b/ })
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open Social' })
    );
    expect(
      ((await screen.findByLabelText(/^Handle\b/)) as HTMLInputElement).value
    ).toBe('');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({ items: [{}] });
    expect(JSON.stringify(savedDocs[0])).not.toContain(ABSENT_OBJECT_KEY);
    unmount();

    // Case B: meta is present ({}), social is absent
    const savedPresentParent: TinaDocument[] = [];
    renderForm(
      collection,
      {
        items: [{ meta: { social: { handle: '@alice' } } }, { meta: {} }],
      },
      {
        path: 'content/pages/absent-nested-present-parent.mdx',
        onSave: async (doc) => {
          savedPresentParent.push(doc);
        },
        useDocumentForm: true,
      }
    );

    await chooseAction(1, 'Remove');
    await userEvent.click(
      await screen.findByRole('button', { name: /^Item 1\b/ })
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open Social' })
    );
    expect(
      ((await screen.findByLabelText(/^Handle\b/)) as HTMLInputElement).value
    ).toBe('');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedPresentParent).toHaveLength(1));
    expect(savedPresentParent[0]).toEqual({ items: [{ meta: {} }] });
    expect(JSON.stringify(savedPresentParent[0])).not.toContain(
      ABSENT_OBJECT_KEY
    );
  });

  it('editing a deeply nested subfield marks both inner and outer objects present while omitting untouched siblings', async () => {
    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      {
        items: [{ meta: { social: { handle: '@alice' } } }, {}],
      },
      {
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
        useDocumentForm: true,
      }
    );

    await chooseAction(1, 'Remove');
    await userEvent.click(
      await screen.findByRole('button', { name: /^Item 1\b/ })
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open Social' })
    );

    const handle = (await screen.findByLabelText(
      /^Handle\b/
    )) as HTMLInputElement;
    expect(handle.value).toBe('');
    await userEvent.type(handle, '@bob');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({
      items: [{ meta: { social: { handle: '@bob' } } }],
    });
    expect(JSON.stringify(savedDocs[0])).not.toContain(ABSENT_OBJECT_KEY);
  });
});

describe('AC3: reorder, add/insert, duplicate, and clear wrong-shape in a list', () => {
  const collection: CollectionSchema = {
    name: 'page',
    label: 'Pages',
    format: 'mdx',
    fields: [
      t.array({
        name: 'items',
        label: 'Items',
        fields: [
          t.object({
            name: 'seo',
            label: 'SEO',
            fields: [
              t.string({ name: 'title', label: 'Title' }),
              t.number({ name: 'views', label: 'Views' }),
            ],
          }),
        ],
      }),
    ],
  };

  it('(a) moving item 1 (absent) to index 0 shows empty subfields and omits object on save', async () => {
    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      { items: [{ seo: { title: 'Populated', views: 5 } }, {}] },
      {
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
      }
    );

    await chooseAction(2, 'Move up');
    await openItems();

    const titles = (await screen.findAllByLabelText(
      /^Title\b/
    )) as HTMLInputElement[];
    const views = screen.getAllByLabelText(/^Views\b/) as HTMLInputElement[];
    expect(titles.map((el) => el.value)).toEqual(['', 'Populated']);
    expect(views.map((el) => el.value)).toEqual(['', '5']);

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({
      items: [{}, { seo: { title: 'Populated', views: 5 } }],
    });
  });

  it('(b) removing item 0 and adding a new item without defaultItem shows empty subfields and omits on save', async () => {
    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      { items: [{ seo: { title: 'Populated', views: 5 } }] },
      {
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
      }
    );

    await chooseAction(1, 'Remove');
    await userEvent.click(screen.getByRole('button', { name: 'Add item' }));
    await openItems();

    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    const views = screen.getByLabelText(/^Views\b/) as HTMLInputElement;
    expect(title.value).toBe('');
    expect(views.value).toBe('');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({ items: [{}] });
  });

  it('(c) duplicating an item with an absent object shows empty subfields and omits on save', async () => {
    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      { items: [{ seo: { title: 'Populated', views: 5 } }, {}] },
      {
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
      }
    );

    await chooseAction(2, 'Duplicate');
    await chooseAction(1, 'Remove');
    await openItems();

    const titles = (await screen.findAllByLabelText(
      /^Title\b/
    )) as HTMLInputElement[];
    expect(titles.map((el) => el.value)).toEqual(['', '']);

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({ items: [{}, {}] });
  });

  it('(d) clearing a wrong-shape object in a shifted slot shows empty subfields and omits on save', async () => {
    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      {
        items: [
          { seo: { title: 'Populated', views: 5 } },
          { seo: 'bad-shape' },
        ],
      },
      {
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
      }
    );

    await chooseAction(1, 'Remove');
    await openItems();
    expect(
      await screen.findByText(/not a group of fields/)
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    const views = screen.getByLabelText(/^Views\b/) as HTMLInputElement;
    expect(title.value).toBe('');
    expect(views.value).toBe('');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({ items: [{}] });
  });
});

describe('AC4: display modes (fieldset, collapsible, drillIn) inside a list item', () => {
  it('shows empty subfields in fieldset and "Not set" in collapsible and drillIn after removing item 0', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.array({
          name: 'items',
          label: 'Items',
          fields: [
            t.object({
              name: 'flat',
              label: 'Flat',
              display: 'fieldset',
              fields: [t.string({ name: 'flatTitle', label: 'Flat Title' })],
            }),
            t.object({
              name: 'fold',
              label: 'Fold',
              display: 'collapsible',
              fields: [t.string({ name: 'foldTitle', label: 'Fold Title' })],
            }),
            t.object({
              name: 'deep',
              label: 'Deep',
              display: 'drillIn',
              fields: [t.string({ name: 'deepTitle', label: 'Deep Title' })],
            }),
          ],
        }),
      ],
    };

    renderForm(
      collection,
      {
        items: [
          {
            flat: { flatTitle: 'Alpha Flat' },
            fold: { foldTitle: 'Alpha Fold' },
            deep: { deepTitle: 'Alpha Deep' },
          },
          {},
        ],
      },
      { useDocumentForm: true }
    );

    await chooseAction(1, 'Remove');
    // Open the remaining item card (Item 1)
    await userEvent.click(
      await screen.findByRole('button', { name: /^Item 1\b/ })
    );

    // Fieldset is rendered inline and empty
    const flatTitle = (await screen.findByLabelText(
      /^Flat Title\b/
    )) as HTMLInputElement;
    expect(flatTitle.value).toBe('');

    // Collapsible is closed and shows "Not set", never "Alpha Fold"
    const foldButton = screen.getByRole('button', { name: /Fold/ });
    expect(foldButton).toHaveTextContent('Not set');
    expect(foldButton).not.toHaveTextContent('Alpha Fold');

    await userEvent.click(foldButton);
    const foldTitle = (await screen.findByLabelText(
      /^Fold Title\b/
    )) as HTMLInputElement;
    expect(foldTitle.value).toBe('');

    // Drill-in card shows "Not set", never "Alpha Deep"
    const deepButton = screen.getByRole('button', { name: /Deep/ });
    expect(deepButton).toHaveTextContent('Not set');
    expect(deepButton).not.toHaveTextContent('Alpha Deep');

    await userEvent.click(deepButton);
    const deepTitle = (await screen.findByLabelText(
      /^Deep Title\b/
    )) as HTMLInputElement;
    expect(deepTitle.value).toBe('');
  });
});

describe('AC5 & AC6: absent objects omit on save while explicitly stored objects survive', () => {
  it('omits top-level, list-item, and nested absent objects while keeping explicit {}, default-only, and null objects', async () => {
    const registry = await resolveFieldPlugins(corePlugins);
    const fields = [
      t.object({
        name: 'absentTop',
        fields: [t.string({ name: 'title' })],
      }),
      t.object({
        name: 'emptyNonDefault',
        fields: [t.number({ name: 'views' })],
      }),
      t.object({
        name: 'emptyNoFields',
        fields: [],
      }),
      t.object({
        name: 'defaultOnly',
        fields: [t.string({ name: 'title' }), t.boolean({ name: 'draft' })],
      }),
      t.object({
        name: 'nullParent',
        fields: [
          t.object({
            name: 'child',
            fields: [t.string({ name: 'note' })],
          }),
        ],
      }),
    ];

    const stored: TinaDocument = {
      emptyNonDefault: {},
      emptyNoFields: {},
      defaultOnly: { title: '', draft: false },
      nullParent: null,
    };

    const ingested = ingestDocument(stored, fields, { registry });
    const digested = digestDocument(ingested, fields, { registry });

    expect(digested).toEqual({
      emptyNonDefault: {},
      emptyNoFields: {},
      defaultOnly: { title: '', draft: false },
      nullParent: {},
    });
    expect('absentTop' in digested).toBe(false);
    expect(JSON.stringify(digested)).not.toContain(ABSENT_OBJECT_KEY);
  });
});

describe('AC7 & AC8: live edit, save adoption, and dirty tracking', () => {
  it('starts pristine with absent objects, dirties on edit, saves cleanly without sentinel, and returns to clean on undo', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.object({
          name: 'seo',
          label: 'SEO',
          fields: [
            t.string({ name: 'title', label: 'Title' }),
            t.number({ name: 'views', label: 'Views' }),
          ],
        }),
        t.object({
          name: 'present',
          label: 'Present',
          fields: [t.string({ name: 'label', label: 'Label' })],
        }),
      ],
    };

    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      { present: { label: 'Initial' } },
      {
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
      }
    );

    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    const label = screen.getByLabelText(/^Label\b/) as HTMLInputElement;
    expect(statusOf()).toBe('pristine');

    // Present object edit + undo returns to clean
    await userEvent.type(label, '!');
    expect(statusOf()).toBe('dirty');
    await userEvent.clear(label);
    await userEvent.type(label, 'Initial');
    expect(statusOf()).toBe('clean');

    // Absent object edit marks dirty, saves only non-null subfields without sentinel, and returns to pristine/saved
    await userEvent.type(title, 'Hello');
    expect(statusOf()).toBe('dirty');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({
      seo: { title: 'Hello' },
      present: { label: 'Initial' },
    });
    expect(JSON.stringify(savedDocs[0])).not.toContain(ABSENT_OBJECT_KEY);
    await waitFor(() =>
      expect(screen.getByTestId('form-status')).toHaveTextContent('clean')
    );
  });
});

describe('AC9 & AC10: required object validation and list item error isolation', () => {
  it('fails required on absent objects (top-level, nested, list) and passes once a subfield is set', async () => {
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
            t.string({
              name: 'title',
              label: 'SEO Title',
              validators: [required()],
            }),
          ],
        }),
        t.object({
          name: 'outer',
          label: 'Outer',
          fields: [
            t.object({
              name: 'inner',
              label: 'Inner',
              validators: [required()],
              fields: [t.string({ name: 'code', label: 'Code' })],
            }),
          ],
        }),
      ],
    };

    const registry = await resolveFieldPlugins(corePlugins);
    const validators = createValidatorRegistry(
      await resolveClientSegments(corePlugins)
    );
    const ingested = ingestDocument({}, collection.fields, { registry });
    expect(
      validateDocument(collection, registry, validators, ingested)
    ).toEqual({
      seo: ['SEO is required'],
      'seo.title': ['SEO Title is required'],
      'outer.inner': ['Inner is required'],
    });

    const onSave = vi.fn();
    renderForm(collection, {}, { onSave });

    await screen.findByLabelText(/^SEO Title\b/);
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));

    await waitFor(() => {
      const alerts = screen.getAllByRole('alert').map((el) => el.textContent);
      expect(alerts).toContain('SEO is required');
      expect(alerts).toContain('SEO Title is required');
      expect(alerts).toContain('Inner is required');
    });
    expect(onSave).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText(/^SEO Title\b/), 'Valid');
    await userEvent.type(screen.getByLabelText(/^Code\b/), 'OK');
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  });

  it('isolates required object errors to the absent list item before and after removing item 0', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.array({
          name: 'items',
          label: 'Items',
          fields: [
            t.object({
              name: 'seo',
              label: 'SEO',
              validators: [required()],
              fields: [
                t.string({
                  name: 'title',
                  label: 'Title',
                  validators: [required()],
                }),
              ],
            }),
          ],
        }),
      ],
    };

    const registry = await resolveFieldPlugins(corePlugins);
    const validators = createValidatorRegistry(
      await resolveClientSegments(corePlugins)
    );
    const ingested = ingestDocument(
      { items: [{ seo: { title: 'Valid' } }, {}] },
      collection.fields,
      { registry }
    );
    expect(
      validateDocument(collection, registry, validators, ingested)
    ).toEqual({
      'items.1.seo': ['SEO is required'],
      'items.1.seo.title': ['Title is required'],
    });

    const onSave = vi.fn();
    renderForm(
      collection,
      { items: [{ seo: { title: 'Valid' } }, {}] },
      { onSave }
    );

    await screen.findAllByRole('group');
    await openItems();
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));

    // Item 0 has no alerts; Item 1 has the required errors
    await waitFor(() => {
      const cards = document.querySelectorAll('[data-slot="list-card"]');
      expect(cards).toHaveLength(2);
      expect(within(cards[0] as HTMLElement).queryAllByRole('alert')).toEqual(
        []
      );
      expect(
        within(cards[1] as HTMLElement)
          .getAllByRole('alert')
          .map((el) => el.textContent)
      ).toEqual(['Title is required', 'SEO is required']);
    });

    await chooseAction(1, 'Remove');
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));

    await waitFor(() => {
      const cards = document.querySelectorAll('[data-slot="list-card"]');
      expect(cards).toHaveLength(1);
      expect(
        within(cards[0] as HTMLElement)
          .getAllByRole('alert')
          .map((el) => el.textContent)
      ).toEqual(['Title is required', 'SEO is required']);
    });
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('AC16: post-save drill-in stability and in-flight edit dirty tracking', () => {
  it('stays on the drill-in level on save and returns to clean if an in-flight edit is undone', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.object({
          name: 'stats',
          label: 'Stats',
          display: 'drillIn',
          fields: [
            t.number({ name: 'views', label: 'Views' }),
            t.select({
              name: 'tier',
              label: 'Tier',
              options: [
                { label: 'Free', value: 'free' },
                { label: 'Pro', value: 'pro' },
              ],
            }),
          ],
        }),
      ],
    };

    let finishSave!: () => void;
    const savedDocs: TinaDocument[] = [];
    const onSave: SaveHandler = (doc) => {
      savedDocs.push(doc);
      return new Promise<void>((resolve) => {
        finishSave = resolve;
      });
    };

    renderForm(collection, {}, { onSave, useDocumentForm: true });

    // Drill into the absent object
    await userEvent.click(await screen.findByRole('button', { name: /Stats/ }));
    const views = (await screen.findByLabelText(
      /^Views\b/
    )) as HTMLInputElement;
    await userEvent.type(views, '10');

    // Start save (in flight)
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({ stats: { views: 10 } });

    // Make a second edit while save is in flight
    await userEvent.type(views, '5');
    expect(views.value).toBe('105');

    // Finish the save
    finishSave();
    await waitFor(() =>
      expect(screen.getByTestId('form-status')).toHaveTextContent('dirty')
    );

    // Still drilled into Stats (not kicked back to root)
    expect(screen.getByLabelText(/^Views\b/)).toBeInTheDocument();

    // Undo the in-flight edit back to the saved value -> returns to clean
    await userEvent.clear(views);
    await userEvent.type(views, '10');
    await waitFor(() => expect(statusOf()).toBe('clean'));
  });

  it('stays on the drill-in level when saving an edited absent object with no in-flight edits', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.object({
          name: 'stats',
          label: 'Stats',
          display: 'drillIn',
          fields: [
            t.number({ name: 'views', label: 'Views' }),
            t.select({
              name: 'tier',
              label: 'Tier',
              options: [
                { label: 'Free', value: 'free' },
                { label: 'Pro', value: 'pro' },
              ],
            }),
          ],
        }),
      ],
    };

    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      {},
      {
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
        useDocumentForm: true,
      }
    );

    await userEvent.click(await screen.findByRole('button', { name: /Stats/ }));
    const views = (await screen.findByLabelText(
      /^Views\b/
    )) as HTMLInputElement;
    await userEvent.type(views, '7');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() =>
      expect(screen.getByTestId('form-status')).toHaveTextContent('clean')
    );
    expect(savedDocs).toEqual([{ stats: { views: 7 } }]);
    // Still on the drilled-in Stats level
    expect(screen.getByLabelText(/^Views\b/)).toBeInTheDocument();
  });

  it('keeps drill-in open and returns to clean after in-flight undo when untouched siblings have descriptor defaults (string, boolean, richText)', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.object({
          name: 'seo',
          label: 'SEO',
          display: 'drillIn',
          fields: [
            t.string({ name: 'title', label: 'Title' }),
            t.string({ name: 'description', label: 'Description' }),
            t.boolean({ name: 'noIndex', label: 'No Index' }),
            t.richText({ name: 'notes', label: 'Notes' }),
          ],
        }),
      ],
    };

    // (a) Normal first save: stays in drill-in and returns to clean
    const savedDocs: TinaDocument[] = [];
    const first = renderForm(
      collection,
      {},
      {
        path: 'content/pages/ac16-defaults-normal.mdx',
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
        useDocumentForm: true,
      }
    );

    await userEvent.click(await screen.findByRole('button', { name: /SEO/ }));
    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    await userEvent.type(title, 'Hello');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() =>
      expect(screen.getByTestId('form-status')).toHaveTextContent('clean')
    );
    expect(savedDocs).toEqual([{ seo: { title: 'Hello' } }]);
    // Still drilled into SEO (reseedFields was not called)
    expect(screen.getByLabelText(/^Title\b/)).toBeInTheDocument();
    first.unmount();

    // (b) Slow save with in-flight edit + undo: stays in drill-in and returns to clean
    let finishSave!: () => void;
    const inFlightDocs: TinaDocument[] = [];
    renderForm(
      collection,
      {},
      {
        path: 'content/pages/ac16-defaults-inflight.mdx',
        onSave: (doc) => {
          inFlightDocs.push(doc);
          return new Promise<void>((resolve) => {
            finishSave = resolve;
          });
        },
        useDocumentForm: true,
      }
    );

    await userEvent.click(await screen.findByRole('button', { name: /SEO/ }));
    const inFlightTitle = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    await userEvent.type(inFlightTitle, 'Hello');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(inFlightDocs).toHaveLength(1));

    await userEvent.type(inFlightTitle, '!');
    expect(inFlightTitle.value).toBe('Hello!');

    finishSave();
    await waitFor(() =>
      expect(screen.getByTestId('form-status')).toHaveTextContent('dirty')
    );
    expect(screen.getByLabelText(/^Title\b/)).toBeInTheDocument();

    await userEvent.type(inFlightTitle, '{Backspace}');
    expect(inFlightTitle.value).toBe('Hello');
    await waitFor(() =>
      expect(statusOf('content/pages/ac16-defaults-inflight.mdx')).toBe('clean')
    );
  });

  it('keeps drill-in open for nested objects and templates list items with default-bearing siblings', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.array({
          name: 'blocks',
          label: 'Blocks',
          templates: [
            {
              name: 'hero',
              label: 'Hero',
              fields: [
                t.object({
                  name: 'meta',
                  label: 'Meta',
                  display: 'drillIn',
                  fields: [
                    t.string({ name: 'heading', label: 'Heading' }),
                    t.object({
                      name: 'social',
                      label: 'Social',
                      display: 'drillIn',
                      fields: [
                        t.string({ name: 'handle', label: 'Handle' }),
                        t.string({ name: 'bio', label: 'Bio' }),
                        t.boolean({ name: 'verified', label: 'Verified' }),
                      ],
                    }),
                  ],
                }),
              ],
            },
          ],
        }),
      ],
    };

    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      { blocks: [{ _template: 'hero' }] },
      {
        path: 'content/pages/ac16-nested-templates.mdx',
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
        useDocumentForm: true,
      }
    );

    await userEvent.click(await screen.findByRole('button', { name: /Hero/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Meta/ }));
    await userEvent.click(
      await screen.findByRole('button', { name: /Social/ })
    );

    const handle = (await screen.findByLabelText(
      /^Handle\b/
    )) as HTMLInputElement;
    await userEvent.type(handle, '@tina');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() =>
      expect(screen.getByTestId('form-status')).toHaveTextContent('clean')
    );
    expect(savedDocs).toEqual([
      {
        blocks: [{ _template: 'hero', meta: { social: { handle: '@tina' } } }],
      },
    ]);
    // Still drilled into Social
    expect(screen.getByLabelText(/^Handle\b/)).toBeInTheDocument();
  });

  it('adopts genuine server modifications (trimmed field or non-default untouched sibling) on first save', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.object({
          name: 'seo',
          label: 'SEO',
          fields: [
            t.string({ name: 'title', label: 'Title' }),
            t.string({ name: 'description', label: 'Description' }),
            t.boolean({ name: 'noIndex', label: 'No Index' }),
          ],
        }),
      ],
    };

    renderForm(
      collection,
      {},
      {
        path: 'content/pages/ac16-server-mod.mdx',
        useSeededFields: true,
        onSave: async (doc) => ({
          document: {
            ...doc,
            seo: {
              ...(doc.seo as Record<string, unknown>),
              title: String(
                (doc.seo as Record<string, unknown>)?.title ?? ''
              ).trim(),
              description: 'Auto',
              noIndex: true,
            },
          },
        }),
      }
    );

    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    await userEvent.type(title, '  Hello  ');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() =>
      expect(
        useFormStore.getState().forms[
          toFormId('content/pages/ac16-server-mod.mdx')
        ]?.values[toFieldAddress('seo')]
      ).toEqual({
        title: 'Hello',
        description: 'Auto',
        noIndex: true,
      })
    );
    await waitFor(() => {
      expect(
        (screen.getByLabelText(/^Title\b/) as HTMLInputElement).value
      ).toBe('Hello');
      expect(
        (screen.getByLabelText(/^Description\b/) as HTMLInputElement).value
      ).toBe('Auto');
      expect(
        screen.getByRole('checkbox', { name: /^No Index\b/ })
      ).toHaveAttribute('aria-checked', 'true');
    });
    expect(statusOf('content/pages/ac16-server-mod.mdx')).toBe('clean');
  });

  it('reconciles the saved object in useFormStore when the form unmounts while save is in flight', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.object({
          name: 'seo',
          label: 'SEO',
          fields: [
            t.string({ name: 'title', label: 'Title' }),
            t.string({ name: 'description', label: 'Description' }),
            t.boolean({ name: 'noIndex', label: 'No Index' }),
          ],
        }),
      ],
    };

    let finishSave!: () => void;
    const path = 'content/pages/ac16-unmount-inflight.mdx';
    const first = renderForm(
      collection,
      {},
      {
        path,
        onSave: () =>
          new Promise<void>((resolve) => {
            finishSave = resolve;
          }),
      }
    );

    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    await userEvent.type(title, 'Hello');
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(finishSave).toBeDefined());

    // Unmount while save is in flight
    first.unmount();
    finishSave();

    await waitFor(() => {
      const form = useFormStore.getState().forms[toFormId(path)];
      // The file stated only `title`, so the unstated subfields hold `null`
      // (AC3: the save adds no keys the file never stated).
      expect(form?.values[toFieldAddress('seo')]).toEqual({
        title: 'Hello',
        description: null,
        noIndex: null,
      });
      expect(statusOf(path)).toBe('clean');
    });
  });

  it('handles custom plugins with defaultValue and detects server-created objects from untouched-absent', async () => {
    const customPlugin = definePlugin({
      name: 'test:field:customDefault',
      provides: ['field'],
      field: { type: 'customDefault', contractVersion: 1 },
      client: async () => ({
        default: {
          field: {
            Component: () => null,
            defaultValue: 'fallback',
          },
        },
      }),
    });
    const registry = await resolveFieldPlugins([...corePlugins, customPlugin]);
    const seoField = t.object({
      name: 'seo',
      label: 'SEO',
      fields: [
        t.string({ name: 'title', label: 'Title' }),
        { type: 'customDefault', name: 'badge', label: 'Badge' },
      ],
    });

    // Edited-absent object: untouched customDefault null -> 'fallback' normalizes away
    const submittedEdited = {
      [ABSENT_OBJECT_KEY]: true,
      title: 'Hi',
      badge: null,
    };
    const savedDefault = { title: 'Hi', badge: 'fallback' };
    expect(
      normalizeSubmittedForAdoption(
        submittedEdited,
        savedDefault,
        seoField,
        registry
      )
    ).toEqual(savedDefault);

    // Server setting a non-default customDefault value stays a genuine change
    const savedCustom = { title: 'Hi', badge: 'server-badge' };
    expect(
      normalizeSubmittedForAdoption(
        submittedEdited,
        savedCustom,
        seoField,
        registry
      )
    ).toEqual({ title: 'Hi', badge: null });

    // Untouched-absent object populated by server ({}) stays a genuine change
    const submittedUntouched = {
      [ABSENT_OBJECT_KEY]: true,
      title: null,
      badge: null,
    };
    expect(
      normalizeSubmittedForAdoption(
        submittedUntouched,
        { title: '', badge: 'fallback' },
        seoField,
        registry
      )
    ).toBe(submittedUntouched);
  });
});

describe('AC17: array subfield inside an initially absent object', () => {
  it('shows an empty nested list after removing a populated sibling and marks parent present on Add', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.array({
          name: 'items',
          label: 'Items',
          fields: [
            t.object({
              name: 'layout',
              label: 'Layout',
              fields: [
                t.array({
                  name: 'rows',
                  label: 'Rows',
                  addLabel: 'Add row',
                  fields: [t.string({ name: 'label', label: 'Row Label' })],
                }),
              ],
            }),
          ],
        }),
      ],
    };

    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      {
        items: [{ layout: { rows: [{ label: 'Stale Row' }] } }, {}],
      },
      {
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
        useDocumentForm: true,
      }
    );

    await chooseAction(1, 'Remove');
    await userEvent.click(
      await screen.findByRole('button', { name: /^Item 1\b/ })
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open Rows' })
    );

    expect(screen.queryByText('Stale Row')).toBeNull();
    expect(screen.queryByLabelText(/^Row Label\b/)).toBeNull();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Add row' })
    );
    const rowLabel = (await screen.findByLabelText(
      /^Row Label\b/
    )) as HTMLInputElement;
    await userEvent.type(rowLabel, 'Fresh Row');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({
      items: [{ layout: { rows: [{ label: 'Fresh Row' }] } }],
    });
    expect(JSON.stringify(savedDocs[0])).not.toContain(ABSENT_OBJECT_KEY);
  });
});

describe('AC18: edited-absent v3 draft restore and save', () => {
  it('restores a v3 draft of an edited initially-absent object and saves without sentinel', async () => {
    onTestFinished(syncDrafts());

    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.object({
          name: 'seo',
          label: 'SEO',
          fields: [
            t.string({ name: 'title', label: 'Title' }),
            t.number({ name: 'views', label: 'Views' }),
          ],
        }),
      ],
    };

    const draftPath = 'content/pages/draft-restore.mdx';
    const first = renderForm(collection, {}, { path: draftPath });
    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    await userEvent.type(title, 'Draft Title');

    const stored = readDraft(toFormId(draftPath));
    expect(stored).toBeDefined();
    expect(isAbsentObject(stored?.baseline.seo)).toBe(true);
    expect(isAbsentObject(stored?.values.seo)).toBe(false);

    first.unmount();
    simulateReload();

    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      {},
      {
        path: draftPath,
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
      }
    );

    await userEvent.click(
      await screen.findByRole('button', { name: 'probe-resume' })
    );
    const restoredTitle = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    expect(restoredTitle.value).toBe('Draft Title');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({ seo: { title: 'Draft Title' } });
    expect(JSON.stringify(savedDocs[0])).not.toContain(ABSENT_OBJECT_KEY);
    await waitFor(() =>
      expect(screen.getByTestId('form-status')).toHaveTextContent('clean')
    );
  });
});

describe('Post-save clearing of nullable subfields', () => {
  it('reverts to absent when cleared before first save, and keeps {} (and passes required) when cleared after first save', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.object({
          name: 'seo',
          label: 'SEO',
          validators: [required()],
          fields: [t.number({ name: 'views', label: 'Views' })],
        }),
      ],
    };

    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      {},
      {
        path: 'content/pages/post-save-clear.mdx',
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
      }
    );

    const views = (await screen.findByLabelText(
      /^Views\b/
    )) as HTMLInputElement;

    // Pre-save edit then clear reverts to untouched absent (clean)
    await userEvent.type(views, '42');
    expect(statusOf('content/pages/post-save-clear.mdx')).toBe('dirty');
    await userEvent.clear(views);
    expect(statusOf('content/pages/post-save-clear.mdx')).toBe('clean');

    // Edit and save: first save persists { seo: { views: 42 } } and strips sentinel
    await userEvent.type(views, '42');
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({ seo: { views: 42 } });

    // Clear after first save: object stays present as {} and still passes required()
    await userEvent.clear(views);
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(2));
    expect(savedDocs[1]).toEqual({ seo: {} });
    expect(JSON.stringify(savedDocs[1])).not.toContain(ABSENT_OBJECT_KEY);
  });

  it('reconciles store values across unmount/remount, sibling server changes, and in-flight edits/clears', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.string({ name: 'title', label: 'Title' }),
        t.object({
          name: 'seo',
          label: 'SEO',
          fields: [t.number({ name: 'views', label: 'Views' })],
        }),
        t.object({
          name: 'extra',
          label: 'Extra',
          fields: [t.number({ name: 'rank', label: 'Rank' })],
        }),
      ],
    };

    let finishSave!: () => void;
    const savedDocs: TinaDocument[] = [];
    const path = 'content/pages/reconcile-sentinels.mdx';
    const onSave: SaveHandler = (doc) => {
      savedDocs.push(doc);
      // Simulate server normalizing sibling `title` (triggers changed.length > 0)
      return new Promise((resolve) => {
        finishSave = () =>
          resolve({
            document: {
              ...doc,
              title: `${String(doc.title ?? '')} (normalized)`,
            },
          });
      });
    };

    const first = renderForm(collection, { title: 'Hello' }, { path, onSave });
    const views = (await screen.findByLabelText(
      /^Views\b/
    )) as HTMLInputElement;
    const rank = screen.getByLabelText(/^Rank\b/) as HTMLInputElement;

    // Edit `seo.views` (saved in this request), leave `extra` absent
    await userEvent.type(views, '42');
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));

    // While save is in flight:
    // 1. Clear `seo.views` back to null (already being persisted)
    // 2. Edit `extra.rank` to 7 (unsaved absent object)
    await userEvent.clear(views);
    await userEvent.type(rank, '7');
    finishSave();

    await waitFor(() => {
      const storedValues =
        useFormStore.getState().forms[toFormId(path)]?.values;
      // Persisted `seo` lost its sentinel in store even though cleared in-flight
      expect(storedValues?.[toFieldAddress('seo')]).toEqual({ views: null });
      // Unsaved `extra` kept its sentinel in store
      expect(
        (storedValues?.[toFieldAddress('extra')] as Record<string, unknown>)?.[
          ABSENT_OBJECT_KEY
        ]
      ).toBe(true);
    });

    // Unmount and remount against the same store (no reload)
    first.unmount();
    const secondSaved: TinaDocument[] = [];
    renderForm(
      collection,
      { title: 'Hello (normalized)', seo: { views: 42 } },
      {
        path,
        onSave: async (doc) => {
          secondSaved.push(doc);
        },
      }
    );

    // Clear unsaved `extra.rank` -> reverts `extra` to untouched absent (omitted on save)
    // While `seo` stays present as `{}`!
    const remountedRank = (await screen.findByLabelText(
      /^Rank\b/
    )) as HTMLInputElement;
    await userEvent.clear(remountedRank);
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(secondSaved).toHaveLength(1));
    expect(secondSaved[0]).toEqual({
      title: 'Hello (normalized)',
      seo: {},
    });
    expect('extra' in secondSaved[0]).toBe(false);
  });

  it('AC19 & AC20: passes required() after remount, sibling server change, and in-flight clear, and respects array-length and _template boundaries', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.string({ name: 'title', label: 'Title' }),
        t.object({
          name: 'seo',
          label: 'SEO',
          validators: [required()],
          fields: [t.number({ name: 'views', label: 'Views' })],
        }),
      ],
    };

    // AC19 Path A: normal save -> unmount -> remount -> clear nullable subfield -> passes required()
    const pathA = 'content/pages/ac19-remount-required.mdx';
    const savedA: TinaDocument[] = [];
    const mountedA = renderForm(
      collection,
      { title: 'Initial' },
      {
        path: pathA,
        onSave: async (doc) => {
          savedA.push(doc);
        },
      }
    );
    await userEvent.type(await screen.findByLabelText(/^Views\b/), '42');
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedA).toHaveLength(1));
    mountedA.unmount();

    const remountedA = renderForm(
      collection,
      { title: 'Initial', seo: { views: 42 } },
      {
        path: pathA,
        onSave: async (doc) => {
          savedA.push(doc);
        },
      }
    );
    await userEvent.clear(await screen.findByLabelText(/^Views\b/));
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedA).toHaveLength(2));
    expect(savedA[1]).toEqual({ title: 'Initial', seo: {} });
    remountedA.unmount();

    // AC20(b): required object cleared while its own first save is in flight stays dirty and passes required()
    const pathB = 'content/pages/ac20-inflight-clear-required.mdx';
    let finishB!: () => void;
    const savedB: TinaDocument[] = [];
    renderForm(
      collection,
      { title: 'Initial' },
      {
        path: pathB,
        onSave: (doc) => {
          savedB.push(doc);
          if (savedB.length === 1) {
            return new Promise<void>((resolve) => {
              finishB = resolve;
            });
          }
          return Promise.resolve();
        },
      }
    );
    const viewsB = (await screen.findByLabelText(
      /^Views\b/
    )) as HTMLInputElement;
    await userEvent.type(viewsB, '42');
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedB).toHaveLength(1));

    await userEvent.clear(viewsB);
    finishB();
    await waitFor(() => expect(statusOf(pathB)).toBe('dirty'));
    expect(viewsB.value).toBe('');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedB).toHaveLength(2));
    expect(savedB[1]).toEqual({ title: 'Initial', seo: {} });

    // Invariant 4: array-length mismatch and _template mismatch leave current unchanged
    const registry = await resolveFieldPlugins(corePlugins);
    const blocksField = t.array({
      name: 'blocks',
      label: 'Blocks',
      templates: [
        {
          name: 'hero',
          fields: [
            t.object({
              name: 'seo',
              fields: [t.string({ name: 'title' })],
            }),
          ],
        },
        {
          name: 'cta',
          fields: [
            t.object({
              name: 'seo',
              fields: [t.string({ name: 'title' })],
            }),
          ],
        },
      ],
    });
    const currentSwapped = [
      { _template: 'cta', seo: { [ABSENT_OBJECT_KEY]: true, title: null } },
      { _template: 'hero', seo: { [ABSENT_OBJECT_KEY]: true, title: 'Hi' } },
    ];
    const savedOriginal = [
      { _template: 'hero', seo: { title: 'Hi' } },
      { _template: 'cta', seo: { [ABSENT_OBJECT_KEY]: true, title: null } },
    ];
    expect(
      reconcileSavedAbsentValues(
        currentSwapped,
        savedOriginal,
        savedOriginal,
        blocksField,
        registry
      )
    ).toBe(currentSwapped);
    expect(reconcileSavedAbsentSentinels(currentSwapped, savedOriginal)).toBe(
      currentSwapped
    );

    const currentShorter = [currentSwapped[0]];
    expect(
      reconcileSavedAbsentValues(
        currentShorter,
        savedOriginal,
        savedOriginal,
        blocksField,
        registry
      )
    ).toBe(currentShorter);
  });
});

describe('AC6/AC7: server-written untouched siblings adopted while an in-flight edit lands in the same object', () => {
  const seoCollection = (): CollectionSchema => ({
    name: 'page',
    label: 'Pages',
    format: 'mdx',
    fields: [
      t.object({
        name: 'seo',
        label: 'SEO',
        fields: [
          t.string({ name: 'title', label: 'Title' }),
          t.string({ name: 'description', label: 'Description' }),
          t.boolean({ name: 'noIndex', label: 'No Index' }),
        ],
      }),
    ],
  });

  const serverSeo = {
    seo: { title: 'Hello', description: 'Auto', noIndex: true },
  };

  it('adopts a non-default server value on an untouched sibling and keeps the in-flight edit (AC6)', async () => {
    const path = 'content/pages/ac6-inflight.mdx';
    let finishSave!: (result: SavedDocument) => void;
    renderForm(
      seoCollection(),
      {},
      {
        path,
        useSeededFields: true,
        onSave: () =>
          new Promise<SavedDocument>((resolve) => {
            finishSave = resolve;
          }),
      }
    );

    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    await userEvent.type(title, 'Hello');
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(finishSave).toBeDefined());

    const description = screen.getByLabelText(
      /^Description\b/
    ) as HTMLInputElement;
    await userEvent.type(description, 'Inflight');

    finishSave({ document: serverSeo });

    await waitFor(() =>
      expect(
        useFormStore.getState().forms[toFormId(path)]?.values[
          toFieldAddress('seo')
        ]
      ).toEqual({ title: 'Hello', description: 'Inflight', noIndex: true })
    );
    expect(statusOf(path)).toBe('dirty');
    await waitFor(() => {
      expect(
        (screen.getByLabelText(/^Description\b/) as HTMLInputElement).value
      ).toBe('Inflight');
      expect(
        screen.getByRole('checkbox', { name: /^No Index\b/ })
      ).toHaveAttribute('aria-checked', 'true');
    });
  });

  it('writes the adopted server value to the file on the next save (AC7)', async () => {
    const path = 'content/pages/ac7-next-save.mdx';
    const savedDocs: TinaDocument[] = [];
    let finishFirst!: (result: SavedDocument) => void;
    let first = true;
    renderForm(
      seoCollection(),
      {},
      {
        path,
        useSeededFields: true,
        onSave: (doc) => {
          savedDocs.push(structuredClone(doc));
          if (first) {
            first = false;
            return new Promise<SavedDocument>((resolve) => {
              finishFirst = resolve;
            });
          }
          return { document: doc };
        },
      }
    );

    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    await userEvent.type(title, 'Hello');
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(finishFirst).toBeDefined());

    const description = screen.getByLabelText(
      /^Description\b/
    ) as HTMLInputElement;
    await userEvent.type(description, 'Inflight');

    finishFirst({ document: serverSeo });
    await waitFor(() => expect(statusOf(path)).toBe('dirty'));

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(2));
    expect(savedDocs[0]).toEqual({ seo: { title: 'Hello' } });
    expect(savedDocs[1]).toEqual({
      seo: { title: 'Hello', description: 'Inflight', noIndex: true },
    });
    await waitFor(() => expect(statusOf(path)).toBe('clean'));
    expect(
      useFormStore.getState().forms[toFormId(path)]?.values[
        toFieldAddress('seo')
      ]
    ).toEqual({ title: 'Hello', description: 'Inflight', noIndex: true });
  });

  it('reconciles a non-default server value on an untouched sibling without touching the in-flight edit', async () => {
    const registry = await resolveFieldPlugins(corePlugins);
    const seoField = t.object({
      name: 'seo',
      fields: [
        t.string({ name: 'title' }),
        t.string({ name: 'description' }),
        t.boolean({ name: 'noIndex' }),
      ],
    });
    const current = {
      [ABSENT_OBJECT_KEY]: true,
      title: 'Hello',
      description: 'Inflight',
      noIndex: null,
    };
    const saved = { title: 'Hello', description: 'Auto', noIndex: true };
    const submitted = {
      [ABSENT_OBJECT_KEY]: true,
      title: 'Hello',
      description: null,
      noIndex: null,
    };
    expect(
      reconcileSavedAbsentValues(current, saved, submitted, seoField, registry)
    ).toEqual({ title: 'Hello', description: 'Inflight', noIndex: true });
    // An in-flight clear (submitted held a value) stays untouched
    expect(
      reconcileSavedAbsentValues(
        {
          [ABSENT_OBJECT_KEY]: true,
          title: 'Hello',
          description: null,
          noIndex: null,
        },
        saved,
        {
          [ABSENT_OBJECT_KEY]: true,
          title: 'Hello',
          description: 'Draft',
          noIndex: null,
        },
        seoField,
        registry
      )
    ).toEqual({ title: 'Hello', description: null, noIndex: true });
  });
});

describe('AC6 (rich text): an adopted server value reaches the Plate editor on the reconcile path', () => {
  it('remounts the editor with the server-written rich text while an in-flight edit lands in a sibling', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.object({
          name: 'seo',
          label: 'SEO',
          fields: [
            t.string({ name: 'title', label: 'Title' }),
            t.string({ name: 'description', label: 'Description' }),
            t.richText({ name: 'body', label: 'Body' }),
          ],
        }),
      ],
    };
    const path = 'content/pages/ac6-rich-text.mdx';
    let finishSave!: (result: SavedDocument) => void;
    renderForm(
      collection,
      {},
      {
        path,
        useSeededFields: true,
        onSave: () =>
          new Promise<SavedDocument>((resolve) => {
            finishSave = resolve;
          }),
      }
    );

    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    await userEvent.type(title, 'Hello');
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(finishSave).toBeDefined());

    const description = screen.getByLabelText(
      /^Description\b/
    ) as HTMLInputElement;
    await userEvent.type(description, 'Inflight');

    finishSave({
      document: {
        seo: { title: 'Hello', description: 'Auto', body: 'Server words' },
      },
    });

    await waitFor(() => {
      expect(screen.getByText('Server words')).toBeVisible();
    });
    expect(
      (screen.getByLabelText(/^Description\b/) as HTMLInputElement).value
    ).toBe('Inflight');
  });
});

describe('Round 3: render, stated objects, required recovery, and reorder safety', () => {
  it('renders an adopted non-default server value in the list without collapsing the cards (AC6)', async () => {
    const written: { current: SavedDocument | undefined } = {
      current: undefined,
    };
    const path = 'content/pages/r3-ac6-render.mdx';
    let finishSave!: () => void;
    const savedDocs: TinaDocument[] = [];
    renderForm(itemsCollection(), twoItems, {
      path,
      useDocumentForm: true,
      onSave: async (doc) => {
        savedDocs.push(doc);
        await new Promise<void>((resolve) => {
          finishSave = resolve;
        });
        return written.current;
      },
    });
    await openItems();

    await userEvent.type(seoTitleAt(1), 'My edit');
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(finishSave).toBeDefined());

    const description = screen.getAllByLabelText(
      /^SEO description\b/
    )[1] as HTMLInputElement;
    await userEvent.type(description, 'In flight');

    // The save response carries the document as written, with the server's
    // `featured: true` added to the edited object.
    const response = structuredClone(savedDocs[0]);
    const responseItems = response.items ?? [];
    if (Array.isArray(responseItems) && responseItems[1]) {
      const seo = responseItems[1].seo ?? (responseItems[1].seo = {});
      seo.featured = true;
    }
    written.current = { document: response };
    finishSave();

    // The cards stay open and the adopted value renders where the editor is
    // looking; a whole-list write would re-key the items and close them.
    await waitFor(() => {
      const featured = screen.getAllByRole('checkbox', {
        name: /^Featured\b/,
      })[1];
      expect(featured).toHaveAttribute('aria-checked', 'true');
    });
    expect(
      (screen.getAllByLabelText(/^SEO description\b/)[1] as HTMLInputElement)
        .value
    ).toBe('In flight');
    expect(seoTitleAt(1).value).toBe('My edit');
    expect(statusOf(path)).toBe('dirty');
  });

  it('keeps a stated {} and a stated default-only object unchanged on a mounted save (AC3)', async () => {
    const path = 'content/pages/r3-ac3-stated.mdx';
    const savedDocs: TinaDocument[] = [];
    renderForm(
      itemsCollection(),
      {
        title: 'Explicit objects',
        items: [
          { heading: 'Explicit empty', seo: {} },
          { heading: 'Default only', seo: { title: '', featured: false } },
          { heading: 'Absent' },
        ],
      },
      {
        path,
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
      }
    );

    const title = (await screen.findByLabelText(
      /^Title\b/
    )) as HTMLInputElement;
    await userEvent.type(title, '!');
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({
      title: 'Explicit objects!',
      items: [
        { heading: 'Explicit empty', seo: {} },
        { heading: 'Default only', seo: { title: '', featured: false } },
        { heading: 'Absent' },
      ],
    });
    expect(statusOf(path)).toBe('clean');
  });

  it('digests a stated {} over default-bearing subfields back to {} (AC3, pure ingest/digest)', async () => {
    const registry = await resolveFieldPlugins(corePlugins);
    const fields = [
      t.object({
        name: 'seo',
        label: 'SEO',
        fields: [
          t.string({ name: 'title', label: 'Title' }),
          t.boolean({ name: 'featured', label: 'Featured' }),
        ],
      }),
    ];
    const ingested = ingestDocument({ seo: {} }, fields, { registry });
    expect(ingested.seo).toEqual({ title: null, featured: null });
    expect(digestDocument(ingested, fields, { registry })).toEqual({
      seo: {},
    });
  });

  it('unblocks the Save button once a refused required object is filled (AC4 recovery)', async () => {
    const collection: CollectionSchema = {
      name: 'page',
      label: 'Pages',
      format: 'mdx',
      fields: [
        t.string({ name: 'title', label: 'Title' }),
        t.array({
          name: 'items',
          label: 'Items',
          fields: [
            t.string({ name: 'heading', label: 'Heading' }),
            t.object({
              name: 'seo',
              label: 'SEO',
              validators: [required()],
              fields: [
                t.string({
                  name: 'title',
                  label: 'SEO title',
                  validators: [required()],
                }),
              ],
            }),
          ],
        }),
      ],
    };
    const savedDocs: TinaDocument[] = [];
    renderForm(
      collection,
      {
        title: 'Required objects',
        items: [
          { heading: 'Filled', seo: { title: 'Present' } },
          { heading: 'Missing' },
        ],
      },
      {
        path: 'content/pages/r3-ac4-recovery.mdx',
        useDocumentForm: true,
        onSave: async (doc) => {
          savedDocs.push(doc);
        },
      }
    );
    await openItems();
    await chooseAction(1, 'Remove');

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Resolve 1 error' });

    // Typing the missing subfield clears the object-level error with it:
    // react-hook-form revalidates the edited field only, so the field's
    // ancestors join the refresh.
    await userEvent.type(seoTitleAt(0), 'Now present');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).toBeVisible()
    );

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(1));
    expect(savedDocs[0]).toEqual({
      title: 'Required objects',
      items: [{ heading: 'Missing', seo: { title: 'Now present' } }],
    });
  });

  it('returns to clean after a save whose response arrives for a moved-on list (race pin)', async () => {
    const path = 'content/pages/r3-race-moved-on.mdx';
    const savedDocs: TinaDocument[] = [];
    let finishSave!: () => void;
    renderForm(itemsCollection(), twoItems, {
      path,
      useDocumentForm: true,
      onSave: (doc) => {
        savedDocs.push(doc);
        return new Promise<void>((resolve) => {
          finishSave = resolve;
        });
      },
    });
    await openItems();
    await userEvent.type(seoTitleAt(1), 'Shift');

    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(finishSave).toBeDefined());
    await chooseAction(1, 'Remove');
    finishSave();

    await waitFor(() => expect(statusOf(path)).toBe('dirty'));
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(2));
    finishSave();
    await waitFor(() => expect(statusOf(path)).toBe('clean'));
    expect(savedDocs[1]).toEqual({
      title: 'Two items',
      items: [{ heading: 'Second', seo: { title: 'Shift' } }],
    });
  });

  it('does not strip sentinels or adopt server values when the list was reordered mid-save', async () => {
    const registry = await resolveFieldPlugins(corePlugins);
    // The save persisted A's edited object.
    const saved = {
      items: [
        {
          heading: 'A',
          seo: { title: 'A edit', description: null, featured: null },
        },
        untouchedSkeleton,
      ],
    };
    // The editor reordered to [B, A] while the save was in flight.
    const current = { items: [untouchedSkeleton, editedSkeleton] };
    const submitted = { items: [editedSkeleton, untouchedSkeleton] };
    expect(
      reconcileSavedDocumentValues(
        current,
        saved,
        submitted,
        itemsCollection().fields,
        registry
      )
    ).toEqual(current);
  });

  it('still strips and adopts when the list kept its order', async () => {
    const registry = await resolveFieldPlugins(corePlugins);
    const current = { items: [editedSkeleton, untouchedSkeleton] };
    const saved: TinaDocument = {
      items: [
        {
          heading: 'A',
          seo: { title: 'A edit', description: null, featured: null },
        },
        {
          heading: 'B',
          seo: { title: null, description: null, featured: true },
        },
      ],
    };
    expect(
      reconcileSavedDocumentValues(
        current,
        saved,
        current,
        itemsCollection().fields,
        registry
      )
    ).toEqual({
      items: [
        {
          heading: 'A',
          seo: { title: 'A edit', description: null, featured: null },
        },
        {
          heading: 'B',
          seo: { title: null, description: null, featured: true },
        },
      ],
    });
  });

  it('writes a reconcile result at the changed paths only, never at a list address', () => {
    const current = [untouchedSkeleton];
    const reconciled = [
      {
        heading: 'B',
        seo: { title: null, description: 'Kept', featured: true },
      },
    ];
    expect(writesForReconciled('items', current, reconciled)).toEqual([
      {
        address: 'items.0.seo.__tina_absent__',
        value: undefined,
      },
      { address: 'items.0.seo.description', value: 'Kept' },
      { address: 'items.0.seo.featured', value: true },
    ]);
  });

  it('retiring the sentinel alone writes no record path, so a nested list keeps its cards', () => {
    const current = {
      [ABSENT_OBJECT_KEY]: true,
      title: 'x',
      tags: [{ label: 'a' }, { label: 'b' }],
    };
    const reconciled = { title: 'x', tags: [{ label: 'a' }, { label: 'b' }] };
    expect(writesForReconciled('seo', current, reconciled)).toEqual([
      { address: 'seo.__tina_absent__', value: undefined },
    ]);
  });

  it('does not reconcile when the list was reordered while an item was edited mid-save', async () => {
    const registry = await resolveFieldPlugins(corePlugins);
    // The editor typed into A's object, saved, then moved B above it and
    // typed into the description while the save was held. The content pairing
    // detects the move even with the in-flight edit.
    const edited = {
      heading: 'A',
      seo: {
        [ABSENT_OBJECT_KEY]: true,
        title: 'A edit',
        description: 'in flight',
        featured: null,
      },
    };
    const submittedEdit = {
      heading: 'A',
      seo: {
        [ABSENT_OBJECT_KEY]: true,
        title: 'A edit',
        description: null,
        featured: null,
      },
    };
    const saved = {
      items: [
        {
          heading: 'A',
          seo: { title: 'A edit', description: null, featured: null },
        },
        untouchedSkeleton,
      ],
    };
    const current = { items: [untouchedSkeleton, edited] };
    const submitted = { items: [submittedEdit, untouchedSkeleton] };
    expect(
      reconcileSavedDocumentValues(
        current,
        saved,
        submitted,
        itemsCollection().fields,
        registry
      )
    ).toEqual(current);
  });
});

describe('delete + add mid-save: a replaced item makes the list unstable, so nothing is stripped or adopted', () => {
  it("skips the reconcile when a removed item's slot is taken by a fresh one mid-save", async () => {
    const stated = {
      heading: 'B',
      seo: { title: 'B seo', description: null, featured: null },
    };
    const current = {
      items: [
        {
          heading: 'A',
          seo: { title: 'A seo', description: null, featured: null },
        },
        { heading: '', seo: absentSeo() },
      ],
    };
    const submitted = {
      items: [
        {
          heading: 'A',
          seo: { title: 'A seo', description: null, featured: null },
        },
        stated,
      ],
    };
    const saved = { items: [{ ...current.items[0] }, stated] };
    await expect(
      reconcileDocuments(current, saved, submitted)
    ).resolves.toEqual(current);
  });

  it("skips the reconcile when a single-item list's item is replaced by a fresh one mid-save", async () => {
    const current = { items: [{ heading: '', seo: absentSeo() }] };
    const submitted = {
      items: [
        {
          heading: 'A',
          seo: { title: 'A seo', description: null, featured: null },
        },
      ],
    };
    const saved = { items: [submitted.items[0]] };
    await expect(
      reconcileDocuments(current, saved, submitted)
    ).resolves.toEqual(current);
  });

  it('refuses to pair a fresh item with a removed twin that shares only a default value', async () => {
    // The removed item's heading equals the fresh item's default (''), so
    // shared content cannot tell the two apart. The fresh item's untouched
    // skeleton, sitting where the twin held content, can: that is a replace.
    const current = { items: [{ heading: '', seo: absentSeo() }] };
    const submitted = {
      items: [
        {
          heading: '',
          seo: { title: 'Removed seo', description: null, featured: null },
        },
      ],
    };
    const saved = { items: [submitted.items[0]] };
    await expect(
      reconcileDocuments(current, saved, submitted)
    ).resolves.toEqual(current);
    await expect(
      reconcileItems(current.items, saved.items, submitted.items)
    ).resolves.toEqual(current.items);
  });

  it('omits the object on the next save when an item is removed and a fresh one added mid-save', async () => {
    const path = 'content/pages/r4-delete-add.mdx';
    const savedDocs: TinaDocument[] = [];
    let finishSave!: () => void;
    renderForm(
      itemsCollection(),
      {
        title: 'Two items',
        items: [
          { heading: 'First' },
          { heading: 'Second', seo: { title: 'Second seo' } },
        ],
      },
      {
        path,
        useDocumentForm: true,
        onSave: (doc) => {
          savedDocs.push(doc);
          return new Promise<void>((resolve) => {
            finishSave = resolve;
          });
        },
      }
    );

    await openItems();
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(finishSave).toBeDefined());
    await chooseAction(2, 'Remove');
    await userEvent.click(screen.getByRole('button', { name: 'Add item' }));
    finishSave();

    await waitFor(() => expect(statusOf(path)).toBe('dirty'));
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(2));
    expect(savedDocs[1]).toEqual({
      title: 'Two items',
      items: [{ heading: 'First' }, { heading: '' }],
    });
  });

  it("omits the object when the removed item shared the fresh item's default heading", async () => {
    const path = 'content/pages/r5-delete-add-default.mdx';
    const savedDocs: TinaDocument[] = [];
    let finishSave!: () => void;
    renderForm(
      itemsCollection(),
      {
        title: 'One item',
        items: [{ heading: '', seo: { title: 'Removed seo' } }],
      },
      {
        path,
        useDocumentForm: true,
        onSave: (doc) => {
          savedDocs.push(doc);
          return new Promise<void>((resolve) => {
            finishSave = resolve;
          });
        },
      }
    );

    await openItems();
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(finishSave).toBeDefined());
    await chooseAction(1, 'Remove');
    await userEvent.click(screen.getByRole('button', { name: 'Add item' }));
    finishSave();

    await waitFor(() => expect(statusOf(path)).toBe('dirty'));
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(2));
    expect(savedDocs[1]).toEqual({
      title: 'One item',
      items: [{ heading: '' }],
    });
  });
});

describe('the per-list structural gate: a stable list reconciles per index, an unstable one waits for the next save', () => {
  it('skips the reconcile when a beforeSave count change and a mid-save edit coincide', async () => {
    const a = {
      heading: 'A',
      seo: { title: 'A seo', description: null, featured: null },
    };
    const b = { heading: 'B', seo: absentSeo() };
    const c = {
      heading: 'C',
      seo: { title: 'C seo', description: null, featured: null },
    };
    // `beforeSave` dropped the third submitted item from the saved list, and
    // the editor moved B above A while the save was in flight.
    const submitted = { items: [a, b, c] };
    const saved = { items: [a, b] };
    const current = { items: [b, a] };
    await expect(
      reconcileDocuments(current, saved, submitted)
    ).resolves.toEqual(current);
  });

  it('adopts nothing from an index-shifted saved twin when beforeSave changed the count while an item was removed', async () => {
    const a = {
      heading: 'A',
      seo: { title: 'A seo', description: null, featured: null },
    };
    const b = { heading: 'B', seo: absentSeo() };
    const c = {
      heading: 'C',
      seo: { title: 'C seo', description: null, featured: null },
    };
    // `beforeSave` dropped B from the saved list while the editor removed C,
    // so the saved entry at B's index belongs to C.
    const submitted = { items: [a, b, c] };
    const saved = { items: [a, c] };
    const current = { items: [a, b] };
    await expect(
      reconcileDocuments(current, saved, submitted)
    ).resolves.toEqual(current);
    await expect(
      reconcileItems(current.items, saved.items, submitted.items)
    ).resolves.toEqual(current.items);
  });

  it('writes exactly the items the user sees when beforeSave changed the count while an item was removed', async () => {
    const path = 'content/pages/r5-before-save-count.mdx';
    const savedDocs: TinaDocument[] = [];
    let finishSave!: () => void;
    const written: { current: SavedDocument | undefined } = {
      current: undefined,
    };
    renderForm(
      itemsCollection(),
      {
        title: 'Three items',
        items: [
          { heading: 'First', seo: { title: 'First seo' } },
          { heading: 'Second' },
          { heading: 'Third', seo: { title: 'Third seo' } },
        ],
      },
      {
        path,
        useDocumentForm: true,
        onSave: async (doc) => {
          savedDocs.push(doc);
          await new Promise<void>((resolve) => {
            finishSave = resolve;
          });
          return written.current;
        },
      }
    );

    await openItems();
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(finishSave).toBeDefined());
    // The editor removes the third item while the save is in flight.
    await chooseAction(3, 'Remove');
    // The response reads as a `beforeSave` that dropped the second item, so
    // the saved list lines up with the editor's two items by count alone.
    const response = structuredClone(savedDocs[0]);
    const responseItems = (response.items ?? []) as TinaDocument[];
    responseItems.splice(1, 1);
    written.current = { document: response };
    finishSave();

    await waitFor(() => expect(statusOf(path)).toBe('dirty'));
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(2));
    expect(savedDocs[1]).toEqual({
      title: 'Three items',
      items: [
        { heading: 'First', seo: { title: 'First seo' } },
        { heading: 'Second' },
      ],
    });
  });

  it('keeps every item exactly as the editor sees it when the list was reordered mid-save (react-hook-form path)', async () => {
    // The save persisted A's edited object; the editor moved B above A.
    const saved = {
      items: [
        {
          heading: 'A',
          seo: { title: 'A edit', description: null, featured: null },
        },
        untouchedSkeleton,
      ],
    };
    const current = { items: [untouchedSkeleton, editedSkeleton] };
    const submitted = { items: [editedSkeleton, untouchedSkeleton] };
    await expect(
      reconcileItems(current.items, saved.items, submitted.items)
    ).resolves.toEqual(current.items);
  });

  it("writes the list in the editor's new order with each item's own content after a mid-save reorder", async () => {
    const path = 'content/pages/r5-reorder.mdx';
    const savedDocs: TinaDocument[] = [];
    let finishSave!: () => void;
    renderForm(
      itemsCollection(),
      {
        title: 'Two items',
        items: [
          { heading: 'First', seo: { title: 'First seo' } },
          { heading: 'Second', seo: { title: 'Second seo' } },
        ],
      },
      {
        path,
        useDocumentForm: true,
        onSave: (doc) => {
          savedDocs.push(doc);
          return new Promise<void>((resolve) => {
            finishSave = resolve;
          });
        },
      }
    );

    await openItems();
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(finishSave).toBeDefined());
    await chooseAction(2, 'Move up');
    finishSave();

    await waitFor(() => expect(statusOf(path)).toBe('dirty'));
    await userEvent.click(screen.getByRole('button', { name: 'probe-save' }));
    await waitFor(() => expect(savedDocs).toHaveLength(2));
    expect(savedDocs[1]).toEqual({
      title: 'Two items',
      items: [
        { heading: 'Second', seo: { title: 'Second seo' } },
        { heading: 'First', seo: { title: 'First seo' } },
      ],
    });
  });

  it('keeps the reconcile for an in-place edit, so a server-written sibling survives', async () => {
    // The editor typed into the item's only content field while `beforeSave`
    // populated the absent object. The one differing index still looks like
    // an edit of its submitted twin, so the reconcile adopts the value.
    const submitted = { items: [{ heading: '', seo: absentSeo() }] };
    const current = { items: [{ heading: 'My edit', seo: absentSeo() }] };
    const saved = {
      items: [
        {
          heading: '',
          seo: { title: null, description: null, featured: true },
        },
      ],
    };
    const reconciled = {
      items: [
        {
          heading: 'My edit',
          seo: { title: null, description: null, featured: true },
        },
      ],
    };
    await expect(
      reconcileDocuments(current, saved, submitted)
    ).resolves.toEqual(reconciled);
    await expect(
      reconcileItems(current.items, saved.items, submitted.items)
    ).resolves.toEqual(reconciled.items);
  });

  it('still strips sentinels on the no-snapshot path when the list changed mid-save', () => {
    // `markSaved`'s default path passes no submitted snapshot, so the
    // structural gate never applies to it: a same-length list still strips
    // where `saved` persisted an object.
    const current = [{ heading: 'Edited mid-save', seo: absentSeo() }];
    const saved = [
      {
        heading: '',
        seo: { title: 'Persisted', description: null, featured: null },
      },
    ];
    expect(reconcileSavedAbsentSentinels(current, saved)).toEqual([
      {
        heading: 'Edited mid-save',
        seo: { title: null, description: null, featured: null },
      },
    ]);
  });

  it('still skips the no-snapshot path when the list length changed', () => {
    const current = [{ heading: 'A', seo: absentSeo() }];
    const saved = [
      {
        heading: 'A',
        seo: { title: 'Persisted', description: null, featured: null },
      },
      { heading: 'B', seo: absentSeo() },
    ];
    expect(reconcileSavedAbsentSentinels(current, saved)).toBe(current);
  });

  it('normalizes first-save adoption inside a list exactly as before the gate', async () => {
    const registry = await resolveFieldPlugins(corePlugins);
    const items = itemsCollection().fields.find(
      (field) => field.name === 'items'
    );
    // The edited-absent object strips its sentinel and aligns the untouched
    // nulls that received their descriptor defaults; the untouched twin keeps
    // its sentinel, so a server-populated object still counts as a change.
    const submitted = {
      items: [
        { heading: 'A', seo: absentSeo({ title: 'Hi' }) },
        { heading: 'B', seo: absentSeo() },
      ],
    };
    const saved = {
      items: [
        {
          heading: 'A',
          seo: { title: 'Hi', description: null, featured: null },
        },
        {
          heading: 'B',
          seo: { title: '', description: null, featured: null },
        },
      ],
    };
    expect(
      normalizeSubmittedForAdoption(submitted, saved, items, registry)
    ).toEqual({
      items: [
        {
          heading: 'A',
          seo: { title: 'Hi', description: null, featured: null },
        },
        { heading: 'B', seo: absentSeo() },
      ],
    });
  });
});

describe('writesForReconciled: the smallest diff that turns current into next', () => {
  it('writes a whole list when the reconcile changed its length', () => {
    const current = [{ heading: 'A' }];
    const next = [{ heading: 'A' }, { heading: 'B' }];
    expect(writesForReconciled('items', current, next)).toEqual([
      { address: 'items', value: next },
    ]);
  });

  it('writes a whole record when the reconcile removed a content key', () => {
    const current = { title: 'Kept', gone: 'Removed' };
    const next = { title: 'Kept' };
    expect(writesForReconciled('seo', current, next)).toEqual([
      { address: 'seo', value: next },
    ]);
  });
});
