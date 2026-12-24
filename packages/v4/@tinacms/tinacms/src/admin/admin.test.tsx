import { QueryClient } from '@tanstack/react-query';
import { warnedStorage } from './use-gone-form-toasts';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from '@tinacms/ui/components/toast';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { asResolvedConfig } from '../config';
import type { ContentProvider, DocumentEntry } from '../core/content/contract';
import { toFieldAddress } from '../core/field/address';
import { definePlugin } from '../core/plugin';
import type { TinaDocument } from '../core/schema/types';
import type { AdminScreenProps } from '../core/screen/contract';
import { useFieldValue, useFormId } from '../editor/hooks';
import {
  draftKey,
  readDraft,
  readWaitingDrafts,
  writeDraft,
  writeWaitingDrafts,
} from '../form/drafts';
import { toFormId, useFormStore } from '../form/form-store';
import { required } from '../plugins/fields';
import imageFieldPlugin from '../plugins/fields/image/image-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import homePlugin from '../plugins/home/home.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import {
  backToFolder,
  findCollectionTree,
  openCollectionTree,
  returnToTree,
} from '../test/collection-tree';
import { connectionOf } from '../test/connection';
import { TinaAdmin } from './admin';
import { useAdminRoute } from './use-admin-route';

const saved: { path: string; value: TinaDocument }[] = [];

const store: Record<string, DocumentEntry[]> = {
  post: [
    {
      path: 'content/posts/hello.mdx',
      document: { title: 'Hello' },
    },
    {
      path: 'content/posts/second.mdx',
      document: { title: 'Second' },
    },
  ],
  page: [{ path: 'content/pages/about.mdx', document: { title: 'About' } }],
};

const provider: ContentProvider = {
  list: async (collection) =>
    connectionOf((store[collection] ?? []).map(({ path }) => ({ path }))),
  get: async (collection, path) =>
    (store[collection] ?? []).find((entry) => entry.path === path) ?? null,
  update: async (collection, path, value) => {
    saved.push({ path, value });
    const entry = { path, document: { ...value } };
    store[collection] = (store[collection] ?? []).map((candidate) =>
      candidate.path === path ? entry : candidate
    );
    return entry;
  },
};

const listCalls: string[] = [];
const getCalls: string[] = [];

const contentPlugin = definePlugin({
  name: 'test:content',
  provides: ['content'],
  client: async () => ({
    default: {
      slice: () => ({
        list: (collection: string) => {
          listCalls.push(collection);
          return provider.list(collection);
        },
        get: (collection: string, path: string) => {
          getCalls.push(path);
          return provider.get(collection, path);
        },
        update: provider.update,
      }),
    },
  }),
});

function MediaScreen({ segments }: AdminScreenProps) {
  const { navigate } = useAdminRoute();
  return (
    <div>
      <p>media library at /{segments.join('/')}</p>
      <button
        type='button'
        onClick={() =>
          navigate({ view: 'screen', screen: 'media', segments: ['photos'] })
        }
      >
        Open photos
      </button>
    </div>
  );
}

const NavIcon = () => null;
const navAction = vi.fn();

const screenPlugin = definePlugin({
  name: 'test:media-screen',
  client: async () => ({
    default: {
      screens: [
        { name: 'media', label: 'Media', component: MediaScreen },
        { name: 'unlinked', label: 'Unlinked', component: MediaScreen },
      ],
      slots: {
        navGroups: [{ id: 'help', label: 'Help', order: 20 }],
        globalNav: [
          {
            label: 'Guides',
            icon: NavIcon,
            target: { kind: 'url', href: 'https://tina.io/guides' },
            group: 'help',
          },
          {
            label: 'Docs',
            icon: NavIcon,
            target: { kind: 'url', href: 'https://tina.io/docs' },
            order: 10,
          },
          {
            label: 'Changelog',
            icon: NavIcon,
            target: { kind: 'url', href: 'https://tina.io/changelog' },
            order: 30,
          },
          {
            label: 'Media',
            icon: NavIcon,
            target: { kind: 'screen', screen: 'media' },
          },
          {
            label: 'Switch branch',
            icon: NavIcon,
            target: { kind: 'action', run: navAction },
            order: 5,
          },
          {
            label: 'Search',
            icon: NavIcon,
            target: { kind: 'url', href: 'https://example.com' },
            dependsOn: ['search'],
          },
        ],
      },
    },
  }),
});

vi.mock('@tinacms/ui/components/toast', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@tinacms/ui/components/toast')>();
  return {
    ...original,
    toast: Object.assign(vi.fn(original.toast), {
      dismiss: original.toast.dismiss,
    }),
  };
});

const config = asResolvedConfig({
  plugins: [
    contentPlugin,
    screenPlugin,
    stringFieldPlugin,
    coreValidatorsPlugin,
    homePlugin,
  ],
  schema: {
    collections: [
      {
        name: 'post',
        label: 'Posts',
        path: 'content/posts',
        format: 'mdx',
        fields: [
          {
            name: 'title',
            label: 'Title',
            type: 'string',
            validators: [required()],
          },
        ],
      },
      {
        name: 'page',
        label: 'Pages',
        path: 'content/pages',
        format: 'mdx',
        fields: [{ name: 'title', label: 'Title', type: 'string' }],
      },
    ],
  },
});

// The Home screen reads every collection too, so a test that counts the tree's
// own reads renders without it.
const renderAdmin = (preview?: React.ReactNode, withHome = true) =>
  render(
    <TinaAdmin
      config={
        withHome
          ? config
          : asResolvedConfig({
              ...config,
              plugins: config.plugins.filter((plugin) => plugin !== homePlugin),
            })
      }
      queryClient={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
      preview={preview}
    />
  );

function GoToNothingToEdit() {
  const { navigate } = useAdminRoute();
  return (
    <button type='button' onClick={() => navigate({ view: 'page' })}>
      Go to #/page
    </button>
  );
}

function PreviewTitle() {
  useFormId();
  const [title] = useFieldValue<string>(toFieldAddress('title'));
  return <p>title: {title}</p>;
}

function PreviewProbe() {
  return <p>previewing {useFormId()}</p>;
}

const reloadIsBlocked = (): boolean => {
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  return unload.defaultPrevented;
};

type User = ReturnType<typeof userEvent.setup>;

const openDiscardConfirm = async (user: User) => {
  await user.click(screen.getByRole('button', { name: 'Document actions' }));
  await user.click(
    await screen.findByRole('menuitem', { name: 'Discard unsaved edits' })
  );
  return screen.findByRole('alertdialog', {
    name: /^Discard unsaved edits to /,
  });
};

const FIXTURES: Record<string, DocumentEntry[]> = {
  post: [
    {
      path: 'content/posts/hello.mdx',
      document: { title: 'Hello' },
    },
    {
      path: 'content/posts/second.mdx',
      document: { title: 'Second' },
    },
  ],
  page: [{ path: 'content/pages/about.mdx', document: { title: 'About' } }],
};

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  saved.length = 0;
  listCalls.length = 0;
  getCalls.length = 0;
  window.location.hash = '#/collections';
  useFormStore.setState({ forms: {} });
  for (const [collection, entries] of Object.entries(FIXTURES)) {
    store[collection] = entries.map((entry) => ({ ...entry }));
  }
});

const documentStatus = () =>
  within(
    screen.getByRole('complementary', { name: 'Document form' })
  ).getByRole('status');

describe('TinaAdmin', () => {
  it('lists every collection the schema declares, and nothing else', async () => {
    renderAdmin();
    const menu = await findCollectionTree();
    expect(
      within(menu)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['Posts', 'Pages']);
  });

  it('opens a collection, then a document, and edits it', async () => {
    const user = userEvent.setup();
    renderAdmin();

    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));

    const input = await screen.findByLabelText(/^Title\b/);
    expect(input).toHaveValue('Hello');

    await user.type(input, '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toEqual({
      path: 'content/posts/hello.mdx',
      value: { title: 'Hello!' },
    });
    await waitFor(() => expect(documentStatus()).toHaveTextContent('Saved'));
    expect(input).toHaveValue('Hello!');
  });

  it('keeps a document with a validation error from saving, and shows the error after a save is tried', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    const input = await screen.findByLabelText(/^Title\b/);

    await user.clear(input);
    expect(screen.queryByRole('alert')).toBeNull();

    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    const alerts = await screen.findAllByRole('alert');
    expect(alerts[0]).toHaveTextContent('Title is required');
  });

  it('opens the document a deep link names', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fsecond.mdx';
    renderAdmin();
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Second');
  });

  it('navigating writes a shareable hash', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await user.click(
      within(await findCollectionTree()).getByRole('button', { name: 'Pages' })
    );
    await waitFor(() =>
      expect(window.location.hash).toBe('#/collections/page')
    );
  });

  it('reports a collection the schema does not have', async () => {
    window.location.hash = '#/collections/ghost';
    renderAdmin();
    expect(
      await screen.findByRole('heading', { name: 'Collection not found' })
    ).toBeVisible();
    expect(screen.getByText(/No collection named/)).toBeInTheDocument();
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Close' }).at(-1) as HTMLElement
    );
    await waitFor(() => expect(window.location.hash).toBe('#/'));
  });

  it('reports a document a deep link names that does not exist', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fghost.mdx';
    renderAdmin();
    expect(await screen.findByText(/No document named/)).toBeInTheDocument();
  });

  it('does not report a document a deep link names that does exist', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    renderAdmin();
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Hello');
    expect(screen.queryByText(/No document named/)).not.toBeInTheDocument();
  });

  it('shows Home beside the navigator on Collections, with the preview frame mounted but hidden', async () => {
    renderAdmin('about:blank');
    const frame = await screen.findByTitle('Preview');
    expect(frame).toHaveAttribute('src', 'about:blank');
    expect(frame.closest('.hidden')).not.toBeNull();
    expect(screen.queryByText('Select a document to edit.')).toBeNull();
  });

  it('shows the preview frame beside the navigator on Collections when no Home screen is registered', async () => {
    renderAdmin('about:blank', false);
    const frame = await screen.findByTitle('Preview');
    expect(frame.closest('.hidden')).toBeNull();
  });

  it('does not mount the preview frame until a route shows it', async () => {
    window.location.hash = '#/';
    renderAdmin('about:blank');
    await screen.findByRole('heading', { name: 'Home' });
    expect(screen.queryByTitle('Preview')).toBeNull();
  });

  it('renders a preview node inside the document form scope, only once the form exists', async () => {
    const user = userEvent.setup();
    renderAdmin(<PreviewTitle />);
    await openCollectionTree('post');
    expect(screen.getByText('Select a document to edit.')).toBeInTheDocument();
    expect(screen.queryByText(/^title: /)).not.toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    expect(await screen.findByText(/^title: /)).toBeInTheDocument();
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    expect(await screen.findByText(/^title: .*!$/)).toBeInTheDocument();
    expect(document.querySelector('[data-preview-slot]')).toContainElement(
      screen.getByText(/^title: /)
    );
  });

  it('keeps the same preview frame node from Collections to a document and back', async () => {
    const user = userEvent.setup();
    renderAdmin('about:blank');
    const frame = await screen.findByTitle('Preview');
    await user.click(
      within(await findCollectionTree()).getByRole('button', { name: 'Posts' })
    );
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Hello');
    expect(screen.getByTitle('Preview')).toBe(frame);
    await returnToTree(user);
    await screen.findByRole('complementary', { name: 'Navigator' });
    expect(screen.getByTitle('Preview')).toBe(frame);
  });

  it('hides the preview frame on Home without unmounting it', async () => {
    const user = userEvent.setup();
    renderAdmin('about:blank');
    const frame = await screen.findByTitle('Preview');
    await user.click(
      within(screen.getByRole('navigation', { name: 'Content' })).getByRole(
        'button',
        { name: 'Home' }
      )
    );
    await screen.findByRole('heading', { name: 'Home' });
    expect(screen.getByTitle('Preview')).toBe(frame);
    expect(frame.closest('.hidden')).not.toBeNull();
  });

  it('wraps a string preview in the toolbar, and a node preview or none gets no toolbar', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const first = renderAdmin('about:blank');
    expect(
      await screen.findByRole('group', { name: 'Preview toolbar' })
    ).toBeInTheDocument();
    first.unmount();

    const second = renderAdmin(<p>custom preview</p>);
    await screen.findByText('custom preview');
    expect(screen.queryByRole('group', { name: 'Preview toolbar' })).toBeNull();
    second.unmount();

    renderAdmin();
    expect(
      await screen.findByRole('button', { name: 'How previews are set up' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Preview toolbar' })).toBeNull();
    expect(screen.queryByText('No preview configured.')).toBeNull();
  });

  it('keeps the same preview frame node across device, scale, expand and Reload', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const user = userEvent.setup();
    renderAdmin('about:blank');
    const frame = await screen.findByTitle('Preview');
    const bar = screen.getByRole('group', { name: 'Preview toolbar' });
    await user.click(
      within(within(bar).getByRole('group', { name: 'Device size' })).getByRole(
        'button',
        { name: /^Tablet/ }
      )
    );
    expect(screen.getByTitle('Preview')).toBe(frame);
    await user.click(
      within(bar).getByRole('button', { name: /^768px, scale/ })
    );
    await user.click(
      await screen.findByRole('menuitemcheckbox', { name: '50%' })
    );
    expect(screen.getByTitle('Preview')).toBe(frame);
    await user.click(
      within(bar).getByRole('button', { name: 'Expand preview' })
    );
    expect(screen.getByTitle('Preview')).toBe(frame);
    expect(
      screen.getByRole('button', { name: 'Collapse preview' })
    ).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(
      screen.getByRole('button', { name: 'Expand preview' })
    ).toHaveFocus();
    await user.click(
      within(bar).getByRole('button', { name: 'Preview actions' })
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Reload' }));
    expect(screen.getByTitle('Preview')).toBe(frame);
  });

  it('gives every toolbar control a name and Tab order', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    renderAdmin('about:blank');
    const bar = await screen.findByRole('group', { name: 'Preview toolbar' });
    for (const button of within(bar).getAllByRole('button')) {
      expect(button).toHaveAccessibleName();
      expect(button).not.toHaveAttribute('tabindex', '-1');
    }
    expect(
      within(bar).getByRole('textbox', { name: 'Page address' })
    ).toBeInTheDocument();
  });

  it('follows the page address a cross-origin preview reports, but only on its own origin', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response()))
    );
    renderAdmin('https://site.example/');
    const bar = await screen.findByRole('group', { name: 'Preview toolbar' });
    const address = within(bar).getByRole('textbox', { name: 'Page address' });
    const frame = screen.getByTitle('Preview') as HTMLIFrameElement;
    const report = (url: string) => {
      const event = new MessageEvent('message', {
        data: { type: 'tina:ready', url },
      });
      Object.defineProperty(event, 'origin', { value: 'https://site.example' });
      Object.defineProperty(event, 'source', { value: frame.contentWindow });
      act(() => {
        window.dispatchEvent(event);
      });
    };

    report('https://site.example/posts/new');
    expect(address).toHaveValue('site.example/posts/new');

    report('https://other.example/elsewhere');
    expect(address).toHaveValue('site.example/posts/new');
    vi.unstubAllGlobals();
  });

  it('has no tab list and no preview place bar on a document', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    renderAdmin('about:blank');
    await screen.findByLabelText(/^Title\b/);
    expect(
      screen.queryByRole('tablist', { name: 'Document views' })
    ).toBeNull();
    expect(
      screen.queryByRole('navigation', { name: 'Preview location' })
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Return to navigator' })
    ).toBeNull();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Hello' })
    ).toBeVisible();
  });

  it('shows no preview until a document is open', async () => {
    renderAdmin(<PreviewProbe />);
    await findCollectionTree();
    expect(screen.queryByText(/^previewing /)).not.toBeInTheDocument();
  });

  it('still badges a document as unsaved after navigating away from it', async () => {
    const user = userEvent.setup();
    renderAdmin();

    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await user.type(await screen.findByLabelText(/^Title\b/), '!');

    await returnToTree(user);
    await user.click(
      await screen.findByRole('button', { name: /second\.mdx/ })
    );
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Second');

    await returnToTree(user);
    const helloEntry = await screen.findByRole('button', {
      name: /hello\.mdx/,
    });
    expect(helloEntry).toHaveTextContent('Unsaved');
  });
});

describe('TinaAdmin Save button', () => {
  const openHello = async (user: ReturnType<typeof userEvent.setup>) => {
    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    return screen.findByLabelText(/^Title\b/);
  };

  it('is disabled while the form is clean', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await openHello(user);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    expect(
      await screen.findByRole('menuitem', { name: 'Discard unsaved edits' })
    ).toHaveAttribute('aria-disabled', 'true');
  });

  it('is busy while saving: one save, and it keeps focus', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => {};
    const update = vi
      .spyOn(provider, 'update')
      .mockImplementationOnce(async (collection, path, value) => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return { path, document: { ...value } };
      });
    renderAdmin();
    const input = await openHello(user);
    await user.type(input, '!');
    const save = screen.getByRole('button', { name: 'Save' });
    save.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(save).toHaveAttribute('aria-disabled', 'true'));
    await user.keyboard('{Enter}');
    expect(update).toHaveBeenCalledTimes(1);
    expect(save).toHaveFocus();
    finish();
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: 'Save' })
          .querySelector('.lucide-loader-circle')
      ).toBeNull()
    );
    update.mockRestore();
  });

  it('shows how many fields hold an error', async () => {
    const user = userEvent.setup();
    renderAdmin();
    const input = await openHello(user);
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: /^Save$/ }));
    expect(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    ).toBeVisible();
  });
});

describe('TinaAdmin unsaved changes', () => {
  it('blocks a reload while edits are unsaved, and lets it through once they are saved', async () => {
    const user = userEvent.setup();
    renderAdmin();

    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await screen.findByLabelText(/^Title\b/);
    expect(reloadIsBlocked()).toBe(false);

    await user.type(screen.getByLabelText(/^Title\b/), '!');
    expect(reloadIsBlocked()).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    await waitFor(() => expect(reloadIsBlocked()).toBe(false));
  });

  it('blocks a reload for a document that another one is open over', async () => {
    const user = userEvent.setup();
    renderAdmin();

    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await user.type(await screen.findByLabelText(/^Title\b/), '!');

    await returnToTree(user);
    await user.click(
      await screen.findByRole('button', { name: /second\.mdx/ })
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Second')
    );
    expect(reloadIsBlocked()).toBe(true);
  });

  it('stops blocking the reload when the admin unmounts', async () => {
    const user = userEvent.setup();
    const { unmount } = renderAdmin();

    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    expect(reloadIsBlocked()).toBe(true);

    unmount();
    expect(reloadIsBlocked()).toBe(false);
  });

  it('discards unsaved edits back to the loaded document', async () => {
    const user = userEvent.setup();
    renderAdmin();

    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    expect(documentStatus()).toHaveTextContent('Unsaved');

    const dialog = await openDiscardConfirm(user);
    expect(dialog).toHaveAccessibleName('Discard unsaved edits to “Hello!”?');
    expect(dialog).toHaveTextContent(
      'The document goes back to its last saved version. Discarded edits can’t be brought back.'
    );
    await user.click(within(dialog).getByRole('button', { name: 'Discard' }));

    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello')
    );
    expect(documentStatus()).toBeEmptyDOMElement();
    expect(reloadIsBlocked()).toBe(false);
  });

  it('opens the discard confirm on Cancel, and Cancel keeps the edits and returns focus to the menu button', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await user.type(await screen.findByLabelText(/^Title\b/), '!');

    const dialog = await openDiscardConfirm(user);
    expect(
      within(dialog).getByRole('button', { name: 'Cancel' })
    ).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!');
    expect(
      screen.getByRole('button', { name: 'Document actions' })
    ).toHaveFocus();
  });
});

describe('TinaAdmin content reads', () => {
  it('names the documents of a collection without reading any of them', async () => {
    const user = userEvent.setup();
    renderAdmin();

    await openCollectionTree('post');
    const menu = await screen.findByRole('list', { name: 'Posts documents' });

    expect(
      within(menu)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['hello.mdx', 'second.mdx']);
    expect(getCalls).toEqual([]);
  });

  it('reads only the document it opens', async () => {
    const user = userEvent.setup();
    renderAdmin();

    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await screen.findByLabelText(/^Title\b/);

    expect(getCalls).toEqual(['content/posts/hello.mdx']);
  });

  it('reads a collection once when two components ask for it', async () => {
    const user = userEvent.setup();
    renderAdmin(undefined, false);

    await openCollectionTree('post');
    await screen.findByRole('button', { name: /hello\.mdx/ });

    expect(listCalls.filter((name) => name === 'post')).toEqual(['post']);
  });

  it('does not read a collection again on returning to it', async () => {
    const user = userEvent.setup();
    renderAdmin(undefined, false);

    await openCollectionTree('post');
    await screen.findByRole('button', { name: /hello\.mdx/ });
    await openCollectionTree('page');
    await screen.findByRole('button', { name: /about\.mdx/ });
    await openCollectionTree('post');
    await screen.findByRole('button', { name: /hello\.mdx/ });

    expect(listCalls).toEqual(['post', 'page']);
  });

  it('does not report a document missing while it is still loading', async () => {
    let resolveGet: (entry: DocumentEntry | null) => void = () => {};
    const pending = new Promise<DocumentEntry | null>((resolve) => {
      resolveGet = resolve;
    });
    const reading = vi.spyOn(provider, 'get').mockReturnValueOnce(pending);
    window.location.hash = '#/collections/post/content%2Fposts%2Fghost.mdx';
    renderAdmin();

    await waitFor(() => expect(reading).toHaveBeenCalled());
    expect(screen.queryByText(/No document named/)).not.toBeInTheDocument();

    resolveGet(null);
    expect(await screen.findByText(/No document named/)).toBeInTheDocument();
    reading.mockRestore();
  });

  it('reports a collection that failed to load', async () => {
    const user = userEvent.setup();
    const failing = vi
      .spyOn(provider, 'list')
      .mockRejectedValueOnce(new Error('data layer offline'));
    renderAdmin(undefined, false);

    await openCollectionTree('post');

    expect(
      await screen.findByText('Something went wrong. Please try again.')
    ).toBeInTheDocument();
    expect(screen.queryByText('No documents yet.')).not.toBeInTheDocument();
    failing.mockRestore();
  });

  it('reports a document it cannot read', async () => {
    const failing = vi
      .spyOn(provider, 'get')
      .mockRejectedValueOnce(new Error('could not be parsed'));
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    renderAdmin();

    const message = await screen.findByText(/Cannot read/);
    expect(message).toHaveTextContent('could not be parsed');
    failing.mockRestore();
  });

  it('shows a save in the document list without re-reading the collection', async () => {
    const user = userEvent.setup();
    renderAdmin(undefined, false);

    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(listCalls).toEqual(['post']);
  });
});

describe('TinaAdmin global nav', () => {
  it('sorts ungrouped entries and groups together by order in the rail, skipping unmet dependencies (ADR-027)', async () => {
    renderAdmin();
    const rail = await screen.findByRole('navigation', { name: 'Content' });
    await screen.findByRole('list', { name: 'Help' });
    const shown = ['Switch branch', 'Docs', 'Guides', 'Changelog'];
    expect(
      [...rail.querySelectorAll('[data-rail-row]')]
        .map((row) => row.getAttribute('aria-label') ?? '')
        .filter((label) => shown.includes(label))
    ).toEqual(shown);
  });

  it('draws a divider above each group and each run of entries without a group', async () => {
    renderAdmin();
    const rail = await screen.findByRole('navigation', { name: 'Content' });
    await screen.findByRole('list', { name: 'Help' });
    const firstRows = ['Switch branch', 'Guides', 'Changelog'];
    const marks = [
      ...rail.querySelectorAll(
        '[data-slot=sidebar-separator], [data-rail-row]'
      ),
    ].map((node) => node.getAttribute('aria-label') ?? 'divider');
    expect(marks.filter((mark) => mark === 'divider')).toHaveLength(3);
    for (const row of firstRows) {
      expect(marks[marks.indexOf(row) - 1]).toBe('divider');
    }
  });

  it('lists the entries of a group under its heading in the rail', async () => {
    renderAdmin();
    const menu = await screen.findByRole('list', { name: 'Help' });
    expect(
      within(menu)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual(['Guides (opens in a new tab)']);
  });

  it('does not link a screen that no entry targets', async () => {
    renderAdmin();
    const rail = await screen.findByRole('navigation', { name: 'Content' });
    expect(within(rail).queryByText('Unlinked')).not.toBeInTheDocument();
  });

  it('opens a url entry in a new tab', async () => {
    renderAdmin();
    const link = await screen.findByRole('link', { name: /^Docs/ });
    expect(link).toHaveAttribute('href', 'https://tina.io/docs');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('runs an action entry', async () => {
    const user = userEvent.setup();
    navAction.mockClear();
    renderAdmin();
    await user.click(
      await screen.findByRole('button', { name: 'Switch branch' })
    );
    expect(navAction).toHaveBeenCalledOnce();
  });
});

describe('TinaAdmin screens', () => {
  it('opens a screen and writes a shareable hash', async () => {
    const user = userEvent.setup();
    renderAdmin();

    await user.click(await screen.findByRole('button', { name: 'Media' }));

    expect(await screen.findByText(/media library at/)).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe('#/screens/media'));
  });

  it('gives a screen its own route segments', async () => {
    window.location.hash = '#/screens/media/photos/2026';
    renderAdmin();
    expect(
      await screen.findByText('media library at /photos/2026')
    ).toBeInTheDocument();
  });

  it('lets a screen navigate within itself', async () => {
    const user = userEvent.setup();
    renderAdmin();

    await user.click(await screen.findByRole('button', { name: 'Media' }));
    await user.click(
      await screen.findByRole('button', { name: 'Open photos' })
    );

    expect(
      await screen.findByText('media library at /photos')
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(window.location.hash).toBe('#/screens/media/photos')
    );
  });

  it('renders a replacement screen at the replaced name', async () => {
    window.location.hash = '#/screens/media';
    render(
      <TinaAdmin
        config={asResolvedConfig({
          ...config,
          plugins: [
            ...config.plugins,
            definePlugin({
              name: 'test:media-v2',
              provides: ['screen'],
              overrides: [{ capability: 'screen', key: 'media' }],
              client: async () => ({
                default: {
                  screens: [
                    {
                      name: 'media',
                      label: 'Media',
                      component: () => <p>replacement media</p>,
                    },
                  ],
                },
              }),
            }),
          ],
        })}
        queryClient={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />
    );
    expect(await screen.findByText('replacement media')).toBeInTheDocument();
  });

  it('reports a screen no plugin registered', async () => {
    window.location.hash = '#/screens/ghost';
    renderAdmin();
    expect(await screen.findByText(/No screen named/)).toBeInTheDocument();
  });

  it('closes the open collection when a screen opens', async () => {
    const user = userEvent.setup();
    renderAdmin();

    await openCollectionTree('post');
    await screen.findByRole('list', { name: 'Posts documents' });

    await user.click(await screen.findByRole('button', { name: 'Media' }));
    await screen.findByText(/media library at/);

    expect(
      screen.queryByRole('list', { name: 'Posts documents' })
    ).not.toBeInTheDocument();
  });

  it('keeps unsaved edits across a visit to a screen', async () => {
    const user = userEvent.setup();
    renderAdmin();

    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await user.type(await screen.findByLabelText(/^Title\b/), '!');

    await user.click(await screen.findByRole('button', { name: 'Media' }));
    await screen.findByText(/media library at/);

    await user.click(
      within(screen.getByRole('navigation', { name: 'Content' })).getByRole(
        'button',
        { name: 'Collections' }
      )
    );
    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));

    // The label of a dirty field also carries its unsaved marker.
    expect(await screen.findByLabelText(/^Title/)).toHaveValue('Hello!');
  });
});

describe('TinaAdmin stale drafts', () => {
  const helloFormId = toFormId('content/posts/hello.mdx');
  const storeStaleDraft = () =>
    localStorage.setItem(
      draftKey(helloFormId),
      JSON.stringify({
        version: 3,
        values: { title: 'Mine' },
        baseline: { title: 'Old' },
      })
    );

  const openHello = async () => {
    const user = userEvent.setup();
    renderAdmin();
    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    return user;
  };

  it('asks to resume or discard before the form can be edited', async () => {
    storeStaleDraft();
    const user = await openHello();
    const card = (
      await screen.findByText('Resume your unsaved edits?')
    ).closest<HTMLElement>('[data-slot="toast"]');
    if (!card) throw new Error('The Resume prompt is not a toast');
    expect(card).toBeVisible();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Dismiss' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() =>
      expect(screen.queryByText('Resume your unsaved edits?')).toBeNull()
    );
    expect(await screen.findByRole('textbox', { name: /^Title/ })).toHaveValue(
      'Mine'
    );
  });

  it('keeps one Resume prompt while the editor types under it', async () => {
    storeStaleDraft();
    const user = await openHello();
    await screen.findByText('Resume your unsaved edits?');
    await user.type(screen.getByLabelText(/^Title\b/), 'abc');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.getAllByRole('button', { name: 'Resume' })).toHaveLength(1);
    const shown = vi
      .mocked(toast)
      .mock.calls.filter(
        ([options]) => options.title === 'Resume your unsaved edits?'
      );
    expect(shown.length).toBeGreaterThan(0);
    expect(new Set(shown.map(([options]) => options.id))).toEqual(
      new Set([`resume-draft:${helloFormId}`])
    );
  });

  it('asks again before it discards the stale draft', async () => {
    storeStaleDraft();
    const user = await openHello();
    await screen.findByText('Resume your unsaved edits?');

    await user.click(screen.getByRole('button', { name: 'Discard' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Discard earlier unsaved edits in “Hello”?',
    });
    expect(dialog).toHaveTextContent(
      'Discarded edits can’t be brought back. What you typed since stays.'
    );
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(readWaitingDrafts(helloFormId)).toHaveLength(1);
    expect(screen.getByText('Resume your unsaved edits?')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Discard',
      })
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello');
    expect(readWaitingDrafts(helloFormId)).toEqual([]);
    expect(readDraft(helloFormId)).toBeUndefined();
  });
});

describe('TinaAdmin Discard of several sets of edits', () => {
  const hello = toFormId('content/posts/hello.mdx');
  const second = toFormId('content/posts/second.mdx');
  const copyOf = (title: string) => ({
    values: { title },
    baseline: { title: 'Old' },
  });
  const openHello = async (beforeOpen: () => void) => {
    const user = userEvent.setup();
    renderAdmin();
    await openCollectionTree('post');
    const row = await screen.findByRole('button', { name: /hello\.mdx/ });
    act(beforeOpen);
    await user.click(row);
    await screen.findByText('Resume your unsaved edits?');
    return user;
  };
  const askToDiscard = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    return screen.findByRole('alertdialog', {
      name: 'Discard 2 sets of earlier unsaved edits in “Hello”?',
    });
  };
  const confirm = async (
    user: ReturnType<typeof userEvent.setup>,
    dialog: HTMLElement
  ) => {
    await user.click(within(dialog).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  };

  it('says how many sets go and removes only those it counted', async () => {
    const user = await openHello(() =>
      writeWaitingDrafts(hello, [copyOf('One'), copyOf('Two')])
    );
    const dialog = await askToDiscard(user);
    expect(dialog).toHaveTextContent(
      'All of them are removed, including any from another document. Discarded edits can’t be brought back. What you typed since stays.'
    );
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(readWaitingDrafts(hello)).toHaveLength(2);

    const again = await askToDiscard(user);
    writeWaitingDrafts(hello, [
      ...readWaitingDrafts(hello),
      copyOf('From another tab'),
    ]);
    await confirm(user, again);
    expect(readWaitingDrafts(hello)).toEqual([copyOf('From another tab')]);
    expect(screen.getByRole('textbox', { name: /^Title/ })).toHaveValue(
      'Hello'
    );
  });

  it('counts both sets after a rename onto a name with leftover edits', async () => {
    const user = await openHello(() => {
      writeDraft(second, copyOf('Renamed'));
      writeWaitingDrafts(hello, [copyOf('Leftover')]);
      useFormStore.getState().moveForm(second, hello);
    });
    await confirm(user, await askToDiscard(user));
    expect(readWaitingDrafts(hello)).toEqual([]);
    expect(readDraft(hello)).toBeUndefined();
  });

  const oneSet = {
    name: 'Discard earlier unsaved edits in “Hello”?',
  };
  const ONE_SET_TEXT =
    'They may include edits from another document. Discarded edits can’t be brought back. What you typed since stays.';
  const askOne = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    return screen.findByRole('alertdialog', oneSet);
  };

  it('says the same after a rename brings one set from another document, and after a reload', async () => {
    const user = await openHello(() => {
      writeDraft(second, copyOf('Leftover'));
      useFormStore.getState().moveForm(second, hello);
    });
    expect(await askOne(user)).toHaveTextContent(ONE_SET_TEXT);
    cleanup();
    useFormStore.setState(useFormStore.getInitialState(), true);
    const again = await openHello(() => {});
    await confirm(again, await askOne(again));
    expect(readWaitingDrafts(hello)).toEqual([]);
    expect(readDraft(hello)).toBeUndefined();
  });

  it('says the same for a leftover copy after Resume', async () => {
    const user = await openHello(() =>
      writeWaitingDrafts(hello, [{ ...copyOf('One'), leftover: true }])
    );
    expect(await askOne(user)).toHaveTextContent(ONE_SET_TEXT);
  });

  it('counts both sets when the renamed document had stored edits and was not open', async () => {
    const user = await openHello(() => {
      writeDraft(second, copyOf('Renamed'));
      writeDraft(hello, copyOf('Leftover'));
      useFormStore.getState().moveForm(second, hello);
    });
    await confirm(user, await askToDiscard(user));
    expect(readWaitingDrafts(hello)).toEqual([]);
    expect(readDraft(hello)).toBeUndefined();
  });

  it('resumes one of two sets without asking and keeps the other', async () => {
    const user = await openHello(() =>
      writeWaitingDrafts(hello, [copyOf('One'), copyOf('Two')])
    );
    await user.click(screen.getByRole('button', { name: 'Resume' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const title = await screen.findByRole('textbox', { name: /^Title/ });
    const kept = readWaitingDrafts(hello).map((copy) => copy.values.title);
    expect([title.getAttribute('value'), ...kept].sort()).toEqual([
      'One',
      'Two',
    ]);
  });
});

describe('TinaAdmin draft recovery contract', () => {
  const hello = toFormId('content/posts/hello.mdx');
  const second = toFormId('content/posts/second.mdx');
  const store = (id: typeof hello, values: object, baseline: object) =>
    localStorage.setItem(
      draftKey(id),
      JSON.stringify({ version: 3, values, baseline })
    );
  const openDoc = async (name: RegExp) => {
    const user = userEvent.setup();
    renderAdmin();
    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: name }));
    return user;
  };
  // For a held clock: the failure toast's grace then ends only when a test advances it.
  const goTo = (hash: string) =>
    act(() => {
      window.location.hash = hash;
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

  it('row 2: a draft on the same file version waits, with the kept words and the Status bar line', async () => {
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    await openDoc(/hello\.mdx/);
    expect(
      await screen.findByText('Kept in this browser since your last visit.')
    ).toBeVisible();
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(
      within(screen.getByRole('contentinfo')).getByText(
        'Unsaved edits kept in this browser'
      )
    ).toBeVisible();
  });

  it('shows Unsaved while typing under the prompt and Saved after Save', async () => {
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    const user = await openDoc(/hello\.mdx/);
    await screen.findByText('Resume your unsaved edits?');
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    expect(documentStatus()).toHaveTextContent('Unsaved');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(documentStatus()).toHaveTextContent('Saved'));
  });

  it('row 3: a draft of an older file says the document changed', async () => {
    store(hello, { title: 'Mine' }, { title: 'Old' });
    await openDoc(/hello\.mdx/);
    expect(
      await screen.findByText(
        'The document changed since. Resume puts your edits on top.'
      )
    ).toBeVisible();
  });

  it('row 9: a collision re-shows the toast with the leftover words', async () => {
    store(hello, { title: 'Earlier' }, { title: 'Hello' });
    const user = await openDoc(/hello\.mdx/);
    await screen.findByText('Resume your unsaved edits?');
    await user.type(screen.getByLabelText(/^Title\b/), ' now');
    await user.click(screen.getByRole('button', { name: 'Resume' }));
    expect(
      await screen.findByText('Your earlier edit to Title is still kept.')
    ).toBeVisible();
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello now');
    await user.click(screen.getByRole('button', { name: 'Resume' }));
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Earlier');
  });

  it('rows 11 and 12: Cancel returns focus to the toast Discard and the toast does nothing while the confirm is open', async () => {
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    const user = await openDoc(/hello\.mdx/);
    await screen.findByText('Resume your unsaved edits?');
    const discard = screen.getByRole('button', { name: 'Discard' });
    await user.click(discard);
    const dialog = await screen.findByRole('alertdialog');
    discard.click();
    expect(readWaitingDrafts(hello)).toHaveLength(1);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(discard).toHaveFocus();
    expect(readWaitingDrafts(hello)).toHaveLength(1);
  });

  it('row 13: Discard unsaved edits leaves the waiting copy and the toast', async () => {
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    const user = await openDoc(/hello\.mdx/);
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    const dialog = await openDiscardConfirm(user);
    await user.click(within(dialog).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(readWaitingDrafts(hello)).toHaveLength(1);
    expect(screen.getByText('Resume your unsaved edits?')).toBeVisible();
  });

  it('row 14: Save keeps the waiting copy, the toast and the Review count', async () => {
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    const user = await openDoc(/hello\.mdx/);
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    );
    expect(readWaitingDrafts(hello)).toHaveLength(1);
    await waitFor(() =>
      expect(screen.getByText('Resume your unsaved edits?')).toBeVisible()
    );
  });

  it('row 16: a direct move to another document shows that document toast', async () => {
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    store(second, { title: 'Theirs' }, { title: 'Second' });
    const user = await openDoc(/hello\.mdx/);
    await screen.findByText('Resume your unsaved edits?');
    await returnToTree(user);
    await user.click(
      await screen.findByRole('button', { name: /second\.mdx/ })
    );
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Second');
    await waitFor(() =>
      expect(screen.getByText('Resume your unsaved edits?')).toBeVisible()
    );
    const ids = vi
      .mocked(toast)
      .mock.calls.map(([options]) => options.id)
      .filter((id) => String(id).startsWith('resume-draft:'));
    expect(new Set(ids)).toEqual(
      new Set([`resume-draft:${hello}`, `resume-draft:${second}`])
    );
  });

  it('does not show the toast again on a document the editor left', async () => {
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    const user = await openDoc(/hello\.mdx/);
    await screen.findByText('Resume your unsaved edits?');
    await backToFolder(user);
    await user.click(
      await screen.findByRole('button', { name: /second\.mdx/ })
    );
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Second');
    await backToFolder(user);
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Hello');
    await waitFor(() =>
      expect(screen.queryByText('Resume your unsaved edits?')).toBeNull()
    );
    expect(readWaitingDrafts(hello)).toHaveLength(1);
    expect(
      within(screen.getByRole('contentinfo')).getByText(
        'Unsaved edits kept in this browser'
      )
    ).toBeVisible();
  });

  it('lowers the toast and keeps the waiting copy once the form holds the same values', async () => {
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    const user = await openDoc(/hello\.mdx/);
    await screen.findByText('Resume your unsaved edits?');
    const title = screen.getByLabelText(/^Title\b/);
    await user.clear(title);
    await user.type(title, 'Mine');
    await waitFor(() =>
      expect(screen.queryByText('Resume your unsaved edits?')).toBeNull()
    );
    expect(readWaitingDrafts(hello)).toHaveLength(1);
    expect(readDraft(hello)?.values).toMatchObject({ title: 'Mine' });
  });

  it('row 11: the confirm takes focus when a field held it', async () => {
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    const user = await openDoc(/hello\.mdx/);
    await screen.findByText('Resume your unsaved edits?');
    await user.click(screen.getByLabelText(/^Title\b/));
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    const dialog = await screen.findByRole('alertdialog');
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: 'Cancel' })
      ).toHaveFocus()
    );
  });

  it('a Save failed toast goes when a later save lands', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const dismiss = vi.spyOn(toast, 'dismiss');
    vi.spyOn(provider, 'update').mockRejectedValueOnce(new Error('offline'));
    const user = await openDoc(/hello\.mdx/);
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith(
        expect.objectContaining({
          id: expect.stringMatching(/^save-failed:/),
          tone: 'error',
        })
      )
    );
    expect(dismiss).not.toHaveBeenCalledWith(
      expect.stringMatching(/^save-failed:/)
    );
    dismiss.mockClear();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(dismiss).toHaveBeenCalledWith(
        expect.stringMatching(/^save-failed:/)
      )
    );
  });

  it('Expand all and Collapse all show in the form menu, disabled when no field has cards', async () => {
    const user = await openDoc(/hello\.mdx/);
    await user.click(
      await screen.findByRole('button', { name: 'Form actions' })
    );
    expect(
      await screen.findByRole('menuitem', { name: 'Expand all' })
    ).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('menuitem', { name: 'Collapse all' })
    ).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('menuitem', { name: 'Copy file path' })
    ).toBeVisible();
  });

  it.each([
    [
      'a provider response',
      new Error(
        'Content request update failed (500): {"error":{"code":"op-failed","message":"Operation failed."}}'
      ),
    ],
    [
      'an error with a stack',
      Object.assign(new Error('boom at tina/hooks.ts:21'), {
        stack: 'Error: boom\n    at slug (tina/hooks.ts:21:9)',
      }),
    ],
    ['a plain string', 'op-failed {"x":500}'],
  ])(
    'a save that rejects with %s shows fixed words and Retry, and logs the text',
    async (_, rejection) => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(provider, 'update').mockRejectedValueOnce(rejection);
      const user = await openDoc(/hello\.mdx/);
      await user.type(await screen.findByLabelText(/^Title\b/), '!');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent("Couldn't save. Something went wrong.");
      expect(alert).toHaveTextContent(
        'Your edits are kept. Try again in a few seconds.'
      );
      expect(alert).not.toHaveTextContent(/500|\{|op-failed|hooks\.ts/);
      expect(
        within(alert).getByRole('button', { name: 'Retry' })
      ).toBeVisible();
      expect(
        document.querySelector('[data-slot=form-bar] [role=alert]')
      ).toBeNull();
      expect(
        JSON.stringify(logged.mock.calls, (_k, v) => {
          if (v instanceof Error) return v.message;
          return v;
        })
      ).toMatch(/op-failed|boom/);
    }
  );

  it('Retry saves again and a good retry clears the toast', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(provider, 'update').mockRejectedValueOnce(new Error('offline'));
    const user = await openDoc(/hello\.mdx/);
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    await user.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('Retry is gone once the editor leaves the document, so it cannot write elsewhere', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const update = vi
      .spyOn(provider, 'update')
      .mockRejectedValueOnce(new Error('offline'));
    update.mockClear();
    const user = await openDoc(/hello\.mdx/);
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('alert');
    await returnToTree(user);
    await user.click(
      await screen.findByRole('button', { name: /second\.mdx/ })
    );
    await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(update).toHaveBeenCalledTimes(1);
    expect(readDraft(hello)?.values).toMatchObject({
      title: expect.stringMatching(/!$/),
    });
  });

  it('Retry clicked right after leaving does nothing to the store or the disk', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const update = vi
      .spyOn(provider, 'update')
      .mockRejectedValueOnce(new Error('offline'));
    update.mockClear();
    const user = await openDoc(/hello\.mdx/);
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const retry = within(await screen.findByRole('alert')).getByRole('button', {
      name: 'Retry',
    });
    const dismiss = vi.spyOn(toast, 'dismiss');
    dismiss.mockClear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    goTo('#/collections/post');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(dismiss).not.toHaveBeenCalledWith(`save-failed:${hello}`);
    fireEvent.click(retry);
    expect(dismiss).toHaveBeenCalledWith(`save-failed:${hello}`);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(update).toHaveBeenCalledTimes(1);
    expect(readDraft(hello)?.values).toMatchObject({
      title: expect.stringMatching(/!$/),
    });
  });

  it('Retry clicked on another document never writes the first one into it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const update = vi
      .spyOn(provider, 'update')
      .mockRejectedValueOnce(new Error('offline'));
    update.mockClear();
    const user = await openDoc(/hello\.mdx/);
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const retry = within(await screen.findByRole('alert')).getByRole('button', {
      name: 'Retry',
    });
    const dismiss = vi.spyOn(toast, 'dismiss');
    dismiss.mockClear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    goTo(window.location.hash.replace('hello', 'second'));
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Second');
    expect(dismiss).not.toHaveBeenCalledWith(`save-failed:${hello}`);
    fireEvent.click(retry);
    expect(dismiss).toHaveBeenCalledWith(`save-failed:${hello}`);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('Retry after leaving and coming back saves what is typed now', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const update = vi
      .spyOn(provider, 'update')
      .mockRejectedValueOnce(new Error('offline'));
    update.mockClear();
    const user = await openDoc(/hello\.mdx/);
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const retry = within(await screen.findByRole('alert')).getByRole('button', {
      name: 'Retry',
    });
    const documentHash = window.location.hash;
    const dismiss = vi.spyOn(toast, 'dismiss');
    dismiss.mockClear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    goTo('#/collections/post');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    act(() => vi.advanceTimersByTime(100));
    goTo(documentHash);
    act(() => vi.advanceTimersByTime(1000));
    expect(dismiss).not.toHaveBeenCalledWith(`save-failed:${hello}`);
    vi.useRealTimers();
    await user.type(await screen.findByLabelText(/^Title\b/), '?');
    await user.click(retry);
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1][2]).toMatchObject({
      title: expect.stringMatching(/\?$/),
    });
  });

  it('warns again for each failed rename to a path that already warned', async () => {
    const warning = 'Edits can’t be stored in this browser';
    const move = (from: typeof hello, to: typeof hello) =>
      act(() => useFormStore.getState().moveForm(from, to));
    const real = localStorage.setItem.bind(localStorage);
    const spy = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key, value) => {
        if (key.includes('second')) throw new DOMException('full');
        real(key, value);
      });
    onTestFinished(() => spy.mockRestore());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await openDoc(/hello\.mdx/);
    await screen.findByRole('textbox', { name: /^Title/ });
    const failRename = () => {
      store(hello, { title: 'Mine' }, { title: 'Hello' });
      move(hello, second);
      goTo(`#/collections/post/${encodeURIComponent(second)}`);
    };
    failRename();
    await waitFor(() => expect(screen.getByText(warning)).toBeVisible());
    act(() => toast.dismiss());
    await waitFor(() => expect(screen.queryByText(warning)).toBeNull());
    move(second, hello);
    goTo(`#/collections/post/${encodeURIComponent(hello)}`);
    failRename();
    await waitFor(() => expect(screen.getByText(warning)).toBeVisible());

    // A branch switch resets the per-form counts, and the path still warns.
    act(() => toast.dismiss());
    await waitFor(() => expect(screen.queryByText(warning)).toBeNull());
    act(() => {
      useFormStore.getState().setBranch('other');
      useFormStore.getState().setBranch(undefined);
    });
    failRename();
    await waitFor(() => expect(screen.getByText(warning)).toBeVisible());
  });

  it('closes the warning of the old path once the document is renamed back', async () => {
    const warning = 'Edits can’t be stored in this browser';
    const real = localStorage.setItem.bind(localStorage);
    const spy = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key, value) => {
        if (key.includes('second')) throw new DOMException('full');
        real(key, value);
      });
    onTestFinished(() => spy.mockRestore());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await openDoc(/hello\.mdx/);
    await screen.findByRole('textbox', { name: /^Title/ });
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    act(() => useFormStore.getState().moveForm(hello, second));
    goTo(`#/collections/post/${encodeURIComponent(second)}`);
    await waitFor(() => expect(screen.getByText(warning)).toBeVisible());
    spy.mockRestore();
    act(() => useFormStore.getState().moveForm(second, hello));
    goTo(`#/collections/post/${encodeURIComponent(hello)}`);
    await waitFor(() => expect(screen.queryByText(warning)).toBeNull());
  });

  it('closes a deleted document’s warning once a new copy is stored under its name', async () => {
    const warning = 'Edits can’t be stored in this browser';
    const real = localStorage.setItem.bind(localStorage);
    const spy = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key, value) => {
        if (key.includes('second')) throw new DOMException('full');
        real(key, value);
      });
    onTestFinished(() => spy.mockRestore());
    onTestFinished(() => warnedStorage.clear());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    useFormStore.getState().moveForm(hello, second);
    await openDoc(/second\.mdx/);
    await waitFor(() => expect(screen.getByText(warning)).toBeVisible());
    spy.mockRestore();
    goTo('#/collections/post');
    act(() => useFormStore.getState().discardStoredDraft(second));
    expect(screen.getByText(warning)).toBeVisible();
    act(() => {
      useFormStore.getState().storeNewDocumentDraft(second, { title: 'Copy' });
    });
    await waitFor(() => expect(screen.queryByText(warning)).toBeNull());
  });

  it('closes a deleted document’s warning once an open document is renamed onto its name, and warns again there', async () => {
    const warning = 'Edits can’t be stored in this browser';
    const real = localStorage.setItem.bind(localStorage);
    const refuseSecond = () =>
      vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
        if (key.includes('second')) throw new DOMException('full');
        real(key, value);
      });
    let spy = refuseSecond();
    onTestFinished(() => spy.mockRestore());
    onTestFinished(() => warnedStorage.clear());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    useFormStore.getState().moveForm(hello, second);
    await openDoc(/second\.mdx/);
    await waitFor(() => expect(screen.getByText(warning)).toBeVisible());
    spy.mockRestore();
    goTo('#/collections/post');
    act(() => useFormStore.getState().discardStoredDraft(second));
    goTo(`#/collections/post/${encodeURIComponent(hello)}`);
    await screen.findByRole('textbox', { name: /^Title/ });
    act(() => useFormStore.getState().moveForm(hello, second));
    await waitFor(() => expect(screen.queryByText(warning)).toBeNull());
    spy = refuseSecond();
    goTo(`#/collections/post/${encodeURIComponent(second)}`);
    await userEvent.type(
      await screen.findByRole('textbox', { name: /^Title/ }),
      '?'
    );
    await waitFor(() => expect(screen.getByText(warning)).toBeVisible());
  });

  it('warns at a deleted document’s path when the document renamed onto it cannot be stored either', async () => {
    const warning = 'Edits can’t be stored in this browser';
    const real = localStorage.setItem.bind(localStorage);
    const refuse = (part: string) =>
      vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
        if (key.includes(part)) throw new DOMException('full');
        real(key, value);
      });
    let spy = refuse('second');
    onTestFinished(() => spy.mockRestore());
    onTestFinished(() => warnedStorage.clear());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    useFormStore.getState().moveForm(hello, second);
    await openDoc(/second\.mdx/);
    await waitFor(() => expect(screen.getByText(warning)).toBeVisible());
    spy.mockRestore();
    goTo('#/collections/post');
    act(() => useFormStore.getState().discardStoredDraft(second));
    localStorage.clear();
    spy = refuse('');
    goTo(`#/collections/post/${encodeURIComponent(hello)}`);
    await userEvent.type(
      await screen.findByRole('textbox', { name: /^Title/ }),
      '!'
    );
    act(() => {
      toast.dismiss();
    });
    await waitFor(() => expect(screen.queryByText(warning)).toBeNull());
    goTo('#/collections/post');
    act(() => useFormStore.getState().moveForm(hello, second));
    goTo(`#/collections/post/${encodeURIComponent(second)}`);
    await waitFor(() => expect(screen.getByText(warning)).toBeVisible());
  });

  it('warns again at a path whose warning closed when it was renamed away', async () => {
    const warning = 'Edits can’t be stored in this browser';
    const user = userEvent.setup();
    await openDoc(/hello\.mdx/);
    const field = await screen.findByRole('textbox', { name: /^Title/ });
    onTestFinished(() => warnedStorage.clear());
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full');
    });
    onTestFinished(() => spy.mockRestore());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await user.type(field, '!');
    await waitFor(() => expect(screen.getByText(warning)).toBeVisible());
    act(() => useFormStore.getState().moveForm(hello, second));
    goTo(`#/collections/post/${encodeURIComponent(second)}`);
    act(() => useFormStore.getState().moveForm(second, hello));
    await waitFor(() => expect(screen.queryByText(warning)).toBeNull());
    goTo(`#/collections/post/${encodeURIComponent(hello)}`);
    await user.type(
      await screen.findByRole('textbox', { name: /^Title/ }),
      '?'
    );
    await waitFor(() => expect(screen.getByText(warning)).toBeVisible());
  });

  it('warns when a document whose stored edits did not move is opened later', async () => {
    const real = localStorage.setItem.bind(localStorage);
    const spy = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key, value) => {
        if (key.includes('second')) throw new DOMException('full');
        real(key, value);
      });
    onTestFinished(() => spy.mockRestore());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    useFormStore.getState().moveForm(hello, second);
    await openDoc(/second\.mdx/);
    await waitFor(() =>
      expect(
        screen.getByText('Edits can’t be stored in this browser')
      ).toBeVisible()
    );
    expect(readDraft(hello)?.values).toEqual({ title: 'Mine' });
  });

  it('rows 22 and 26: with the move-aside write failing, the warning shows and no screen says kept', async () => {
    store(hello, { title: 'Mine' }, { title: 'Hello' });
    const real = localStorage.setItem.bind(localStorage);
    const spy = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key, value) => {
        if (key.endsWith('#waiting')) throw new DOMException('full');
        real(key, value);
      });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await openDoc(/hello\.mdx/);
    await waitFor(() =>
      expect(
        screen.getByText('Edits can’t be stored in this browser')
      ).toBeVisible()
    );
    expect(readDraft(hello)?.values).toEqual({ title: 'Mine' });
    expect(
      within(screen.getByRole('contentinfo')).queryByText(
        'Unsaved edits kept in this browser'
      )
    ).toBeNull();
    spy.mockRestore();
  });
});

describe('TinaAdmin after a save that changes the document', () => {
  it('keeps the afterSave failure toast visible', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const storing = definePlugin({
      name: 'test:content',
      provides: ['content'],
      client: async () => ({
        default: {
          slice: () => ({
            list: provider.list,
            get: provider.get,
            update: async (
              _collection: string,
              path: string,
              value: TinaDocument
            ) => ({
              path,
              document: { ...value, title: String(value.title).toUpperCase() },
            }),
          }),
        },
      }),
    });
    const failingAudit = definePlugin({
      name: 'test:hooks',
      provides: ['hooks'],
      hooks: ['audit'],
      client: async () => ({
        default: {
          hooks: {
            audit: () => ({
              afterSave: () => {
                throw new Error('audit endpoint down');
              },
            }),
          },
        },
      }),
    });
    const user = userEvent.setup();
    render(
      <TinaAdmin
        config={asResolvedConfig({
          plugins: [storing, failingAudit, stringFieldPlugin],
          schema: {
            collections: [
              {
                name: 'post',
                label: 'Posts',
                path: 'content/posts',
                format: 'mdx',
                hooks: [{ name: 'audit' }],
                fields: [{ name: 'title', label: 'Title', type: 'string' }],
              },
            ],
          },
        })}
        queryClient={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />
    );

    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByDisplayValue('HELLO!')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The document was saved. An afterSave hook failed.'
    );
    vi.restoreAllMocks();
  });
});

describe('TinaAdmin leaving a document with unsaved edits', () => {
  const editHello = async (user: ReturnType<typeof userEvent.setup>) => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    renderAdmin();
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
  };

  it('closes the kept notice once the document is renamed', async () => {
    const user = userEvent.setup();
    await editHello(user);
    await user.click(screen.getByRole('button', { name: 'Home' }));
    const notice = 'Edits to “Hello!” are kept in this browser';
    expect(await screen.findByText(notice)).toBeVisible();
    const from = toFormId('content/posts/hello.mdx');
    const to = toFormId('content/posts/second.mdx');
    act(() => useFormStore.getState().moveForm(from, to));
    await waitFor(() => expect(screen.queryByText(notice)).toBeNull());
  });

  it('leaves at once, then says the edits are kept in this browser and offers Open', async () => {
    const user = userEvent.setup();
    await editHello(user);
    await user.click(screen.getByRole('button', { name: 'Home' }));
    await waitFor(() => expect(window.location.hash).toBe('#/'));
    expect(
      await screen.findByText('Edits to “Hello!” are kept in this browser')
    ).toBeVisible();
    expect(screen.queryByText(/^Still unsaved on/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() =>
      expect(window.location.hash).toBe(
        '#/collections/post/content%2Fposts%2Fhello.mdx'
      )
    );
  });

  it('says the edits are kept when the editor leaves for Nothing to edit', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    renderAdmin(<GoToNothingToEdit />);
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Go to #/page' }));
    await waitFor(() => expect(window.location.hash).toBe('#/page'));
    expect(
      await screen.findByText('Edits to “Hello!” are kept in this browser')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Nothing to edit on this page' })
    ).toBeVisible();
  });

  it('stays quiet when Media opens beside the document, and speaks when the editor leaves for Home', async () => {
    const user = userEvent.setup();
    await editHello(user);
    await user.click(screen.getByRole('button', { name: 'Media' }));
    await waitFor(() => expect(window.location.hash).toBe('#/screens/media'));
    expect(await screen.findByLabelText(/^Title\b/)).toBeVisible();
    expect(screen.queryByText(/are kept in this browser/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Home' }));
    expect(
      await screen.findByText('Edits to “Hello!” are kept in this browser')
    ).toBeVisible();
  });

  it('names a document by its file when the title is cleared', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    renderAdmin();
    const title = await screen.findByLabelText(/^Title\b/);
    await user.clear(title);
    await user.type(title, ' ');
    await user.click(screen.getByRole('button', { name: 'Home' }));
    expect(
      await screen.findByText('Edits to “hello.mdx” are kept in this browser')
    ).toBeVisible();
  });

  it('shows one notice per document and closes it when the document opens again', async () => {
    const user = userEvent.setup();
    await editHello(user);
    await user.click(screen.getByRole('button', { name: 'Home' }));
    await screen.findByText('Edits to “Hello!” are kept in this browser');
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await screen.findByLabelText(/^Title\b/);
    await waitFor(() =>
      expect(screen.queryByText(/are kept in this browser/)).toBeNull()
    );
    await user.click(
      screen.getAllByRole('button', { name: 'Home' }).at(0) as HTMLElement
    );
    await screen.findByText('Edits to “Hello!” are kept in this browser');
    expect(screen.getAllByText(/are kept in this browser/)).toHaveLength(1);
  });

  it('stays quiet when the document has no unsaved edits', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    renderAdmin();
    await screen.findByLabelText(/^Title\b/);
    await user.click(screen.getByRole('button', { name: 'Home' }));
    await waitFor(() => expect(window.location.hash).toBe('#/'));
    expect(screen.queryByText(/are kept in this browser/)).toBeNull();
  });
});

describe('TinaAdmin rail', () => {
  const railButtons = async () => {
    const rail = await screen.findByRole('navigation', { name: 'Content' });
    return within(
      within(rail).getByRole('list', { name: 'Navigation' })
    ).getAllByRole('button');
  };

  it('lists Home, Collections and Media, and no collection or document', async () => {
    renderAdmin();
    const buttons = await railButtons();
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Home',
      'Collections',
      'Media',
    ]);
    const rail = screen.getByRole('navigation', { name: 'Content' });
    expect(within(rail).queryByText('Posts')).toBeNull();
  });

  it('lands on Home, with Home marked and no navigator open', async () => {
    window.location.hash = '';
    renderAdmin();
    expect(await screen.findByRole('button', { name: 'Home' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(
      screen.queryByRole('complementary', { name: 'Navigator' })
    ).toBeNull();
  });

  it('says so when the filtered navigator has no unsaved documents', async () => {
    window.location.hash = '#/collections?unsaved';
    renderAdmin();
    expect(await screen.findByText('No unsaved documents.')).toBeVisible();
  });

  it('shows only the documents with unsaved edits when the navigator is filtered', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(
      within(screen.getByRole('navigation', { name: 'Location' })).getByRole(
        'button',
        { name: 'Collections' }
      )
    );
    await screen.findByRole('complementary', { name: 'Navigator' });
    await user.click(screen.getByRole('button', { name: 'Collections menu' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Show unsaved only' })
    );
    await waitFor(() =>
      expect(window.location.hash).toBe('#/collections?unsaved')
    );
    const list = await screen.findByRole('list', { name: 'Unsaved documents' });
    expect(
      await within(list).findByRole('button', { name: /hello\.mdx/ })
    ).toBeVisible();
    expect(
      within(list).queryByRole('button', { name: /second\.mdx/ })
    ).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Collections menu' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Show all documents' })
    );
    await waitFor(() => expect(window.location.hash).toBe('#/collections'));
  });

  it('opens the collections beside the rail, not inside it', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await user.click(
      await screen.findByRole('button', { name: 'Collections' })
    );
    const navigator = await screen.findByRole('complementary', {
      name: 'Navigator',
    });
    expect(within(navigator).getByText('Posts')).toBeVisible();
    expect(
      within(screen.getByRole('navigation', { name: 'Content' })).queryByText(
        'Posts'
      )
    ).toBeNull();
  });

  it('shows the empty collections state', async () => {
    const user = userEvent.setup();
    render(
      <TinaAdmin
        config={asResolvedConfig({
          ...config,
          schema: { collections: [] },
        })}
        queryClient={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />
    );
    await user.click(
      await screen.findByRole('button', { name: 'Collections' })
    );
    expect(
      await within(
        await screen.findByRole('complementary', { name: 'Navigator' })
      ).findByText('No collections yet.')
    ).toBeVisible();
  });

  it('moves between the rows with the arrow keys, Home and End', async () => {
    const user = userEvent.setup();
    renderAdmin();
    const [home] = await railButtons();
    home.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Collections' })).toHaveFocus();
    await user.keyboard('{End}');
    const help = screen.getByRole('link', { name: /Help and docs/ });
    expect(help).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(help).not.toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(help).toHaveFocus();
    await user.keyboard('{Home}');
    expect(home).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(home).toHaveFocus();
  });

  it('moves between the rows with the arrow keys once the rail is collapsed', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await user.click(
      await screen.findByRole('button', { name: 'Toggle Sidebar' })
    );
    const [home] = await railButtons();
    home.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Collections' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Media' })).toHaveFocus();
    await user.keyboard('{ArrowUp}{Home}');
    expect(home).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('link', { name: /Help and docs/ })).toHaveFocus();
  });

  it('closes the phone rail sheet when a row is chosen', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: !/min-width/.test(query),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      const user = userEvent.setup();
      renderAdmin();
      await user.click(
        await screen.findByRole('button', { name: 'Open side nav' })
      );
      const sheet = await waitFor(() => {
        const found = document.querySelector<HTMLElement>('[data-mobile=true]');
        if (!found) throw new Error('The rail sheet is not open');
        return found;
      });
      await user.click(
        within(sheet).getByRole('button', { name: 'Collections' })
      );
      await waitFor(() => expect(sheet).not.toBeInTheDocument());
      expect(window.location.hash).toBe('#/collections');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps unsaved edits when a rail row is clicked, and still blocks a reload', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await user.type(await screen.findByLabelText(/^Title\b/), '!');

    await user.click(screen.getByRole('button', { name: /^Home/ }));
    expect(reloadIsBlocked()).toBe(true);
  });

  it('marks the last opened document in the navigator after Back', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await returnToTree(user);
    expect(
      await screen.findByRole('button', { name: /hello\.mdx/ })
    ).toHaveAttribute('aria-current', 'page');
  });

  it('opens Media as a pane beside the rail, and the main area keeps its route', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: 'Media' }));
    expect(await screen.findByText(/media library at/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Media library' })).toBeNull();
  });

  it('says so when a collection has no documents', async () => {
    store.page = [];
    const user = userEvent.setup();
    renderAdmin();
    await openCollectionTree('page');
    expect(await screen.findByText('No documents yet.')).toBeVisible();
  });

  it('closes an open collection when its row is clicked again, and the panel closes to Home', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await openCollectionTree('post');
    await screen.findByRole('button', { name: /hello\.mdx/ });
    await user.click(
      within(await findCollectionTree()).getByRole('button', { name: 'Posts' })
    );
    expect(screen.queryByRole('button', { name: /hello\.mdx/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(window.location.hash).toBe('#/'));
  });

  it('names a rail row in a tooltip once the rail is collapsed', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await user.click(
      await screen.findByRole('button', { name: 'Toggle Sidebar' })
    );
    await user.hover(screen.getByRole('button', { name: 'Home' }));
    await waitFor(() =>
      expect(
        document.querySelector('[data-slot="tooltip-content"]')
      ).toHaveTextContent('Home')
    );
  });

  it('opens Home and Media from their rows and writes the hash', async () => {
    const user = userEvent.setup();
    render(
      <TinaAdmin
        config={asResolvedConfig({
          ...config,
          plugins: config.plugins.filter((plugin) => plugin !== screenPlugin),
        })}
        queryClient={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />
    );
    await user.click(await screen.findByRole('button', { name: 'Home' }));
    await waitFor(() => expect(window.location.hash).toBe('#/'));
    await user.click(screen.getByRole('button', { name: 'Media' }));
    await waitFor(() => expect(window.location.hash).toBe('#/media'));
    expect(
      within(
        await screen.findByRole('complementary', { name: 'Media' })
      ).getByText('No media library is installed.')
    ).toBeVisible();
  });

  it('lists the navigator beside the not-found panel when a document link names a collection that does not exist', async () => {
    window.location.hash = '#/collections/ghost/content%2Fposts%2Fx.mdx';
    renderAdmin();
    await screen.findByRole('heading', { name: 'Collection not found' });
    expect(
      screen.getByRole('complementary', { name: 'Navigator' })
    ).toBeVisible();
  });

  it('lets the editor discard edits kept for a document whose file is gone', async () => {
    const gone = toFormId('content/posts/deleted.mdx');
    localStorage.setItem(
      draftKey(gone),
      JSON.stringify({
        version: 3,
        values: { title: 'Kept' },
        baseline: { title: 'Deleted' },
      })
    );
    const user = userEvent.setup();
    window.location.hash = '#/collections?unsaved';
    renderAdmin();
    expect(await screen.findByText(/Its file was not found/)).toBeVisible();
    await user.click(
      screen.getByRole('button', { name: 'Discard edits to deleted.mdx' })
    );
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Discard unsaved edits to “content/posts/deleted.mdx”?',
    });
    expect(dialog).toHaveTextContent(
      'The file is gone, so these edits are the only copy.'
    );
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(readDraft(gone)).toBeDefined();
    await user.click(
      screen.getByRole('button', { name: 'Discard edits to deleted.mdx' })
    );
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Discard',
      })
    );
    expect(await screen.findByText('No unsaved documents.')).toBeVisible();
    expect(readDraft(gone)).toBeUndefined();
  });

  it('lists a document whose edits wait in a stored draft after a reload', async () => {
    localStorage.setItem(
      draftKey(toFormId('content/posts/hello.mdx')),
      JSON.stringify({
        version: 3,
        values: { title: 'Kept' },
        baseline: { title: 'Hello' },
      })
    );
    window.location.hash = '#/collections?unsaved';
    renderAdmin();
    const list = await screen.findByRole('list', { name: 'Unsaved documents' });
    expect(
      await within(list).findByRole('button', { name: /hello\.mdx/ })
    ).toBeVisible();
    expect(screen.queryByText('No unsaved documents.')).toBeNull();
  });

  it('marks no document in another collection after Back', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await openCollectionTree('post');
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    await returnToTree(user);
    await openCollectionTree('page');
    const about = await screen.findByRole('button', { name: /about\.mdx/ });
    expect(about).not.toHaveAttribute('aria-current');
  });

  it('shows Loading while a collection reads, then its documents', async () => {
    let finish: (list: ReturnType<typeof connectionOf>) => void = () => {};
    const pending = new Promise<ReturnType<typeof connectionOf>>((resolve) => {
      finish = resolve;
    });
    const reading = vi.spyOn(provider, 'list').mockReturnValueOnce(pending);
    const user = userEvent.setup();
    renderAdmin();
    await openCollectionTree('post');
    expect(await screen.findByText('Loading…')).toBeVisible();
    finish(connectionOf([{ path: 'content/posts/hello.mdx' }]));
    expect(
      await screen.findByRole('button', { name: /hello\.mdx/ })
    ).toBeVisible();
    reading.mockRestore();
  });

  it('marks a plugin entry that targets the open screen, and opens a screen from its row', async () => {
    const linked = definePlugin({
      name: 'test:linked-screen',
      client: async () => ({
        default: {
          slots: {
            globalNav: [
              {
                label: 'Reports',
                icon: NavIcon,
                target: { kind: 'screen', screen: 'unlinked' },
              },
            ],
          },
        },
      }),
    });
    const user = userEvent.setup();
    render(
      <TinaAdmin
        config={asResolvedConfig({
          ...config,
          plugins: [...config.plugins, linked],
        })}
        queryClient={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />
    );
    const row = await screen.findByRole('button', { name: 'Reports' });
    expect(row).not.toHaveAttribute('aria-current');
    await user.click(row);
    await waitFor(() =>
      expect(window.location.hash).toBe('#/screens/unlinked')
    );
    expect(screen.getByRole('button', { name: 'Reports' })).toHaveAttribute(
      'aria-current',
      'page'
    );
  });
});

describe('Toast tooltips', () => {
  it('opens the Dismiss tooltip after the half second the rest of the admin uses, not the 600ms default', async () => {
    renderAdmin();
    await screen.findByRole('button', { name: 'Toggle Sidebar' });
    act(() => {
      toast({ title: 'Heads up' });
    });
    const card = (await screen.findByText('Heads up')).closest(
      '[data-slot="toast"]'
    ) as HTMLElement;
    const dismiss = within(card).getByRole('button', { name: 'Dismiss' });
    vi.useFakeTimers();
    const tip = () => document.querySelector('[data-slot="tooltip-content"]');
    act(() => {
      fireEvent.pointerEnter(dismiss);
      fireEvent.pointerMove(dismiss);
      fireEvent.mouseEnter(dismiss);
      fireEvent.mouseMove(dismiss);
    });
    await act(() => vi.advanceTimersByTimeAsync(499));
    expect(tip()).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(tip()).toHaveTextContent('Dismiss');
  });
});

describe('TinaAdmin below desktop', () => {
  const DOCUMENT = '#/collections/post/content%2Fposts%2Fhello.mdx';

  const stubWidth = (width: number) =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: width >= Number(/min-width: (\d+)px/.exec(query)?.[1] ?? 0),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  afterEach(() => vi.unstubAllGlobals());

  it('on a tablet, Maximise shows one view with the View switch, and Escape restores the split', async () => {
    stubWidth(900);
    window.location.hash = DOCUMENT;
    const user = userEvent.setup();
    renderAdmin('about:blank');
    await user.click(await screen.findByRole('button', { name: 'Maximise' }));
    expect(screen.getByRole('group', { name: 'View' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore' })).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'View' })).toBeNull()
    );
    expect(screen.getByRole('button', { name: 'Maximise' })).toHaveFocus();
  });

  it('on a tablet, Expand preview then Collapse preview focuses Maximise', async () => {
    stubWidth(900);
    window.location.hash = DOCUMENT;
    const user = userEvent.setup();
    renderAdmin('about:blank');
    await user.click(
      await screen.findByRole('button', { name: 'Expand preview' })
    );
    await user.click(screen.getByRole('button', { name: 'Collapse preview' }));
    expect(screen.getByRole('button', { name: 'Maximise' })).toHaveFocus();
  });

  describe('with the media picker open', () => {
    const mediaStub = definePlugin({
      name: 'test:media-stub',
      provides: ['media'],
      client: async () => ({
        default: {
          slice: () => ({
            list: async () => ({ items: [] }),
            upload: async (file: File) => file.name,
            delete: async () => {},
            resolveUrl: (path: string) => path,
          }),
        },
      }),
    });
    const withImage = asResolvedConfig({
      ...config,
      plugins: [...config.plugins, imageFieldPlugin, mediaStub],
      schema: {
        collections: [
          {
            name: 'post',
            label: 'Posts',
            path: 'content/posts',
            format: 'mdx',
            fields: [
              { name: 'title', label: 'Title', type: 'string' },
              { name: 'banner', label: 'Banner', type: 'image' },
            ],
          },
        ],
      },
    });
    const openOnTablet = async () => {
      stubWidth(900);
      window.location.hash = DOCUMENT;
      const user = userEvent.setup();
      render(
        <TinaAdmin
          config={withImage}
          queryClient={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
          preview='about:blank'
        />
      );
      return user;
    };
    const openPicker = async (user: User) => {
      await user.click(
        await screen.findByRole('button', { name: /Choose from Media/ })
      );
      return screen.findByRole('region', { name: /^Choose / });
    };

    it('Expand preview closes the picker and focuses Collapse preview', async () => {
      const user = await openOnTablet();
      await openPicker(user);
      await user.click(screen.getByRole('button', { name: 'Expand preview' }));
      await waitFor(() =>
        expect(screen.queryByRole('region', { name: /^Choose / })).toBeNull()
      );
      expect(
        screen.getByRole('button', { name: 'Collapse preview' })
      ).toHaveFocus();
    });

    it('Maximise closes the picker', async () => {
      const user = await openOnTablet();
      await openPicker(user);
      await user.click(screen.getByRole('button', { name: 'Maximise' }));
      await screen.findByRole('button', { name: 'Restore' });
      await waitFor(() =>
        expect(screen.queryByRole('region', { name: /^Choose / })).toBeNull()
      );
    });

    it('a picker opened while the form is maximised stays open', async () => {
      const user = await openOnTablet();
      await user.click(await screen.findByRole('button', { name: 'Maximise' }));
      await openPicker(user);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.getByRole('region', { name: /^Choose / })).toBeVisible();
    });
  });

  it('on a phone, a document opens on Form and the View switch shows the preview', async () => {
    stubWidth(390);
    window.location.hash = DOCUMENT;
    const user = userEvent.setup();
    renderAdmin('about:blank');
    const view = await screen.findByRole('group', { name: 'View' });
    expect(within(view).getByRole('button', { name: 'Form' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await user.click(within(view).getByRole('button', { name: 'Preview' }));
    expect(
      within(view).getByRole('button', { name: 'Preview' })
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTitle('Preview')).toBeInTheDocument();
  });

  it('on a phone, the page route shows the foot bar that opens Collections', async () => {
    stubWidth(390);
    window.location.hash = '#/page';
    const user = userEvent.setup();
    renderAdmin('about:blank');
    expect(await screen.findByText('Nothing to edit here')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open Collections' }));
    expect(window.location.hash).toBe('#/collections');
  });

  it('on a tablet, ?nav shows the Collections column and Close returns to the document', async () => {
    stubWidth(900);
    window.location.hash = `${DOCUMENT}?nav`;
    const user = userEvent.setup();
    renderAdmin('about:blank');
    const navigator = await screen.findByRole('complementary', {
      name: 'Navigator',
    });
    await user.click(within(navigator).getByRole('button', { name: 'Close' }));
    expect(window.location.hash).toBe(DOCUMENT);
  });

  it('with ?nav, a collection group keeps the document route', async () => {
    stubWidth(900);
    window.location.hash = `${DOCUMENT}?nav`;
    const user = userEvent.setup();
    renderAdmin('about:blank');
    const navigator = await screen.findByRole('complementary', {
      name: 'Navigator',
    });
    await user.click(within(navigator).getByRole('button', { name: 'Pages' }));
    expect(window.location.hash).toBe(`${DOCUMENT}?nav`);
  });
});
