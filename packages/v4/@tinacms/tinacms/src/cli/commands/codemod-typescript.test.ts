import { describe, expect, it, vi } from 'vitest';
import { runCli } from '../index';

// TypeScript 7 exports its version and no compiler API.
vi.mock('typescript', () => ({ default: { version: '7.0.0' } }));

describe('runCli codemod without the compiler API', () => {
  it('exits 1 and names the version to install', async () => {
    const err: string[] = [];

    const code = await runCli(['codemod'], {
      logError: (message) => err.push(message),
    });

    expect(code).toBe(1);
    expect(err.join('\n')).toContain('npm i -D typescript@^6');
  });
});
