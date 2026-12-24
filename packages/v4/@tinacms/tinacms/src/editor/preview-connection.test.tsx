import { act, render, screen, waitFor } from '@testing-library/react';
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
import {
  type CollectionActions,
  useCollectionActions,
} from './collection-documents';
import { FormScopeContext } from './context';
import { itemLevel } from './form-view-state';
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
  get: ContentProvider['get']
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
        <Connection iframeRef={iframeRef} />
      </FormProvider>
    </TinaProvider>
  );
};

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

describe('usePreviewConnection after a rename', () => {
  const at = (name: string) => `content/pages/${name}.mdx`;

  const renderPreviewOfPages = async (files: Map<string, TinaDocument>) => {
    const move = (from: string, to: string) => {
      const document = files.get(from);
      if (!document) return;
      files.delete(from);
      files.set(to, document);
    };
    const contentPlugin = definePlugin({
      name: 'test:content:files',
      provides: ['content'],
      client: async () => ({
        default: {
          slice: (): Partial<ContentProvider> => ({
            get: async (_c, p) => {
              const document = files.get(p);
              return document ? { path: p, document } : null;
            },
            list: async () => connectionOf([]),
            update: async (_c, p, value) => ({ path: p, document: value }),
            delete: async (_c, p) => {
              files.delete(p);
            },
            rename: async (_c, from, to) => {
              move(from, to);
              return { entry: { path: to }, referrers: [] };
            },
            renameFolder: async (_c, from, to) => {
              const prefix = `content/pages/${from}/`;
              const moved = [...files.keys()]
                .filter((p) => p.startsWith(prefix))
                .map((p) => ({
                  from: p,
                  to: `content/pages/${to}/${p.slice(prefix.length)}`,
                }));
              for (const pair of moved) move(pair.from, pair.to);
              return {
                folder: { path: to, name: to, documentCount: moved.length },
                moved,
                referrers: [],
              };
            },
          }),
        },
      }),
    });
    const config = asResolvedConfig({
      plugins: [
        stringFieldPlugin,
        referenceFieldPlugin,
        contentPlugin,
        coreValidatorsPlugin,
      ],
      schema: { collections: [referenceCollection, pageCollection] },
    });
    const actions: { current?: CollectionActions } = {};
    function Actions() {
      actions.current = useCollectionActions('page');
      return null;
    }
    const iframe = fakeIframe();
    // The document that references `target` mounts anew on each open.
    const Ui = ({ target, visit }: { target: string; visit: number }) => {
      return (
        <TinaProvider config={config}>
          <Actions />
          <FormProvider
            key={visit}
            collection={referenceCollection}
            path={`content/posts/visit-${visit}.mdx`}
            document={{ title: 'Hello', page: target }}
          >
            <LabelledFields />
            <Connection
              iframeRef={iframe.ref}
              options={{
                open: {
                  collection: 'post',
                  path: `content/posts/visit-${visit}.mdx`,
                },
              }}
            />
          </FormProvider>
        </TinaProvider>
      );
    };
    let visit = 0;
    const view = render(<Ui target={at('a/x')} visit={visit} />);
    const open = async (target: string, title: string) => {
      visit += 1;
      iframe.postMessage.mockClear();
      view.rerender(<Ui target={target} visit={visit} />);
      await screen.findByRole('textbox', { name: /^Title\b/ });
      hear(iframe);
      await waitFor(() =>
        expect(iframe.postMessage).toHaveBeenCalledWith(
          valuesMessage({ title: 'Hello', page: { title } }),
          window.origin
        )
      );
    };
    await screen.findByRole('textbox', { name: /^Title\b/ });
    const run = (action: (to: CollectionActions) => Promise<unknown>) =>
      act(async () => {
        if (actions.current) await action(actions.current);
      });
    return { open, run };
  };

  const twoFiles = () =>
    new Map<string, TinaDocument>([
      [at('a/x'), { title: 'Mine' }],
      [at('b/x'), { title: 'Theirs' }],
    ]);

  it.each([
    [
      'document',
      (to: CollectionActions) => to.renameDocument(at('a/x'), at('a/y')),
      (to: CollectionActions) => to.renameDocument(at('a/y'), at('a/x')),
    ],
    [
      'folder',
      (to: CollectionActions) => to.renameFolder('a', 'c'),
      (to: CollectionActions) => to.renameFolder('c', 'a'),
    ],
  ])(
    'reads a referenced document again after a %s rename there and back',
    async (_kind, there, back) => {
      const { open, run } = await renderPreviewOfPages(twoFiles());
      await open(at('a/x'), 'Mine');
      await run(there);
      await run(back);
      await open(at('a/x'), 'Mine');
    }
  );

  it.each([
    [
      'document',
      (to: CollectionActions) => to.deleteDocument(at('b/x')),
      (to: CollectionActions) => to.renameDocument(at('a/x'), at('b/x')),
    ],
    [
      'folder',
      (to: CollectionActions) => to.deleteDocument(at('b/x')),
      (to: CollectionActions) => to.renameFolder('a', 'b'),
    ],
  ])(
    'reads a referenced document again after a %s rename onto a deleted name',
    async (_kind, remove, rename) => {
      const { open, run } = await renderPreviewOfPages(twoFiles());
      await open(at('b/x'), 'Theirs');
      await run(remove);
      await run(rename);
      await open(at('b/x'), 'Mine');
    }
  );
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
