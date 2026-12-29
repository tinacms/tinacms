import { QueryClient } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { Toaster } from '@tinacms/ui/components/sonner';
import { type ReactNode, use, useReducer, useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { asResolvedConfig } from '../config';
import { ContentError } from '../core/content/contract';
import { toFieldAddress } from '../core/field/address';
import { definePlugin } from '../core/plugin';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { contentKeys } from '../editor/content-queries';
import { FormScopeContext } from '../editor/context';
import {
  Field,
  FormProvider,
  TinaProvider,
  useDiscardEdits,
  useFormSave,
  useStaleDraft,
} from '../editor/index';
import { readDraft, writeDraft } from '../form/drafts';
import { readFormStore, toFormId } from '../form/form-store';
import { required } from '../plugins/fields';
import objectFieldPlugin from '../plugins/fields/object/object-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { connectionOf } from '../test/connection';
import { simulateReload } from '../test/simulate-reload';
import { DocumentForm } from './document-form';
import { DocumentScope } from './document-scope';

const PAGE = 'content/posts/a.mdx';
const FORM = toFormId(PAGE);
const doc = (title: string, tag = 't'): TinaDocument => ({ title, tag });
const fields = [
  { name: 'title', type: 'string', label: 'Title', validators: [required()] },
  { name: 'tag', type: 'string', label: 'Tag' },
] satisfies CollectionSchema['fields'];
const collection = {
  name: 'post',
  path: 'content/posts',
  format: 'mdx',
  fields,
} satisfies CollectionSchema;

function Probes() {
  const save = useFormSave();
  const discard = useDiscardEdits();
  const stale = useStaleDraft();
  return (
    <>
      <Field address={toFieldAddress('title')} />
      <Field address={toFieldAddress('tag')} />
      <button type='button' onClick={() => void save().catch(() => {})}>
        save
      </button>
      <button type='button' onClick={discard}>
        discard
      </button>
      <button type='button' onClick={stale?.resume}>
        resume
      </button>
      <span data-testid='cause'>{stale?.cause}</span>
    </>
  );
}
const Gate = ({ children }: { children: ReactNode }) =>
  use(FormScopeContext) ? children : null;

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
const input = (name: string) =>
  screen.getByRole<HTMLInputElement>('textbox', { name: new RegExp(name) });
const opened = () =>
  screen.findAllByRole('textbox', undefined, { timeout: 5000 });
const type = async (value: string, name = 'Title') => {
  fireEvent.change(input(name), { target: { value } });
  await settle();
};
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settle();
};
const gate = () => {
  let open = () => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
};

interface OpenForm {
  passes: (document: TinaDocument | undefined, path?: string) => Promise<void>;
  leaveAndReturn: (meanwhile?: () => Promise<void>) => Promise<void>;
  written: () => TinaDocument | undefined;
}

let writing: Promise<void> | undefined;
let reading: Promise<void> | undefined;
let replying: Promise<void> | undefined;
let refusal: TinaDocument | undefined;
let stores: (document: TinaDocument) => TinaDocument;
beforeEach(() => {
  writing = reading = replying = refusal = undefined;
  stores = (document) => document;
});

const saveTyping = async (value: string, during = async () => {}) => {
  const write = gate();
  writing = write.wait;
  await press('save');
  await type(value);
  await during();
  writing = undefined;
  write.open();
  await settle();
};

const openAdmin = async (
  start: TinaDocument | null = doc('A'),
  shape: CollectionSchema = collection,
  children = <Probes />
) => {
  let file = start;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const write = async (_: string, path: string, value: TinaDocument) => {
    await writing;
    if (refusal) {
      file = refusal;
      refusal = undefined;
      throw new ContentError('conflict');
    }
    file = structuredClone(stores(value));
    await replying;
    return { path, document: stores(value) };
  };
  const content = definePlugin({
    name: 'test:content',
    provides: ['content'],
    client: async () => ({
      default: {
        slice: () => ({
          list: async () => connectionOf([]),
          get: async (_: string, path: string) => {
            const found = file
              ? { path, document: structuredClone(file) }
              : null;
            await reading;
            return found;
          },
          update: write,
          create: write,
          templateSaves: true,
        }),
      },
    }),
  });
  const config = asResolvedConfig({
    plugins: [
      content,
      stringFieldPlugin,
      objectFieldPlugin,
      coreValidatorsPlugin,
    ],
    schema: { collections: [shape] },
  });
  const ui = (shown: boolean) => (
    <TinaProvider config={config} queryClient={queryClient}>
      <DocumentScope collection={shape} path={shown ? PAGE : undefined}>
        {shown ? <Gate>{children}</Gate> : null}
      </DocumentScope>
    </TinaProvider>
  );
  const view = render(ui(true));
  await opened();
  const refetch = async () => {
    await act(async () => {
      void queryClient.invalidateQueries({ queryKey: contentKeys.all() });
    });
    await settle();
  };
  return {
    passes: async (document: TinaDocument | undefined) => {
      if (document) file = document;
      await refetch();
    },
    leaveAndReturn: async (meanwhile = async () => {}) => {
      view.rerender(ui(false));
      await meanwhile();
      view.rerender(ui(true));
      await settle();
    },
    written: () => file ?? undefined,
    refetch,
  };
};

const pageConfig = () =>
  asResolvedConfig({
    plugins: [stringFieldPlugin, coreValidatorsPlugin],
    schema: { collections: [] },
  });

const openPage = async (
  passes: 'fixed' | 'inline' | 'updates' = 'fixed',
  returnsEntry = false,
  start: { document?: TinaDocument } = { document: doc('A') }
): Promise<OpenForm> => {
  let written: TinaDocument | undefined;
  let now: { document?: TinaDocument; path: string; shown: boolean } = {
    ...start,
    path: PAGE,
    shown: true,
  };
  let set = (_: typeof now) => {};
  const change = async (next: Partial<typeof now>) => {
    now = { ...now, ...next };
    await act(async () => set(now));
    await settle();
  };
  function Page() {
    const [{ document, path, shown }, setPage] = useState(now);
    const [, rerender] = useReducer((count: number) => count + 1, 0);
    set = setPage;
    if (!shown) return null;
    return (
      <FormProvider
        collection={collection}
        path={path}
        document={passes === 'inline' && document ? { ...document } : document}
        onSave={async (value) => {
          await writing;
          written = value;
          rerender();
          if (passes === 'updates') set((now = { ...now, document: value }));
          return returnsEntry ? { document: value } : undefined;
        }}
      >
        <Probes />
      </FormProvider>
    );
  }
  render(
    <TinaProvider config={pageConfig()}>
      <Page />
    </TinaProvider>
  );
  await opened();
  return {
    passes: (document, path = now.path) => change({ document, path }),
    leaveAndReturn: async (meanwhile = async () => {}) => {
      await change({ shown: false });
      await meanwhile();
      await change({ shown: true });
    },
    written: () => written,
  };
};

const expectNextSave = async (form: OpenForm, title: string, tag = 't2') => {
  expect(input('Title')).toHaveValue(title);
  await type(tag, 'Tag');
  await press('save');
  expect(form.written()).toEqual({ title, tag });
};

type Case = [
  name: string,
  steps: (form: OpenForm) => Promise<void>,
  title: string,
];

const theirSaves: Case[] = [
  [
    'a save that equals the undone text, before the undo',
    async (form) => {
      await type('B');
      await form.leaveAndReturn();
      await form.passes(doc('B'));
      await type('A');
    },
    'B',
  ],
  [
    'a save that equals the undone text, after the undo',
    async (form) => {
      await type('B');
      await form.leaveAndReturn();
      await type('A');
      await form.passes(doc('B'));
    },
    'B',
  ],
  [
    'a save that equals the discarded text, before Discard',
    async (form) => {
      await type('M');
      await form.leaveAndReturn();
      await form.passes(doc('M'));
      await press('discard');
    },
    'M',
  ],
  [
    'a save that equals the discarded text, after Discard',
    async (form) => {
      await type('M');
      await form.leaveAndReturn();
      await press('discard');
      await form.passes(doc('M'));
    },
    'M',
  ],
  [
    'a save made while the editor was away',
    async (form) => {
      await type('M');
      await form.leaveAndReturn(() => form.passes(doc('T')));
      expect(input('Title')).toHaveValue('M');
      await press('discard');
    },
    'T',
  ],
];

const reverts: Case[] = ['undo', 'discard'].flatMap((how) => {
  const back = () => (how === 'undo' ? type('X') : press('discard'));
  return [
    [
      `a revert before the ${how} of text typed during a save`,
      async (form) => {
        await type('X');
        await saveTyping('XY');
        await form.passes(doc('A'));
        expect(input('Title')).toHaveValue('XY');
        await back();
      },
      'A',
    ],
    [
      `a revert after the ${how} of text typed during a save`,
      async (form) => {
        await type('X');
        await saveTyping('XY');
        await back();
        await form.passes(doc('A'));
      },
      'A',
    ],
  ] satisfies Case[];
});
reverts.push([
  'a revert after leaving, returning and saving',
  async (form) => {
    await type('M');
    await form.leaveAndReturn();
    await press('save');
    await form.passes(doc('A'));
  },
  'A',
]);

const ownSaves: Case[] = [
  [
    'the saved text after Discard',
    async (form) => {
      await type('X');
      await form.leaveAndReturn();
      await press('save');
      await type('XY');
      await press('discard');
    },
    'X',
  ],
  [
    'the saved text after leaving and Discard',
    async (form) => {
      await type('X');
      await press('save');
      await type('XY');
      await form.leaveAndReturn();
      await press('discard');
    },
    'X',
  ],
  [
    'the text typed during the save',
    async () => {
      await type('X');
      await saveTyping('XY');
    },
    'XY',
  ],
  [
    'the saved text in the same input when that text is undone',
    async () => {
      await type('X');
      await saveTyping('XY');
      const typedIn = input('Title');
      await type('X');
      expect(input('Title')).toBe(typedIn);
    },
    'X',
  ],
];

describe.each([
  ['the admin', openAdmin],
  ['a page that updates', () => openPage('updates')],
  ['a page that updates, with the entry', () => openPage('updates', true)],
])('the form in %s', (_, open) => {
  it.each([...theirSaves, ...reverts, ...ownSaves])(
    'shows and keeps %s',
    async (_name, steps, title) => {
      const form = await open();
      await steps(form);
      await expectNextSave(form, title);
    }
  );
});

describe.each([
  ['fixed', false],
  ['fixed', true],
  ['inline', false],
  ['inline', true],
] as const)('the form on a page, %s document, entry: %s', (passes, entry) => {
  it.each([...theirSaves, ...ownSaves])(
    'shows and keeps %s',
    async (_name, steps, title) => {
      const form = await openPage(passes, entry);
      await steps(form);
      await expectNextSave(form, title);
    }
  );
});

describe('the form on a page', () => {
  it.each([true, false])(
    'takes a document passed during the write, entry: %s',
    async (entry) => {
      const form = await openPage('fixed', entry);
      await type('XYZ');
      await saveTyping('XYZ', () => form.passes(doc('xyz')));
      await expectNextSave(form, 'xyz');
    }
  );

  it('keeps text typed in another field while the page passes the stored document', async () => {
    const form = await openPage();
    await type('XYZ');
    await saveTyping('XYZ', async () => {
      await type('typed', 'Tag');
      await form.passes(doc('xyz'));
    });
    expect(input('Tag')).toHaveValue('typed');
    await expectNextSave(form, 'xyz');
  });

  it('keeps its text while the page has no document, then takes the next one', async () => {
    const form = await openPage();
    await type('X');
    await press('save');
    await form.passes(undefined);
    expect(input('Title')).toHaveValue('X');
    await form.passes(doc('A'));
    await expectNextSave(form, 'A');
  });

  it('takes the first document over early text, and offers that text', async () => {
    const form = await openPage('fixed', false, {});
    await type('M');
    await form.passes(doc('A'));
    expect(input('Title')).toHaveValue('A');
    await press('resume');
    await expectNextSave(form, 'M');
  });

  it.each([
    ['the last document', 'fixed', 'A'],
    ['a copy of the last document', 'inline', 'A'],
    ['the last document, saved in the same step', 'fixed', 'X'],
  ] as const)(
    'takes the first document of a path over text typed on %s',
    async (_name, passes, title) => {
      const last = doc('A');
      const form = await openPage(passes, false, { document: last });
      const kept = title === 'A' ? last : doc(title);
      await form.passes(kept, 'content/posts/b.mdx');
      await type('M');
      await form.passes(doc('B', 'theirs'));
      await press('save');
      expect(form.written()).toEqual(doc('B', 'theirs'));
      await press('resume');
      await press('save');
      expect(form.written()).toEqual(doc('M', 'theirs'));
    }
  );

  const providers = (documents: (TinaDocument | undefined)[], path = PAGE) => (
    <TinaProvider config={pageConfig()}>
      {documents.map((document, index) => (
        <FormProvider
          key={index === 0 ? 'first' : 'second'}
          collection={collection}
          path={path}
          document={document}
        >
          <Field address={toFieldAddress('title')} />
        </FormProvider>
      ))}
    </TinaProvider>
  );
  const boxes = () =>
    screen.getAllByRole<HTMLInputElement>('textbox', { name: /Title/ });
  const titles = () => boxes().map((el) => el.value);
  const open = async (documents: (TinaDocument | undefined)[]) => {
    const view = render(providers(documents));
    await opened();
    await settle();
    return async (...next: Parameters<typeof providers>) => {
      view.rerender(providers(...next));
      await settle();
    };
  };

  it('shows one document in two providers on one path', async () => {
    const b = doc('B');
    const shows = await open([doc('A'), b]);
    expect(titles()).toEqual(['B', 'B']);
    await shows([doc('T'), b]);
    expect(titles()).toEqual(['T', 'T']);
  });

  it('keeps typed text through another path and a later second provider', async () => {
    const shows = await open([doc('A'), undefined]);
    fireEvent.change(boxes()[0], { target: { value: 'typed' } });
    await settle();
    await shows([undefined], 'content/posts/b.mdx');
    await shows([doc('A'), undefined]);
    await shows([doc('A'), doc('A')]);
    expect(titles()).toEqual(['typed', 'typed']);
  });
});

describe('the form in the admin', () => {
  it('never takes an old read that a save overlaps', async () => {
    const form = await openAdmin();
    await type('X');
    const read = gate();
    reading = read.wait;
    await form.refetch();
    reading = undefined;
    await saveTyping('XY');
    read.open();
    await settle();
    await press('discard');
    await expectNextSave(form, 'X');
  });

  it.each(['T', 'A'])(
    'takes %s, saved before a slow answer, from the read that follows',
    async (title) => {
      const form = await openAdmin();
      await type('X');
      const [reply, read] = [gate(), gate()];
      replying = reply.wait;
      await press('save');
      reading = read.wait;
      await form.passes(doc(title));
      replying = reading = undefined;
      reply.open();
      await settle();
      read.open();
      await settle();
      await expectNextSave(form, title);
    }
  );

  it('puts resumed edits on the document of a refused save, and follows it', async () => {
    const form = await openAdmin(
      doc('A'),
      collection,
      <>
        <DocumentForm />
        <Toaster />
      </>
    );
    await type('M');
    refusal = doc('A', 'theirs');
    await press('Save');
    expect(input('Title')).toHaveValue('A');
    await press('Resume');
    await press('Save');
    expect(form.written()).toEqual(doc('M', 'theirs'));
    await type('M2');
    await press('Save');
    await form.passes(doc('M', 'theirs'));
    expect(input('Title')).toHaveValue('M');
    await type('t2', 'Tag');
    await press('Save');
    expect(form.written()).toEqual(doc('M', 't2'));
  });

  it('takes the document that waits when Resume leaves no unsaved edits', async () => {
    writeDraft(FORM, { values: doc('M'), baseline: doc('A') });
    const form = await openAdmin();
    await type('X');
    await press('resume');
    await type('M');
    await press('save');
    await type('Y');
    await form.passes(doc('T', 'theirs'));
    await press('resume');
    expect(input('Title')).toHaveValue('T');
    expect(input('Tag')).toHaveValue('theirs');
    await type('mine', 'Tag');
    await press('save');
    expect(form.written()).toEqual(doc('T', 'mine'));
  });

  it('drops the document that waits when the save puts the old text back', async () => {
    stores = (document) => ({ ...document, tag: String(document.tag).trim() });
    const form = await openAdmin();
    await type('t ', 'Tag');
    await form.passes(doc('T'));
    await press('save');
    expect(form.written()).toEqual(doc('A'));
    expect(input('Tag')).toHaveValue('t');
    expect(readFormStore().forms[FORM]?.values).toEqual(doc('A'));
    await form.leaveAndReturn();
    expect(input('Title')).toHaveValue('A');
    await type('mine', 'Tag');
    await press('save');
    expect(form.written()).toEqual(doc('A', 'mine'));
  });

  it('keeps edits on their template and discards to the new one', async () => {
    const form = await openAdmin(
      { _template: 'one', ...doc('A') },
      {
        name: 'post',
        path: 'content/posts',
        format: 'mdx',
        templates: [
          { name: 'one', fields },
          { name: 'two', fields },
        ],
      }
    );
    await type('M');
    await form.passes({ _template: 'two', ...doc('T') });
    expect(input('Title')).toHaveValue('M');
    await press('discard');
    await type('t2', 'Tag');
    await press('save');
    expect(form.written()).toEqual({ _template: 'two', ...doc('T', 't2') });
  });

  it('keeps a live error until the form takes the newer document', async () => {
    const form = await openAdmin();
    await type('');
    fireEvent.blur(input('Title'));
    await form.passes(doc('T'));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await press('discard');
    expect(screen.queryByRole('alert')).toBeNull();
    await expectNextSave(form, 'T');
  });

  it('keeps the input mounted through a rewrite with the same values', async () => {
    const form = await openAdmin();
    await type('X');
    await press('save');
    const typedIn = input('Title');
    await form.passes({ tag: 't', title: 'X' });
    expect(input('Title')).toBe(typedIn);
    await expectNextSave(form, 'X');
  });

  it('keeps text deleted that was typed during the first save of a new document', async () => {
    writeDraft(FORM, { values: doc('N'), baseline: {}, new: true });
    const form = await openAdmin(null);
    expect(input('Title')).toHaveValue('N');
    await saveTyping('N1');
    expect(input('Title')).toHaveValue('N1');
    await type('N');
    await form.passes(doc('N'));
    await expectNextSave(form, 'N');
  });

  it('keeps typed text in a file that equals the document of the last path', async () => {
    const page = await openPage();
    await page.passes(doc('B'), 'content/posts/b.mdx');
    cleanup();
    const form = await openAdmin(doc('B'));
    await type('M');
    await form.passes(doc('T'));
    await expectNextSave(form, 'M');
  });

  it('keeps the edits through a rename, and the document that waits', async () => {
    const form = await openAdmin();
    await type('M');
    await form.passes(doc('T'));
    const to = toFormId('content/posts/b.mdx');
    act(() => readFormStore().moveForm(FORM, to));
    act(() => readFormStore().discardEdits(to));
    expect(readFormStore().forms[to]?.values).toEqual(doc('T'));
  });

  it('leaves the draft of another tab alone when a newer document waits', async () => {
    const form = await openAdmin();
    await type('M1');
    writeDraft(FORM, { values: doc('M2'), baseline: doc('A') });
    await form.passes(doc('T'));
    await act(async () => simulateReload());
    expect(readDraft(FORM)?.values).toEqual(doc('M2'));
  });

  it('keeps the words of the Resume prompt while a newer document waits', async () => {
    writeDraft(FORM, { values: doc('Kept'), baseline: doc('A') });
    const form = await openAdmin();
    await type('M');
    await form.passes(doc('T'));
    expect(screen.getByTestId('cause')).toHaveTextContent('kept');
    await expectNextSave(form, 'M');
  });
});
