import { act, render, screen, waitFor } from '@testing-library/react';
import { type RefObject, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import { toFieldAddress } from '../core/field/address';
import { definePlugin } from '../core/plugin';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { toFormId, useFormStore } from '../form/form-store';
import { t } from '../index';
import referenceFieldPlugin from '../plugins/fields/reference/reference-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import {
  activateMessage,
  documentsMessage,
  readyMessage,
} from '../preview/protocol';
import { TinaProvider } from './index';
import {
  type ReferenceStep,
  type PreviewConnectionOptions,
  usePreviewConnection,
} from './preview-connection';

const post: CollectionSchema = {
  name: 'post',
  path: 'content/posts',
  format: 'mdx',
  fields: [
    t.string({ name: 'title', label: 'Title' }),
    t.reference({ name: 'author', label: 'Author', collections: ['author'] }),
    t.array({
      name: 'blocks',
      label: 'Blocks',
      templates: [
        {
          name: 'hero',
          label: 'Hero',
          fields: [t.string({ name: 'headline', label: 'Headline' })],
        },
      ],
    }),
  ],
};
const author: CollectionSchema = {
  name: 'author',
  path: 'content/authors',
  format: 'md',
  fields: [t.string({ name: 'name', label: 'Name' })],
};
const global: CollectionSchema = {
  name: 'global',
  path: 'content/global',
  format: 'json',
  fields: [t.string({ name: 'siteName', label: 'Site name' })],
};

const A = 'content/posts/a.mdx';
const B = 'content/posts/b.mdx';
const AUTHOR = 'content/authors/jane.md';
const NAV = 'content/global/site.json';
const POST_REF = { collection: 'post', path: A };
const AUTHOR_REF = { collection: 'author', path: AUTHOR };

const documents: Record<string, TinaDocument> = {
  [A]: {
    title: 'A',
    author: AUTHOR,
    blocks: [{ _template: 'hero', headline: 'Welcome' }],
  },
  [B]: { title: 'B' },
  [AUTHOR]: { name: 'Jane' },
  [NAV]: { siteName: 'Site' },
};

const frame = () => {
  const contentWindow = { postMessage: vi.fn() };
  return {
    ref: {
      current: { contentWindow } as unknown as HTMLIFrameElement,
    } as RefObject<HTMLIFrameElement | null>,
    window: contentWindow,
    posted: (type: string) =>
      contentWindow.postMessage.mock.calls
        .map(([message]) => message)
        .filter((message) => message.type === type),
  };
};

const fromPage = (data: unknown, page: { postMessage: unknown }) => {
  const event = new MessageEvent('message', { data });
  Object.defineProperty(event, 'origin', { value: window.origin });
  Object.defineProperty(event, 'source', { value: page });
  act(() => {
    window.dispatchEvent(event);
  });
};

const register = (path: string) =>
  act(() => {
    useFormStore.getState().registerForm(toFormId(path), {
      ...Object.fromEntries(
        Object.entries(documents[path] ?? {}).map(([key, value]) => [
          toFieldAddress(key),
          value,
        ])
      ),
    });
  });

const get = vi.fn(async (_collection: string, path: string) =>
  documents[path] ? { path, document: documents[path] } : null
);

const contentPlugin = definePlugin({
  name: 'test:content:stub',
  provides: ['content'],
  client: async () => ({
    default: {
      slice: () => ({
        get,
        list: async () => [],
        update: async (_c: string, p: string, value: TinaDocument) => ({
          path: p,
          document: value,
        }),
      }),
    },
  }),
});

function Connection({
  iframeRef,
  options,
}: {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  options: PreviewConnectionOptions;
}) {
  usePreviewConnection(iframeRef, options);
  return <p>connected</p>;
}

const config = asResolvedConfig({
  plugins: [stringFieldPlugin, referenceFieldPlugin, contentPlugin],
  schema: { collections: [post, author, global] },
});

const setup = async (options: PreviewConnectionOptions = {}) => {
  const page = frame();
  const onOpen = vi.fn();
  const onNothingToEdit = vi.fn();
  const merged = { onOpen, onNothingToEdit, ...options };
  const view = render(
    <TinaProvider config={config}>
      <Connection iframeRef={page.ref} options={merged} />
    </TinaProvider>
  );
  await screen.findByText('connected');
  const rerender = (next: PreviewConnectionOptions) =>
    view.rerender(
      <TinaProvider config={config}>
        <Connection iframeRef={page.ref} options={{ ...merged, ...next }} />
      </TinaProvider>
    );
  return { page, onOpen, onNothingToEdit, view, merged, rerender };
};

const URL_A = 'http://site.test/a';
const URL_B = 'http://site.test/b';

beforeEach(() => {
  act(() => {
    useFormStore.setState({ forms: {}, active: null, hovered: null });
  });
  get.mockClear();
});
afterEach(() => vi.restoreAllMocks());

describe('declared pages', () => {
  it('posts each declared document that has a form, named by its path', async () => {
    register(A);
    register(NAV);
    const { page } = await setup({ open: POST_REF });
    fromPage(
      readyMessage(
        [{ path: A }, { path: NAV, shared: true }, { path: B }],
        URL_A
      ),
      page.window
    );
    const values = page.posted('tina:values');
    expect(values.map((message) => message.document).sort()).toEqual([NAV, A]);
    expect(values.find((message) => message.document === NAV).values).toEqual({
      siteName: 'Site',
    });
  });

  it('replies to every ready with the values and the outline, even when nothing changed', async () => {
    register(A);
    const { page } = await setup({ open: POST_REF });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    expect(page.posted('tina:outline')).toHaveLength(2);
    expect(page.posted('tina:values')).toHaveLength(2);
  });

  it.each([
    ['from a step', { from: POST_REF, prefix: 'author' }, false],
    ['from the navigator', null, false],
    ['after a discard', null, true],
  ])(
    'shows an author edit on a post that moved with a branch switch, opened %s',
    async (_, step, discarded) => {
      const title = toFieldAddress('title');
      register(A);
      register(AUTHOR);
      act(() => {
        const store = useFormStore.getState();
        if (discarded) store.setFieldValue(toFormId(A), title, 'Typed');
        store.setBranch(store.branch, [], [toFormId(A)]);
      });
      register(A);
      if (discarded) {
        act(() => useFormStore.getState().discardEdits(toFormId(A)));
      }
      const { page } = await setup({ open: AUTHOR_REF, step });
      fromPage(readyMessage([{ path: A }], URL_A), page.window);
      page.window.postMessage.mockClear();
      act(() => {
        useFormStore
          .getState()
          .setFieldValue(toFormId(AUTHOR), toFieldAddress('name'), 'Janet');
      });
      expect(page.posted('tina:values').at(-1)?.values).toMatchObject({
        author: { name: 'Janet' },
      });
    }
  );

  it('shows an author edit on the post page while the author is open', async () => {
    register(A);
    register(AUTHOR);
    const { page } = await setup({
      open: AUTHOR_REF,
      step: { from: POST_REF, prefix: 'author' },
    });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    page.window.postMessage.mockClear();
    act(() => {
      useFormStore
        .getState()
        .setFieldValue(toFormId(AUTHOR), toFieldAddress('name'), 'Janet');
    });
    const latest = page.posted('tina:values').at(-1);
    expect(latest.document).toBe(A);
    expect(latest.values.author).toEqual({ name: 'Janet' });
  });

  it('posts the document a step came from to a page that declares nothing', async () => {
    register(A);
    register(AUTHOR);
    const { page } = await setup({
      open: AUTHOR_REF,
      step: { from: POST_REF, prefix: 'author' },
    });
    fromPage(readyMessage(), page.window);
    const latest = page.posted('tina:values').at(-1);
    expect(latest.document).toBeUndefined();
    expect(latest.values.title).toBe('A');
  });
});

describe('following the page', () => {
  it('does not move the form in the first visit, and a click then opens the page’s document', async () => {
    register(B);
    const { page, onOpen } = await setup({
      open: { collection: 'post', path: B },
    });
    fromPage(readyMessage([{ path: NAV, shared: true }], URL_A), page.window);
    fromPage(
      documentsMessage([{ path: NAV, shared: true }, { path: A }], URL_A),
      page.window
    );
    expect(onOpen).not.toHaveBeenCalled();
    register(A);
    fromPage(activateMessage('title'), page.window);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(POST_REF, null);
    expect(useFormStore.getState().active).toEqual({
      formId: toFormId(A),
      address: 'title',
      source: 'page',
    });
  });

  it('opens the document of a followed page', async () => {
    register(A);
    const { page, onOpen } = await setup({ open: POST_REF });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(readyMessage([{ path: B }], URL_B), page.window);
    await waitFor(() =>
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(
        { collection: 'post', path: B },
        null
      )
    );
  });

  it('leaves the form and warns once for a missing document and for a path no collection owns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    register(A);
    const { page, onOpen } = await setup({ open: POST_REF });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(
      readyMessage([{ path: 'content/posts/gone.mdx' }], URL_B),
      page.window
    );
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    fromPage(
      documentsMessage([{ path: 'elsewhere/x.md' }], URL_B),
      page.window
    );
    fromPage(
      documentsMessage([{ path: 'elsewhere/x.md' }], URL_B),
      page.window
    );
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('shows Nothing to edit for a followed page that declares only a shared document', async () => {
    register(A);
    const { page, onNothingToEdit } = await setup({ open: POST_REF });
    vi.useFakeTimers();
    try {
      fromPage(readyMessage([{ path: A }], URL_A), page.window);
      fromPage(readyMessage([{ path: NAV, shared: true }], URL_B), page.window);
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(onNothingToEdit).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('never navigates while the preview is hidden', async () => {
    register(A);
    const { page, onOpen } = await setup({
      open: POST_REF,
      showsPreview: false,
    });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(readyMessage([{ path: B }], URL_B), page.window);
    fromPage(activateMessage('title', B), page.window);
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('following the page while a read is pending', () => {
  const holdRead = () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    get.mockImplementationOnce(async (_collection: string, path: string) => {
      await gate;
      return documents[path] ? { path, document: documents[path] } : null;
    });
    return () =>
      act(async () => {
        release();
      });
  };

  const startOn = async () => {
    register(AUTHOR);
    register(B);
    register(NAV);
    const connection = await setup({ open: AUTHOR_REF });
    fromPage(
      readyMessage([{ path: AUTHOR }], 'http://site.test/jane'),
      connection.page.window
    );
    return connection;
  };

  it('keeps the form on the page the preview opened last when an earlier read resolves later', async () => {
    const releaseA = holdRead();
    const { page, onOpen } = await startOn();
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(readyMessage([{ path: B }], URL_B), page.window);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(
      { collection: 'post', path: B },
      null
    );
    await releaseA();
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('lets a click made while a follow read is pending win', async () => {
    const releaseA = holdRead();
    const { page, onOpen } = await startOn();
    fromPage(
      readyMessage([{ path: NAV, shared: true }, { path: A }], URL_A),
      page.window
    );
    fromPage(activateMessage('siteName', NAV), page.window);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(
      { collection: 'global', path: NAV },
      { from: AUTHOR_REF }
    );
    await releaseA();
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('stays on the open document when the preview returns to it before an earlier read resolves', async () => {
    const releaseA = holdRead();
    const { page, onOpen } = await startOn();
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(
      readyMessage([{ path: AUTHOR }], 'http://site.test/jane'),
      page.window
    );
    await releaseA();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it.each([
    ['no declaration', undefined],
    ['an empty declaration', []],
  ])(
    'leaves the form when the preview moves to a page with %s before an earlier read resolves',
    async (_name, declared) => {
      const releaseA = holdRead();
      const { page, onOpen } = await startOn();
      fromPage(readyMessage([{ path: A }], URL_A), page.window);
      fromPage(readyMessage(declared, URL_B), page.window);
      await releaseA();
      expect(onOpen).not.toHaveBeenCalled();
    }
  );

  it('leaves the form when the preview hides before an earlier read resolves', async () => {
    const releaseA = holdRead();
    const { page, onOpen, rerender } = await startOn();
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    rerender({ showsPreview: false });
    await releaseA();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('stays on Nothing to edit when an earlier read resolves after it', async () => {
    const releaseA = holdRead();
    const { page, onOpen, onNothingToEdit } = await startOn();
    vi.useFakeTimers();
    try {
      fromPage(readyMessage([{ path: A }], URL_A), page.window);
      fromPage(readyMessage([{ path: NAV, shared: true }], URL_B), page.window);
      act(() => {
        vi.advanceTimersByTime(300);
      });
    } finally {
      vi.useRealTimers();
    }
    expect(onNothingToEdit).toHaveBeenCalledOnce();
    await releaseA();
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('clicks on a declared page', () => {
  it('opens the author as a reference step from the post, with the field active', async () => {
    register(A);
    register(AUTHOR);
    const { page, onOpen } = await setup({ open: POST_REF });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(activateMessage('author.name'), page.window);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(AUTHOR_REF, {
      from: POST_REF,
      prefix: 'author',
    });
    expect(useFormStore.getState().active).toEqual({
      formId: toFormId(AUTHOR),
      address: 'name',
      source: 'page',
    });
  });

  it('sets the field when the click is in the document the form shows, and goes back for the document a step came from', async () => {
    register(A);
    register(AUTHOR);
    const { page, onOpen } = await setup({
      open: AUTHOR_REF,
      step: { from: POST_REF, prefix: 'author' },
    });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(activateMessage('author.name'), page.window);
    expect(onOpen).not.toHaveBeenCalled();
    expect(useFormStore.getState().active?.formId).toBe(toFormId(AUTHOR));
    fromPage(activateMessage('title'), page.window);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(POST_REF, null);
    expect(useFormStore.getState().active).toEqual({
      formId: toFormId(A),
      address: 'title',
      source: 'page',
    });
  });

  it('opens a shared document as a reference step from the open document', async () => {
    register(A);
    register(NAV);
    const { page, onOpen } = await setup({ open: POST_REF });
    fromPage(
      readyMessage([{ path: NAV, shared: true }, { path: A }], URL_A),
      page.window
    );
    fromPage(activateMessage('siteName', NAV), page.window);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(
      { collection: 'global', path: NAV },
      { from: POST_REF }
    );
  });

  it('on Collections, opens the page’s document with no step back, and the author as a step from the post', async () => {
    register(A);
    register(AUTHOR);
    const { page, onOpen } = await setup({ open: null });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(activateMessage('title'), page.window);
    expect(onOpen).toHaveBeenLastCalledWith(POST_REF, null);
    fromPage(activateMessage('author.name'), page.window);
    expect(onOpen).toHaveBeenLastCalledWith(AUTHOR_REF, {
      from: POST_REF,
      prefix: 'author',
    });
  });

  it('on Collections, ignores a click from a page that declares nothing', async () => {
    register(A);
    const { page, onOpen } = await setup({ open: null });
    fromPage(readyMessage(), page.window);
    fromPage(activateMessage('title'), page.window);
    expect(onOpen).not.toHaveBeenCalled();
    expect(useFormStore.getState().active).toBeNull();
  });

  it('leaves the form and warns once for a reference whose document is missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const missing = 'content/authors/gone.md';
    act(() => {
      useFormStore.getState().registerForm(toFormId(A), {
        [toFieldAddress('title')]: 'A',
        [toFieldAddress('author')]: missing,
      });
    });
    const { page, onOpen } = await setup({ open: POST_REF });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(activateMessage('author.name'), page.window);
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    fromPage(activateMessage('author.name'), page.window);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(warn).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('outline', () => {
  const outlines = (page: ReturnType<typeof frame>) =>
    page.posted('tina:outline');

  it('names the active field with the label the trail uses, on its declared document', async () => {
    register(A);
    const { page } = await setup({ open: POST_REF });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    page.window.postMessage.mockClear();
    act(() => {
      useFormStore.getState().setActive(toFormId(A), toFieldAddress('title'));
    });
    await waitFor(() => expect(outlines(page)).toHaveLength(1));
    expect(outlines(page)[0]).toMatchObject({
      active: { address: 'title', document: A, name: 'Title' },
      hovered: null,
    });
  });

  it('maps a field of a step’s document onto the reference it came through', async () => {
    register(A);
    register(AUTHOR);
    const { page } = await setup({
      open: AUTHOR_REF,
      step: { from: POST_REF, prefix: 'author' },
    });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    page.window.postMessage.mockClear();
    act(() => {
      useFormStore
        .getState()
        .setActive(toFormId(AUTHOR), toFieldAddress('name'));
      useFormStore
        .getState()
        .setHovered(toFormId(AUTHOR), toFieldAddress('name'));
    });
    await waitFor(() => expect(outlines(page)).toHaveLength(1));
    expect(outlines(page)[0]).toMatchObject({
      active: { address: 'author.name', document: A, name: 'Name' },
      hovered: { address: 'author.name', document: A },
    });
  });

  it('sends no document to an older page', async () => {
    register(A);
    const { page } = await setup({ open: POST_REF });
    fromPage(readyMessage(), page.window);
    page.window.postMessage.mockClear();
    act(() => {
      useFormStore.getState().setHovered(toFormId(A), toFieldAddress('title'));
    });
    await waitFor(() => expect(outlines(page)).toHaveLength(1));
    expect(outlines(page)[0].hovered).toEqual({ address: 'title' });
  });

  it('posts at most one outline per frame however many fields the pointer crosses', async () => {
    register(A);
    const { page } = await setup({ open: POST_REF });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    page.window.postMessage.mockClear();
    act(() => {
      for (const address of ['title', 'author', 'title', 'author', 'title']) {
        useFormStore
          .getState()
          .setHovered(toFormId(A), toFieldAddress(address));
      }
    });
    await waitFor(() => expect(outlines(page)).toHaveLength(1));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(outlines(page)).toHaveLength(1);
  });

  it('ignores a message from the wrong window or origin', async () => {
    register(A);
    const { page, onOpen } = await setup({ open: POST_REF });
    fromPage(readyMessage([{ path: A }], URL_A), { postMessage: vi.fn() });
    expect(page.window.postMessage).not.toHaveBeenCalled();
    const event = new MessageEvent('message', {
      data: activateMessage('title'),
    });
    Object.defineProperty(event, 'origin', { value: 'https://evil.example' });
    Object.defineProperty(event, 'source', { value: page.window });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(onOpen).not.toHaveBeenCalled();
    expect(useFormStore.getState().active).toBeNull();
  });
});

function Stateful({
  iframeRef,
  start,
}: {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  start: typeof POST_REF | null;
}) {
  const [open, setOpen] = useState<typeof POST_REF | null>(start);
  const [step, setStep] = useState<ReferenceStep | null>(null);
  usePreviewConnection(iframeRef, {
    open,
    step,
    onOpen: (target, next) => {
      setOpen(target);
      setStep(next);
    },
  });
  return <p>connected</p>;
}

const setupStateful = async (start: typeof POST_REF | null) => {
  const page = frame();
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [stringFieldPlugin, referenceFieldPlugin, contentPlugin],
        schema: { collections: [post, author, global] },
      })}
    >
      <Stateful iframeRef={page.ref} start={start} />
    </TinaProvider>
  );
  await screen.findByText('connected');
  return page;
};

const lastActive = (page: ReturnType<typeof frame>) =>
  page.posted('tina:outline').at(-1)?.active;

describe('the outline after a reference step opens', () => {
  it.each([
    ['declared page, first click', true, POST_REF],
    ['declared page, click from Collections', true, null],
    ['older page, first click', false, POST_REF],
    ['older page, click from Collections', false, null],
  ] as const)(
    '%s: the last outline names the author field',
    async (_name, isDeclared, start) => {
      register(A);
      register(AUTHOR);
      const page = await setupStateful(start);
      fromPage(
        isDeclared ? readyMessage([{ path: A }], URL_A) : readyMessage(),
        page.window
      );
      if (!isDeclared && start === null) return;
      fromPage(
        activateMessage('author.name', isDeclared ? A : undefined),
        page.window
      );
      await waitFor(() =>
        expect(lastActive(page)).toEqual({
          address: 'author.name',
          ...(isDeclared && { document: A }),
          name: 'Name',
        })
      );
      page.window.postMessage.mockClear();
      fromPage(
        activateMessage('author.name', isDeclared ? A : undefined),
        page.window
      );
      await waitFor(() =>
        expect(useFormStore.getState().active?.formId).toBe(toFormId(AUTHOR))
      );
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(
        page
          .posted('tina:outline')
          .every((outline) => outline.active?.address !== undefined)
      ).toBe(true);
    }
  );

  it('redraws the active field on a reloaded page and after an in-page route, and still dedupes an unchanged outline', async () => {
    register(A);
    const page = await setupStateful(POST_REF);
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    act(() => {
      useFormStore.getState().setActive(toFormId(A), toFieldAddress('title'));
    });
    await waitFor(() => expect(lastActive(page)?.address).toBe('title'));
    page.window.postMessage.mockClear();
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    expect(lastActive(page)).toMatchObject({
      address: 'title',
      document: A,
      name: 'Title',
    });
    page.window.postMessage.mockClear();
    fromPage(documentsMessage([{ path: A }], URL_B), page.window);
    expect(page.posted('tina:outline')).toHaveLength(1);
    expect(lastActive(page)).toMatchObject({ address: 'title', document: A });
    page.window.postMessage.mockClear();
    act(() => {
      useFormStore.getState().setHovered(toFormId(A), toFieldAddress('title'));
      useFormStore.getState().setHovered(toFormId(A), null);
    });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(page.posted('tina:outline')).toHaveLength(0);
  });
});

describe('an undeclared page after a declared one', () => {
  it('leaves the form, never shows Nothing to edit, and sends no document tags', async () => {
    register(A);
    register(B);
    const { page, onOpen, onNothingToEdit } = await setup({
      open: { collection: 'post', path: B },
    });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(readyMessage([{ path: B }], URL_B), page.window);
    await waitFor(() =>
      expect(page.posted('tina:values').at(-1)?.document).toBe(B)
    );
    onOpen.mockClear();
    page.window.postMessage.mockClear();
    vi.useFakeTimers();
    try {
      fromPage(readyMessage(undefined, 'http://site.test/c'), page.window);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(onOpen).not.toHaveBeenCalled();
      expect(onNothingToEdit).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
    expect(page.posted('tina:values').at(-1)?.document).toBeUndefined();
    expect(page.posted('tina:outline').at(-1)).toMatchObject({
      hovered: null,
      active: null,
    });
  });

  it('moves nothing for a ready with no documents and no url, and clears the set for a same-url ready', async () => {
    register(A);
    const { page, onOpen, onNothingToEdit } = await setup({ open: POST_REF });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(readyMessage(), page.window);
    expect(page.posted('tina:values').at(-1)?.document).toBe(A);
    fromPage(readyMessage(undefined, URL_A), page.window);
    expect(page.posted('tina:values').at(-1)?.document).toBeUndefined();
    expect(onOpen).not.toHaveBeenCalled();
    expect(onNothingToEdit).not.toHaveBeenCalled();
  });

  it('opens a post that a later documents message declares', async () => {
    register(A);
    const { page, onOpen } = await setup({ open: POST_REF });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(readyMessage(undefined, URL_B), page.window);
    fromPage(documentsMessage([{ path: B }], URL_B), page.window);
    await waitFor(() =>
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(
        { collection: 'post', path: B },
        null
      )
    );
  });

  it('keeps the page’s own data when the declared post fails to open', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    register(A);
    const { page, onOpen } = await setup({ open: POST_REF });
    fromPage(readyMessage([{ path: A }], URL_A), page.window);
    fromPage(readyMessage(undefined, URL_B), page.window);
    fromPage(
      documentsMessage([{ path: 'elsewhere/c.md' }], URL_B),
      page.window
    );
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(onOpen).not.toHaveBeenCalled();
    expect(
      page.posted('tina:values').filter((v) => v.document === 'elsewhere/c.md')
    ).toHaveLength(0);
  });
});
