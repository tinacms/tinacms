import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import { toFieldAddress } from '../core/field/address';
import { definePlugin } from '../core/plugin';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import {
  FormProvider,
  TinaProvider,
  useActiveField,
  useFormId,
  useFormStatus,
} from '../editor';
import { t } from '../index';
import { required } from '../plugins/fields';
import arrayFieldPlugin from '../plugins/fields/array/array-field.plugin';
import imageFieldPlugin from '../plugins/fields/image/image-field.plugin';
import objectFieldPlugin from '../plugins/fields/object/object-field.plugin';
import richTextFieldPlugin from '../plugins/fields/rich-text/rich-text-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { LevelHead } from '../test/level-head';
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

const collection: CollectionSchema = {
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
    t.richText({ name: 'body', label: 'Body', isBody: true, templates: [cta] }),
  ],
};

const BODY = `Intro.

<Cta title="Buy now" link="/buy" />

![A cat](/uploads/cat.png "The cat")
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

function Status() {
  return <output aria-label='status'>{useFormStatus(useFormId())}</output>;
}

const DOCUMENT: TinaDocument = {
  title: 'Hi',
  body: BODY,
  section: { notes: '<Cta title="Inner" />\n' },
};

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

const renderForm = (document: TinaDocument = DOCUMENT) => {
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
        <ParagraphAbove />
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
});
