import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Component, type ReactNode, type RefObject, use, useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import type { ContentProvider } from '../core/content/contract';
import { toFieldAddress } from '../core/field/address';
import { definePlugin } from '../core/plugin';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { toFormId, useFormStore } from '../form/form-store';
import { t } from '../index';
import objectFieldPlugin from '../plugins/fields/object/object-field.plugin';
import referenceFieldPlugin from '../plugins/fields/reference/reference-field.plugin';
import richTextFieldPlugin from '../plugins/fields/rich-text/rich-text-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import {
  activateMessage,
  documentsMessage,
  readyMessage,
  valuesMessage,
} from '../preview/protocol';
import { LabelledFields } from '../test/labelled-fields';
import { FormScopeContext } from './context';
import { itemLevel } from './form-view-state';
import { useDocument } from './content-queries';
import { FormProvider, TinaProvider } from './index';
import {
  type PreviewConnectionOptions,
  usePreviewConnection,
} from './preview-connection';
import { connectionOf } from '../test/connection';

const collection: CollectionSchema = {
  name: 'post',
  path: 'content/posts',
  format: 'mdx',
  fields: [t.string({ name: 'title', label: 'Title' })],
};
const path = 'content/posts/preview.mdx';
const formId = toFormId(path);
const NO_COLLECTIONS = { collections: [collection] };
const openPost = { collection: 'post', path };

const fakeIframe = () => {
  const contentWindow = { postMessage: vi.fn() };
  return {
    ref: {
      current: { contentWindow } as unknown as HTMLIFrameElement,
    } as RefObject<HTMLIFrameElement | null>,
    postMessage: contentWindow.postMessage,
  };
};

function Connection({
  iframeRef,
  options = { open: openPost },
}: {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  options?: PreviewConnectionOptions;
}) {
  usePreviewConnection(iframeRef, options);
  return null;
}

const messageFromPreview = (
  data: unknown,
  source: unknown,
  origin?: string
) => {
  const event = new MessageEvent('message', { data });
  Object.defineProperty(event, 'origin', {
    value: origin ?? window.origin,
  });
  Object.defineProperty(event, 'source', { value: source });
  act(() => {
    window.dispatchEvent(event);
  });
};

const hear = (iframe: ReturnType<typeof fakeIframe>) =>
  messageFromPreview(readyMessage(), iframe.ref.current?.contentWindow);

const renderConnected = (
  iframeRef: RefObject<HTMLIFrameElement | null>,
  options?: PreviewConnectionOptions
) =>
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [stringFieldPlugin, coreValidatorsPlugin],
        schema: NO_COLLECTIONS,
      })}
    >
      <FormProvider
        collection={collection}
        path={path}
        document={{ title: 'Hello' }}
      >
        <LabelledFields />
        <Connection iframeRef={iframeRef} options={options} />
      </FormProvider>
    </TinaProvider>
  );

const REFERENCED_PATH = 'content/pages/deleted.mdx';

const referenceCollection: CollectionSchema = {
  name: 'post',
  path: 'content/posts',
  format: 'mdx',
  fields: [
    t.string({ name: 'title', label: 'Title' }),
    t.reference({ name: 'page', label: 'Page', collections: ['page'] }),
  ],
};

const pageCollection: CollectionSchema = {
  name: 'page',
  path: 'content/pages',
  format: 'mdx',
  fields: [t.string({ name: 'title', label: 'Title' })],
};

const renderWithReference = (
  iframeRef: RefObject<HTMLIFrameElement | null>,
  get: ContentProvider['get'],
  extra?: ReactNode
) => {
  const contentPlugin = definePlugin({
    name: 'test:content:stub',
    provides: ['content'],
    client: async () => ({
      default: {
        slice: () => ({
          get,
          list: async () => connectionOf([]),
          update: async (_c: string, p: string, value: TinaDocument) => ({
            path: p,
            document: value,
          }),
        }),
      },
    }),
  });
  return render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [
          stringFieldPlugin,
          referenceFieldPlugin,
          contentPlugin,
          coreValidatorsPlugin,
        ],
        schema: { collections: [referenceCollection, pageCollection] },
      })}
    >
      <FormProvider
        collection={referenceCollection}
        path={path}
        document={{ title: 'Hello', page: REFERENCED_PATH }}
      >
        <LabelledFields />
        {extra}
        <Connection iframeRef={iframeRef} />
      </FormProvider>
    </TinaProvider>
  );
};

/** Reads the referenced document as the admin does when that document opens. */
function AdminRead() {
  useDocument('page', REFERENCED_PATH);
  return null;
}

describe('usePreviewConnection reference resolution', () => {
  it('posts once per edit when a reference points at a document that is gone', async () => {
    const get = vi.fn(async () => null);
    const iframe = fakeIframe();
    renderWithReference(iframe.ref, get);
    const input = await screen.findByLabelText(/^Title\b/);
    hear(iframe);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    iframe.postMessage.mockClear();

    await userEvent.type(input, '!');
    const valuesPosts = () =>
      iframe.postMessage.mock.calls.filter(
        ([message]) => message.type === 'tina:values'
      );
    await waitFor(() => expect(valuesPosts()).not.toHaveLength(0));

    // `content.get` answers null for a document that is gone. Reading the
    // cached document rather than the cache entry treats that null as a miss,
    // so every edit re-enters the fetch and posts a second time.
    expect(valuesPosts()).toHaveLength(1);
  });

  it('keeps the path when the document is gone', async () => {
    const iframe = fakeIframe();
    renderWithReference(iframe.ref, async () => null);
    await screen.findByLabelText(/^Title\b/);
    hear(iframe);

    await waitFor(() =>
      expect(iframe.postMessage).toHaveBeenCalledWith(
        valuesMessage({ title: 'Hello', page: REFERENCED_PATH }),
        window.origin
      )
    );
  });

  it('swaps the path for the document it points at', async () => {
    const iframe = fakeIframe();
    renderWithReference(iframe.ref, async () => ({
      path: REFERENCED_PATH,
      document: { title: 'Deleted Page' },
    }));
    await screen.findByLabelText(/^Title\b/);
    hear(iframe);

    await waitFor(() =>
      expect(iframe.postMessage).toHaveBeenCalledWith(
        valuesMessage({ title: 'Hello', page: { title: 'Deleted Page' } }),
        window.origin
      )
    );
  });
});

describe('usePreviewConnection after a branch move', () => {
  const file = { path: REFERENCED_PATH, document: { title: 'New branch' } };
  it.each([
    ['the file, not an untouched form', undefined, file, file.document],
    ['the path when there is no file', undefined, null, REFERENCED_PATH],
    ['a form with edits', 'Typed', file, { title: 'Typed' }],
  ])('shows %s', async (_, typed, entry, shown) => {
    let answer: () => void = () => {};
    const get = vi.fn(
      () =>
        new Promise<typeof entry>((resolve) => {
          answer = () => resolve(entry);
        })
    );
    const iframe = fakeIframe();
    renderWithReference(iframe.ref, get, <AdminRead />);
    const field = await screen.findByRole('textbox', { name: /^title\b/i });
    await waitFor(() => expect(get).toHaveBeenCalledOnce());
    const referenced = toFormId(REFERENCED_PATH);
    const title = toFieldAddress('title');
    act(() => {
      const store = useFormStore.getState();
      store.registerForm(referenced, { [title]: 'Old branch' });
      if (typed) store.setFieldValue(referenced, title, typed);
      store.setBranch(store.branch, [], [referenced]);
    });
    hear(iframe);
    await act(async () => answer());
    fireEvent.change(field, { target: { value: 'Hello!' } });

    await waitFor(() =>
      expect(
        iframe.postMessage.mock.calls.findLast(
          ([message]) => message.type === 'tina:values'
        )?.[0]
      ).toEqual(valuesMessage({ title: 'Hello!', page: shown }))
    );
  });

  it('answers for the open document while it is still unread', async () => {
    const iframe = fakeIframe();
    renderWithReference(iframe.ref, async () => file);
    await screen.findByRole('textbox', { name: /^title\b/i });
    act(() => {
      const store = useFormStore.getState();
      const open = toFormId(path);
      store.setBranch(store.branch, [], [open]);
    });
    iframe.postMessage.mockClear();
    hear(iframe);

    await waitFor(() =>
      expect(iframe.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'tina:values' }),
        window.origin
      )
    );
  });

  it.each([
    ['skips an untouched form', undefined, false],
    ['sends a form with edits', 'Typed', true],
  ])('%s of a declared document', async (_, typed, sent) => {
    const iframe = fakeIframe();
    renderWithReference(iframe.ref, async () => file);
    await screen.findByRole('textbox', { name: /^title\b/i });
    const declared = toFormId(REFERENCED_PATH);
    const title = toFieldAddress('title');
    act(() => {
      const store = useFormStore.getState();
      store.registerForm(declared, { [title]: 'Old branch' });
      if (typed) store.setFieldValue(declared, title, typed);
      store.setBranch(store.branch, [], [declared]);
    });
    messageFromPreview(
      readyMessage([{ path: REFERENCED_PATH }]),
      iframe.ref.current?.contentWindow
    );
    const messages = iframe.postMessage.mock.calls.map(([message]) => message);
    expect(
      messages.some((message) => message.document === REFERENCED_PATH)
    ).toBe(sent);
  });
});

describe('usePreviewConnection', () => {
  it('answers the ready handshake with the registered document', async () => {
    const iframe = fakeIframe();
    renderConnected(iframe.ref);
    await screen.findByLabelText(/^Title\b/);
    iframe.postMessage.mockClear();

    messageFromPreview(readyMessage(), iframe.ref.current?.contentWindow);
    expect(iframe.postMessage).toHaveBeenCalledWith(
      valuesMessage({ title: 'Hello' }),
      window.origin
    );
  });

  it('reposts on every edit — the store chokepoint carries changes to the wire', async () => {
    const iframe = fakeIframe();
    renderConnected(iframe.ref);
    const input = await screen.findByLabelText(/^Title\b/);
    hear(iframe);
    iframe.postMessage.mockClear();

    await userEvent.type(input, '!');
    expect(iframe.postMessage).toHaveBeenCalledWith(
      valuesMessage({ title: 'Hello!' }),
      window.origin
    );
  });

  it('does not repost on markSaved — the values reference is preserved', async () => {
    const iframe = fakeIframe();
    renderConnected(iframe.ref);
    const input = await screen.findByLabelText(/^Title\b/);
    await userEvent.type(input, '!');
    iframe.postMessage.mockClear();

    act(() => {
      useFormStore.getState().markSaved(formId);
    });
    expect(iframe.postMessage).not.toHaveBeenCalled();
  });

  it('sets a preview activate message active and focuses the field', async () => {
    const iframe = fakeIframe();
    renderConnected(iframe.ref);
    const input = await screen.findByLabelText(/^Title\b/);
    expect(input).not.toHaveFocus();

    messageFromPreview(
      activateMessage('title'),
      iframe.ref.current?.contentWindow
    );
    expect(useFormStore.getState().active).toEqual({
      formId,
      address: 'title',
      source: 'page',
    });
    expect(input).toHaveFocus();
  });

  it('calls onActivate once per accepted activate message, and not for a refused one', async () => {
    const iframe = fakeIframe();
    const onActivate = vi.fn();
    renderConnected(iframe.ref, { open: openPost, onActivate });
    await screen.findByLabelText(/^Title\b/);

    messageFromPreview(
      activateMessage('title'),
      iframe.ref.current?.contentWindow,
      'https://evil.example'
    );
    messageFromPreview(activateMessage('title'), { not: 'the iframe' });
    expect(onActivate).not.toHaveBeenCalled();

    messageFromPreview(
      activateMessage('title'),
      iframe.ref.current?.contentWindow
    );
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('calls onPageUrl once per ready or documents message, including from another origin, and not for a foreign window or a url on a different origin', async () => {
    const iframe = fakeIframe();
    const onPageUrl = vi.fn();
    renderConnected(iframe.ref, { open: openPost, onPageUrl });
    await screen.findByLabelText(/^Title\b/);
    const win = iframe.ref.current?.contentWindow;
    const site = 'https://site.example';

    messageFromPreview(readyMessage(undefined, `${site}/a`), win, site);
    expect(onPageUrl).toHaveBeenCalledTimes(1);
    expect(onPageUrl).toHaveBeenLastCalledWith(`${site}/a`);

    messageFromPreview(documentsMessage([], `${site}/b`), win, site);
    expect(onPageUrl).toHaveBeenCalledTimes(2);
    expect(onPageUrl).toHaveBeenLastCalledWith(`${site}/b`);

    messageFromPreview(
      readyMessage(undefined, `${site}/c`),
      { not: 'the iframe' },
      site
    );
    messageFromPreview(
      readyMessage(undefined, 'https://other.example/c'),
      win,
      site
    );
    messageFromPreview(readyMessage(undefined, 'not a url'), win, site);
    messageFromPreview(readyMessage(), win, site);
    expect(onPageUrl).toHaveBeenCalledTimes(2);
  });

  it('opens nothing for a cross-origin ready message even though it reports its url', async () => {
    const iframe = fakeIframe();
    const onOpen = vi.fn();
    const onPageUrl = vi.fn();
    renderConnected(iframe.ref, { open: openPost, onOpen, onPageUrl });
    await screen.findByLabelText(/^Title\b/);
    iframe.postMessage.mockClear();

    messageFromPreview(
      readyMessage(undefined, 'https://site.example/a'),
      iframe.ref.current?.contentWindow,
      'https://site.example'
    );
    expect(onPageUrl).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(iframe.postMessage).not.toHaveBeenCalled();
  });

  it('ignores the wrong origin, the wrong source, and malformed data', async () => {
    const iframe = fakeIframe();
    renderConnected(iframe.ref);
    await screen.findByLabelText(/^Title\b/);
    iframe.postMessage.mockClear();

    messageFromPreview(
      readyMessage(),
      iframe.ref.current?.contentWindow,
      'https://evil.example'
    );
    messageFromPreview(readyMessage(), { not: 'the iframe' });
    messageFromPreview(
      { type: 'tina:activate' },
      iframe.ref.current?.contentWindow
    );
    expect(iframe.postMessage).not.toHaveBeenCalled();
    expect(useFormStore.getState().active).toBeNull();
  });

  it('a ready before any form registers is silent until registration answers it', async () => {
    const iframe = fakeIframe();
    function Bare() {
      const ref = useRef<HTMLIFrameElement | null>(null);
      ref.current = iframe.ref.current;
      usePreviewConnection(ref, { open: openPost });
      return <div>bare</div>;
    }
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [stringFieldPlugin, coreValidatorsPlugin],
          schema: NO_COLLECTIONS,
        })}
      >
        <FormProvider collection={collection} path={path}>
          <Bare />
        </FormProvider>
      </TinaProvider>
    );
    await screen.findByText('bare');
    act(() => {
      useFormStore.setState({ forms: {}, active: null });
    });
    iframe.postMessage.mockClear();
    messageFromPreview(readyMessage(), iframe.ref.current?.contentWindow);
    expect(iframe.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'tina:values' }),
      window.origin
    );

    act(() => {
      useFormStore
        .getState()
        .registerForm(formId, { [toFieldAddress('title')]: 'Late doc' });
    });
    expect(iframe.postMessage).toHaveBeenCalledWith(
      valuesMessage({ title: 'Late doc' }),
      window.origin
    );
  });

  it('streams an already-edited form on switch — no edit needed', async () => {
    const otherPath = 'content/posts/other.mdx';
    const otherFormId = toFormId(otherPath);
    act(() => {
      useFormStore
        .getState()
        .registerForm(otherFormId, { [toFieldAddress('title')]: 'Other' });
      useFormStore
        .getState()
        .setFieldValue(otherFormId, toFieldAddress('title'), 'Other edited');
    });
    const iframe = fakeIframe();
    const tree = (documentPath: string) => (
      <TinaProvider
        config={asResolvedConfig({
          plugins: [stringFieldPlugin, coreValidatorsPlugin],
          schema: NO_COLLECTIONS,
        })}
      >
        <FormProvider
          collection={collection}
          path={documentPath}
          document={{ title: 'Hello' }}
        >
          <LabelledFields />
          <Connection
            iframeRef={iframe.ref}
            options={{ open: { collection: 'post', path: documentPath } }}
          />
        </FormProvider>
      </TinaProvider>
    );
    const { rerender } = render(tree(path));
    await screen.findByLabelText(/^Title\b/);
    hear(iframe);
    iframe.postMessage.mockClear();

    rerender(tree(otherPath));
    await waitFor(() =>
      expect(iframe.postMessage).toHaveBeenCalledWith(
        valuesMessage({ title: 'Other edited' }),
        window.origin
      )
    );
  });

  it("rejects '*' as targetOrigin at construction", async () => {
    const iframe = fakeIframe();
    const caught: unknown[] = [];
    class Catch extends Component<
      { children: ReactNode },
      { failed: boolean }
    > {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      componentDidCatch(error: unknown) {
        caught.push(error);
      }
      render() {
        return this.state.failed ? <p>failed</p> : this.props.children;
      }
    }
    function Wildcard() {
      usePreviewConnection(iframe.ref, { targetOrigin: '*' });
      return null;
    }
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <TinaProvider
        config={asResolvedConfig({ plugins: [], schema: NO_COLLECTIONS })}
      >
        <Catch>
          <Wildcard />
        </Catch>
      </TinaProvider>
    );
    await screen.findByText('failed');
    logged.mockRestore();
    expect(String(caught[0])).toContain('preview-target-origin-wildcard');
  });

  it('goes silent after unmount', async () => {
    const iframe = fakeIframe();
    const { unmount } = renderConnected(iframe.ref);
    await screen.findByLabelText(/^Title\b/);
    unmount();
    iframe.postMessage.mockClear();

    messageFromPreview(readyMessage(), iframe.ref.current?.contentWindow);
    act(() => {
      useFormStore
        .getState()
        .setFieldValue(formId, toFieldAddress('title'), 'late');
    });
    expect(iframe.postMessage).not.toHaveBeenCalled();
  });
});

describe('usePreviewConnection with a read-only field', () => {
  it.each([
    ['readOnly', 'readonly'],
    ['disabled', 'disabled'],
  ] as const)(
    'makes a %s field active on a click in the page and leaves it not editable',
    async (flag, attribute) => {
      const readOnly: CollectionSchema = {
        ...collection,
        fields: [t.string({ name: 'title', label: 'Title', [flag]: true })],
      };
      const iframe = fakeIframe();
      render(
        <TinaProvider
          config={asResolvedConfig({
            plugins: [stringFieldPlugin, coreValidatorsPlugin],
            schema: { collections: [readOnly] },
          })}
        >
          <FormProvider
            collection={readOnly}
            path={path}
            document={{ title: 'Hello' }}
          >
            <LabelledFields />
            <Connection iframeRef={iframe.ref} />
          </FormProvider>
        </TinaProvider>
      );
      const input = await screen.findByLabelText(/^Title\b/);
      hear(iframe);

      messageFromPreview(
        activateMessage('title'),
        iframe.ref.current?.contentWindow
      );
      expect(useFormStore.getState().active).toEqual({
        formId,
        address: 'title',
        source: 'page',
      });
      await userEvent.type(input, '!', { skipClick: true });
      expect(input).toHaveValue('Hello');
      expect(input).toHaveAttribute(attribute);
    }
  );
});

describe('usePreviewConnection with rich-text embeds', () => {
  const withEmbeds: CollectionSchema = {
    name: 'post',
    path: 'content/posts',
    format: 'mdx',
    fields: [
      t.richText({
        name: 'body',
        label: 'Body',
        templates: [
          {
            name: 'Cta',
            label: 'Call to action',
            key: 'cta',
            fields: [t.string({ name: 'title', label: 'Title' })],
          },
        ],
      }),
    ],
  };

  function OpenEmbed() {
    const scope = use(FormScopeContext);
    return (
      <button
        type='button'
        onClick={() =>
          scope?.view
            .getState()
            .openLevel(
              itemLevel('body.anchor-0', 'Call to action', [
                t.string({ name: 'title', label: 'Title' }),
              ])
            )
        }
      >
        Open embed
      </button>
    );
  }

  it('posts an edit made in an embed level as the node props, with no anchor keys', async () => {
    const user = userEvent.setup();
    const iframe = fakeIframe();
    render(
      <TinaProvider
        config={asResolvedConfig({
          plugins: [
            objectFieldPlugin,
            richTextFieldPlugin,
            stringFieldPlugin,
            coreValidatorsPlugin,
          ],
          schema: { collections: [withEmbeds] },
        })}
      >
        <FormProvider
          collection={withEmbeds}
          path={path}
          document={{ body: '<Cta title="Old" />\n' }}
        >
          <LabelledFields />
          <OpenEmbed />
          <Connection iframeRef={iframe.ref} />
        </FormProvider>
      </TinaProvider>
    );
    await user.click(await screen.findByRole('button', { name: 'Open embed' }));
    const title = await screen.findByLabelText(/^Title\b/);
    hear(iframe);
    iframe.postMessage.mockClear();

    await user.type(title, '!');
    const posted = JSON.stringify(iframe.postMessage.mock.lastCall?.[0]);
    expect(posted).toContain('"props":{"title":"Old!"}');
    expect(posted).not.toContain('anchor');
  });
});
