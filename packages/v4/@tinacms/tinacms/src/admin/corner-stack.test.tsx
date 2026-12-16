import { QueryClient } from '@tanstack/react-query';
import { SidebarProvider } from '@tinacms/ui/components/sidebar';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HashRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import { definePlugin } from '../core/plugin';
import { TinaProvider } from '../editor/provider';
import {
  type UploadEntry,
  type UploadList,
} from '../editor/uploads/upload-list';
import { useUploadList } from '../editor/uploads/use-uploads';
import { toFormId } from '../form/form-store';
import { type BranchSave, useBranchSaveStore } from './branch-save';
import { ShellSaveProgress } from './shell-bars';
import { useCardTop } from './use-card-top';

const upload = (
  id: string,
  change: Partial<UploadEntry> = {}
): UploadEntry => ({
  id,
  name: `${id}.png`,
  size: 1024,
  folder: '',
  status: 'uploading',
  fraction: null,
  sent: false,
  cancelling: false,
  taken: false,
  file: new File([''], `${id}.png`),
  branch: 'main',
  origin: { kind: 'pane' },
  field: null,
  claim: null,
  nameIndex: 0,
  lastRefused: null,
  ...change,
});

const save = (change: Partial<BranchSave> = {}): BranchSave => ({
  run: 1,
  formId: toFormId('content/posts/hello.mdx'),
  path: 'content/posts/hello.mdx',
  collection: 'post',
  document: 'Hello',
  name: 'docs/hello-edits',
  from: undefined,
  startedOn: 'main',
  route: 'protected',
  startedAt: Date.now(),
  step: 2,
  state: 'running',
  ...change,
});

const contentPlugin = definePlugin({
  name: 'test:content',
  provides: ['content'],
  client: async () => ({
    default: {
      slice: () => ({
        list: async () => [],
        get: async () => null,
        update: async () => {
          throw new Error('not reached');
        },
      }),
    },
  }),
});

let list: UploadList;

function Capture() {
  list = useUploadList();
  return null;
}

function Top() {
  const top = useCardTop();
  return <output data-testid='top'>{String(top)}</output>;
}

const renderCorner = async () => {
  render(
    <TinaProvider
      config={asResolvedConfig({
        plugins: [contentPlugin],
        schema: { collections: [] },
      })}
      queryClient={new QueryClient()}
    >
      <HashRouter>
        <SidebarProvider>
          <Capture />
          <Top />
          <ShellSaveProgress />
        </SidebarProvider>
      </HashRouter>
    </TinaProvider>
  );
  await screen.findByTestId('top');
};

const setUploads = (entries: UploadEntry[], change = {}) =>
  act(() => list.store.setState({ entries, ...change }));

const bar = () => screen.queryByRole('region', { name: 'Uploads' });

afterEach(() => {
  useBranchSaveStore.setState({ record: null });
});

describe('the corner stack', () => {
  it('shows a running batch as one line with the ring and the count, and nothing when idle', async () => {
    await renderCorner();
    expect(bar()).toBeNull();
    expect(document.querySelector('[data-slot=corner-stack]')).toBeNull();
    setUploads([
      upload('a', { status: 'done', fraction: 1 }),
      upload('b', { fraction: 0.5 }),
      upload('c', { status: 'waiting' }),
    ]);
    expect(bar()).toHaveTextContent('Uploading 3 files2 of 3');
    expect(within(bar() as HTMLElement).queryByRole('button')).toBeNull();
    expect(bar()?.closest('[data-slot=corner-stack]')).not.toBeNull();
  });

  it('shows one file by name with its percent only once the provider reports it', async () => {
    await renderCorner();
    setUploads([upload('cat')]);
    expect(bar()).toHaveTextContent(/^Uploading cat\.png$/);
    setUploads([upload('cat', { fraction: 0.4 })]);
    expect(bar()).toHaveTextContent('Uploading cat.png40%');
  });

  it('hides while Media is open and comes back when it closes', async () => {
    await renderCorner();
    setUploads([upload('cat', { fraction: 0.4 })]);
    let leave = () => {};
    act(() => {
      leave = list.markMediaOpen();
    });
    expect(bar()).toBeNull();
    act(() => leave());
    expect(bar()).not.toBeNull();
  });

  it('goes away when the batch ends with no failure', async () => {
    await renderCorner();
    setUploads([upload('cat', { fraction: 0.4 })]);
    expect(bar()).not.toBeNull();
    setUploads([upload('cat', { status: 'done', fraction: 1 })], {
      settling: true,
    });
    expect(bar()).toBeNull();
  });

  it('keeps a failed batch with Dismiss, which marks it seen and drops the bar', async () => {
    const user = userEvent.setup();
    await renderCorner();
    setUploads([
      upload('a', { status: 'done', fraction: 1 }),
      upload('b', { status: 'failed', reason: 'Network down' }),
      upload('c', { status: 'done', fraction: 1 }),
    ]);
    expect(bar()).toHaveTextContent("1 of 3 files couldn't upload");
    expect(bar()).toHaveAttribute('data-tone', 'fail');
    await user.click(
      within(bar() as HTMLElement).getByRole('button', { name: 'Dismiss' })
    );
    expect(list.store.getState().seen).toBe(true);
    expect(bar()).toBeNull();
  });

  it('takes no focus and announces nothing itself when it appears', async () => {
    await renderCorner();
    setUploads([upload('cat', { fraction: 0.4 })]);
    expect(bar()?.contains(document.activeElement)).toBe(false);
    expect(within(bar() as HTMLElement).queryByRole('status')).toBeNull();
    expect(within(bar() as HTMLElement).queryByRole('alert')).toBeNull();
  });

  it('stacks the bar above a save card in one corner, so nothing overlaps', async () => {
    await renderCorner();
    act(() => useBranchSaveStore.setState({ record: save() }));
    setUploads([upload('cat', { fraction: 0.4 })]);
    const stack = document.querySelectorAll('[data-slot=corner-stack]');
    expect(stack).toHaveLength(1);
    const card = screen.getByRole('region', { name: 'Save progress' });
    const line = screen.getByRole('region', { name: 'Uploads' });
    expect(stack[0]?.children).toHaveLength(2);
    expect(stack[0]?.children[0]).toBe(line);
    expect(stack[0]?.children[1]).toBe(card);
    for (const part of [card, line]) {
      expect(part).toHaveAttribute('data-placement', 'stack');
      expect(part).not.toHaveClass('fixed');
    }
  });

  it('measures toasts from the top of the whole stack, the bar included', async () => {
    const measure = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        const top = this.matches('[data-slot=corner-stack]')
          ? window.innerHeight - 96
          : 0;
        return { top } as DOMRect;
      });
    try {
      await renderCorner();
      expect(screen.getByTestId('top')).toHaveTextContent('null');
      setUploads([upload('cat', { fraction: 0.4 })]);
      await vi.waitFor(() =>
        expect(screen.getByTestId('top')).toHaveTextContent('96')
      );
    } finally {
      measure.mockRestore();
    }
  });
});
