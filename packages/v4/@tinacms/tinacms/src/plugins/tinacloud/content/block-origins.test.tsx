import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from '@tinacms/ui/components/sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentForm } from '../../../admin/document-form';
import { DocumentScope } from '../../../admin/document-scope';
import { asResolvedConfig } from '../../../config';
import type { BlockOrigins } from '../../../core/content/contract';
import { definePlugin } from '../../../core/plugin';
import type { CollectionSchema } from '../../../core/schema/types';
import { TinaProvider } from '../../../editor/index';
import { toFormId, useFormStore } from '../../../form/form-store';
import { t } from '../../../index';
import { openBlockPicker } from '../../../test/open-block-picker';
import arrayFieldPlugin from '../../fields/array/array-field.plugin';
import stringFieldPlugin from '../../fields/string/string-field.plugin';
import { TINACLOUD_IDENTITY_URL } from '../client';
import { createTinaCloudContentSlice } from './tinacloud-content.client';

const PATH = 'content/posts/hello.md';
const collection: CollectionSchema = {
  name: 'post',
  label: 'Posts',
  path: 'content/posts',
  format: 'md',
  fields: [
    t.string({ name: 'title', label: 'Title' }),
    t.array({
      name: 'blocks',
      label: 'Blocks',
      display: 'collapsible',
      templates: [
        {
          name: 'cta',
          label: 'CTA',
          itemLabel: (item) => item.label,
          fields: [
            t.string({ name: 'label', label: 'Label' }),
            t.array({
              name: 'items',
              label: 'Items',
              display: 'collapsible',
              itemLabel: (item) => item.text,
              fields: [t.string({ name: 'text', label: 'Text' })],
            }),
          ],
        },
      ],
    }),
  ],
};

type Values = Record<string, unknown>;
interface Save {
  params: Values;
  baseRef?: string;
  blockOrigins?: BlockOrigins;
}

const isValues = (value: unknown): value is Values =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// TinaCloud's rule for an item: it keeps the `tracking` of its origin, and a
// new item cannot hold one.
const mergeSave = (
  next: Values,
  stored: Values,
  origins: BlockOrigins
): Values => {
  const merge = (value: Values, source: Values = {}, at = ''): Values => {
    const { tracking = source.tracking, ...rest } = value;
    if (tracking !== source.tracking) throw new Error(`${at}/tracking`);
    const merged = Object.fromEntries(
      Object.entries(rest).map(([key, child]) => {
        if (!Array.isArray(child)) return [key, child];
        const list = `${at}/${key}`;
        const from = source[key];
        const items = child.filter(isValues).map((item, index) => {
          const origin = origins[list]?.[index];
          if (origin === undefined) throw new Error(`${list}/${index}`);
          const held =
            origin === null || !Array.isArray(from) ? undefined : from[origin];
          return merge(item, held, `${list}/${index}`);
        });
        return [key, items];
      })
    );
    return tracking === undefined ? merged : { ...merged, tracking };
  };
  return merge(next, stored);
};

let stored: Values;
let saves: Save[];
let held: Promise<void> | undefined;

const document = () => ({
  _sys: { path: PATH, revision: JSON.stringify(stored) },
  _values: stored,
});
const answer = (query: string, variables: Save) => {
  if (!query.includes('updateDocument'))
    return { data: { document: document() } };
  saves.push(variables);
  const { params, baseRef, blockOrigins = {} } = variables;
  if (baseRef !== JSON.stringify(stored)) {
    return { errors: [{ message: 'Old.', extensions: { code: 'CONFLICT' } }] };
  }
  stored = mergeSave(params, stored, blockOrigins);
  return { data: { updateDocument: document() } };
};

const config = asResolvedConfig({
  plugins: [
    definePlugin({
      name: 'test:tinacloud',
      provides: ['content'],
      client: async () => ({
        default: {
          slice: createTinaCloudContentSlice({
            clientId: 'abc',
            getToken: async () => 'secret',
          }),
        },
      }),
    }),
    arrayFieldPlugin,
    stringFieldPlugin,
  ],
  schema: { collections: [collection] },
});

let queryClient: QueryClient;
const page = (path: string) => (
  <TinaProvider config={config} queryClient={queryClient}>
    <DocumentScope collection={collection} path={path}>
      <DocumentForm key={path} />
    </DocumentScope>
    <Toaster />
  </TinaProvider>
);
const openDocument = () => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(page(PATH));
};

const listNamed = async (name: string) =>
  screen.findByRole('group', { name: new RegExp(`^${name}`) });
const act = async (list: string, item: number, action: string) => {
  const cards = Array.from((await listNamed(list)).children).filter((child) =>
    child.hasAttribute('data-array-item')
  );
  const trigger = cards[item].querySelector('[aria-label^="Actions for"]');
  if (!trigger) throw new Error(`No actions on item ${item} of ${list}.`);
  await userEvent.click(trigger);
  await userEvent.click(
    await screen.findByRole('menuitem', { name: new RegExp(`^${action}`) })
  );
};
const save = async () => {
  const before = saves.length;
  await userEvent.click(
    await screen.findByRole('button', { name: /^Save( Document)?$/ })
  );
  await waitFor(() => expect(saves).toHaveLength(before + 1));
  return saves[before];
};
const saved = () =>
  waitFor(() =>
    expect(useFormStore.getState().saves[toFormId(PATH)]?.phase).toBe('saved')
  );

beforeEach(() => {
  localStorage.clear();
  saves = [];
  held = undefined;
  stored = {
    title: 'Hello',
    blocks: [
      { _template: 'cta', label: 'A', tracking: 'a' },
      {
        _template: 'cta',
        label: 'B',
        items: [
          { text: 'one', tracking: '1' },
          { text: 'two', tracking: '2' },
        ],
        tracking: 'b',
      },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith(TINACLOUD_IDENTITY_URL)) {
        return Response.json({ defaultBranch: 'main' });
      }
      const { query, variables } = JSON.parse(String(init?.body));
      if (query.includes('updateDocument') && held) {
        saves.push(variables);
        await held;
        saves.pop();
      }
      return Response.json(answer(query, variables));
    })
  );
});

afterEach(() => {
  useFormStore.getState().removeForm(toFormId(PATH));
  useFormStore.setState({ saves: {} });
  vi.unstubAllGlobals();
});

describe('Blocks saved to TinaCloud from the form', () => {
  it('keep their own undeclared fields over a deletion, an insertion and later saves', async () => {
    openDocument();
    await act('Blocks', 0, 'Remove');
    const picker = await openBlockPicker(await listNamed('Blocks'));
    await userEvent.click(within(picker).getByRole('button', { name: /CTA/ }));
    await userEvent.type(
      await screen.findByRole('textbox', { name: /^Label/ }),
      'New'
    );
    expect((await save()).blockOrigins?.['/blocks']).toEqual([1, null]);
    await saved();
    expect(stored.blocks).toMatchObject([
      {
        label: 'B',
        tracking: 'b',
        items: [{ tracking: '1' }, { tracking: '2' }],
      },
      { label: 'New' },
    ]);
    expect(JSON.stringify(stored)).not.toContain('"a"');
    expect(JSON.stringify(stored)).not.toContain('__tina');

    await act('Blocks', 1, 'Move up');
    await save();
    await waitFor(() =>
      expect(stored.blocks).toMatchObject([
        { label: 'New' },
        { label: 'B', tracking: 'b' },
      ])
    );
    await saved();
    await act('Blocks', 0, 'Remove');
    await save();
    await waitFor(() =>
      expect(stored.blocks).toMatchObject([{ label: 'B', tracking: 'b' }])
    );
  });

  it('give a duplicate none, after a remount of the form', async () => {
    const first = openDocument();
    await act('Blocks', 1, 'Duplicate');
    first.unmount();
    openDocument();
    await listNamed('Blocks');
    expect((await save()).blockOrigins).toEqual({
      '/blocks': [0, 1, null],
      '/blocks/1/items': [0, 1],
      '/blocks/2/items': [null, null],
    });
    await saved();
    expect(stored.blocks).toEqual([
      { _template: 'cta', label: 'A', tracking: 'a' },
      expect.objectContaining({ label: 'B', tracking: 'b' }),
      {
        _template: 'cta',
        label: 'B',
        items: [{ text: 'one' }, { text: 'two' }],
      },
    ]);
  });

  it('wait for Resume when the document changed since it opened', async () => {
    openDocument();
    await act('Blocks', 0, 'Remove');
    const [a, b] = stored.blocks as Values[];
    stored = { title: 'Theirs', blocks: [a, { ...b, label: 'Theirs' }] };
    await save();
    const theirs = stored;
    await userEvent.click(
      await screen.findByRole('button', { name: /Resume/ })
    );
    expect(stored).toBe(theirs);
    expect((await save()).blockOrigins).toMatchObject({ '/blocks': [1] });
    await saved();
    expect(stored).toMatchObject({
      title: 'Theirs',
      blocks: [{ label: 'B', tracking: 'b' }],
    });
  });

  const editLabel = async (label: string) => {
    const view = openDocument();
    await userEvent.click(
      await screen.findByRole('button', { name: /^Item 1:/ })
    );
    const input = await screen.findByRole('textbox', { name: /^Label/ });
    await userEvent.clear(input);
    await userEvent.type(input, label);
    return view;
  };
  const resume = async () =>
    userEvent.click(await screen.findByRole('button', { name: 'Resume' }));

  it('know a new block that the editor changes while its first save runs', async () => {
    openDocument();
    const picker = await openBlockPicker(await listNamed('Blocks'));
    await userEvent.click(within(picker).getByRole('button', { name: /CTA/ }));
    const input = await screen.findByRole('textbox', { name: /^Label/ });
    await userEvent.type(input, 'New');
    let release = () => {};
    held = new Promise((resolve) => {
      release = resolve;
    });
    expect((await save()).blockOrigins?.['/blocks']).toEqual([0, 1, null]);
    await userEvent.type(input, ' typed');
    expect(input).toBeInTheDocument();
    release();
    held = undefined;
    await waitFor(() => expect(stored.blocks).toHaveLength(3));
    await waitFor(() =>
      expect(useFormStore.getState().forms[toFormId(PATH)]?.revision).toBe(
        JSON.stringify(stored)
      )
    );
    expect(input).toHaveValue('New typed');
    expect((await save()).blockOrigins?.['/blocks']).toEqual([0, 1, 2]);
  });

  it('take the undeclared fields that the document holds at Resume', async () => {
    await editLabel('Click');
    const [a, b] = stored.blocks as Values[];
    stored = { ...stored, blocks: [{ ...a, tracking: 'new' }, b] };
    await save();
    await resume();
    await save();
    await saved();
    expect(stored.blocks).toMatchObject([
      { label: 'Click', tracking: 'new' },
      { label: 'B', tracking: 'b' },
    ]);
  });

  const REFUSED = 'Your edits can’t be resumed on this version.';
  const refuseResume = async () => {
    const view = await editLabel('Click');
    const [a, b] = stored.blocks as Values[];
    const theirs = { ...a, label: 'Theirs', tracking: 'new' };
    stored = { ...stored, blocks: [theirs, b] };
    await save();
    await resume();
    await screen.findByText(REFUSED);
    return view;
  };

  it('keep waiting when Resume cannot place them', async () => {
    await refuseResume();
    expect(screen.queryByText(/Your changes are back/)).toBeNull();
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeVisible();
    const { forms, waiting } = useFormStore.getState();
    expect(forms[toFormId(PATH)]?.values).toMatchObject({
      blocks: [{ label: 'Theirs' }, { label: 'B' }],
    });
    expect(waiting[toFormId(PATH)]).toHaveLength(1);
  });

  it('take the refusal away when the editor discards them', async () => {
    await refuseResume();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Discard' })
    );
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: /Discard/,
      })
    );
    await waitFor(() => expect(screen.queryByText(REFUSED)).toBeNull());
  });

  it('take the refusal away when the editor leaves the document', async () => {
    const view = await refuseResume();
    view.rerender(page('content/posts/other.md'));
    await waitFor(() => expect(screen.queryByText(REFUSED)).toBeNull());
  });
});
