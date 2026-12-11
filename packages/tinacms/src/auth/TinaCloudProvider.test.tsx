import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TinaCMS } from '@tinacms/toolkit';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FetchFailedError,
  TokenRefreshUnavailableError,
} from '../internalClient/authProvider';
import { SessionCheckUnavailableError } from '../toolkit/core';
import { TinaCloudProvider } from './TinaCloudProvider';

type ProviderProps = React.ComponentProps<typeof TinaCloudProvider>;
const schema: ProviderProps['schema'] = { collections: [] };
const staticMedia: ProviderProps['staticMedia'] = {};

const unavailable = () =>
  new TokenRefreshUnavailableError(new Error('Status: 503'));

const renderWithBootFailure = (bootError: Error) =>
  renderProvider({
    isAuthenticated: vi
      .fn()
      .mockRejectedValueOnce(bootError)
      .mockResolvedValue(true),
  });

const renderProvider = (overrides: Record<string, unknown> = {}) => {
  const authProvider = {
    getLoginStrategy: () => 'Redirect',
    getLoginScreen: () => null,
    getSessionProvider:
      () =>
      ({ children }: { children: React.ReactNode }) => <>{children}</>,
    isAuthenticated: vi.fn().mockResolvedValue(true),
    isAuthorized: vi.fn().mockResolvedValue(true),
    getUser: vi.fn().mockResolvedValue({ id: 'user-1' }),
    getToken: vi.fn().mockResolvedValue({ access_token: null }),
    logout: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  const client = {
    authProvider,
    isLocalMode: false,
    schema: { config: { config: {} } },
    setBranch: vi.fn(),
  };
  const cms = new TinaCMS({ enabled: false });
  cms.registerApi('tina', client);

  render(
    <TinaCloudProvider
      cms={cms}
      schema={schema}
      staticMedia={staticMedia}
      clientId='client-id'
      tinaGraphQLVersion=''
    >
      <p>editor content</p>
    </TinaCloudProvider>
  );
  return authProvider;
};

describe('TinaCloudProvider boot error modal', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('re-runs the session check without logging out on Retry after a transient failure', async () => {
    const authProvider = renderWithBootFailure(unavailable());

    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('editor content')).toBeTruthy();
    expect(authProvider.isAuthenticated).toHaveBeenCalledTimes(2);
    expect(authProvider.logout).not.toHaveBeenCalled();
  });

  it('logs out on Sign in again after a transient failure', async () => {
    const authProvider = renderWithBootFailure(unavailable());

    fireEvent.click(
      await screen.findByRole('button', { name: 'Sign in again' })
    );

    await waitFor(() => expect(authProvider.logout).toHaveBeenCalledTimes(1));
  });

  it('shows the Log in modal when the session check passes but no user comes back', async () => {
    renderProvider({ getUser: vi.fn().mockResolvedValue(null) });

    expect(await screen.findByRole('button', { name: 'Log in' })).toBeTruthy();
    expect(screen.queryByText('Connection Error:')).toBeNull();
    expect(screen.queryByText('editor content')).toBeNull();
  });

  it('shows Connection Error with Retry when the session check cannot reach TinaCloud', async () => {
    renderWithBootFailure(
      new FetchFailedError(new TypeError('Failed to fetch'))
    );

    expect(await screen.findByText('Connection Error:')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeTruthy();
  });

  it('shows Connection Error with Retry when any provider reports the session check unavailable', async () => {
    const authProvider = renderWithBootFailure(
      new SessionCheckUnavailableError()
    );

    expect(await screen.findByText('Connection Error:')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('editor content')).toBeTruthy();
    expect(authProvider.logout).not.toHaveBeenCalled();
  });

  it('shows Connection Error when getUser reports the session check unavailable', async () => {
    renderProvider({
      getUser: vi.fn().mockRejectedValue(new SessionCheckUnavailableError()),
    });

    expect(await screen.findByText('Connection Error:')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('shows Unexpected Error for a TypeError that is not a fetch failure', async () => {
    renderWithBootFailure(new TypeError('x is undefined'));

    expect(await screen.findByText('Unexpected Error:')).toBeTruthy();
    expect(screen.queryByText('Connection Error:')).toBeNull();
  });

  it('keeps the single logout Retry for other errors', async () => {
    const authProvider = renderWithBootFailure(new Error('boom'));

    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.queryByRole('button', { name: 'Sign in again' })).toBeNull();
    fireEvent.click(retry);

    await waitFor(() => expect(authProvider.logout).toHaveBeenCalledTimes(1));
  });
});
