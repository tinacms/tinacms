import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React, { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { ErrorModal, Modal, ModalHeader, ModalProvider } from '.';

const StackedErrors = () => {
  const [lower, setLower] = useState(true);
  const [upper, setUpper] = useState(true);
  return (
    <ModalProvider>
      {lower && (
        <ErrorModal
          title='Lower error'
          close={() => setLower(false)}
          actions={<button onClick={() => setLower(false)}>Close</button>}
        >
          Lower details
        </ErrorModal>
      )}
      {upper && (
        <ErrorModal
          title='Upper error'
          close={() => setUpper(false)}
          actions={<button onClick={() => setUpper(false)}>Close</button>}
        >
          Upper details
        </ErrorModal>
      )}
    </ModalProvider>
  );
};

afterEach(cleanup);

it('keeps keyboard focus in the top error and closes only that error', async () => {
  const user = userEvent.setup();
  render(<StackedErrors />);
  await user.tab();
  expect(
    screen
      .getByText('Upper details')
      .closest('[role="dialog"]')
      ?.contains(document.activeElement)
  ).toBe(true);
  await user.keyboard('{Enter}');
  expect(screen.queryByText('Upper details')).toBeNull();
  expect(screen.getByText('Lower details')).toBeTruthy();
});

it('does not dismiss a covered error on the second click', async () => {
  const user = userEvent.setup();
  render(<StackedErrors />);
  const upper = screen.getByText('Upper details').closest('[role="dialog"]')!;
  const close = within(upper).getByRole('button', { name: 'Close dialog' });
  await user.click(close);
  const lower = screen.getByText('Lower details').closest('[role="dialog"]')!;
  const lowerClose = within(lower).getByRole('button', {
    name: 'Close dialog',
  });
  fireEvent.click(lowerClose, { detail: 2 });
  expect(screen.getByText('Lower details')).toBeTruthy();
});

it('closes the branch error using the keyboard', async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  render(
    <ModalProvider>
      <Modal focusTrapLabel='Branch creation failed'>
        <ModalHeader close={close}>Branch creation failed</ModalHeader>
      </Modal>
    </ModalProvider>
  );
  await user.keyboard('{Enter}');
  expect(close).toHaveBeenCalledOnce();
});

it('preserves the covered dialog contents when a later error opens', async () => {
  const user = userEvent.setup();
  const StatefulContents = () => {
    const [value, setValue] = useState('');
    return (
      <input
        aria-label='Details'
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
    );
  };
  const App = () => {
    const [upper, setUpper] = useState(false);
    return (
      <ModalProvider>
        <ErrorModal
          title='Lower'
          actions={<button onClick={() => setUpper(true)}>Open upper</button>}
        >
          <StatefulContents />
        </ErrorModal>
        {upper && (
          <ErrorModal
            title='Upper'
            close={() => setUpper(false)}
            actions={null}
          >
            Upper details
          </ErrorModal>
        )}
      </ModalProvider>
    );
  };
  render(<App />);
  await user.type(screen.getByLabelText('Details'), 'keep me');
  await user.click(screen.getByRole('button', { name: 'Open upper' }));
  await user.keyboard('{Enter}');
  expect((screen.getByLabelText('Details') as HTMLInputElement).value).toBe(
    'keep me'
  );
});
