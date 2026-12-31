import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ErrorModal, ModalProvider } from '@toolkit/react-modals';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { MediaWorkflowOverlay } from './media-workflow-overlay';

const { callbacks, cms, branch } = vi.hoisted(() => {
  const callbacks = new Map<string, (event: unknown) => void>();
  return {
    callbacks,
    cms: {
      events: {
        subscribe: (name: string, callback: (event: unknown) => void) => {
          callbacks.set(name, callback);
          return () => callbacks.delete(name);
        },
      },
    },
    branch: { setCurrentBranch: vi.fn() },
  };
});

vi.mock('@toolkit/react-core', () => ({ useCMS: () => cms }));
vi.mock('@toolkit/plugin-branch-switcher', () => ({
  useBranchData: () => branch,
}));

afterEach(cleanup);

it('closes a branch creation error with the keyboard', async () => {
  const user = userEvent.setup();
  render(
    <ModalProvider>
      <MediaWorkflowOverlay />
    </ModalProvider>
  );
  act(() => callbacks.get('media:workflow:error')?.({ message: 'Failed' }));
  expect(
    screen.getByRole('dialog', { name: 'Branch creation failed' })
  ).toBeTruthy();
  await user.keyboard('{Enter}');
  expect(
    screen.queryByRole('dialog', { name: 'Branch creation failed' })
  ).toBeNull();
});

it('keeps the covered upload error after closing the branch error', async () => {
  const user = userEvent.setup();
  render(
    <ModalProvider>
      <ErrorModal title='Upload error' actions={<button>Close</button>}>
        File may have been saved
      </ErrorModal>
      <MediaWorkflowOverlay />
    </ModalProvider>
  );
  act(() => callbacks.get('media:workflow:error')?.({ message: 'Failed' }));
  expect(
    screen.getByRole('dialog', { name: 'Branch creation failed' })
  ).toBeTruthy();
  await user.keyboard('{Enter}');
  expect(
    screen.getByRole('dialog', { name: 'Upload error' }).textContent
  ).toContain('File may have been saved');
});
