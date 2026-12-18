import { describe, expect, it, vi } from 'vitest';
import { build } from 'vite';
import { createConfig } from '../../vite';
import { buildProductionSpa } from './server';

vi.mock('vite', () => ({ build: vi.fn() }));
vi.mock('../../vite', () => ({ createConfig: vi.fn() }));
vi.mock('../../vite/plugins', () => ({
  transformTsxPlugin: vi.fn(),
  viteTransformExtension: vi.fn(),
}));

describe('buildProductionSpa', () => {
  it('caps parallel file operations below the 1024 open-file limit of Workers Builds', async () => {
    vi.mocked(createConfig).mockResolvedValue({});

    await buildProductionSpa({} as never, {} as never, 'https://api');

    const { rollupOptions } = vi.mocked(createConfig).mock.calls[0][0];
    expect(rollupOptions?.maxParallelFileOps).toBe(100);
    expect(build).toHaveBeenCalledTimes(1);
  });
});
