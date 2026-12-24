import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../index';

const codemod = async () => {
  const err: string[] = [];
  const code = await runCli(['codemod'], {
    logError: (message) => err.push(message),
  });
  return { code, err: err.join('\n') };
};

afterEach(() => {
  vi.doUnmock('typescript');
  vi.resetModules();
});

describe('runCli codemod without a usable TypeScript', () => {
  it.each([
    // TypeScript 7 exports its version and no compiler API.
    ['has no compiler API', () => ({ default: { version: '7.0.0' } })],
    // Vite reports a missing peer with its own message and no error code.
    [
      'is not installed',
      () => {
        throw new Error('Could not resolve "typescript"');
      },
    ],
  ])('exits 1 and names the version to install when it %s', async (_, fake) => {
    vi.resetModules();
    vi.doMock('typescript', fake);

    const { code, err } = await codemod();

    expect(code).toBe(1);
    expect(err).toContain('npm i -D typescript@^6');
  });
});
