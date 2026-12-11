import { QueryClient } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import type { ContentProvider, DocumentEntry } from '../core/content/contract';
import { definePlugin } from '../core/plugin';
import { writeDraft } from '../form/drafts';
import { toFormId, useFormStore } from '../form/form-store';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { required } from '../plugins/fields';
import { connectionOf } from '../test/connection';
import { TinaAdmin } from './admin';
import { markJustOpened } from './created-document';
import { revealForm } from './one-view';

const PATH = 'content/posts/guides/hello.mdx';

const files = new Map<string, DocumentEntry>();
const update = vi.fn<ContentProvider['update']>();

const provider: ContentProvider = {
  list: async () =>
    connectionOf(
      [...files.values()].map(({ document: _document, ...summary }) => summary)
    ),
  get: async (_collection, path) => files.get(path) ?? null,
  update,
};

const contentPlugin = definePlugin({
  name: 'test:content',
  provides: ['content'],
  client: async () => ({
    default: { slice: () => ({ ...provider }) },
  }),
});

const config = asResolvedConfig({
  plugins: [contentPlugin, stringFieldPlugin, coreValidatorsPlugin],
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
    ],
  },
});

const stubWidth = (width: number) =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: width >= Number(/min-width: (\d+)px/.exec(query)?.[1] ?? 0),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

const DESKTOP = 1600;
const TABLET = 800;
const PHONE = 390;

const hashOf = (query = '') =>
  `#/collections/post/${encodeURIComponent(PATH)}${query}`;

const openDocument = async (width = DESKTOP, query = '') => {
  stubWidth(width);
  window.location.hash = hashOf(query);
  const user = userEvent.setup();
  render(
    <TinaAdmin
      config={config}
      queryClient={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
      preview='about:blank'
    />
  );
  await screen.findByLabelText(/^Title\b/);
  return user;
};

const title = () => screen.getByLabelText(/^Title\b/);
const button = (name: string) => screen.getByRole('button', { name });
const queryButton = (name: string) => screen.queryByRole('button', { name });
const formColumn = () =>
  screen.getByRole('complementary', { name: 'Document form' });
const formFills = () => document.querySelector('[data-form-fills]') !== null;
const heading = () =>
  within(formColumn()).getByRole('heading', { level: 2 }).textContent;
const trail = () =>
  within(screen.getByRole('navigation', { name: 'Location' }));

beforeEach(() => {
  files.clear();
  files.set(PATH, { path: PATH, document: { title: 'Hello' } });
  update.mockReset();
  update.mockImplementation(async (_collection, path, value) => {
    const entry = { path, document: value };
    files.set(path, entry);
    return entry;
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('opening a document from a list', () => {
  it('focuses the first field and announces nothing', async () => {
    markJustOpened(toFormId(PATH));
    await openDocument();
    await waitFor(() => expect(title()).toHaveFocus());
    expect(
      document.querySelector('[data-created-status]')
    ).toBeEmptyDOMElement();
  });

  it('leaves focus alone for a document opened by its address', async () => {
    await openDocument();
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    expect(title()).not.toHaveFocus();
    expect(useFormStore.getState().active).toBeNull();
  });

  it('makes no field active while the Resume prompt waits', async () => {
    writeDraft(toFormId(PATH), {
      values: { title: 'Mine' },
      baseline: { title: 'Hello' },
    });
    markJustOpened(toFormId(PATH));
    await openDocument();
    await screen.findByText('Resume your unsaved edits?');
    expect(useFormStore.getState().active).toBeNull();
  });
});

describe('opening a document from a table row', () => {
  it('fills the pane with the first field focused', async () => {
    stubWidth(DESKTOP);
    window.location.hash = '#/collections/post/folder/guides';
    const user = userEvent.setup();
    render(
      <TinaAdmin
        config={config}
        queryClient={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
        preview='about:blank'
      />
    );
    await user.click(await screen.findByRole('button', { name: 'hello.mdx' }));
    await waitFor(() => expect(title()).toHaveFocus());
    expect(formFills()).toBe(true);
    expect(window.location.hash).toBe(hashOf('?max'));
  });
});

describe('the document header', () => {
  it('names each folder in the trail and drops the extension', async () => {
    files.set(PATH, { path: PATH, document: {} });
    const user = await openDocument();
    expect(heading()).toBe('hello');
    expect(
      trail()
        .getAllByRole('button')
        .map((step) => step.textContent)
    ).toEqual(['Collections', 'Posts', 'guides']);
    await user.click(trail().getByRole('button', { name: 'Posts' }));
    expect(window.location.hash).toBe('#/collections/post?max');
  });

  it('shows each tool’s placeholder and keeps the edit behind it', async () => {
    const user = await openDocument();
    await user.type(title(), '!');
    const tools = within(screen.getByRole('group', { name: 'Document tools' }));
    for (const name of ['History', 'References', 'Translations']) {
      expect(tools.getByRole('button', { name })).toHaveAttribute(
        'aria-pressed',
        'false'
      );
    }
    await user.click(button('References'));
    expect(
      screen.getByText(
        'References has its place reserved here. It’s designed in its own PBI.'
      )
    ).toBeVisible();
    await user.click(button('Translations'));
    expect(heading()).toBe('Translations');
    expect(button('Translations')).toHaveAttribute('aria-pressed', 'true');
    await user.click(button('Translations'));
    expect(heading()).toBe('Hello!');

    await user.click(button('History'));
    await user.click(button('Save'));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(files.get(PATH)?.document).toMatchObject({ title: 'Hello!' });
    await user.click(trail().getByRole('button', { name: 'Hello!' }));
    expect(heading()).toBe('Hello!');
    expect(title()).toHaveValue('Hello!');
  });

  it('has the tools but no Maximise and no Form actions on a phone', async () => {
    await openDocument(PHONE);
    expect(button('History')).toBeInTheDocument();
    expect(queryButton('Maximise')).toBeNull();
    expect(queryButton('Form actions')).toBeNull();
  });
});

describe('Maximise on a desktop', () => {
  it('gives the form the pane and hides Form actions until Restore', async () => {
    const user = await openDocument();
    await user.click(button('Maximise'));
    expect(formFills()).toBe(true);
    expect(queryButton('Form actions')).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'View' })).toBeNull();
    expect(button('Restore')).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(formFills()).toBe(false);
    expect(button('Form actions')).toBeInTheDocument();
  });

  it('opens a `?max` document filled but not yet maximised', async () => {
    const user = await openDocument(DESKTOP, '?max');
    expect(formFills()).toBe(true);
    expect(button('Form actions')).toBeInTheDocument();
    await user.click(button('Maximise'));
    expect(queryButton('Form actions')).toBeNull();
    await user.click(button('Restore'));
    expect(formFills()).toBe(false);
    expect(window.location.hash).toBe(hashOf());
  });
});

describe('Hide form', () => {
  const hideForm = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(button('Form actions'));
    const [first] = await screen.findAllByRole('menuitem');
    expect(first).toHaveTextContent('Hide form');
    await user.click(screen.getByRole('menuitem', { name: 'Hide form' }));
  };

  it('keeps the edit through Show form, and ignores Escape', async () => {
    const user = await openDocument();
    await user.type(title(), '!');
    await hideForm(user);
    expect(formColumn()).toHaveClass('hidden');
    await user.keyboard('{Escape}');
    expect(formColumn()).toHaveClass('hidden');
    await user.click(button('Expand preview'));
    await user.click(button('Collapse preview'));
    expect(formColumn()).toHaveClass('hidden');
    await user.click(button('Show form'));
    expect(formColumn()).not.toHaveClass('hidden');
    expect(title()).toHaveValue('Hello!');
    expect(
      within(screen.getByRole('contentinfo')).getByText('Unsaved')
    ).toBeVisible();
  });

  it('keeps the expanded preview on screen when Show form is pressed on a `?max` document', async () => {
    const user = await openDocument(DESKTOP, '?max');
    await hideForm(user);
    await user.click(button('Expand preview'));
    await user.click(button('Show form'));
    expect(formFills()).toBe(false);
    await user.click(button('Collapse preview'));
    expect(formFills()).toBe(true);
    expect(formColumn()).not.toHaveClass('hidden');
  });

  it('returns to the split after a tablet expands and collapses the preview', async () => {
    const user = await openDocument(TABLET, '?max');
    await hideForm(user);
    await user.click(button('Expand preview'));
    expect(queryButton('Show form')).toBeNull();
    await user.click(button('Collapse preview'));
    expect(formColumn()).not.toHaveClass('hidden');
    expect(formFills()).toBe(false);
  });
});

describe('reaching a field while the form is out of sight', () => {
  const hide = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(button('Form actions'));
    await user.click(screen.getByRole('menuitem', { name: 'Hide form' }));
    expect(formColumn()).toHaveClass('hidden');
  };
  const blockedSave = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.clear(title());
    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() =>
      expect(document.getElementById('error-pane')).toBeVisible()
    );
  };
  const errorRow = () =>
    within(document.getElementById('error-pane') as HTMLElement).getByRole(
      'button',
      { name: /Title is required/ }
    );

  it.each([
    ['a hidden form', hide],
    [
      'a document tool',
      (user: ReturnType<typeof userEvent.setup>) =>
        user.click(button('History')),
    ],
  ])(
    'puts focus in the field an error row names, past %s',
    async (_, cover) => {
      const user = await openDocument();
      await blockedSave(user);
      await cover(user);
      await user.click(errorRow());
      expect(formColumn()).not.toHaveClass('hidden');
      expect(screen.getByRole('textbox', { name: /^Title/ })).toHaveFocus();
    }
  );

  it.each([
    ['desktop', DESKTOP],
    ['tablet', TABLET],
  ])(
    'leaves an expanded preview for the split on a Save results link (%s)',
    async (_, width) => {
      const user = await openDocument(width);
      await user.click(button('Expand preview'));
      act(() => revealForm());
      expect(queryButton('Collapse preview')).toBeNull();
      expect(formColumn()).not.toHaveClass('hidden');
      expect(formFills()).toBe(false);
      expect(queryButton('Restore')).toBeNull();
    }
  );

  it('gives Escape to the errors pane before the maximised form', async () => {
    const user = await openDocument();
    await user.click(button('Maximise'));
    await user.clear(title());
    await user.keyboard('{Control>}s{/Control}');
    await waitFor(() =>
      expect(document.getElementById('error-pane')).toBeVisible()
    );
    await user.click(screen.getByRole('textbox', { name: /^Title/ }));
    await user.keyboard('{Escape}');
    expect(button('Restore')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(button('Maximise')).toBeInTheDocument();
  });
});
