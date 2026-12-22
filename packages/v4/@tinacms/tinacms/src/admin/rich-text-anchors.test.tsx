import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, use, useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import { toFieldAddress } from '../core/field/address';
import { definePlugin } from '../core/plugin';
import type {
  CollectionSchema,
  DocumentShape,
  TinaDocument,
} from '../core/schema/types';
import {
  FormProvider,
  TinaProvider,
  useActiveField,
  useFormId,
  useFormStatus,
} from '../editor';
import { type FormScope, FormScopeContext } from '../editor/context';
import { listStoredDraftIds } from '../form/drafts';
import { useFormStore } from '../form/form-store';
import { t } from '../index';
import { required } from '../plugins/fields';
import arrayFieldPlugin from '../plugins/fields/array/array-field.plugin';
import imageFieldPlugin from '../plugins/fields/image/image-field.plugin';
import { MISSING_IMAGE_WARNING } from '../plugins/fields/image/image-field.view';
import objectFieldPlugin from '../plugins/fields/object/object-field.plugin';
import richTextFieldPlugin from '../plugins/fields/rich-text/rich-text-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { LevelHead } from '../test/level-head';
import * as scrolling from '../utils/center-in-scroller';
import { DocumentForm } from './document-form';
import { DocumentErrorPane } from './error-summary';

const cta = {
  name: 'Cta',
  label: 'Call to action',
  key: 'cta',
  fields: [
    t.string({ name: 'title', label: 'Title', validators: [required()] }),
    t.string({ name: 'link', label: 'Link' }),
  ],
};

const boxed = {
  name: 'Boxed',
  label: 'Boxed',
  key: 'boxed',
  fields: [
    t.array({
      name: 'items',
      label: 'Items',
      templates: [
        {
          name: 'card',
          label: 'Card',
          fields: [t.string({ name: 's', label: 'S' })],
        },
      ],
    }),
  ],
};

const collection: DocumentShape = {
  name: 'post',
  label: 'Posts',
  format: 'mdx',
  hooks: [{ name: 'track' }],
  fields: [
    t.string({ name: 'title', label: 'Title' }),
    t.object({
      name: 'section',
      label: 'Section',
      fields: [t.richText({ name: 'notes', label: 'Notes', templates: [cta] })],
    }),
    t.richText({
      name: 'body',
      label: 'Body',
      isBody: true,
      templates: [cta, boxed],
    }),
  ],
};

const BODY = `Intro.

<Cta title="Buy now" link="/buy" />

![A cat](cat.png "The cat")
`;

const PATH = 'content/posts/anchors.mdx';

const media = definePlugin({
  name: 'test:media',
  provides: ['media'],
  client: async () => ({
    default: {
      slice: () => ({
        upload: async (file: File) => file.name,
        list: async () => ({ items: [] }),
        delete: async () => {},
        resolveUrl: (path: string) => path,
      }),
    },
  }),
});

const onChange = vi.fn();
const observer = definePlugin({
  name: 'test:hooks:anchor-observer',
  provides: ['hooks'],
  hooks: ['track'],
  client: async () => ({
    default: { hooks: { track: () => ({ onChange }) } },
  }),
});

function Activate({ address }: { address: string }) {
  const { setActive } = useActiveField();
  return (
    <button type='button' onClick={() => setActive(toFieldAddress(address))}>
      {`Open ${address}`}
    </button>
  );
}

// Stands in for the editor removing the first embed from the tree.
function RemoveFirstEmbed() {
  const { getValues, setValue } = useFormContext();
  return (
    <button
      type='button'
      onClick={() => {
        const body = getValues('body');
        setValue(
          'body',
          {
            ...body,
            children: body.children.filter(
              (node: { type: string }) => node.type !== 'mdxJsxFlowElement'
            ),
          },
          { shouldDirty: true, shouldValidate: true }
        );
      }}
    >
      Remove embed
    </button>
  );
}

// Stands in for the editor's Undo of a removal: the embed comes back with its key.
function UndoRemoval() {
  const { getValues, setValue } = useFormContext();
  const [held] = useState<{ body?: { children: { type: string }[] } }>({});
  return (
    <>
      <button type='button' onClick={() => (held.body = getValues('body'))}>
        Hold body
      </button>
      <button
        type='button'
        onClick={() =>
          setValue('body', held.body, {
            shouldDirty: true,
            shouldValidate: true,
          })
        }
      >
        Undo removal
      </button>
      <button
        type='button'
        onClick={() => {
          const body = getValues('body');
          const cut = (held.body?.children ?? []).filter(
            (node) => node.type === 'mdxJsxFlowElement'
          );
          setValue(
            'body',
            { ...body, children: [...body.children, ...cut] },
            { shouldDirty: true, shouldValidate: true }
          );
        }}
      >
        Paste at end
      </button>
    </>
  );
}

// Stands in for typing a paragraph above the first embed.
function ParagraphAbove() {
  const { getValues, setValue } = useFormContext();
  return (
    <button
      type='button'
      onClick={() => {
        const body = getValues('body');
        setValue(
          'body',
          {
            ...body,
            children: [
              { type: 'p', children: [{ type: 'text', text: 'Above.' }] },
              ...body.children,
            ],
          },
          { shouldDirty: true, shouldValidate: true }
        );
      }}
    >
      Paragraph above
    </button>
  );
}

// Stands in for picking a new file in the picture's level.
function ReplacePicture() {
  const { setValue } = useFormContext();
  return (
    <button
      type='button'
      onClick={() =>
        setValue('body.anchor-1.url', 'dog.png', {
          shouldDirty: true,
        })
      }
    >
      Replace picture
    </button>
  );
}

function Status() {
  return <output aria-label='status'>{useFormStatus(useFormId())}</output>;
}

const DOCUMENT: TinaDocument = {
  title: 'Hi',
  body: BODY,
  section: { notes: '<Cta title="Inner" />\n' },
};

// Stands in for Insert › Boxed: jsdom gives Slate no selection to insert at.
// The node takes an editor-minted key, and its entry holds what `writeRoot`
// seeds from a template with no defaults.
function InsertBoxed() {
  const { getValues, setValue } = useFormContext();
  return (
    <button
      type='button'
      onClick={() => {
        const body = getValues('body');
        setValue(
          'body',
          {
            ...body,
            children: [
              ...body.children,
              {
                type: 'mdxJsxFlowElement',
                name: 'Boxed',
                anchor: 'anchor-k9',
                children: [{ type: 'text', text: '' }],
              },
            ],
            'anchor-k9': {},
          },
          { shouldDirty: true, shouldValidate: true }
        );
      }}
    >
      Insert Boxed
    </button>
  );
}

// Stands in for the editor inserting an embed: it takes a key the parser
// never gives.
function MintFirstKey() {
  const { getValues, setValue } = useFormContext();
  return (
    <button
      type='button'
      onClick={() => {
        const { 'anchor-0': entry, ...body } = getValues('body');
        setValue(
          'body',
          {
            ...body,
            children: body.children.map((node: { anchor?: string }) =>
              node.anchor === 'anchor-0'
                ? { ...node, anchor: 'anchor-k7' }
                : node
            ),
            'anchor-k7': { ...entry, title: 'Minted' },
          },
          { shouldDirty: true, shouldValidate: true }
        );
      }}
    >
      Mint key
    </button>
  );
}

// The document the content query hands back: after a save it is the saved one.
function Refetching({
  initial,
  writes,
  rewrite = (value) => value,
  children,
}: {
  initial: TinaDocument;
  writes: TinaDocument[];
  rewrite?: (value: TinaDocument) => TinaDocument;
  children: ReactNode;
}) {
  const [document, setDocument] = useState(initial);
  return (
    <FormProvider
      collection={collection}
      path={PATH}
      document={document}
      onSave={(value) => {
        writes.push(value);
        const saved = rewrite(value);
        setTimeout(() => setDocument({ ...saved }), 0);
        return { path: PATH, document: saved };
      }}
    >
      {children}
    </FormProvider>
  );
}

const renderRefetching = (rewrite?: (value: TinaDocument) => TinaDocument) => {
  const writes: TinaDocument[] = [];
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [
          objectFieldPlugin,
          arrayFieldPlugin,
          stringFieldPlugin,
          imageFieldPlugin,
          richTextFieldPlugin,
          coreValidatorsPlugin,
          observer,
          media,
        ],
        schema: { collections: [collection] },
      })}
    >
      <Refetching initial={DOCUMENT} writes={writes} rewrite={rewrite}>
        <LevelHead />
        <DocumentForm />
        <MintFirstKey />
        <Activate address='body.anchor-k7' />
      </Refetching>
    </TinaProvider>
  );
  return writes;
};

// What a config without a Media plugin composes to: no image field, no media manager.
const WITHOUT_MEDIA = [
  objectFieldPlugin,
  arrayFieldPlugin,
  stringFieldPlugin,
  richTextFieldPlugin,
  coreValidatorsPlugin,
  observer,
];

const renderForm = (
  document: TinaDocument = DOCUMENT,
  plugins = [
    objectFieldPlugin,
    arrayFieldPlugin,
    stringFieldPlugin,
    imageFieldPlugin,
    richTextFieldPlugin,
    coreValidatorsPlugin,
    observer,
    media,
  ]
) => {
  const writes: TinaDocument[] = [];
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins,
        schema: { collections: [collection] },
      })}
    >
      <FormProvider
        collection={collection}
        path={PATH}
        document={document}
        onSave={(value) => {
          writes.push(value);
          return { path: PATH, document: value };
        }}
      >
        <LevelHead />
        <DocumentForm />
        <DocumentErrorPane />
        <Activate address='body.anchor-0' />
        <Activate address='body.anchor-1' />
        <Activate address='section.notes.anchor-0' />
        <Status />
        <RemoveFirstEmbed />
        <UndoRemoval />
        <ParagraphAbove />
        <ReplacePicture />
      </FormProvider>
    </TinaProvider>
  );
  return writes;
};

const heading = (name: string) =>
  screen.findByRole('heading', { level: 2, name });

const trail = () => screen.getByRole('navigation', { name: 'Location' });

describe('an embed opens as the next form level', () => {
  it('shows its fields, and a save writes the edited prop and nothing else', async () => {
    const user = userEvent.setup();
    const writes = renderForm();
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-0' })
    );
    expect(await heading('Call to action')).toBeVisible();
    expect(within(trail()).getByRole('button', { name: 'Body' })).toBeVisible();
    const title = await screen.findByLabelText(/^Title\b/);
    expect(title).toHaveValue('Buy now');

    await user.type(title, '!');
    await user.click(within(trail()).getByRole('button', { name: 'Body' }));
    expect(await heading('Hi')).toBeVisible();
    expect(screen.getByLabelText('status')).toHaveTextContent('dirty');

    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.body).toBe(
      BODY.replace('title="Buy now"', 'title="Buy now!"')
    );
  });

  it('opens a body with a filled blocks list as raw source, as before, and never rewrites it', async () => {
    const user = userEvent.setup();
    const body =
      'Intro.\n\n<Boxed items={[{ _template: "card", s: "a" }]} />\n';
    const writes = renderForm({ ...DOCUMENT, body });
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    expect(await screen.findByText(/Error parsing markdown/)).toBeVisible();
    expect(writes).toHaveLength(0);
  });

  it.each([
    ['the body', 'body.anchor-0'],
    ['a rich-text field inside an object', 'section.notes.anchor-0'],
  ])(
    'keeps the level open on the same embed in %s after a save, with the form clean',
    async (_where, address) => {
      const user = userEvent.setup();
      const writes = renderForm();
      await user.click(
        await screen.findByRole('button', { name: `Open ${address}` })
      );
      await user.type(await screen.findByLabelText(/^Link\b/), 'x');
      await user.click(screen.getByRole('button', { name: /^Save/ }));
      await waitFor(() =>
        expect(screen.getByLabelText('status')).not.toHaveTextContent('dirty')
      );
      expect(writes).toHaveLength(1);
      expect(await heading('Call to action')).toBeVisible();
      expect(screen.getByLabelText(/^Link\b/)).toHaveValue(
        address.startsWith('body') ? '/buyx' : 'x'
      );
    }
  );

  it('keeps the level of an embed with an editor-minted key open after a save and the refetch', async () => {
    const user = userEvent.setup();
    const writes = renderRefetching();
    await user.click(await screen.findByRole('button', { name: 'Mint key' }));
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-k7' })
    );
    expect(await heading('Call to action')).toBeVisible();
    await user.type(await screen.findByLabelText(/^Link\b/), 'x');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(writes).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await heading('Call to action')).toBeVisible();
    expect(screen.getByLabelText(/^Link\b/)).toHaveValue('/buyx');
  });

  it('keeps the level of an embed with an editor-minted key open after a save that rewrites the body', async () => {
    const user = userEvent.setup();
    const writes = renderRefetching((value) => ({
      ...value,
      body: `${String(value.body)}\nA line the server adds.\n`,
    }));
    await user.click(await screen.findByRole('button', { name: 'Mint key' }));
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-k7' })
    );
    expect(await heading('Call to action')).toBeVisible();
    await user.type(await screen.findByLabelText(/^Link\b/), 'x');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(writes).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await heading('Call to action')).toBeVisible();
    expect(screen.getByLabelText(/^Link\b/)).toHaveValue('/buyx');
  });

  it('opens a picture with its image, caption and alt fields', async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-1' })
    );
    expect(await heading('Picture')).toBeVisible();
    expect(await screen.findByLabelText(/^Caption\b/)).toHaveValue('The cat');
    expect(screen.getByLabelText(/^Alt\b/)).toHaveValue('A cat');
  });

  it('shows each level of a rich-text field inside an object on the trail', async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(
      await screen.findByRole('button', { name: 'Open section.notes.anchor-0' })
    );
    expect(await heading('Call to action')).toBeVisible();
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Inner');
    expect(
      within(trail())
        .getAllByRole('button')
        .map((step) => step.textContent)
    ).toEqual(expect.arrayContaining(['Section', 'Notes']));
    await user.click(within(trail()).getByRole('button', { name: 'Notes' }));
    expect(await heading('Hi')).toBeVisible();
  });

  it('runs a hook watching the body for an edit made inside the embed', async () => {
    const user = userEvent.setup();
    onChange.mockClear();
    renderForm();
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-0' })
    );
    await user.type(await screen.findByLabelText(/^Link\b/), 'y');
    expect(onChange).toHaveBeenLastCalledWith(
      { address: 'body.anchor-0.link', value: '/buyy' },
      expect.anything()
    );
  });
});

const THREE = ['one', 'two', 'three']
  .map((title) => `<Cta title="${title}" link="${title}-link" />\n`)
  .join('\n');

const renderRewriting = (rewrite: (body: string) => string) => {
  const writes: TinaDocument[] = [];
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [
          objectFieldPlugin,
          arrayFieldPlugin,
          stringFieldPlugin,
          richTextFieldPlugin,
          coreValidatorsPlugin,
          observer,
        ],
        schema: { collections: [collection] },
      })}
    >
      <FormProvider
        collection={collection}
        path={PATH}
        document={{ ...DOCUMENT, body: THREE }}
        onSave={(value) => {
          writes.push(value);
          return {
            path: PATH,
            document: { ...value, body: rewrite(String(value.body)) },
          };
        }}
      >
        <LevelHead />
        <DocumentForm />
        <Activate address='body.anchor-0' />
        <Activate address='body.anchor-1' />
      </FormProvider>
    </TinaProvider>
  );
  return writes;
};

describe('a save that rewrites the body under an open embed', () => {
  it('closes the level when the save removes an embed, and the next embed survives the next save', async () => {
    const user = userEvent.setup();
    const writes = renderRewriting((body) =>
      body.replace(/<Cta title="one".*\n/, '')
    );
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-0' })
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('one')
    );
    await user.type(screen.getByLabelText(/^Link\b/), '!');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(writes).toHaveLength(1));
    await waitFor(() =>
      expect(
        screen.queryByRole('textbox', { name: 'Link' })
      ).not.toBeInTheDocument()
    );
    await user.type(await screen.findByLabelText(/^Title\b/), '?');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(String(writes[1].body)).toContain(
      '<Cta title="two" link="two-link" />'
    );
    expect(String(writes[1].body)).toContain(
      '<Cta title="three" link="three-link" />'
    );
  });

  it('shows the real values of an embed a rewrite swapped into the open position', async () => {
    const user = userEvent.setup();
    const writes = renderRewriting((body) =>
      body.replace(/(<Cta title="one".*\n)\n(<Cta title="two".*\n)/, '$2\n$1')
    );
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-0' })
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('one')
    );
    await user.type(screen.getByLabelText(/^Link\b/), '!');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(writes).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('two')
    );
    expect(screen.getByLabelText(/^Link\b/)).toHaveValue('two-link');
    await user.type(screen.getByLabelText(/^Link\b/), '!');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(String(writes[1].body)).toContain(
      '<Cta title="one" link="one-link!" />'
    );
    expect(String(writes[1].body)).toContain(
      '<Cta title="two" link="two-link!" />'
    );
  });

  it('keeps the level, its input and the typed text through a save that rewrites nothing', async () => {
    const user = userEvent.setup();
    const writes = renderRewriting((body) => body);
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-1' })
    );
    const link = await screen.findByLabelText(/^Link\b/);
    await user.type(link, '!');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(writes).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByLabelText(/^Link\b/)).toBe(link);
    expect(link).toHaveValue('two-link!');
  });
});

describe('an invalid embed', () => {
  it('blocks Save, and its error row opens the embed with the field', async () => {
    const user = userEvent.setup();
    const writes = renderForm({
      title: 'Hi',
      body: 'Intro.\n\n<Cta link="/x" />\n',
    });
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    expect(writes).toHaveLength(0);
    await user.click(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    );
    await user.click(screen.getByRole('button', { name: 'Paragraph above' }));
    const row = await screen.findByRole('button', { name: /^Title\b/ });
    await user.click(row);
    expect(await heading('Call to action')).toBeVisible();
    expect(screen.getByRole('textbox', { name: /^Title\b/ })).toHaveValue('');
  });

  it('stops blocking Save once removed, its row leaves, and the file drops it', async () => {
    const user = userEvent.setup();
    const writes = renderForm({
      title: 'Hi',
      body: 'Intro.\n\n<Cta link="/x" />\n',
    });
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    expect(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    ).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Remove embed' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Resolve 1 error' })
      ).toBeNull()
    );
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.body).toBe('Intro.\n');
  });
});

describe('a removed invalid embed that comes back', () => {
  const blockSave = async (user: ReturnType<typeof userEvent.setup>) => {
    renderForm({
      title: 'Hi',
      body: 'Intro.\n\n<Cta link="/x" />\n',
    });
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    expect(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Hold body' }));
    await user.click(screen.getByRole('button', { name: 'Remove embed' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Resolve 1 error' })
      ).toBeNull()
    );
  };

  it('lists its error again and shows it in its level after Undo', async () => {
    const user = userEvent.setup();
    await blockSave(user);
    await user.click(screen.getByRole('button', { name: 'Undo removal' }));
    expect(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    ).toBeVisible();
    await user.click(
      screen.getByRole('button', { name: 'Open body.anchor-0' })
    );
    expect(await heading('Call to action')).toBeVisible();
    expect(screen.getByRole('alert')).toBeVisible();
  });

  it('keeps its error through a cut and a paste elsewhere in the field', async () => {
    const user = userEvent.setup();
    await blockSave(user);
    await user.click(screen.getByRole('button', { name: 'Paragraph above' }));
    await user.click(screen.getByRole('button', { name: 'Paste at end' }));
    expect(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    ).toBeVisible();
  });
});

describe('an embed level with compound fields', () => {
  const feature = {
    name: 'Feature',
    label: 'Feature',
    key: 'feature',
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.object({
        name: 'meta',
        label: 'Meta',
        fields: [t.string({ name: 'note', label: 'Note' })],
      }),
      t.array({
        name: 'links',
        label: 'Links',
        fields: [t.string({ name: 'href', label: 'Href' })],
      }),
      t.image({ name: 'icon', label: 'Icon' }),
      t.richText({ name: 'children', label: 'Inside', templates: [cta] }),
    ],
  };
  const withFeature: CollectionSchema = {
    name: 'post',
    label: 'Posts',
    format: 'mdx',
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.richText({
        name: 'body',
        label: 'Body',
        isBody: true,
        templates: [feature],
      }),
    ],
  };

  it('renders every field type its template declares, and a nested rich text opens its own embed', async () => {
    const user = userEvent.setup();
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [
            objectFieldPlugin,
            arrayFieldPlugin,
            stringFieldPlugin,
            imageFieldPlugin,
            richTextFieldPlugin,
            coreValidatorsPlugin,
            media,
          ],
          schema: { collections: [withFeature] },
        })}
      >
        <FormProvider
          collection={withFeature}
          path={PATH}
          document={{
            title: 'Hi',
            body: '<Feature title="F" meta={{ note: "n" }}>\n  <Cta title="Inner" />\n</Feature>\n',
          }}
        >
          <LevelHead />
          <DocumentForm />
          <Activate address='body.anchor-0' />
          <Activate address='body.anchor-0.children.anchor-0' />
        </FormProvider>
      </TinaProvider>
    );
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-0' })
    );
    expect(await heading('Feature')).toBeVisible();
    expect(screen.getByText('Meta')).toBeVisible();
    expect(screen.getByText('Links')).toBeVisible();
    expect(screen.getByRole('group', { name: /^Icon\b/ })).toBeVisible();
    expect(screen.getByText('Inside')).toBeVisible();

    await user.click(
      screen.getByRole('button', {
        name: 'Open body.anchor-0.children.anchor-0',
      })
    );
    expect(await heading('Call to action')).toBeVisible();
    expect(screen.getByRole('textbox', { name: /^Title\b/ })).toHaveValue(
      'Inner'
    );
    expect(
      within(trail())
        .getAllByRole('button')
        .map((step) => step.textContent)
    ).toEqual(expect.arrayContaining(['Feature', 'Inside']));
  });

  it('opens an empty object, steps back and opens a list without folding the embed into itself', async () => {
    const user = userEvent.setup();
    const seen: { meta?: unknown; entry?: unknown } = {};
    function ReadEntry() {
      const { getValues } = useFormContext();
      return (
        <button
          type='button'
          onClick={() => {
            seen.entry = getValues('body.anchor-0');
            seen.meta = getValues('body.anchor-0.meta');
          }}
        >
          Read entry
        </button>
      );
    }
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [
            objectFieldPlugin,
            arrayFieldPlugin,
            stringFieldPlugin,
            imageFieldPlugin,
            richTextFieldPlugin,
            coreValidatorsPlugin,
            media,
          ],
          schema: { collections: [withFeature] },
        })}
      >
        <FormProvider
          collection={withFeature}
          path={PATH}
          document={{ title: 'Hi', body: '<Feature title="F" />\n' }}
        >
          <LevelHead />
          <DocumentForm />
          <Activate address='body.anchor-0' />
          <ReadEntry />
        </FormProvider>
      </TinaProvider>
    );
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-0' })
    );
    await user.click(await screen.findByRole('button', { name: 'Open Meta' }));
    expect(await heading('Meta')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Read entry' }));
    expect(seen.meta).not.toBe(seen.entry);

    await user.click(within(trail()).getByRole('button', { name: 'Feature' }));
    await user.click(await screen.findByRole('button', { name: 'Open Links' }));
    expect(await heading('Links')).toBeVisible();
  });
});

describe('an embed object level opened and left untouched', () => {
  const boxed = {
    name: 'Boxed',
    label: 'Boxed',
    key: 'boxed',
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.object({
        name: 'box',
        label: 'Box',
        fields: [
          t.string({ name: 's', label: 'S' }),
          t.object({
            name: 'inner',
            label: 'Inner',
            fields: [t.string({ name: 'k', label: 'K' })],
          }),
          t.array({
            name: 'notes',
            label: 'Notes',
            of: { type: 'rich-text', name: 'note', label: 'Note' },
          }),
        ],
      }),
    ],
  };
  const withBox: DocumentShape = {
    name: 'post',
    label: 'Posts',
    format: 'mdx',
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.richText({
        name: 'body',
        label: 'Body',
        isBody: true,
        templates: [boxed],
      }),
    ],
  };

  // The content query hands back the saved document, as the admin does.
  function Saving({
    writes,
    body,
    children,
  }: {
    writes: TinaDocument[];
    body: string;
    children: ReactNode;
  }) {
    const [document, setDocument] = useState<TinaDocument>({
      title: 'Hi',
      body,
    });
    return (
      <FormProvider
        collection={withBox}
        path={PATH}
        document={document}
        onSave={(value) => {
          writes.push(value);
          setTimeout(() => setDocument({ ...value }), 0);
          return { path: PATH, document: value };
        }}
      >
        {children}
      </FormProvider>
    );
  }

  const renderSaving = (
    body = 'First.\n\n<Boxed title="F" />\n',
    tool: ReactNode = null
  ) => {
    const writes: TinaDocument[] = [];
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [
            objectFieldPlugin,
            arrayFieldPlugin,
            stringFieldPlugin,
            imageFieldPlugin,
            richTextFieldPlugin,
            coreValidatorsPlugin,
            media,
          ],
          schema: { collections: [withBox] },
        })}
      >
        <Saving writes={writes} body={body}>
          <LevelHead />
          <DocumentForm />
          <Activate address='body.anchor-0' />
          <Activate address='body.anchor-k9' />
          {tool}
          <Status />
        </Saving>
      </TinaProvider>
    );
    return writes;
  };

  const saveFromBody = async (user: ReturnType<typeof userEvent.setup>) => {
    for (const parent of ['Boxed', 'Body']) {
      const step = within(trail()).queryByRole('button', { name: parent });
      if (step) await user.click(step);
    }
    expect(await heading('Hi')).toBeVisible();
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() =>
      expect(screen.getByLabelText('status')).not.toHaveTextContent('dirty')
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByLabelText('status')).not.toHaveTextContent('dirty');
    expect(listStoredDraftIds()).toEqual([]);
  };

  it('writes no empty object, and leaves the form clean with no stored draft after Save', async () => {
    const user = userEvent.setup();
    const writes = renderSaving();
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-0' })
    );
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(await screen.findByRole('button', { name: 'Open Box' }));
    expect(await heading('Box')).toBeVisible();
    await saveFromBody(user);
    expect(writes.at(-1)?.body).toBe('First.\n\n<Boxed title="F!" />\n');
  });

  it('writes no empty object for a group opened inside a group that has a typed value', async () => {
    const user = userEvent.setup();
    const writes = renderSaving();
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-0' })
    );
    await user.click(await screen.findByRole('button', { name: 'Open Box' }));
    await user.type(await screen.findByLabelText(/^S\b/), 'q');
    await user.click(await screen.findByRole('button', { name: 'Open Inner' }));
    expect(await heading('Inner')).toBeVisible();
    await saveFromBody(user);
    expect(writes.at(-1)?.body).toBe(
      'First.\n\n<Boxed title="F" box={{ s: "q" }} />\n'
    );
  });
  it('writes no empty object for a Box opened and closed in an embed just inserted', async () => {
    const user = userEvent.setup();
    const writes = renderSaving('First.\n', <InsertBoxed />);
    await user.click(
      await screen.findByRole('button', { name: 'Insert Boxed' })
    );
    await user.click(
      screen.getByRole('button', { name: 'Open body.anchor-k9' })
    );
    expect(await heading('Boxed')).toBeVisible();
    await user.click(await screen.findByRole('button', { name: 'Open Box' }));
    expect(await heading('Box')).toBeVisible();
    await saveFromBody(user);
    expect(writes.at(-1)?.body).toBe('First.\n\n<Boxed />\n');
  });
});

describe('an embed whose rich-text prop is not a fragment', () => {
  const holder = {
    name: 'Holder',
    label: 'Holder',
    key: 'holder',
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.richText({ name: 'content', label: 'Content', templates: [cta] }),
    ],
  };
  const withHolder: CollectionSchema = {
    name: 'post',
    label: 'Posts',
    format: 'mdx',
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.richText({
        name: 'body',
        label: 'Body',
        isBody: true,
        templates: [holder],
      }),
    ],
  };

  it('opens a body with a bare element over several lines in a rich-text prop as editable MDX source, preserving it on Title save and blocking malformed edits', async () => {
    const user = userEvent.setup();
    const writes: TinaDocument[] = [];
    const body =
      'First.\n\n<Holder title="h" content={<p>\n    Hi\n  </p>} />\n';
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [
            objectFieldPlugin,
            arrayFieldPlugin,
            stringFieldPlugin,
            imageFieldPlugin,
            richTextFieldPlugin,
            coreValidatorsPlugin,
            media,
          ],
          schema: { collections: [withHolder] },
        })}
      >
        <FormProvider
          collection={withHolder}
          path={PATH}
          document={{ title: 'Hi', body }}
          onSave={(value) => {
            writes.push(value);
            return { path: PATH, document: value };
          }}
        >
          <DocumentForm />
        </FormProvider>
      </TinaProvider>
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Editing MDX source\..*Holder/
    );
    const source = screen.getByRole('textbox', { name: /^Body\b/ });
    expect(source).toHaveValue(body);
    await user.type(screen.getByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({ title: 'Hi!', body });

    await user.type(source, '<');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    expect(await screen.findByText('Unable to parse rich-text')).toBeVisible();
    expect(writes).toHaveLength(1);
  });
});

describe('an embed whose rich-text prop is an empty fragment', () => {
  const holder = {
    name: 'Holder',
    label: 'Holder',
    key: 'holder',
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.richText({ name: 'content', label: 'Content' }),
    ],
  };
  const withHolder: CollectionSchema = {
    name: 'post',
    label: 'Posts',
    format: 'mdx',
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.richText({
        name: 'body',
        label: 'Body',
        isBody: true,
        templates: [holder],
      }),
    ],
  };
  const SHAPES = [
    ['on one line', '<Holder title="h" content={<></>} />'],
    ['over two lines', '<Holder title="h" content={<>\n</>} />'],
    [
      'as the writer writes it',
      '<Holder\n  title="h"\n  content={<>\n\n  </>}\n/>',
    ],
  ];
  const renderHolder = (embed: string) => {
    const writes: TinaDocument[] = [];
    const body = `First.\n\n${embed}\n\nClosing line.\n`;
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [
            objectFieldPlugin,
            arrayFieldPlugin,
            stringFieldPlugin,
            imageFieldPlugin,
            richTextFieldPlugin,
            coreValidatorsPlugin,
            media,
          ],
          schema: { collections: [withHolder] },
        })}
      >
        <FormProvider
          collection={withHolder}
          path={PATH}
          document={{ title: 'Hi', body }}
          onSave={(value) => {
            writes.push(value);
            return { path: PATH, document: value };
          }}
        >
          <LevelHead />
          <DocumentForm />
          <Activate address='body.anchor-0' />
          <Status />
        </FormProvider>
      </TinaProvider>
    );
    return writes;
  };

  it.each(SHAPES)(
    'saves a Title edit with the prop %s, and writes it in the empty shape the writer reads back',
    async (_shape, embed) => {
      const user = userEvent.setup();
      const writes = renderHolder(embed);
      await user.type(await screen.findByLabelText(/^Title\b/), '!');
      await user.click(screen.getByRole('button', { name: /^Save/ }));
      await waitFor(() => expect(writes).toHaveLength(1));
      expect(writes[0]?.title).toBe('Hi!');
      expect(writes[0]?.body).toBe(
        'First.\n\n<Holder\n  title="h"\n  content={<>\n    \n  </>}\n/>\n\nClosing line.\n'
      );
    }
  );

  it.each(SHAPES)(
    'leaves the form clean after a look-only open with the prop %s',
    async (_shape, embed) => {
      const user = userEvent.setup();
      renderHolder(embed);
      await user.click(
        await screen.findByRole('button', { name: 'Open body.anchor-0' })
      );
      expect(await heading('Holder')).toBeVisible();
      await user.click(within(trail()).getByRole('button', { name: 'Body' }));
      expect(await heading('Hi')).toBeVisible();
      expect(screen.getByLabelText('status')).not.toHaveTextContent('dirty');
    }
  );
});

describe('a document with no Media plugin', () => {
  it('opens a picture with its fields, and Insert › Image is disabled', async () => {
    const user = userEvent.setup();
    renderForm(DOCUMENT, WITHOUT_MEDIA);
    await user.click(
      await screen.findByRole('button', { name: 'Open body.anchor-1' })
    );
    expect(await heading('Picture')).toBeVisible();
    expect(await screen.findByLabelText(/^Image\b/)).toHaveValue('cat.png');
    expect(screen.getByLabelText(/^Caption\b/)).toHaveValue('The cat');

    await user.click(within(trail()).getByRole('button', { name: 'Body' }));
    const inserts = await screen.findAllByRole('button', { name: 'Insert' });
    await user.click(inserts[inserts.length - 1]);
    expect(
      await screen.findByRole('menuitem', { name: 'Image' })
    ).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('a picture card', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const fileIsGone = () =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 404 }))
    );

  const pictureCard = () =>
    screen.findByRole('button', { name: /cat\.png, picture$/ });
  const imageOf = (card: HTMLElement) => {
    const image = card.querySelector('img');
    if (!image) throw new Error('the card draws no image');
    return image;
  };
  // The image field's preview gives up after three retries.
  const failToLoad = async (card: HTMLElement) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      fireEvent.error(imageOf(card));
      await act(() => vi.runOnlyPendingTimersAsync());
    }
  };

  it('shows the loading look until its file loads', async () => {
    renderForm();
    const card = await pictureCard();
    expect(card.querySelector('[data-slot=picture-loading]')).not.toBeNull();
    expect(imageOf(card)).not.toBeVisible();
    fireEvent.load(imageOf(card));
    expect(card.querySelector('[data-slot=picture-loading]')).toBeNull();
    expect(imageOf(card)).toBeVisible();
  });

  it('shows the missing look when its file is gone, and its image field warns', async () => {
    fileIsGone();
    renderForm();
    const card = await pictureCard();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await failToLoad(card);
    expect(card.querySelector('[data-slot=picture-missing]')).not.toBeNull();
    vi.useRealTimers();

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: 'Open body.anchor-1' })
    );
    expect(await heading('Picture')).toBeVisible();
    const group = await screen.findByRole('group', { name: /^Image\b/ });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    for (let attempt = 0; attempt < 4; attempt++) {
      fireEvent.error(within(group).getByAltText('cat.png'));
      await act(() => vi.runOnlyPendingTimersAsync());
    }
    vi.useRealTimers();
    expect(await screen.findByText(MISSING_IMAGE_WARNING)).toBeVisible();
  });

  it('loads again once a replacement is picked', async () => {
    fileIsGone();
    renderForm();
    const card = await pictureCard();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await failToLoad(card);
    vi.useRealTimers();
    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: 'Open body.anchor-1' })
    );
    expect(await heading('Picture')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Replace picture' }));
    await user.click(within(trail()).getByRole('button', { name: 'Body' }));
    const replaced = await screen.findByRole('button', {
      name: /dog\.png, picture$/,
    });
    expect(replaced.querySelector('[data-slot=picture-missing]')).toBeNull();
    expect(
      replaced.querySelector('[data-slot=picture-loading]')
    ).not.toBeNull();
  });

  it('stays a plain card, not missing, when no media capability is mounted', async () => {
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [
            objectFieldPlugin,
            stringFieldPlugin,
            richTextFieldPlugin,
            coreValidatorsPlugin,
          ],
          schema: {
            collections: [
              {
                name: 'post',
                format: 'mdx',
                fields: [t.richText({ name: 'body', label: 'Body' })],
              },
            ],
          },
        })}
      >
        <FormProvider
          collection={{
            name: 'post',
            format: 'mdx',
            fields: [t.richText({ name: 'body', label: 'Body' })],
          }}
          path={PATH}
          document={{ body: '![A cat](/uploads/cat.png "The cat")\n' }}
        >
          <DocumentForm />
        </FormProvider>
      </TinaProvider>
    );
    const card = await pictureCard();
    expect(card).toHaveTextContent('The cat');
    expect(card.querySelector('[data-slot=picture-missing]')).toBeNull();
    expect(card.querySelector('[data-slot=picture-loading]')).toBeNull();
  });
});

describe('embeds in list items', () => {
  const listed: CollectionSchema = {
    name: 'post',
    label: 'Posts',
    format: 'mdx',
    fields: [
      t.string({ name: 'title', label: 'Title' }),
      t.array({
        name: 'items',
        label: 'Items',
        fields: [t.richText({ name: 'text', label: 'Text', templates: [cta] })],
      }),
    ],
  };

  const renderListed = () => {
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [
            objectFieldPlugin,
            arrayFieldPlugin,
            stringFieldPlugin,
            imageFieldPlugin,
            richTextFieldPlugin,
            coreValidatorsPlugin,
            media,
          ],
          schema: { collections: [listed] },
        })}
      >
        <FormProvider
          collection={listed}
          path={PATH}
          document={{
            title: 'Hi',
            items: [
              { text: '<Cta link="/no-title" />\n' },
              { text: '<Cta title="Fine" />\n' },
            ],
          }}
        >
          <LevelHead />
          <DocumentForm />
          <DocumentErrorPane />
        </FormProvider>
      </TinaProvider>
    );
  };

  const itemCard = (n: number) =>
    screen.getByRole('button', { name: new RegExp(`^Item ${n}\\b`) });
  const openActions = async (
    user: ReturnType<typeof userEvent.setup>,
    n: number,
    action: RegExp
  ) => {
    await user.click(
      screen.getByRole('button', { name: `Actions for Item ${n}` })
    );
    await user.click(await screen.findByRole('menuitem', { name: action }));
  };

  it('marks only the item that holds the invalid embed, and keeps the error on it through a reorder', async () => {
    const user = userEvent.setup();
    renderListed();
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    expect(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    ).toBeVisible();
    expect(itemCard(1)).toHaveAccessibleName(/1 error/);
    expect(itemCard(2)).not.toHaveAccessibleName(/error/);

    await openActions(user, 1, /^Move down/);
    await waitFor(() => expect(itemCard(2)).toHaveAccessibleName(/1 error/));
    expect(itemCard(1)).not.toHaveAccessibleName(/error/);
    await user.click(screen.getByRole('button', { name: 'Resolve 1 error' }));
    expect(
      await screen.findByRole('button', { name: /^Title\b.*Item 2/ })
    ).toBeVisible();
  });
});

describe('Insert › Image with two rich-text fields', () => {
  const twoFields: CollectionSchema = {
    name: 'post',
    label: 'Posts',
    format: 'mdx',
    fields: [
      t.richText({ name: 'summary', label: 'Summary' }),
      t.richText({ name: 'body', label: 'Body', isBody: true }),
    ],
  };
  // happy-dom gaps that make Slate drop an insert at the saved selection.
  beforeEach(() => {
    Object.defineProperty(window.Selection, Symbol.hasInstance, {
      configurable: true,
      value: (value: unknown) =>
        typeof value === 'object' &&
        value !== null &&
        'anchorNode' in value &&
        'getRangeAt' in value,
    });
    vi.spyOn(
      HTMLElement.prototype,
      'isContentEditable',
      'get'
    ).mockImplementation(function (this: HTMLElement) {
      const value =
        this.closest('[contenteditable]')?.getAttribute('contenteditable');
      return value === '' || value === 'true' || value === 'plaintext-only';
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(window.Selection, Symbol.hasInstance);
    vi.restoreAllMocks();
  });

  let scope: FormScope | null = null;
  function ScopeProbe() {
    scope = use(FormScopeContext);
    return null;
  }

  const frameOf = (name: string) => {
    const frame = screen
      .getByRole('textbox', { name })
      .closest('[data-slot=rich-text-frame]');
    if (!(frame instanceof HTMLElement))
      throw new Error(`no frame for ${name}`);
    return frame;
  };

  it('puts the picked image only in the field that asked for it', async () => {
    const user = userEvent.setup();
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [
            objectFieldPlugin,
            stringFieldPlugin,
            imageFieldPlugin,
            richTextFieldPlugin,
            coreValidatorsPlugin,
            media,
          ],
          schema: { collections: [twoFields] },
        })}
      >
        <FormProvider
          collection={twoFields}
          path={PATH}
          document={{ summary: 'Short.\n', body: 'Long.\n' }}
        >
          <DocumentForm />
          <ScopeProbe />
        </FormProvider>
      </TinaProvider>
    );
    await screen.findByRole('textbox', { name: 'Summary' });
    await user.click(
      within(frameOf('Summary')).getByRole('button', { name: /^Insert/ })
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Image' }));
    const request = scope?.view.getState().picker;
    expect(request?.forLabel).toBe('Summary');

    act(() => request?.choose(['/uploads/dog.png']));
    await waitFor(() =>
      expect(
        within(frameOf('Summary')).getByRole('button', {
          name: /dog\.png, picture$/,
        })
      ).toBeInTheDocument()
    );
    expect(
      within(frameOf('Body')).queryByRole('button', { name: /, picture$/ })
    ).toBeNull();
  });
});

describe('a preview click inside an embed', () => {
  const panel = {
    name: 'Panel',
    label: 'Panel',
    key: 'panel',
    fields: [
      t.object({
        name: 'box',
        label: 'Box',
        display: 'collapsible',
        fields: [
          t.array({
            name: 'tags',
            label: 'Tags',
            fields: [t.string({ name: 's', label: 'S' })],
          }),
        ],
      }),
    ],
  };
  const panels: CollectionSchema = {
    name: 'post',
    label: 'Posts',
    format: 'mdx',
    fields: [
      t.richText({
        name: 'body',
        label: 'Body',
        isBody: true,
        templates: [panel],
      }),
    ],
  };

  function PreviewClick() {
    const scope = use(FormScopeContext);
    return (
      <button
        type='button'
        onClick={() => {
          if (!scope) return;
          useFormStore
            .getState()
            .setActive(scope.formId, toFieldAddress('body.anchor-0.box.tags'), {
              source: 'page',
            });
        }}
      >
        Preview tags
      </button>
    );
  }

  it('scrolls to a list inside a closed collapsible card', async () => {
    const centred = vi.spyOn(scrolling, 'centerInScroller');
    const user = userEvent.setup();
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [
            objectFieldPlugin,
            arrayFieldPlugin,
            stringFieldPlugin,
            richTextFieldPlugin,
          ],
          schema: { collections: [panels] },
        })}
      >
        <FormProvider
          collection={panels}
          path={PATH}
          document={{ body: '<Panel box={{ tags: [{ s: "a" }] }} />\n' }}
        >
          <LevelHead />
          <DocumentForm />
          <PreviewClick />
        </FormProvider>
      </TinaProvider>
    );
    await screen.findByRole('textbox', { name: 'Body' });
    await user.click(screen.getByRole('button', { name: 'Preview tags' }));
    await waitFor(() =>
      expect(
        centred.mock.calls.map(([element]) => element.textContent)
      ).toContainEqual(expect.stringMatching(/^Tags/))
    );
    centred.mockRestore();
  });
});
