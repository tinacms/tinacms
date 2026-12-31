import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type BlockOrigins,
  ContentError,
  DocumentValidationError,
  parseFieldErrors,
  UnplacedValidationError,
} from '../core/content/contract';
import { type FieldAddress, toFieldAddress } from '../core/field/address';
import { resolveFieldPlugins } from '../core/field/registry';
import { documentValuesOf } from '../core/form/document-values';
import type { FormHooks } from '../core/form/hooks';
import { ingestShape } from '../core/form/ingest';
import { createServerSave } from '../core/form/server-hooks';
import {
  AmbiguousItemsError,
  captureListItems,
  duplicateItem,
  savedIndexIn,
} from '../core/form/stored-items';
import { documentShapeOf } from '../core/schema/children';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { readDraft } from '../form/drafts';
import {
  syncDrafts,
  toFormId,
  toFormValues,
  useFormStore,
} from '../form/form-store';
import { t } from '../index';
import arrayFieldPlugin from '../plugins/fields/array/array-field.plugin';
import objectFieldPlugin from '../plugins/fields/object/object-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import type { SaveHandler, SaveOrigin } from './context';
import { saveDocument } from './save-pipeline';

const PATH = 'content/posts/hello.mdx';
const formId = toFormId(PATH);
const blocks = toFieldAddress('blocks');
const title = toFieldAddress('title');

const blocksField = t.array({
  name: 'blocks',
  label: 'Blocks',
  templates: [
    {
      name: 'cta',
      label: 'CTA',
      fields: [
        t.string({ name: 'label', label: 'Label' }),
        t.object({
          name: 'link',
          label: 'Link',
          fields: [t.string({ name: 'url', label: 'URL' })],
        }),
        t.array({
          name: 'items',
          label: 'Items',
          fields: [t.string({ name: 'text', label: 'Text' })],
        }),
      ],
    },
  ],
});
const collection: CollectionSchema = {
  name: 'post',
  format: 'mdx',
  fields: [t.string({ name: 'title', label: 'Title' }), blocksField],
};
const shape = documentShapeOf(collection);
if (!shape) throw new Error('The collection has fields.');

const context = async () => ({
  documentPath: PATH,
  registry: await resolveFieldPlugins([
    arrayFieldPlugin,
    objectFieldPlugin,
    stringFieldPlugin,
  ]),
});

const cta = (label: string, rest: TinaDocument = {}): TinaDocument => ({
  _template: 'cta',
  label,
  ...rest,
});
const STORED = {
  title: 'Hello',
  blocks: [
    cta('A', { tracking: 'a' }),
    cta('B', {
      tracking: 'b',
      link: { url: '/b', rel: 'me' },
      items: [
        { text: '1', id: 'one' },
        { text: '2', id: 'two' },
      ],
    }),
    cta('C'),
  ],
};

const open = async (document: TinaDocument, revision?: string) =>
  useFormStore
    .getState()
    .registerForm(
      formId,
      toFormValues(ingestShape(document, shape, await context(), revision)),
      undefined,
      revision
    );

const listAt = (address: FieldAddress): TinaDocument[] => {
  const value = useFormStore.getState().forms[formId]?.values[address];
  return Array.isArray(value) ? value : [];
};
const edit = (change: (items: TinaDocument[]) => TinaDocument[]) =>
  useFormStore
    .getState()
    .setFieldValue(formId, blocks, change(structuredClone(listAt(blocks))));

interface Sent {
  document: TinaDocument;
  origin: SaveOrigin | undefined;
}

let version = 1;
const save = async (hooks: readonly FormHooks[] = []): Promise<Sent> => {
  const sent: Sent[] = [];
  await saveDocument(
    {
      formId,
      path: PATH,
      collection,
      hooks,
      registry: (await context()).registry,
      validators: new Map(),
    },
    () => undefined,
    {
      write: (document, origin) => {
        sent.push({ document, origin });
        version += 1;
        return { document, revision: `r${version}` };
      },
    }
  );
  return sent[0];
};

const LOST = { code: 'untraceable-items' };

beforeEach(async () => {
  version = 1;
  localStorage.clear();
  await open(STORED, 'r1');
});

afterEach(() => {
  useFormStore.getState().removeForm(formId);
  vi.restoreAllMocks();
});

describe('The origins of a save', () => {
  it('name the stored place of every item, and write no mark', async () => {
    useFormStore.getState().setFieldValue(formId, title, 'New');
    expect(await save()).toEqual({
      document: { ...STORED, title: 'New' },
      origin: {
        baseRef: 'r1',
        blockOrigins: { '/blocks': [0, 1, 2], '/blocks/1/items': [0, 1] },
      },
    });
  });

  it('tell a deletion plus an insertion of one template from an edit', async () => {
    edit(([, b, c]) => [b, c, cta('A', { items: [{ text: 'x' }] })]);
    expect((await save()).origin?.blockOrigins).toEqual({
      '/blocks': [1, 2, null],
      '/blocks/0/items': [0, 1],
      '/blocks/2/items': [null],
    });
  });

  it('follow nested items that move and change with their parent', async () => {
    edit(([a, b, c]) => {
      const [one, two] = b.items as TinaDocument[];
      return [
        c,
        {
          ...b,
          label: 'B2',
          items: [{ text: 'new' }, { ...two, text: '2x' }, one],
        },
        a,
      ];
    });
    expect((await save()).origin?.blockOrigins).toMatchObject({
      '/blocks': [2, 1, 0],
      '/blocks/1/items': [null, 1, 0],
    });
  });

  it('give a duplicate its declared fields alone', async () => {
    edit(([a, b, c]) => [
      a,
      b,
      duplicateItem(b, blocksField) as TinaDocument,
      c,
    ]);
    const { document, origin } = await save();
    expect(origin?.blockOrigins).toMatchObject({
      '/blocks': [0, 1, null, 2],
      '/blocks/1/items': [0, 1],
      '/blocks/2/items': [null, null],
    });
    expect((document.blocks as TinaDocument[])[1]).toEqual(STORED.blocks[1]);
    expect((document.blocks as TinaDocument[])[2]).toEqual(
      cta('B', { link: { url: '/b' }, items: [{ text: '1' }, { text: '2' }] })
    );
  });

  it('count from the last save on the next one', async () => {
    edit(([, b, c]) => [c, cta('New'), b]);
    await save();
    edit(([c, added, b]) => [b, { ...added, label: 'Newer' }, c]);
    const second = await save();
    expect(second.origin?.baseRef).toBe('r2');
    expect(second.origin?.blockOrigins['/blocks']).toEqual([2, 1, 0]);
    expect(second.origin?.blockOrigins['/blocks/0/items']).toEqual([0, 1]);
    edit(([b]) => [b]);
    const third = await save();
    expect(third.origin?.baseRef).toBe('r3');
    expect(third.origin?.blockOrigins['/blocks']).toEqual([0]);
  });

  it('leave out a list with an item that no origin can describe', async () => {
    const odd = [cta('A'), { _template: 'gone', x: 1 }];
    useFormStore.getState().removeForm(formId);
    await open({ title: 'Hello', blocks: odd }, 'r1');
    useFormStore.getState().setFieldValue(formId, title, 'New');
    const { document, origin } = await save();
    expect(document.blocks).toEqual(odd);
    expect(origin).toEqual({ baseRef: 'r1', blockOrigins: {} });
  });

  it('stay away from a provider that names no revision', async () => {
    useFormStore.getState().removeForm(formId);
    await open(STORED);
    edit(([, b, c]) => [b, c]);
    expect(await save()).toEqual({
      document: { ...STORED, blocks: STORED.blocks.slice(1) },
      origin: undefined,
    });
  });

  it('stay out of the values that previews and validators read', async () => {
    const values = useFormStore.getState().forms[formId]?.values ?? {};
    expect(JSON.stringify(values)).toContain('__tina_stored__');
    for (const audience of ['preview', 'validation'] as const) {
      const read = documentValuesOf(
        values,
        shape.fields,
        await context(),
        audience
      );
      expect(JSON.stringify(read)).not.toContain('__tina_stored__');
    }
  });
});

describe('The origins of a save with beforeSave hooks', () => {
  const originsWith = async (
    change: (items: TinaDocument[]) => TinaDocument[]
  ) => {
    const seen: string[] = [];
    const { document, origin } = await save([
      {
        beforeSave: (value) => {
          seen.push(JSON.stringify(value));
          expect(value).toEqual(expect.objectContaining({ title: 'New' }));
          return { ...value, blocks: change(value.blocks as TinaDocument[]) };
        },
      },
    ]);
    expect(seen.join()).not.toContain('__tina_stored__');
    return { document, origins: origin?.blockOrigins };
  };
  beforeEach(() => useFormStore.getState().setFieldValue(formId, title, 'New'));

  it('follow items that a hook moves, spreads and adds', async () => {
    const { origins } = await originsWith(([a, b, c]) => [
      cta('Hook'),
      { ...c, label: 'c' },
      b,
      a,
    ]);
    expect(origins).toMatchObject({
      '/blocks': [null, 2, 1, 0],
      '/blocks/2/items': [0, 1],
    });
  });

  it('survive a hook that deep-copies a list without a change', async () => {
    const { origins } = await originsWith((items) => structuredClone(items));
    expect(origins).toMatchObject({ '/blocks': [0, 1, 2] });
  });

  it('are not sent when a hook rebuilds an item that holds undeclared fields', async () => {
    await expect(
      originsWith((items) => structuredClone(items).reverse())
    ).rejects.toMatchObject(LOST);
  });

  it('are not sent when only the nested items of a rebuilt item hold undeclared fields', async () => {
    const nested = cta('N', { items: [{ text: '1', id: 'one' }] });
    useFormStore.getState().removeForm(formId);
    await open({ title: 'New', blocks: [nested] }, 'r1');
    await expect(
      originsWith((items) => {
        const [copy] = structuredClone(items);
        return [{ ...copy, label: 'edited' }];
      })
    ).rejects.toMatchObject(LOST);
  });

  it('follow two items that read the same and change places', async () => {
    useFormStore.getState().removeForm(formId);
    await open({ title: 'New', blocks: [cta('S'), cta('S')] }, 'r1');
    const { origins } = await originsWith(([first, second]) => [second, first]);
    expect(origins).toMatchObject({ '/blocks': [1, 0] });
  });

  const fromSchema = ({ label, items }: TinaDocument): TinaDocument =>
    cta(`${label}`.trim(), {
      items: ((items ?? []) as TinaDocument[]).map(({ text }) => ({ text })),
    });

  it.each<[string, (items: TinaDocument[]) => TinaDocument[]]>([
    ['every block', (items) => items.map(fromSchema)],
    [
      'only a nested list',
      ([a, b, c]) => [a, { ...b, items: fromSchema(b).items }, c],
    ],
  ])('are not sent when a hook builds %s again', async (_name, change) => {
    await expect(originsWith(change)).rejects.toMatchObject(LOST);
  });

  it('keep a new item, a copy and a rebuilt item with nothing to lose as new', async () => {
    const { origins } = await originsWith(([a, b, c]) => [
      cta('Hook'),
      a,
      b,
      fromSchema(b),
      fromSchema(c),
    ]);
    expect(origins).toMatchObject({ '/blocks': [null, 0, 1, null, null] });
  });

  it('follow a list that a hook reorders in place', async () => {
    const { document, origin } = await save([
      {
        beforeSave: (value) => {
          (value.blocks as TinaDocument[]).reverse();
          return value;
        },
      },
    ]);
    expect(document.blocks).toMatchObject([
      { label: 'C' },
      { label: 'B' },
      { label: 'A' },
    ]);
    expect(origin?.blockOrigins).toMatchObject({ '/blocks': [2, 1, 0] });
  });
});

describe('The origins of a save through server hooks', () => {
  const serverSave = async (
    beforeSave: (document: TinaDocument) => TinaDocument,
    value: TinaDocument,
    blockOrigins: BlockOrigins,
    file?: { document: TinaDocument; revision: string },
    forged: Record<string, unknown> = {}
  ) => {
    const write = vi.fn(async (input: { value: TinaDocument }) => ({
      path: PATH,
      document: input.value,
      revision: 'r2',
    }));
    const hooked = { ...collection, hooks: [{ name: 'order' }] };
    const run = createServerSave({
      hooks: new Map([['order', () => ({ beforeSave })]]),
      validators: new Map(),
      stored: new Map(),
      collections: [hooked],
      write,
      ...(file ? { read: async () => ({ path: PATH, ...file }) } : {}),
    });
    const input = {
      collection: 'post',
      path: PATH,
      value,
      baseRef: 'r1',
      blockOrigins,
      ...forged,
    };
    const result = await run(input, null).catch((cause: unknown) => {
      expect(write).not.toHaveBeenCalled();
      throw cause;
    });
    return { sent: write.mock.calls[0][0], result };
  };
  const [a, b, c] = STORED.blocks;
  const sentOrigins = {
    '/blocks': [1, null, 0],
    '/blocks/0/items': [1, 0],
    '/blocks/1/items': [],
    '/blocks/2/items': [],
  };

  it('pass through when no hook changes the document', async () => {
    const { sent, result } = await serverSave(
      (document) => structuredClone(document),
      { title: 'Hello', blocks: [b, c, a] },
      sentOrigins
    );
    expect(sent).toMatchObject({ baseRef: 'r1', blockOrigins: sentOrigins });
    expect(result.entry.revision).toBe('r2');
    expect(result.itemMoves).toBeUndefined();
  });

  it('follow what a hook moves, and tell the editor where it went', async () => {
    const { sent, result } = await serverSave(
      (document) => ({
        ...document,
        blocks: [cta('Hook'), ...(document.blocks as TinaDocument[]).reverse()],
      }),
      { title: 'Hello', blocks: [b, c, a] },
      sentOrigins
    );
    expect(sent).toMatchObject({
      blockOrigins: {
        '/blocks': [null, 0, null, 1],
        '/blocks/3/items': [1, 0],
      },
    });
    expect(result.itemMoves).toMatchObject({ '/blocks': [null, 2, 1, 0] });
  });

  it('follow a list that a hook reorders in place', async () => {
    const { sent, result } = await serverSave(
      (document) => {
        (document.blocks as TinaDocument[]).reverse();
        return document;
      },
      { title: 'Hello', blocks: [b, c, a] },
      sentOrigins
    );
    expect(sent).toMatchObject({
      value: { blocks: [{ label: 'A' }, { label: 'C' }, { label: 'B' }] },
      blockOrigins: { '/blocks': [0, null, 1], '/blocks/2/items': [1, 0] },
    });
    expect(result.itemMoves).toMatchObject({ '/blocks': [2, 1, 0] });
  });

  const relabel = (document: TinaDocument): TinaDocument => ({
    ...document,
    blocks: (document.blocks as TinaDocument[]).map(({ label }) =>
      cta(`${label}!`)
    ),
  });
  const plain = { blocks: [cta('A'), cta('B')] };
  const hidden = { blocks: [cta('A', { tracking: 'a' }), cta('B')] };
  const inPlace = { '/blocks': [0, 1] };

  it('call built items new when the file holds nothing to lose', async () => {
    const { sent } = await serverSave(relabel, plain, inPlace, {
      document: plain,
      revision: 'r1',
    });
    expect(sent).toMatchObject({ blockOrigins: { '/blocks': [null, null] } });
  });

  it.each<[string, Record<string, unknown>]>([
    ['no hint', {}],
    ['an empty hint', { heldItems: [] }],
    ['a hint that names another item', { heldItems: ['/blocks/1'] }],
    ['a hint that is not a list', { heldItems: false }],
    ['origins that call every item new', { blockOrigins: {} }],
  ])(
    'are refused from what the file holds, with %s from the browser',
    async (_name, forged) => {
      await expect(
        serverSave(
          relabel,
          plain,
          inPlace,
          { document: hidden, revision: 'r1' },
          forged
        )
      ).rejects.toMatchObject(LOST);
    }
  );

  // An assistant sends the revision and no origins.
  it('are not needed for a save with a revision, unless the file holds a field to lose', async () => {
    const none = { blockOrigins: undefined };
    const { sent } = await serverSave(
      relabel,
      plain,
      {},
      { document: plain, revision: 'r1' },
      none
    );
    expect(sent).toMatchObject({ baseRef: 'r1', value: relabel(plain) });
    expect(sent).not.toHaveProperty('blockOrigins');
    await expect(
      serverSave(relabel, plain, {}, { document: hidden, revision: 'r1' }, none)
    ).rejects.toMatchObject(LOST);
  });

  it('are kept from an empty row, which has no field to lose', async () => {
    const document = { blocks: [null, cta('A')] };
    const { sent } = await serverSave(
      ({ blocks }) => ({ blocks: [...(blocks as unknown[]), cta('New')] }),
      document,
      {},
      { document, revision: 'r1' }
    );
    expect(sent.value).toEqual({ blocks: [null, cta('A'), cta('New')] });
  });

  it('are refused when the server cannot read the file', async () => {
    await expect(serverSave(relabel, plain, inPlace)).rejects.toMatchObject(
      LOST
    );
  });

  it('are a conflict when the file is at another revision', async () => {
    await expect(
      serverSave(relabel, plain, inPlace, { document: plain, revision: 'r2' })
    ).rejects.toMatchObject({ code: 'conflict' });
  });

  it('keep an item that a hook adds as new', async () => {
    const { sent } = await serverSave(
      (document) => ({
        ...document,
        blocks: [...(document.blocks as TinaDocument[]), cta('Hook')],
      }),
      { title: 'Hello', blocks: [b, c, a] },
      sentOrigins
    );
    expect(sent).toMatchObject({
      blockOrigins: { '/blocks': [1, null, 0, null] },
    });
  });

  it('are refused when a hook rebuilds an item whose nested items hold undeclared fields', async () => {
    const document = {
      title: 'Hello',
      blocks: [cta('N', { items: [{ text: '1', id: 'one' }] })],
    };
    await expect(
      serverSave(
        (value) => {
          const [copy] = structuredClone(value.blocks as TinaDocument[]);
          return { ...value, blocks: [{ ...copy, label: 'edited' }] };
        },
        document,
        { '/blocks': [0], '/blocks/0/items': [0] },
        { document, revision: 'r1' }
      )
    ).rejects.toMatchObject(LOST);
  });

  const rebuilt = (document: TinaDocument): TinaDocument => ({
    ...document,
    blocks: (document.blocks as TinaDocument[]).map(({ label, items }) =>
      cta(`${label}!`, {
        items: ((items ?? []) as TinaDocument[]).map(({ text }) => ({ text })),
      })
    ),
  });

  it('are refused when a client hook removed the undeclared fields and a server hook builds the block again', async () => {
    useFormStore.getState().removeForm(formId);
    await open({ title: 'Hello', blocks: [a] }, 'r1');
    const { document, origin } = await save([
      {
        beforeSave: (value) => ({
          ...value,
          blocks: (value.blocks as TinaDocument[]).map(
            ({ tracking, ...item }) => item
          ),
        }),
      },
    ]);
    expect(origin?.blockOrigins).toMatchObject({ '/blocks': [0] });
    await expect(
      serverSave(rebuilt, document, origin?.blockOrigins ?? {}, {
        document: { title: 'Hello', blocks: [a] },
        revision: 'r1',
      })
    ).rejects.toMatchObject(LOST);
  });

  it('call a block new that a server hook builds again from a new one', async () => {
    const { sent } = await serverSave(
      (document) => {
        const [first, second] = document.blocks as TinaDocument[];
        return { ...document, blocks: [first, cta(`${second.label}!`)] };
      },
      { title: 'Hello', blocks: [a, cta('New')] },
      { '/blocks': [0, null] }
    );
    expect(sent).toMatchObject({ blockOrigins: { '/blocks': [0, null] } });
  });

  it.each<[string, string, TinaDocument]>([
    ['are refused', 'holds', { id: '1' }],
    ['call the items new', 'does not hold', {}],
  ])(
    '%s of a nested list with no origins that a hook builds again, when the file %s a field to lose',
    async (outcome, _holds, extra) => {
      const items = (rest: TinaDocument) => [{ text: '1', ...rest }];
      const run = serverSave(
        (document) => {
          const [first, second] = document.blocks as TinaDocument[];
          return {
            ...document,
            blocks: [second, { ...first, items: [{ text: '1!' }] }],
          };
        },
        { blocks: [cta('B', { items: items({}) }), cta('A')] },
        { '/blocks': [1, 0] },
        {
          document: { blocks: [cta('A'), cta('B', { items: items(extra) })] },
          revision: 'r1',
        }
      );
      if (outcome === 'are refused') {
        await expect(run).rejects.toMatchObject(LOST);
        return;
      }
      expect((await run).sent).toHaveProperty('blockOrigins', {
        '/blocks': [0, 1],
        '/blocks/1/items': [null],
      });
    }
  );

  it('call the items new of a list that only the server hook adds', async () => {
    const { sent } = await serverSave(
      (document) => ({
        ...document,
        blocks: (document.blocks as TinaDocument[]).map((item) => ({
          ...item,
          items: [{ text: 'new' }],
        })),
      }),
      { blocks: [cta('A')] },
      { '/blocks': [0] }
    );
    expect(sent).toHaveProperty('blockOrigins', {
      '/blocks': [0],
      '/blocks/0/items': [null],
    });
  });

  it('keep the editor right on the save after one', async () => {
    let round = 0;
    const target = {
      formId,
      path: PATH,
      collection,
      hooks: [],
      registry: (await context()).registry,
      validators: new Map(),
    };
    const saved: (SaveOrigin | undefined)[] = [];
    const run = () =>
      saveDocument(target, () => undefined, {
        write: async (document, origin) => {
          saved.push(origin);
          round += 1;
          const { result } = await serverSave(
            (value) => ({
              ...value,
              blocks: [...(value.blocks as TinaDocument[])].reverse(),
            }),
            document,
            origin?.blockOrigins ?? {}
          );
          return { ...result.entry, itemMoves: result.itemMoves };
        },
      });
    useFormStore.getState().setFieldValue(formId, title, 'New');
    await run();
    expect(listAt(blocks).map(({ label }) => label)).toEqual(['C', 'B', 'A']);
    edit(([, second, third]) => [second, third]);
    await run();
    expect(round).toBe(2);
    expect(saved[1]?.blockOrigins['/blocks']).toEqual([1, 2]);
  });
});

describe('An item that hooks move out of its place', () => {
  const strip = ({ id, tracking, ...item }: TinaDocument): TinaDocument => ({
    ...item,
    ...(Array.isArray(item.items) ? { items: item.items.map(strip) } : {}),
  });
  const itemsIn = (document: TinaDocument) => document.blocks as TinaDocument[];
  const change =
    (edit: (items: TinaDocument[]) => TinaDocument[]) =>
    (document: TinaDocument): TinaDocument => ({
      ...document,
      blocks: edit(itemsIn(document)),
    });
  const stripAll = change((items) => items.map(strip));

  /** Saves through both sides, and gives what the content provider got. */
  const saveThrough = async (
    stored: TinaDocument[],
    client: ((document: TinaDocument) => TinaDocument)[],
    server: ((document: TinaDocument) => TinaDocument)[],
    byHand: (items: TinaDocument[]) => TinaDocument[] = (items) => items
  ) => {
    useFormStore.getState().removeForm(formId);
    await open({ title: 'Hello', blocks: stored }, 'r1');
    useFormStore.getState().setFieldValue(formId, title, 'New');
    edit(byHand);
    const provider = vi.fn(
      async (input: { value: TinaDocument; blockOrigins?: BlockOrigins }) => ({
        path: PATH,
        document: input.value,
        revision: 'r2',
      })
    );
    const run = createServerSave({
      hooks: new Map(
        server.map((beforeSave, index) => [`${index}`, () => ({ beforeSave })])
      ),
      validators: new Map(),
      stored: new Map(),
      collections: [
        {
          ...collection,
          hooks: server.map((_, name) => ({ name: `${name}` })),
        },
      ],
      read: async () => ({
        path: PATH,
        document: { title: 'Hello', blocks: stored },
        revision: 'r1',
      }),
      write: provider,
    });
    const result = saveDocument(
      {
        formId,
        path: PATH,
        collection,
        hooks: client.map((beforeSave) => ({ beforeSave })),
        registry: (await context()).registry,
        validators: new Map(),
      },
      () => undefined,
      {
        write: async (value, origin) => {
          const { entry } = await run(
            { collection: 'post', path: PATH, value, ...origin },
            null
          );
          return entry;
        },
      }
    );
    return { result, provider };
  };

  type Hook = (document: TinaDocument) => TinaDocument;
  const sidesOf = (move: Hook): [string, Hook[], Hook[]][] => [
    ['client hooks', [stripAll, move], []],
    ['server hooks', [], [stripAll, move]],
    ['a client hook and a server hook', [stripAll], [move]],
  ];
  const lostText = /only the file holds could be lost/;

  const toEmptyList = change(([a, b]) => [
    { ...a, items: [] },
    { ...b, items: a.items },
  ]);
  it.each(sidesOf(toEmptyList))(
    'is refused before the write when %s strip it and move it to an empty list',
    async (_name, client, server) => {
      const { result, provider } = await saveThrough(
        [
          cta('A', { items: [{ text: 'X', id: 'secret' }] }),
          cta('B', { items: [] }),
        ],
        client,
        server
      );
      await expect(result).rejects.toThrow(lostText);
      expect(provider).not.toHaveBeenCalled();
    }
  );

  const replaceFirst = change(([, second]) => [second, cta('X')]);
  it.each(sidesOf(replaceFirst))(
    'is refused before the write when %s strip it and replace an item that reads the same',
    async (_name, client, server) => {
      const { result, provider } = await saveThrough(
        [cta('X', { tracking: '1' }), cta('X', { tracking: '2' })],
        client,
        server
      );
      await expect(result).rejects.toThrow(lostText);
      expect(provider).not.toHaveBeenCalled();
    }
  );

  it('can go to another list when it has no undeclared field', async () => {
    const { result, provider } = await saveThrough(
      [cta('A', { items: [{ text: 'X' }] }), cta('B', { items: [] })],
      [toEmptyList],
      []
    );
    await result;
    expect(provider.mock.calls[0][0].blockOrigins).toEqual({
      '/blocks': [0, 1],
      '/blocks/0/items': [],
      '/blocks/1/items': [null],
    });
  });

  it('can move in its own list on both sides', async () => {
    const reverse = change((items) => [...items].reverse());
    const { result, provider } = await saveThrough(
      [
        cta('X', { tracking: '1' }),
        cta('X', { tracking: '2' }),
        cta('X', { tracking: '3' }),
      ],
      [stripAll, reverse],
      [change(([first, ...rest]) => [...rest, first])]
    );
    await result;
    expect(provider.mock.calls[0][0].blockOrigins).toMatchObject({
      '/blocks': [1, 0, 2],
    });
  });

  // The hook deletes the item and adds one like it in another list.
  const rebuildElsewhere = change(([a, b]) => [
    { ...a, items: [] },
    {
      ...b,
      items: (a.items as TinaDocument[]).map(({ text }) => ({ text })),
    },
  ]);
  it.each<[string, Hook[], Hook[]]>([
    ['a client hook builds', [rebuildElsewhere], []],
    ['a server hook builds', [], [rebuildElsewhere]],
    [
      'a client hook strips it and a server hook builds',
      [stripAll],
      [rebuildElsewhere],
    ],
  ])(
    'is refused before the write when %s it again in another list',
    async (_name, client, server) => {
      const { result, provider } = await saveThrough(
        [
          cta('A', { items: [{ text: 'X', id: 'secret' }] }),
          cta('B', { items: [] }),
        ],
        client,
        server
      );
      await expect(result).rejects.toThrow(lostText);
      expect(provider).not.toHaveBeenCalled();
    }
  );

  it('is new when a server hook builds every item again and the file has nothing to lose', async () => {
    const { result, provider } = await saveThrough(
      [cta('A'), cta('B')],
      [],
      [change((items) => items.map(({ label }) => cta(`${label}!`)))]
    );
    await result;
    expect(provider.mock.calls[0][0].blockOrigins).toEqual({
      '/blocks': [null, null],
    });
  });

  it.each<[string, Hook[], Hook[]]>([
    ['client', [rebuildElsewhere], []],
    ['server', [], [rebuildElsewhere]],
  ])(
    'leaves the edits in the form and in the draft when a %s hook is refused',
    async (_side, client, server) => {
      const stop = syncDrafts();
      const { result } = await saveThrough(
        [
          cta('A', { items: [{ text: 'X', id: 'secret' }] }),
          cta('B', { items: [] }),
        ],
        client,
        server
      );
      await expect(result).rejects.toThrow(lostText);
      stop();
      expect(useFormStore.getState().forms[formId]).toMatchObject({
        status: 'edited',
        values: { title: 'New', blocks: [{ items: [{ text: 'X' }] }, {}] },
      });
      expect(readDraft(formId)?.values).toMatchObject({ title: 'New' });
    }
  );

  it.each<[string, Hook[], Hook[]]>([
    ['client', [replaceFirst], []],
    ['server', [], [replaceFirst]],
  ])(
    'keeps an item of an unknown template from a %s hook that replaces it',
    async (_side, client, server) => {
      const { result, provider } = await saveThrough(
        [{ _template: 'gone', x: 1 }, cta('A')],
        client,
        server
      );
      await expect(result).rejects.toThrow(lostText);
      expect(provider).not.toHaveBeenCalled();
    }
  );

  // The editor deletes and adds blocks by hand, and the hooks only change a label.
  it.each<[string, (items: TinaDocument[]) => TinaDocument[], unknown]>([
    ['deletes', ([, b]) => [b], [1]],
    ['adds', (items) => [...items, cta('New')], [0, 1, null]],
    ['deletes and adds', ([, b]) => [cta('New'), b], [null, 1]],
  ])(
    'does not stop an editor who %s blocks by hand',
    async (_name, byHand, expected) => {
      const relabel = change((items) =>
        items.map((item) => ({ ...item, label: `${item.label}!` }))
      );
      useFormStore.getState().removeForm(formId);
      const { result, provider } = await saveThrough(
        [cta('A', { tracking: 'a' }), cta('B', { tracking: 'b' })],
        [relabel],
        [relabel],
        byHand
      );
      await result;
      expect(provider.mock.calls[0][0].blockOrigins).toMatchObject({
        '/blocks': expected,
      });
    }
  );

  it.each<[string, Hook, unknown]>([
    ['only deletes', change(([, b]) => [b]), [1]],
    ['only adds', change((items) => [...items, cta('New')]), [0, 1, null]],
  ])(
    'does not stop a hook that %s an item with undeclared fields',
    async (_name, hook, expected) => {
      for (const sides of [
        [[hook], []],
        [[], [hook]],
      ]) {
        const { result, provider } = await saveThrough(
          [cta('A', { tracking: 'a' }), cta('B', { tracking: 'b' })],
          sides[0],
          sides[1]
        );
        await result;
        expect(provider.mock.calls[0][0].blockOrigins).toMatchObject({
          '/blocks': expected,
        });
      }
    }
  );
});

describe('The origins of edits typed while a save runs', () => {
  it('count from the document that the save wrote', async () => {
    edit(([, b, c]) => [c, b]);
    await saveDocument(
      {
        formId,
        path: PATH,
        collection,
        hooks: [],
        registry: (await context()).registry,
        validators: new Map(),
      },
      () => undefined,
      {
        write: (document) => {
          edit(([c, b]) => [{ ...b, label: 'typed' }, c]);
          return { document, revision: 'r2' };
        },
      }
    );
    const { document, origin } = await save();
    expect((document.blocks as TinaDocument[])[0].label).toBe('typed');
    expect(origin).toMatchObject({
      baseRef: 'r2',
      blockOrigins: { '/blocks': [1, 0], '/blocks/0/items': [0, 1] },
    });
  });
});

describe('The field errors of a refused save', () => {
  const swap = (document: TinaDocument): TinaDocument => {
    const [first, second, ...rest] = document.blocks as TinaDocument[];
    return {
      ...document,
      blocks: [
        cta('Hook'),
        {
          ...second,
          items: [...((second.items ?? []) as unknown[])].reverse(),
        },
        first,
        ...rest,
      ],
    };
  };
  const refused = (fieldErrors: Record<string, string[]>) =>
    new DocumentValidationError(parseFieldErrors(fieldErrors) ?? {});
  const throughServer = async (cause: Error) => {
    const run = createServerSave({
      hooks: new Map([['swap', () => ({ beforeSave: swap })]]),
      validators: new Map(),
      stored: new Map(),
      collections: [{ ...collection, hooks: [{ name: 'swap' }] }],
      write: () => Promise.reject(cause),
    });
    return run({ collection: 'post', path: PATH, value: STORED }, null);
  };

  it('name the items that the editor sent, after a server hook moved them', async () => {
    await expect(
      throughServer(
        refused({
          'blocks.1.label': ['b'],
          'blocks.1.items.0.text': ['two'],
          'blocks.2.link.url': ['a'],
          title: ['t'],
        })
      )
    ).rejects.toMatchObject({
      fieldErrors: {
        'blocks.1.label': ['b'],
        'blocks.1.items.1.text': ['two'],
        'blocks.0.link.url': ['a'],
        title: ['t'],
      },
    });
  });

  it('become one message when only an item of a server hook is wrong', async () => {
    const save = throughServer(refused({ 'blocks.0.label': ['Too short.'] }));
    await expect(save).rejects.toBeInstanceOf(UnplacedValidationError);
    await expect(save).rejects.toThrow('Too short.');
  });

  it('keeps every message when a server hook adds an invalid item', async () => {
    await expect(
      throughServer(
        refused({ 'blocks.0.label': ['Too short.'], title: ['Required.'] })
      )
    ).rejects.toThrow('Too short. Required.');
  });

  const inForm = async (fieldErrors: Record<string, string[]>) => {
    let code: string | undefined;
    useFormStore.getState().setFieldValue(formId, title, 'New');
    await expect(
      saveDocument(
        {
          formId,
          path: PATH,
          collection,
          hooks: [{ beforeSave: swap }],
          registry: (await context()).registry,
          validators: new Map(),
        },
        () => undefined,
        {
          write: () =>
            Promise.reject(
              new ContentError(
                'validation',
                undefined,
                parseFieldErrors(fieldErrors)
              )
            ),
        }
      ).catch((cause: unknown) => {
        if (cause instanceof ContentError) code = cause.code;
        throw cause;
      })
    ).rejects.toBeInstanceOf(ContentError);
    const { forms, saves } = useFormStore.getState();
    const scope = forms[formId];
    return {
      code,
      errors: scope?.status === 'edited' ? scope.errors : undefined,
      phase: saves[formId],
    };
  };

  it('show on the items of the form, after a client hook moved them', async () => {
    const { errors } = await inForm({
      'blocks.1.items.0.text': ['two'],
      'blocks.2.label': ['a'],
    });
    expect(errors).toEqual({
      'blocks.1.items.1.text': ['two'],
      'blocks.0.label': ['a'],
    });
  });

  it('keeps every message when a client hook adds an invalid item', async () => {
    const { phase } = await inForm({
      'blocks.0.label': ['Too short.'],
      title: ['Required.'],
    });
    expect(phase).toMatchObject({
      phase: 'failed',
      message: 'Too short. Required.',
    });
  });

  it('show as one message when only an item of a client hook is wrong', async () => {
    const { code, errors, phase } = await inForm({
      'blocks.0.label': ['Too short.'],
    });
    expect(code).toBe('unplaced-validation');
    expect(errors).toEqual({});
    expect(phase).toMatchObject({ phase: 'failed', message: 'Too short.' });
  });
});

describe('A document with more than one list', () => {
  const wide: CollectionSchema = {
    name: 'post',
    format: 'mdx',
    fields: [
      ...collection.fields,
      { ...blocksField, name: 'asides' },
      t.array({ name: 'tags', of: t.string({ name: 'tag' }) }),
    ],
  };
  const wideShape = documentShapeOf(wide);
  if (!wideShape) throw new Error('The collection has fields.');
  const asides = toFieldAddress('asides');

  const openWide = async (document: TinaDocument, revision?: string) => {
    useFormStore.getState().removeForm(formId);
    useFormStore
      .getState()
      .registerForm(
        formId,
        toFormValues(
          ingestShape(document, wideShape, await context(), revision)
        ),
        undefined,
        revision
      );
  };
  const saveWide = async (
    write: SaveHandler,
    hooks: readonly FormHooks[] = []
  ) =>
    saveDocument(
      {
        formId,
        path: PATH,
        collection: wide,
        hooks,
        registry: (await context()).registry,
        validators: new Map(),
      },
      () => undefined,
      { write }
    );
  const throughServer =
    (
      beforeSave: (document: TinaDocument) => TinaDocument,
      stored: (document: TinaDocument) => TinaDocument = (document) => document
    ): SaveHandler =>
    async (value, origin) => {
      const run = createServerSave({
        hooks: new Map([['hook', () => ({ beforeSave })]]),
        validators: new Map(),
        stored: new Map(),
        collections: [{ ...wide, hooks: [{ name: 'hook' }] }],
        write: async (input) => ({
          path: PATH,
          document: stored(input.value),
          revision: 'r2',
        }),
      });
      const { entry, itemMoves } = await run(
        { collection: 'post', path: PATH, value, ...origin },
        null
      );
      return { ...entry, itemMoves };
    };
  const reverse = (document: TinaDocument, name: string): TinaDocument => ({
    ...document,
    [name]: [...(document[name] as unknown[])].reverse(),
  });
  const gone = { _template: 'gone', x: 1 };

  describe('refused for a value of a plain list', () => {
    const refusal = async (
      tags: string[],
      beforeSave: (tags: string[]) => string[],
      address: string,
      side: 'client' | 'server'
    ) => {
      await openWide({ title: 'Hello', tags }, 'r1');
      useFormStore.getState().setFieldValue(formId, title, 'New');
      const hook = (document: TinaDocument) => ({
        ...document,
        tags: beforeSave(document.tags as string[]),
      });
      const refuse = () => {
        throw new DocumentValidationError(
          parseFieldErrors({ [address]: ['Not allowed.'] }) ?? {}
        );
      };
      const write: SaveHandler = async (value, origin) => {
        try {
          return side === 'server'
            ? await throughServer(hook, refuse)(value, origin)
            : refuse();
        } catch (cause) {
          if (cause instanceof DocumentValidationError) {
            throw new ContentError('validation', undefined, cause.fieldErrors);
          }
          if (cause instanceof UnplacedValidationError) {
            throw new ContentError('unplaced-validation', cause.message);
          }
          throw cause;
        }
      };
      await expect(
        saveWide(write, side === 'client' ? [{ beforeSave: hook }] : [])
      ).rejects.toBeInstanceOf(ContentError);
      const { forms, saves } = useFormStore.getState();
      const scope = forms[formId];
      return {
        errors: scope?.status === 'edited' ? scope.errors : undefined,
        phase: saves[formId],
      };
    };
    const trimAndSort = (tags: string[]) =>
      tags.map((tag) => tag.trim()).sort();

    describe.each(['client', 'server'] as const)('after a %s hook', (side) => {
      it.each([
        ['was trimmed and sorted', [' b', 'a'], 'tags.1'],
        ['became equal to another', [' a', 'a'], 'tags.0'],
        ['only moved', ['c', ' b', 'a'], 'tags.2'],
      ])('shows one message when the value %s', async (_name, tags, at) => {
        const { errors, phase } = await refusal(tags, trimAndSort, at, side);
        expect(errors).toEqual({});
        expect(phase).toMatchObject({
          phase: 'failed',
          message: 'Not allowed.',
        });
      });

      it('shows one message when the hook removes a repeated value', async () => {
        const { errors, phase } = await refusal(
          [' beta ', 'beta'],
          (tags) => [...new Set(tags.map((tag) => tag.trim()))],
          'tags.0',
          side
        );
        expect(errors).toEqual({});
        expect(phase).toMatchObject({ message: 'Not allowed.' });
      });

      it('names the row when the hook keeps the list', async () => {
        const { errors } = await refusal(
          ['c', 'b'],
          (tags) => [...tags],
          'tags.1',
          side
        );
        expect(errors).toEqual({ 'tags.1': ['Not allowed.'] });
      });
    });
  });

  it('shows a refusal on the changed item of a provider that gives no revision', async () => {
    await openWide(STORED);
    useFormStore.getState().setFieldValue(formId, title, 'New');
    const slug = (document: TinaDocument) => ({
      ...document,
      blocks: (document.blocks as TinaDocument[])
        .map((item) => ({ ...item, label: `${item.label}!` }))
        .reverse(),
    });
    await expect(
      saveWide(() => {
        throw new ContentError(
          'validation',
          undefined,
          parseFieldErrors({ 'blocks.0.label': ['Bad.'] })
        );
      }, [{ beforeSave: slug }])
    ).rejects.toBeInstanceOf(ContentError);
    expect(useFormStore.getState().forms[formId]).toMatchObject({
      errors: { 'blocks.2.label': ['Bad.'] },
    });
  });

  const saveWhileMoving = async (
    items: unknown[],
    stored: (document: TinaDocument) => TinaDocument,
    movedList: 'blocks' | 'asides' = 'blocks'
  ) => {
    const other =
      movedList === 'blocks' ? { blocks: [cta('A'), cta('B')] } : {};
    await openWide({ ...other, asides: items }, 'r1');
    useFormStore.getState().setFieldValue(formId, title, 'New');
    const run = throughServer(
      (document) => reverse(document, movedList),
      stored
    );
    await saveWide((document, origin) => {
      expect(origin?.blockOrigins).not.toHaveProperty('/asides');
      const [first, ...rest] = listAt(asides);
      useFormStore
        .getState()
        .setFieldValue(formId, asides, [{ ...first, label: 'typed' }, ...rest]);
      return run(document, origin);
    });
    useFormStore.getState().setFieldValue(
      formId,
      asides,
      listAt(asides).filter(({ _template }) => _template !== 'gone')
    );
    const next: (SaveOrigin | undefined)[] = [];
    await saveWide((document, origin) => {
      next.push(origin);
      return { document, revision: 'r3' };
    });
    return next[0];
  };
  const one = cta('One', { id: '1', items: [{ text: 'x', id: 'x' }] });
  const two = cta('Two', { id: '2' });

  it('follows known blocks when the only list includes an unknown template', async () => {
    const origin = await saveWhileMoving(
      [one, gone, two],
      (saved) => saved,
      'asides'
    );
    expect(origin?.blockOrigins).toMatchObject({
      '/asides': [2, 0],
      '/asides/0/items': [0],
    });
  });

  it('places a list the server could not follow, once its unknown block is gone', async () => {
    const origin = await saveWhileMoving([one, gone, two], (saved) => saved);
    expect(origin).toMatchObject({
      baseRef: 'r2',
      blockOrigins: {
        '/blocks': [0, 1],
        '/asides': [0, 2],
        '/asides/0/items': [0],
      },
    });
  });

  it('does not place that list when the saved one is in another order', async () => {
    const origin = await saveWhileMoving([one, gone, two], (saved) =>
      reverse(saved, 'asides')
    );
    expect(origin?.blockOrigins).toMatchObject({ '/blocks': [0, 1] });
    expect(origin?.blockOrigins).not.toHaveProperty('/asides');
  });
});

describe('A file that holds the key of the marks as content', () => {
  const own = {
    title: 'Hello',
    blocks: [
      cta('A', {
        __tina_stored__: 'mine',
        link: { url: '/a', __tina_stored__: '\u0000tina:nested' },
        items: [{ text: 'x', __tina_stored__: { any: 1 } }],
      }),
      cta('B', { tracking: 'b' }),
    ],
  };

  it.each([undefined, 'r1'])(
    'keeps it through a save at revision %s',
    async (revision) => {
      useFormStore.getState().removeForm(formId);
      await open(own, revision);
      useFormStore.getState().setFieldValue(formId, title, 'New');
      const { document, origin } = await save();
      expect(document).toEqual({ ...own, title: 'New' });
      expect(origin?.blockOrigins['/blocks']).toBeUndefined();
    }
  );

  it('stops the save when a hook drops it', async () => {
    useFormStore.getState().removeForm(formId);
    await open(own, 'r1');
    useFormStore.getState().setFieldValue(formId, title, 'New');
    await expect(
      save([
        {
          beforeSave: (document) => ({
            ...document,
            blocks: (document.blocks as TinaDocument[]).map(({ label }) =>
              cta(`${label}`)
            ),
          }),
        },
      ])
    ).rejects.toMatchObject(LOST);
  });

  it('keeps it through a server hook', async () => {
    const write = vi.fn(async (input: { value: TinaDocument }) => ({
      path: PATH,
      document: input.value,
    }));
    const run = createServerSave({
      hooks: new Map([
        [
          'order',
          () => ({
            beforeSave: (document: TinaDocument) => ({
              ...document,
              blocks: [...(document.blocks as TinaDocument[])].reverse(),
            }),
          }),
        ],
      ]),
      validators: new Map(),
      stored: new Map(),
      collections: [{ ...collection, hooks: [{ name: 'order' }] }],
      write,
    });
    await run({ collection: 'post', path: PATH, value: own }, null);
    expect(write.mock.calls[0][0].value).toEqual({
      ...own,
      blocks: [...own.blocks].reverse(),
    });
  });

  it.each([
    ['the block next to it', 1],
    ['the block that holds it', 0],
  ])('keeps it through Resume of an edit to %s', async (_name, at) => {
    useFormStore.getState().removeForm(formId);
    await open(own, 'r1');
    const stop = syncDrafts();
    edit((items) =>
      items.map((item, index) =>
        index === at ? { ...item, label: 'mine' } : item
      )
    );
    stop();
    useFormStore.getState().removeForm(formId);
    await open(own, 'r1');
    useFormStore.getState().resumeWaiting(formId, shape.fields);
    const { document, origin } = await save();
    expect(document.blocks).toEqual(
      own.blocks.map((item, index) =>
        index === at ? { ...item, label: 'mine' } : item
      )
    );
    expect(origin?.blockOrigins).toEqual({});
  });

  it('keeps a new block new through Resume', async () => {
    useFormStore.getState().removeForm(formId);
    await open(own, 'r1');
    const stop = syncDrafts();
    edit(([first]) => [first, cta('B')]);
    stop();
    useFormStore.getState().removeForm(formId);
    await open(own, 'r1');
    useFormStore.getState().resumeWaiting(formId, shape.fields);
    expect((await save()).document.blocks).toEqual([own.blocks[0], cta('B')]);
  });

  it('refuses Resume when the draft would drop it', async () => {
    useFormStore.getState().removeForm(formId);
    await open({ blocks: [cta('A')] }, 'r1');
    const stop = syncDrafts();
    edit(([first]) => [{ ...first, label: 'mine' }]);
    stop();
    useFormStore.getState().removeForm(formId);
    await open({ blocks: [cta('A', { __tina_stored__: 'mine' })] }, 'r9');
    expect(() =>
      useFormStore.getState().resumeWaiting(formId, shape.fields)
    ).toThrow(AmbiguousItemsError);
  });
});

describe('Two saves with an edit during the first, when a hook reverses the blocks', () => {
  const reverse = (document: TinaDocument): TinaDocument => ({
    ...document,
    blocks: [...(document.blocks as TinaDocument[])].reverse(),
  });

  it.each([
    ['client', 'r1'],
    ['server', 'r1'],
    ['client', undefined],
    ['server', undefined],
  ] as const)(
    'keep an empty field that the file states, with a %s hook at revision %s',
    async (side, first) => {
      useFormStore.getState().removeForm(formId);
      let file: TinaDocument = {
        blocks: [
          { _template: 'cta', label: '', link: { url: '/a' } },
          { _template: 'cta', link: { url: '/b' } },
        ],
      };
      await open(file, first);
      let round = 1;
      const run = createServerSave({
        hooks: new Map(
          side === 'server'
            ? [['reverse', () => ({ beforeSave: reverse })]]
            : []
        ),
        validators: new Map(),
        stored: new Map(),
        collections: [{ ...collection, hooks: [{ name: 'reverse' }] }],
        write: async ({ value }) => {
          file = value;
          round += 1;
          return {
            path: PATH,
            document: value,
            revision: first && `r${round}`,
          };
        },
      });
      const saveOnce = async (whileWriting: () => void) =>
        saveDocument(
          {
            formId,
            path: PATH,
            collection,
            hooks: side === 'client' ? [{ beforeSave: reverse }] : [],
            registry: (await context()).registry,
            validators: new Map(),
          },
          () => undefined,
          {
            write: async (value, origin) => {
              const { entry, itemMoves } = await run(
                { collection: 'post', path: PATH, value, ...origin },
                null
              );
              whileWriting();
              return { ...entry, itemMoves };
            },
          }
        );
      const editLinkOfB = (url: string) => {
        // The form keeps the reference of a block that the editor does not change.
        const [a, b] = listAt(blocks);
        useFormStore
          .getState()
          .setFieldValue(formId, blocks, [a, { ...b, link: { url } }]);
      };
      editLinkOfB('/b1');
      await saveOnce(() => editLinkOfB('/b2'));
      await saveOnce(() => {});
      expect(file.blocks).toEqual([
        { _template: 'cta', link: { url: '/b2' } },
        { _template: 'cta', label: '', link: { url: '/a' } },
      ]);
    }
  );

  it('do not refuse the second save when the hook deletes a block with undeclared fields', async () => {
    useFormStore.getState().removeForm(formId);
    await open({ blocks: [cta('A', { tracking: 'a' }), cta('B')] }, 'r1');
    const typeInB = (label: string) => edit(([a, b]) => [a, { ...b, label }]);
    typeInB('B1');
    const origins: unknown[] = [];
    const saveOnce = async (whileWriting: () => void) =>
      saveDocument(
        {
          formId,
          path: PATH,
          collection,
          hooks: [
            {
              beforeSave: (document) => ({
                ...document,
                blocks: (document.blocks as TinaDocument[]).filter(
                  ({ label }) => label !== 'A'
                ),
              }),
            },
          ],
          registry: (await context()).registry,
          validators: new Map(),
        },
        () => undefined,
        {
          write: (document, origin) => {
            origins.push(origin?.blockOrigins['/blocks']);
            whileWriting();
            return { document, revision: `r${origins.length + 1}` };
          },
        }
      );
    await saveOnce(() => typeInB('B2'));
    expect(listAt(blocks)).toMatchObject([{ label: 'A' }, { label: 'B2' }]);
    expect(listAt(blocks)[0]).not.toHaveProperty('tracking');
    await saveOnce(() => {});
    expect(origins).toEqual([[1], [0]]);
  });
});

describe('The items that a save adds', () => {
  const runSave = async (write: SaveHandler) =>
    saveDocument(
      {
        formId,
        path: PATH,
        collection,
        hooks: [],
        registry: (await context()).registry,
        validators: new Map(),
      },
      () => undefined,
      { write }
    );
  const marksInForm = () => JSON.stringify(listAt(blocks));

  it('get their stored place when the editor moves and changes them during the write', async () => {
    const added = cta('New', { items: [{ text: 'x' }, { text: 'y' }] });
    edit(([a, b, c]) => [a, added, b, c]);
    await runSave((document) => {
      edit(([a, own, b]) => {
        const [x, y] = own.items as TinaDocument[];
        return [
          cta('Later'),
          { ...own, label: 'typed', items: [y, { ...x, text: 'x2' }] },
          b,
          a,
        ];
      });
      return { document, revision: 'r2' };
    });
    const { document, origin } = await save();
    expect(document.blocks).toMatchObject([
      { label: 'Later' },
      { label: 'typed' },
      { label: 'B' },
      { label: 'A' },
    ]);
    expect(origin).toMatchObject({
      baseRef: 'r2',
      blockOrigins: { '/blocks': [null, 1, 2, 0], '/blocks/1/items': [1, 0] },
    });
  });

  it('stay new after a save that failed', async () => {
    edit(([a, b, c]) => [cta('First'), a, b, c]);
    await expect(
      runSave(() => Promise.reject(new Error('offline')))
    ).rejects.toThrow('offline');
    edit((items) => [cta('Second'), ...items]);
    expect((await save()).origin).toMatchObject({
      baseRef: 'r1',
      blockOrigins: { '/blocks': [null, null, 0, 1, 2] },
    });
    expect((await save()).origin).toMatchObject({
      baseRef: 'r2',
      blockOrigins: { '/blocks': [0, 1, 2, 3, 4] },
    });
  });

  describe('to a new document', () => {
    const seed = () => {
      useFormStore.getState().removeForm(formId);
      useFormStore
        .getState()
        .seedNewDocument(
          formId,
          toFormValues({ title: 'Hello', blocks: [cta('One'), cta('Two')] })
        );
    };

    it('protect the next save, with what the editor typed during the first', async () => {
      seed();
      const origins: unknown[] = [];
      await runSave((document, origin) => {
        origins.push(origin);
        edit(([one, two]) => [two, { ...one, label: 'typed' }]);
        return {
          document: {
            ...document,
            blocks: [...(document.blocks as TinaDocument[])].reverse(),
          },
          revision: 'r1',
          itemMoves: { '/blocks': [1, 0] },
        };
      });
      expect(origins).toEqual([undefined]);
      const { document, origin } = await save();
      expect(document.blocks).toMatchObject([
        { label: 'Two' },
        { label: 'typed' },
      ]);
      expect(origin).toMatchObject({
        baseRef: 'r1',
        blockOrigins: { '/blocks': [0, 1] },
      });
    });

    it('leave no mark when the provider gives no revision', async () => {
      seed();
      await runSave((document) => {
        edit(([one, two]) => [two, one]);
        return { document };
      });
      expect(marksInForm()).not.toContain('__tina_stored__');
    });
  });

  it('get a place through the server when a hook moves them in a new document', async () => {
    const run = createServerSave({
      hooks: new Map([
        [
          'order',
          () => ({
            beforeSave: (document: TinaDocument) => ({
              ...document,
              blocks: [...(document.blocks as TinaDocument[])].reverse(),
            }),
          }),
        ],
      ]),
      validators: new Map(),
      stored: new Map(),
      collections: [{ ...collection, hooks: [{ name: 'order' }] }],
      write: async ({ value }) => ({
        path: PATH,
        document: value,
        revision: 'r1',
      }),
    });
    const result = await run(
      {
        collection: 'post',
        path: PATH,
        value: { title: 'Hello', blocks: [cta('One'), cta('Two')] },
      },
      null
    );
    expect(result.itemMoves).toMatchObject({ '/blocks': [1, 0] });
  });
});

describe('The origins of a draft that waits for Resume', () => {
  const resumeOn = async (document: TinaDocument, revision: string) => {
    const stop = syncDrafts();
    edit(([, b]) => [{ ...b, label: 'mine' }, cta('New')]);
    stop();
    expect(readDraft(formId)).toBeDefined();
    useFormStore.getState().removeForm(formId);
    await open(document, revision);
    useFormStore.getState().resumeWaiting(formId, shape.fields);
    return save();
  };

  it('survive a reload', async () => {
    const { origin } = await resumeOn(STORED, 'r1');
    expect(origin).toMatchObject({
      baseRef: 'r1',
      blockOrigins: { '/blocks': [1, null], '/blocks/0/items': [0, 1] },
    });
  });

  it('follow a block that moved in the file and gained an undeclared field', async () => {
    const [a, b, c] = STORED.blocks;
    const { document, origin } = await resumeOn(
      { title: 'Theirs', blocks: [c, a, { ...b, extra: 'theirs' }] },
      'r9'
    );
    expect(origin).toMatchObject({
      baseRef: 'r9',
      blockOrigins: { '/blocks': [2, null], '/blocks/0/items': [0, 1] },
    });
    expect(document).toEqual({
      title: 'Theirs',
      blocks: [{ ...b, label: 'mine', extra: 'theirs' }, cta('New')],
    });
  });

  it('refuse a block when another person changed its declared fields', async () => {
    const [a, b, c] = STORED.blocks;
    await expect(
      resumeOn({ blocks: [c, a, { ...b, label: 'theirs' }] }, 'r9')
    ).rejects.toThrow(AmbiguousItemsError);
    expect(useFormStore.getState().waiting[formId]).toMatchObject([
      { values: { blocks: [{ label: 'mine' }, { label: 'New' }] } },
    ]);
  });

  it('make a block new when the file no longer holds it', async () => {
    const [a, , c] = STORED.blocks;
    const { document, origin } = await resumeOn(
      { title: 'Hello', blocks: [a, c] },
      'r9'
    );
    expect(origin?.blockOrigins).toMatchObject({
      '/blocks': [null, null],
      '/blocks/0/items': [null, null],
    });
    expect(JSON.stringify(document)).not.toMatch(/tracking|rel|"id"/);
  });

  describe('on a document whose undeclared fields changed', () => {
    const go = cta('Go', { tracking: 'old' });
    const resumeOver = async (
      before: TinaDocument[],
      change: (items: TinaDocument[]) => TinaDocument[],
      after: TinaDocument[]
    ) => {
      useFormStore.getState().removeForm(formId);
      await open({ blocks: before }, 'r1');
      const stop = syncDrafts();
      edit(change);
      stop();
      useFormStore.getState().removeForm(formId);
      await open({ blocks: after }, 'r9');
      useFormStore.getState().resumeWaiting(formId, shape.fields);
      return save();
    };
    const relabel = ([first, ...rest]: TinaDocument[]) => [
      { ...first, label: 'Click' },
      ...rest,
    ];

    it('keep the place of the only matching item when it gains a field', async () => {
      const { document, origin } = await resumeOver([cta('Go')], relabel, [
        cta('Other', { tracking: 'x' }),
        { ...go, tracking: 'new' },
      ]);
      expect(origin).toMatchObject({
        baseRef: 'r9',
        blockOrigins: { '/blocks': [1] },
      });
      expect(document.blocks).toMatchObject([
        { label: 'Click', tracking: 'new' },
      ]);
    });

    it('take the object that the file gained and the draft never had', async () => {
      const block = cta('Go', { tracking: 'same' });
      const { document } = await resumeOver([block], relabel, [
        { ...block, link: { rel: 'new' } },
      ]);
      expect(document.blocks).toEqual([
        { ...block, label: 'Click', link: { rel: 'new' } },
      ]);
    });

    it('place an item with no other undeclared field when the file gained an object', async () => {
      const { document, origin } = await resumeOver([cta('Go')], relabel, [
        cta('First'),
        cta('Go', { link: { rel: 'new' } }),
      ]);
      expect(origin?.blockOrigins).toMatchObject({ '/blocks': [1] });
      expect(document.blocks).toEqual([cta('Click', { link: { rel: 'new' } })]);
    });

    it('keep an object removed that the draft removed', async () => {
      const block = (rel: string) =>
        cta('Go', { tracking: 'same', link: { url: '/', rel } });
      const { document } = await resumeOver(
        [block('same')],
        ([first]) => [{ ...first, link: { __tina_absent__: true, url: null } }],
        [block('same')]
      );
      expect(document.blocks).toEqual([cta('Go', { tracking: 'same' })]);
    });

    it('keep the place of a nested item, and of its parent', async () => {
      const section = (id: string) =>
        cta('Section', { items: [{ text: 'Go', id }, { text: 'Stop' }] });
      const { origin } = await resumeOver(
        [section('same')],
        ([block]) => {
          const [first, second] = block.items as TinaDocument[];
          return [{ ...block, items: [second, { ...first, text: 'Click' }] }];
        },
        [cta('First'), section('same')]
      );
      expect(origin?.blockOrigins).toEqual({
        '/blocks': [1],
        '/blocks/0/items': [1, 0],
      });
    });

    it('tell a deletion plus an insertion in the draft from an edit', async () => {
      const { origin } = await resumeOver([go], () => [cta('Go')], [
        { ...go, tracking: 'new' },
      ]);
      expect(origin?.blockOrigins).toMatchObject({ '/blocks': [null] });
    });

    it('make an item new when no item left in the file can lose a field', async () => {
      const { origin } = await resumeOver([go], relabel, [cta('Other')]);
      expect(origin?.blockOrigins).toMatchObject({ '/blocks': [null] });
    });

    it.each<[string, TinaDocument[], TinaDocument[]]>([
      [
        'two items have its declared content',
        [go],
        [
          { ...go, tracking: '1' },
          { ...go, tracking: '2' },
        ],
      ],
      [
        'two stored items had its declared content',
        [go, { ...go, tracking: 'b' }],
        [{ ...go, tracking: 'c' }],
      ],
      ['one of two equal items is gone', [go, go], [go]],
      [
        'its content and its undeclared fields are now on two items',
        [go],
        [
          { ...go, tracking: 'new' },
          { ...go, label: 'Other' },
        ],
      ],
      [
        'a shared undeclared field differs inside an object',
        [cta('Go', { link: { url: '/', rel: 'old' } })],
        [cta('Go', { link: { url: '/', rel: 'new' } })],
      ],
      [
        'a replacement has the same label but a different undeclared ID',
        [cta('Go', { id: 'a' })],
        [cta('Go', { id: 'c' })],
      ],
      [
        'a nested replacement has the same text but a different undeclared ID',
        [cta('Go', { items: [{ text: 'x', id: 'a' }] })],
        [cta('Go', { items: [{ text: 'x', id: 'c' }] })],
      ],
      [
        'an item shares one undeclared value and not the other',
        [cta('Go', { track: true, id: 'a' })],
        [cta('Other', { track: true, id: 'c' })],
      ],
      [
        'a nested item shares one undeclared value and not the other',
        [cta('Go', { items: [{ text: 'x', track: true, id: 'a' }] })],
        [cta('Other', { items: [{ text: 'y', track: true, id: 'c' }] })],
      ],
      [
        'its content and its undeclared fields changed',
        [go],
        [cta('Other', { tracking: 'new' })],
      ],
      [
        'another item now looks the same',
        [
          cta('Go', { items: [{ text: 'x', id: '1' }] }),
          cta('Go', { items: [{ text: 'x', id: '2' }, { text: 'y' }] }),
        ],
        [cta('Go', { items: [{ text: 'x', id: '2' }] })],
      ],
      [
        'only a nested item holds an undeclared field',
        [cta('A', { items: [{ text: 'x', id: '1' }] })],
        [cta('B', { items: [{ text: 'x', id: '2' }] })],
      ],
    ])('refuse to guess when %s', async (_name, before, after) => {
      await expect(resumeOver(before, relabel, after)).rejects.toThrow(
        AmbiguousItemsError
      );
      const { forms, waiting } = useFormStore.getState();
      expect(forms[formId]?.status).toBe('pristine');
      expect(waiting[formId]).toHaveLength(1);
    });

    it('refuse to guess about a nested item', async () => {
      const section = (...ids: string[]) =>
        cta('Section', {
          tracking: 's',
          items: ids.map((id) => ({ text: 'Go', id })),
        });
      await expect(
        resumeOver([section('1')], relabel, [section('2', '3')])
      ).rejects.toThrow(AmbiguousItemsError);
    });
  });

  describe('that was stored before items had marks', () => {
    const go = cta('Go');
    const resumeOld = async (
      before: TinaDocument[],
      change: (items: TinaDocument[]) => TinaDocument[],
      after: TinaDocument[]
    ) => {
      useFormStore.getState().removeForm(formId);
      await open({ blocks: before });
      const stop = syncDrafts();
      edit(change);
      stop();
      expect(JSON.stringify(readDraft(formId))).not.toContain(
        '__tina_stored__'
      );
      useFormStore.getState().removeForm(formId);
      await open({ blocks: after }, 'r9');
      useFormStore.getState().resumeWaiting(formId, shape.fields);
      return save();
    };
    const stop = cta('Stop', {
      items: [{ text: 'a', id: '1' }, { text: 'b' }],
    });

    it('places nothing, and loses nothing, when the file has no field to lose', async () => {
      const same = cta('Stop', { items: [{ text: 'a' }, { text: 'b' }] });
      const { document, origin } = await resumeOld(
        [go, same],
        ([first, second]) => {
          const [a, b] = second.items as TinaDocument[];
          return [
            { ...second, label: 'Edited', items: [b, { ...a, text: 'a2' }] },
            first,
          ];
        },
        [go, same]
      );
      expect(origin).toMatchObject({
        baseRef: 'r9',
        blockOrigins: {
          '/blocks': [null, null],
          '/blocks/0/items': [null, null],
        },
      });
      expect(document.blocks).toEqual([
        cta('Edited', { items: [{ text: 'b' }, { text: 'a2' }] }),
        go,
      ]);
    });

    it.each<
      [
        string,
        TinaDocument[],
        (items: TinaDocument[]) => TinaDocument[],
        TinaDocument[],
      ]
    >([
      [
        'an edit of clearly the same items',
        [go, stop],
        ([first, second]) => [{ ...second, label: 'Edited' }, first],
        [
          { ...go, tracking: 'new' },
          { ...stop, tracking: 'new' },
        ],
      ],
      [
        'a new item',
        [go],
        ([first]) => [cta('Added'), first],
        [{ ...go, tracking: 'new' }],
      ],
    ])(
      'refuses %s when the file holds a field to lose, and keeps the draft',
      async (_name, before, change, after) => {
        await expect(resumeOld(before, change, after)).rejects.toThrow(
          AmbiguousItemsError
        );
        const copies = useFormStore.getState().waiting[formId] ?? [];
        expect(copies).toHaveLength(1);
        expect(copies[0].values).toMatchObject({
          blocks: change(before).map(({ label }) => ({ label })),
        });
        useFormStore.getState().discardWaiting(formId, copies);
        expect(useFormStore.getState().waiting[formId] ?? []).toEqual([]);
      }
    );

    it('makes an edited item new when the file has no field to lose', async () => {
      const { origin } = await resumeOld(
        [go],
        ([first]) => [{ ...first, label: 'Click' }],
        [go]
      );
      expect(origin?.blockOrigins).toMatchObject({ '/blocks': [null] });
    });

    it.each<[string, TinaDocument, TinaDocument, TinaDocument]>([
      ['a block', go, cta('Click'), { ...go, tracking: 'new' }],
      [
        'a nested item',
        cta('Go', { items: [{ text: 'a' }] }),
        cta('Go', { items: [{ text: 'a2' }] }),
        cta('Go', { items: [{ text: 'a', id: '1' }] }),
      ],
    ])(
      'refuses when an edit of %s can drop a stored field',
      async (_name, before, edited, after) => {
        await expect(
          resumeOld([before], () => [edited], [after])
        ).rejects.toThrow(AmbiguousItemsError);
        expect(useFormStore.getState().waiting[formId]).toHaveLength(1);
      }
    );
  });
});

it('only copies missing-field markers from the destination list', () => {
  const item = {};
  const before = captureListItems({ blocks: [item] });
  const saved = { blocks: [{}], other: [{}] };
  const after = captureListItems(saved);
  const moves = new Map([[before.get(item)!, after.get(saved.other[0])!]]);
  const find = savedIndexIn(moves, before, after, false);
  expect(find(item, item, saved.blocks)).toBeUndefined();
  expect(find(item, item, saved.other)).toBe(0);
});
