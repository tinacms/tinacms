import { afterEach, describe, expect, it } from 'vitest';
import {
  type BlockOrigins,
  ContentError,
  isProviderRefusalError,
} from '../core/content/contract';
import { toFieldAddress } from '../core/field/address';
import { resolveFieldPlugins } from '../core/field/registry';
import type { FormHooks } from '../core/form/hooks';
import { ingestShape } from '../core/form/ingest';
import { createServerSave } from '../core/form/server-hooks';
import { duplicateItem } from '../core/form/stored-items';
import { documentShapeOf } from '../core/schema/children';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import {
  syncDrafts,
  toFormId,
  toFormValues,
  useFormStore,
} from '../form/form-store';
import arrayFieldPlugin from '../plugins/fields/array/array-field.plugin';
import objectFieldPlugin from '../plugins/fields/object/object-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import type { SaveHandler } from './context';
import { saveDocument } from './save-pipeline';

const PATH = 'content/posts/hello.mdx';
const formId = toFormId(PATH);
const blocks = toFieldAddress('blocks');

const collection = {
  name: 'post',
  format: 'mdx',
  hooks: [{ name: 'server' }],
  fields: [
    { name: 'title', type: 'string' },
    {
      name: 'blocks',
      type: 'array',
      templates: [
        {
          name: 'cta',
          fields: [
            { name: 'label', type: 'string' },
            { name: 'note', type: 'string' },
            {
              name: 'link',
              type: 'object',
              fields: [{ name: 'url', type: 'string' }],
            },
            {
              name: 'items',
              type: 'array',
              fields: [
                { name: 'label', type: 'string' },
                { name: 'note', type: 'string' },
              ],
            },
          ],
        },
      ],
    },
  ],
} satisfies CollectionSchema;
const shape = documentShapeOf(collection);
if (!shape) throw new Error('The collection has fields.');
const [, blocksField] = collection.fields;

type Items = TinaDocument[];
type Origins = BlockOrigins;

const itemsOf = (value: unknown): Items => (Array.isArray(value) ? value : []);
const recordOf = (value: unknown): TinaDocument =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? { ...value }
    : {};
/** The first letter of a label names the item. A hook or an edit adds to the label. */
const idOf = (item: TinaDocument) => String(item.label)[0];
const block = (label: string, rest: TinaDocument = {}): TinaDocument => ({
  _template: 'cta',
  label,
  ...rest,
});

const STORED: TinaDocument = {
  title: 'Hello',
  blocks: [
    // An empty note is not the same as no note. A save must keep the two apart.
    block('A', {
      tracking: 'a',
      note: '',
      items: [
        { label: 'x', id: 'x', note: '' },
        { label: 'y', id: 'y' },
        { label: 'z', note: '' },
      ],
    }),
    block('B', { tracking: 'b', link: { url: '/b', rel: 'me' } }),
    block('C'),
  ],
};
/** What another person saves: additional undeclared fields and another order. */
const THEIRS: TinaDocument = {
  title: 'Hello',
  blocks: [
    block('C', { link: { rel: 'new' } }),
    block('A', {
      tracking: 'a',
      items: [
        { label: 'z', id: 'z2' },
        { label: 'x', id: 'x' },
        { label: 'y', id: 'y' },
      ],
    }),
    block('B', { tracking: 'b', link: { url: '/b', rel: 'me' } }),
  ],
};

const DECLARED = new Set(['_template', 'label', 'note', 'items']);
const linkOf = (item: TinaDocument) => {
  const { url, ...undeclared } = recordOf(item.link);
  return { url, undeclared };
};
const undeclaredOf = (item: TinaDocument): TinaDocument => {
  const own = Object.entries(item).filter(
    ([key]) => !DECLARED.has(key) && key !== 'link'
  );
  const { undeclared } = linkOf(item);
  return {
    ...Object.fromEntries(own),
    ...(Object.keys(undeclared).length > 0 ? { link: undeclared } : {}),
  };
};
const declaredOf = (item: TinaDocument): TinaDocument => {
  const { url } = linkOf(item);
  return {
    ...(item._template === undefined ? {} : { _template: item._template }),
    label: item.label,
    ...(item.note === undefined ? {} : { note: item.note }),
    ...(item.link === undefined
      ? {}
      : { link: url === undefined ? {} : { url } }),
    ...(item.items === undefined
      ? {}
      : { items: itemsOf(item.items).map(declaredOf) }),
  };
};
const holdsUndeclared = (item: TinaDocument): boolean =>
  Object.keys(undeclaredOf(item)).length > 0 ||
  itemsOf(item.items).some(holdsUndeclared);

class Refused extends Error {}
/** Origins that TinaCloud cannot read. The admin must never send them. */
class BadOrigins extends Error {}
class Conflict extends Error {}

/** The stored item of each sent item, as the origins name it. */
const placedItems = (
  next: Items,
  stored: Items,
  origins: readonly (number | null)[],
  at: string
): (TinaDocument | undefined)[] => {
  if (origins.length !== next.length) {
    throw new BadOrigins(`${at} needs one origin for each item.`);
  }
  const taken = new Set<number>();
  return origins.map((origin, index) => {
    if (origin === null) return undefined;
    if (origin >= stored.length) throw new BadOrigins(`${at} has no ${origin}`);
    if (taken.has(origin)) throw new BadOrigins(`${at} has ${origin} twice.`);
    taken.add(origin);
    if (next[index]._template !== stored[origin]._template) {
      throw new BadOrigins(`${at}/${index} has another template.`);
    }
    return stored[origin];
  });
};

/**
 * How TinaCloud saves an object list. It keeps the undeclared fields of the
 * stored item that the origins name, and no save can change them. With no
 * origins it refuses to change a list that holds undeclared fields.
 */
const cloudList = (
  next: Items,
  stored: Items,
  origins: Origins,
  unread: Set<string>,
  at: string
): Items => {
  unread.delete(at);
  const places = origins[at];
  const isSame =
    JSON.stringify(next.map(declaredOf)) ===
    JSON.stringify(stored.map(declaredOf));
  if (!places && !isSame && next.length > 0 && stored.some(holdsUndeclared)) {
    throw new Refused(`${at} needs origins.`);
  }
  const unplaced = isSame ? stored : [];
  const sources = places ? placedItems(next, stored, places, at) : unplaced;
  return next.map((item, index) => {
    const source = sources[index];
    const kept = source ? undeclaredOf(source) : {};
    for (const [key, value] of Object.entries(undeclaredOf(item))) {
      if (JSON.stringify(value) !== JSON.stringify(kept[key])) {
        throw new Refused(`${at}/${index}/${key} is not declared.`);
      }
    }
    const { link, ...declared } = declaredOf(item);
    // A declared field that the save leaves out goes, with all that it holds.
    const { link: keptInLink, ...keptHere } = kept;
    return {
      ...keptHere,
      ...declared,
      ...(link === undefined
        ? {}
        : { link: { ...recordOf(link), ...recordOf(keptInLink) } }),
      ...(item.items === undefined
        ? {}
        : {
            items: cloudList(
              itemsOf(item.items),
              itemsOf(source?.items),
              origins,
              unread,
              `${at}/${index}/items`
            ),
          }),
    };
  });
};

const cloudSave = (next: unknown, stored: unknown, origins: Origins): Items => {
  const unread = new Set(Object.keys(origins));
  const saved = cloudList(
    itemsOf(next),
    itemsOf(stored),
    origins,
    unread,
    '/blocks'
  );
  if (unread.size > 0) throw new BadOrigins(`No list at ${[...unread]}.`);
  return saved;
};

const CHANGES = {
  moved: ([a, b, ...rest]: Items) => [a, ...rest, b],
  added: ([a, ...rest]: Items, make: (label: string) => TinaDocument) => [
    a,
    make('N'),
    ...rest,
  ],
  removed: ([a, , ...rest]: Items) => [a, ...rest],
  duplicated: (
    [a, b, ...rest]: Items,
    _make: (label: string) => TinaDocument,
    copy: (item: TinaDocument) => TinaDocument
  ) => [a, b, copy(b), ...rest],
  replaced: ([a, , ...rest]: Items, make: (label: string) => TinaDocument) => [
    a,
    make('R'),
    ...rest,
  ],
} satisfies Record<
  string,
  (
    items: Items,
    make: (label: string) => TinaDocument,
    copy: (item: TinaDocument) => TinaDocument
  ) => Items
>;
type Change = keyof typeof CHANGES;
const CHANGE_NAMES = Object.keys(CHANGES) as Change[];

/** The item without its undeclared fields. A spread keeps the hidden mark. */
const strip = ({ tracking, id, ...item }: TinaDocument): TinaDocument => ({
  ...item,
  ...(item.link ? { link: declaredOf(item).link } : {}),
  ...(item.items ? { items: itemsOf(item.items).map(strip) } : {}),
});

/** How a hook makes each item that it returns. */
const STYLES = {
  keeps: (item: TinaDocument) => item,
  spreads: (item: TinaDocument) => ({ ...item, label: `${item.label}~` }),
  strips: (item: TinaDocument): TinaDocument => strip(item),
  unlinks: ({ link, ...item }: TinaDocument): TinaDocument => ({
    ...item,
    label: `${item.label}~`,
  }),
  rebuilds: (item: TinaDocument) => ({
    ...declaredOf(item),
    label: `${item.label}~`,
  }),
  clones: (item: TinaDocument) => ({
    ...structuredClone(item),
    label: `${item.label}~`,
  }),
} satisfies Record<string, (item: TinaDocument) => TinaDocument>;
type Style = keyof typeof STYLES;
const STYLE_NAMES = Object.keys(STYLES) as Style[];

const LEVELS = ['blocks', 'nested items'] as const;
type Level = (typeof LEVELS)[number];

const changeAt = (
  document: TinaDocument,
  level: Level,
  change: (items: Items) => Items
): TinaDocument => {
  const items = itemsOf(document.blocks);
  return {
    ...document,
    blocks:
      level === 'blocks'
        ? change(items)
        : items.map((item) =>
            idOf(item) === 'A'
              ? { ...item, items: change(itemsOf(item.items)) }
              : item
          ),
  };
};
const make = (level: Level) => (label: string) =>
  level === 'blocks' ? block(label) : { label };

interface HookCase {
  style: Style;
  change?: Change;
}
const hookOf =
  (hook: HookCase | undefined, level: Level) => (document: TinaDocument) =>
    hook
      ? changeAt(document, level, (items) => {
          const made = items.map(STYLES[hook.style]);
          return hook.change
            ? CHANGES[hook.change](made, make(level), STYLES[hook.style])
            : made;
        })
      : document;

interface Case {
  level: Level;
  /** Not set when only the hooks make the change. The editor then edits a label. */
  editor?: Change;
  client?: HookCase;
  server?: HookCase;
}

const registry = await resolveFieldPlugins([
  arrayFieldPlugin,
  objectFieldPlugin,
  stringFieldPlugin,
]);

let file: TinaDocument;
let version: number;
/** False for a provider, such as the local one, that names no version. */
let hasRevision = true;
const revision = () => (hasRevision ? `r${version}` : undefined);
const load = () =>
  useFormStore
    .getState()
    .registerForm(
      formId,
      toFormValues(
        ingestShape(file, shape, { documentPath: PATH, registry }, revision())
      ),
      undefined,
      revision()
    );
const formItems = () =>
  itemsOf(useFormStore.getState().forms[formId]?.values[blocks]);

const nested = () => {
  const field = blocksField.templates?.[0].fields[3];
  if (!field) throw new Error('The blocks have nested items.');
  return field;
};

const editItems = (
  items: Items,
  { level, editor }: Case,
  copy: (item: TinaDocument) => TinaDocument
): Items =>
  itemsOf(
    changeAt({ blocks: items }, level, (list) =>
      editor
        ? CHANGES[editor](list, make(level), copy)
        : list.map((item, index) =>
            index === 0 ? { ...item, label: `${item.label}+` } : item
          )
    ).blocks
  );

/** What the editor wants the list to be. It comes from the file, not the form. */
let wanted: Items;
const editForm = (test: Case) => {
  const field = test.level === 'blocks' ? blocksField : nested();
  wanted = editItems(itemsOf(file.blocks), test, declaredOf);
  const edited = editItems(structuredClone(formItems()), test, (item) =>
    recordOf(duplicateItem(item, field))
  );
  useFormStore.getState().setFieldValue(formId, blocks, edited);
};

const labelsOf = (items: unknown): unknown =>
  itemsOf(items).map((item) => [item.label, labelsOf(item.items)]);

/** The editor changes the first item of the level while the write runs. */
let duringWrite: (() => void) | undefined;
const typeInForm = ({ level }: Case) => {
  const change = (items: Items) => editItems(items, { level }, declaredOf);
  wanted = change(wanted);
  // An item that the editor does not change keeps its reference, as in the form.
  useFormStore.getState().setFieldValue(formId, blocks, change(formItems()));
};

type Outcome = 'saved' | 'refused' | 'conflict';

const save = async ({ level, client, server }: Case): Promise<Outcome> => {
  const run = createServerSave({
    hooks: new Map([['server', () => ({ beforeSave: hookOf(server, level) })]]),
    validators: new Map(),
    stored: new Map(),
    collections: [collection],
    read: async () => ({ path: PATH, document: file, revision: revision() }),
    write: async ({ value, baseRef, blockOrigins = {} }) => {
      if (baseRef !== revision()) throw new Conflict();
      const merged = hasRevision
        ? cloudSave(value.blocks, file.blocks, blockOrigins)
        : value.blocks;
      duringWrite?.();
      file = { title: value.title, blocks: merged };
      version += 1;
      return { path: PATH, document: file, revision: revision() };
    },
  });
  const write: SaveHandler = async (value, origin) => {
    const { entry, itemMoves } = await run(
      { collection: 'post', path: PATH, value, ...origin },
      null
    );
    return { ...entry, itemMoves };
  };
  const hooks: FormHooks[] = client
    ? [{ beforeSave: hookOf(client, level) }]
    : [];
  try {
    await saveDocument(
      {
        formId,
        path: PATH,
        collection,
        hooks,
        registry,
        validators: new Map(),
      },
      () => undefined,
      { write }
    );
    return 'saved';
  } catch (cause) {
    if (cause instanceof Refused) return 'refused';
    let code: string | undefined;
    if (cause instanceof ContentError) code = cause.code;
    if (isProviderRefusalError(cause)) code = cause.code;
    if (code === 'untraceable-items') return 'refused';
    if (code === 'conflict') return 'conflict';
    if (cause instanceof Conflict) return 'conflict';
    throw cause;
  }
};
/**
 * Each item holds the undeclared fields that the file held for it, and only
 * one copy of an item holds them. A hook that removes `link` removes all of it.
 */
const expectOwnFields = (
  after: unknown,
  before: unknown,
  isUnlinked: boolean,
  at = ''
) => {
  const ownOf = (item: TinaDocument = {}) => {
    const { link, ...own } = undeclaredOf(item);
    return isUnlinked || link === undefined ? own : { ...own, link };
  };
  const known = new Map<string, TinaDocument>();
  for (const item of itemsOf(before)) {
    const other = known.get(idOf(item));
    if (!other || holdsUndeclared(item)) known.set(idOf(item), item);
  }
  const holders = new Map<string, number>();
  for (const item of itemsOf(after)) {
    const id = idOf(item);
    const held = known.get(id);
    const isCopy =
      held !== undefined && holders.has(id) && !holdsUndeclared(item);
    if (isCopy) continue;
    const name = `${at}${id}`;
    expect([name, undeclaredOf(item)]).toEqual([name, ownOf(held)]);
    holders.set(id, (holders.get(id) ?? 0) + 1);
    expect([name, holders.get(id)]).toEqual([
      name,
      held && holdsUndeclared(held) ? 1 : holders.get(id),
    ]);
    expectOwnFields(item.items, held?.items, isUnlinked, `${name}/`);
  }
};

/** Runs one save, and checks the file and the form after it. */
const saveAndCheck = async (test: Case): Promise<Outcome> => {
  const before = file;
  const sent = wanted;
  const outcome = await save(test);
  if (outcome !== 'saved') {
    expect(file).toBe(before);
    return outcome;
  }
  const expected = hookOf(
    test.server,
    test.level
  )(hookOf(test.client, test.level)({ blocks: sent }));
  expect(itemsOf(file.blocks).map(declaredOf)).toEqual(
    itemsOf(expected.blocks).map(declaredOf)
  );
  expect(labelsOf(formItems())).toEqual(
    labelsOf(duringWrite ? wanted : file.blocks)
  );
  const isUnlinked =
    test.level === 'blocks' &&
    [test.client, test.server].some((hook) => hook?.style === 'unlinks');
  expectOwnFields(file.blocks, before.blocks, isUnlinked);
  expect(JSON.stringify(file)).not.toContain('__tina');
  return outcome;
};

/** Saves twice. The editor changes an item while the first write runs. */
const saveTwice = async (test: Case): Promise<Outcome> => {
  duringWrite = () => typeInForm(test);
  const first = await saveAndCheck(test);
  duringWrite = undefined;
  return first === 'saved' ? saveAndCheck(test) : first;
};

const reload = () => {
  useFormStore.getState().removeForm(formId);
  load();
};
const resume = () => {
  const store = useFormStore.getState();
  expect(store.waiting[formId]).toHaveLength(1);
  expect(store.resumeWaiting(formId, collection.fields)).toBeDefined();
  expect(useFormStore.getState().waiting[formId]).toEqual([]);
  expect(labelsOf(formItems())).toEqual(labelsOf(wanted));
};

const FLOWS = {
  'a normal save': async (test: Case) => {
    editForm(test);
    return saveAndCheck(test);
  },
  'a conflict and Resume': async (test: Case) => {
    editForm(test);
    file = THEIRS;
    // The file gives C a link, and the draft has no edit of it.
    wanted = wanted.map((item) =>
      idOf(item) === 'C' ? { ...item, link: {} } : item
    );
    version += 1;
    // The admin can refuse the result of a hook before TinaCloud sees the save.
    const first = await save(test);
    if (first === 'refused') return first;
    expect(first).toBe('conflict');
    const theirs = ingestShape(
      file,
      shape,
      { documentPath: PATH, registry },
      revision()
    );
    useFormStore
      .getState()
      .setAsideForConflict(formId, toFormValues(theirs), revision());
    resume();
    return saveTwice(test);
  },
  'a reload and Resume': async (test: Case) => {
    const stop = syncDrafts();
    editForm(test);
    stop();
    reload();
    resume();
    return saveTwice(test);
  },
  'a reopen with kept edits': async (test: Case) => {
    editForm(test);
    load();
    return saveTwice(test);
  },
  'two saves with an edit during the first': async (test: Case) => {
    editForm(test);
    return saveTwice(test);
  },
  'a second save': async (test: Case) => {
    editForm(test);
    const first = await saveAndCheck(test);
    if (first !== 'saved') return first;
    editForm({ ...test, editor: undefined });
    return saveAndCheck(test);
  },
} satisfies Record<string, (test: Case) => Promise<Outcome>>;
type Flow = keyof typeof FLOWS;
const FLOW_NAMES = Object.keys(FLOWS) as Flow[];

const start = () => {
  localStorage.clear();
  useFormStore.getState().removeForm(formId);
  file = STORED;
  version = 1;
  load();
};

const HOOKS = [
  'no hook',
  'a client hook',
  'a server hook',
  'both hooks',
] as const;

const casesOf = (hooks: (typeof HOOKS)[number], change: Change): Case[] =>
  LEVELS.flatMap((level): Case[] => {
    if (hooks === 'no hook') return [{ level, editor: change }];
    const made = STYLE_NAMES.map((style): HookCase => ({ style, change }));
    if (hooks === 'a client hook') {
      return made.map((client) => ({ level, client }));
    }
    if (hooks === 'a server hook') {
      return made.map((server) => ({ level, server }));
    }
    return made.flatMap((client) =>
      made.map((server) => ({ level, client, server }))
    );
  });

/**
 * A save is refused, and the file stays as it was, when nothing tells an item
 * that a hook made from one that it made again without the mark. It is also
 * refused when a hook copies undeclared fields to a second item.
 */
const outcomeOf = ({ client, server }: Case): Outcome => {
  const hooks = [client, server].filter((hook) => hook !== undefined);
  const losesMarks = hooks.some(
    ({ style, change }) =>
      style === 'rebuilds' || style === 'clones' || change === 'replaced'
  );
  const copiesFields =
    hooks[0]?.change === 'duplicated' && hooks[0].style !== 'strips';
  return losesMarks || copiesFields ? 'refused' : 'saved';
};

afterEach(() => {
  useFormStore.getState().removeForm(formId);
  hasRevision = true;
});

describe.each(FLOW_NAMES)('No item loses or takes a field in %s', (flow) => {
  describe.each(HOOKS)('with %s', (hooks) => {
    it.each(CHANGE_NAMES)('when an item is %s', async (change) => {
      for (const test of casesOf(hooks, change)) {
        start();
        const name = JSON.stringify(test);
        expect([name, await FLOWS[flow](test)]).toEqual([
          name,
          outcomeOf(test),
        ]);
      }
    });
  });
});

describe('Two saves to a provider with no revision, with an edit during the first', () => {
  describe.each(HOOKS)('with %s', (hooks) => {
    it.each(CHANGE_NAMES)('when an item is %s', async (change) => {
      for (const test of casesOf(hooks, change)) {
        hasRevision = false;
        start();
        editForm(test);
        // This provider stores what the hooks return, so a copy keeps every field.
        wanted = editItems(itemsOf(file.blocks), test, (item) => item);
        const run = async () => {
          const sent = wanted;
          expect(await save(test)).toBe('saved');
          const { blocks: expected } = hookOf(
            test.server,
            test.level
          )(hookOf(test.client, test.level)({ blocks: sent }));
          expect([test, file.blocks]).toEqual([test, expected]);
        };
        duringWrite = () => typeInForm(test);
        await run();
        duringWrite = undefined;
        await run();
      }
    });
  });
});
