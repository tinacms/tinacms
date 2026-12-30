import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from '@tinacms/ui/components/sonner';
import { use } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentForm } from '../../../admin/document-form';
import { DocumentScope } from '../../../admin/document-scope';
import { asResolvedConfig, type ResolvedConfig } from '../../../config';
import type { BlockOrigins } from '../../../core/content/contract';
import { defineHook, defineHooksPlugin } from '../../../core/form/hooks';
import { definePlugin } from '../../../core/plugin';
import type { CollectionSchema } from '../../../core/schema/types';
import { FormScopeContext } from '../../../editor/context';
import { TinaProvider } from '../../../editor/index';
import { toFormId, useFormStore } from '../../../form/form-store';
import { t } from '../../../index';
import { LevelHead } from '../../../test/level-head';
import { openBlockPicker } from '../../../test/open-block-picker';
import arrayFieldPlugin from '../../fields/array/array-field.plugin';
import objectFieldPlugin from '../../fields/object/object-field.plugin';
import stringFieldPlugin from '../../fields/string/string-field.plugin';
import { TINACLOUD_IDENTITY_URL } from '../client';
import { createTinaCloudContentSlice } from './tinacloud-content.client';

const PATH = 'content/posts/hello.md';
const collapsible: CollectionSchema = {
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

const reverse = defineHook('test:reverse', () => ({
  beforeSave: (document) => ({
    ...document,
    blocks: [...(document.blocks as unknown[])].reverse(),
  }),
}));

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
let respond: (query: string, variables: Save) => unknown;

const storedEntry = () => ({
  _sys: { path: PATH, revision: JSON.stringify(stored) },
  _values: stored,
});
const answer = (query: string, variables: Save) => {
  if (!query.includes('updateDocument'))
    return { data: { document: storedEntry() } };
  saves.push(variables);
  const { params, baseRef, blockOrigins = {} } = variables;
  if (baseRef !== JSON.stringify(stored)) {
    return { errors: [{ message: 'Old.', extensions: { code: 'CONFLICT' } }] };
  }
  stored = mergeSave(params, stored, blockOrigins);
  return { data: { updateDocument: storedEntry() } };
};

const configs = new Map<CollectionSchema, ResolvedConfig>();
const configFor = (collection: CollectionSchema) => {
  const known = configs.get(collection);
  if (known) return known;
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
      defineHooksPlugin('test:hooks', [reverse]),
      arrayFieldPlugin,
      objectFieldPlugin,
      stringFieldPlugin,
    ],
    schema: { collections: [collection] },
  });
  configs.set(collection, config);
  return config;
};

const HeadOnceLoaded = () => (use(FormScopeContext) ? <LevelHead /> : null);

let queryClient: QueryClient;
const page = (path: string, collection: CollectionSchema = collapsible) => (
  <TinaProvider config={configFor(collection)} queryClient={queryClient}>
    <DocumentScope collection={collection} path={path}>
      <HeadOnceLoaded />
      <DocumentForm key={path} />
    </DocumentScope>
    <Toaster />
  </TinaProvider>
);
const openDocument = (collection?: CollectionSchema) => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(page(PATH, collection));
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
  respond = answer;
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
      return Response.json(respond(query, variables));
    })
  );
});

afterEach(() => {
  useFormStore.getState().removeForm(toFormId(PATH));
  useFormStore.setState({ saves: {} });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
    stored = { title: 'Theirs', blocks: [a, { ...b, extra: 'theirs' }] };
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
      blocks: [{ label: 'B', tracking: 'b', extra: 'theirs' }],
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

  it('keep edits waiting when a replacement has the same label but different tracking', async () => {
    await editLabel('Click');
    const [a, b] = stored.blocks as Values[];
    stored = { ...stored, blocks: [{ ...a, tracking: 'new' }, b] };
    await save();
    await resume();
    expect(await screen.findByText(REFUSED)).toBeVisible();
    expect(useFormStore.getState().waiting[toFormId(PATH)]).toHaveLength(1);
    expect(saves).toHaveLength(1);
    expect(stored.blocks).toMatchObject([
      { label: 'A', tracking: 'new' },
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

  const levels: CollectionSchema = {
    ...collapsible,
    fields: collapsible.fields.map((field) =>
      field.name === 'blocks' ? { ...field, display: undefined } : field
    ),
  };
  const addBlock = async (label: string) => {
    const picker = await openBlockPicker(await listNamed('Blocks'));
    await userEvent.click(within(picker).getByRole('button', { name: /CTA/ }));
    await userEvent.type(
      await screen.findByRole('textbox', { name: /^Label/ }),
      label
    );
  };

  const discard = async () => {
    await userEvent.click(
      await screen.findByRole('button', { name: 'Discard' })
    );
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: /Discard/,
      })
    );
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

  it('can be copied after Resume is refused', async () => {
    await refuseResume();
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValue();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Copy my edits' })
    );
    expect(await screen.findByText('Your edits are copied.')).toBeVisible();
    const copied = String(writeText.mock.calls[0]?.[0]);
    expect(JSON.parse(copied)).toMatchObject([
      { title: 'Hello', blocks: [{ label: 'Click' }, { label: 'B' }] },
    ]);
    expect(copied).not.toContain('__tina');
    expect(useFormStore.getState().waiting[toFormId(PATH)]).toHaveLength(1);
  });

  it.each<[string, () => Promise<{ unmount: () => void }>, string[]]>([
    ['an edited block', async () => editLabel('Click'), ['Click', 'B']],
    [
      'a new block',
      async () => {
        const view = openDocument(levels);
        await addBlock('New');
        return view;
      },
      ['A', 'B', 'New'],
    ],
  ])(
    'can be copied and discarded from a refused draft that is older than the marks, with %s',
    async (_name, change, labels) => {
      const view = await change();
      view.unmount();
      useFormStore.getState().removeForm(toFormId(PATH));
      const keys = Object.keys(localStorage).filter((key) =>
        localStorage.getItem(key)?.includes('__tina_stored__')
      );
      expect(keys).not.toEqual([]);
      for (const key of keys) {
        const draft: unknown = JSON.parse(
          String(localStorage.getItem(key)),
          (name, value: unknown) =>
            name === '__tina_stored__' ? undefined : value
        );
        localStorage.setItem(key, JSON.stringify(draft));
      }
      const file = stored;
      openDocument();
      await resume();
      const writeText = vi
        .spyOn(navigator.clipboard, 'writeText')
        .mockResolvedValue();
      await userEvent.click(
        await screen.findByRole('button', { name: 'Copy my edits' })
      );
      await waitFor(() => expect(writeText).toHaveBeenCalled());
      expect(JSON.parse(String(writeText.mock.calls[0]?.[0]))).toMatchObject([
        { blocks: labels.map((label) => ({ label })) },
      ]);
      expect(useFormStore.getState().waiting[toFormId(PATH)]).toHaveLength(1);
      await discard();
      await waitFor(() =>
        expect(useFormStore.getState().waiting[toFormId(PATH)] ?? []).toEqual(
          []
        )
      );
      expect(stored).toBe(file);
    }
  );

  it('say so when the clipboard refuses the copy', async () => {
    await refuseResume();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
      new Error('No permission.')
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Copy my edits' })
    );
    expect(await screen.findByText('Couldn’t copy your edits.')).toBeVisible();
  });

  it('take the refusal away when the editor discards them', async () => {
    await refuseResume();
    await discard();
    await waitFor(() => expect(screen.queryByText(REFUSED)).toBeNull());
  });

  it('take the refusal away when the editor leaves the document', async () => {
    const view = await refuseResume();
    view.rerender(page('content/posts/other.md'));
    await waitFor(() => expect(screen.queryByText(REFUSED)).toBeNull());
  });

  const rewriteTitle = () => {
    respond = (query, variables) =>
      answer(query, {
        ...variables,
        params: { ...variables.params, title: 'Rewritten' },
      });
  };

  it('keep a block open that was added after a save of kept edits', async () => {
    const first = openDocument(levels);
    await addBlock('One');
    first.unmount();
    openDocument(levels);
    await listNamed('Blocks');
    await save();
    await saved();
    await addBlock('Two');
    rewriteTitle();
    await save();
    await saved();
    expect(stored.title).toBe('Rewritten');
    expect(await screen.findByRole('textbox', { name: /^Label/ })).toHaveValue(
      'Two'
    );
  });

  it('keep a block open that was added between a failed save and one that rewrites the form', async () => {
    openDocument(levels);
    await addBlock('One');
    respond = (query, variables) => {
      if (!query.includes('updateDocument')) return answer(query, variables);
      saves.push(variables);
      return { errors: [{ message: 'Down.' }] };
    };
    await save();
    await waitFor(() =>
      expect(useFormStore.getState().saves[toFormId(PATH)]?.phase).toBe(
        'failed'
      )
    );
    await userEvent.click(
      within(screen.getByRole('navigation', { name: 'Location' })).getByRole(
        'button',
        { name: /Hello/ }
      )
    );
    await addBlock('Two');
    rewriteTitle();
    await save();
    await saved();
    expect(stored.title).toBe('Rewritten');
    expect(await screen.findByRole('textbox', { name: /^Label/ })).toHaveValue(
      'Two'
    );
  });

  it('do not gain an empty value for a field that the file does not state', async () => {
    stored = { title: 'Hello', blocks: [{ _template: 'cta', tracking: 'a' }] };
    openDocument();
    await userEvent.type(
      await screen.findByRole('textbox', { name: /^Title/ }),
      '!'
    );
    await save();
    await saved();
    expect(stored).toEqual({
      title: 'Hello!',
      blocks: [{ _template: 'cta', tracking: 'a' }],
    });
  });

  it('keep an empty label through two saves, when a hook reverses them and the editor types during the first', async () => {
    const collection: CollectionSchema = {
      ...collapsible,
      hooks: [reverse()],
      fields: [
        t.array({
          name: 'blocks',
          label: 'Blocks',
          fields: [
            t.string({ name: 'label', label: 'Label' }),
            t.string({ name: 'link', label: 'Link' }),
          ],
        }),
      ],
    };
    stored = { blocks: [{ label: '', link: '/a' }, { link: '/b' }] };
    openDocument(collection);
    await userEvent.click(
      await screen.findByRole('button', { name: /^Item 2/ })
    );
    const link = await screen.findByRole('textbox', { name: /^Link/ });
    await userEvent.type(link, '1');
    let release = () => {};
    held = new Promise((resolve) => {
      release = resolve;
    });
    await save();
    await userEvent.type(link, '2');
    release();
    held = undefined;
    await waitFor(() =>
      expect(stored.blocks).toEqual([
        { link: '/b1' },
        { label: '', link: '/a' },
      ])
    );
    await waitFor(() =>
      expect(useFormStore.getState().forms[toFormId(PATH)]?.revision).toBe(
        JSON.stringify(stored)
      )
    );
    await save();
    await waitFor(() =>
      expect(stored.blocks).toEqual([
        { link: '/b12' },
        { label: '', link: '/a' },
      ])
    );
  });

  it('show an unknown block without its mark', async () => {
    stored = {
      title: 'Hello',
      blocks: [{ _template: 'gone', label: 'Old', items: [{ text: 'x' }] }],
    };
    openDocument();
    await userEvent.click(
      await screen.findByRole('button', { name: /^Item 1:/ })
    );
    expect(await screen.findByText(/"_template": "gone"/)).toBeVisible();
    expect(document.body.textContent).not.toContain('__tina_stored__');
  });
});
