import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INIT_FILES, runInit } from './init';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const patched = { ...actual, writeFile: vi.fn(actual.writeFile) };
  return { ...patched, default: patched };
});

let rootDir: string;

beforeEach(async () => {
  rootDir = await mkdtemp(path.join(tmpdir(), 'tina-init-'));
});

afterEach(async () => {
  await rm(rootDir, { recursive: true, force: true });
});

describe('runInit', () => {
  it('writes every starter file into an empty directory', async () => {
    const result = await runInit({ rootDir });

    expect(result.files).toHaveLength(INIT_FILES.length);
    for (const file of result.files) {
      expect(file.outcome).toBe('created');
    }
    const config = await readFile(
      path.join(rootDir, 'tina', 'config.ts'),
      'utf8'
    );
    expect(config).toContain('export default defineConfig(');
    expect(config).toContain('localContentPlugin()');
    const document = await readFile(
      path.join(rootDir, 'content', 'posts', 'hello-world.mdx'),
      'utf8'
    );
    expect(document).toContain('title: Hello World');
  });

  it('keeps a file that exists, byte for byte', async () => {
    const configPath = path.join(rootDir, 'tina', 'config.ts');
    await runInit({ rootDir });
    const edited = '// The project edited this file.\n';
    await writeFile(configPath, edited);

    const result = await runInit({ rootDir });

    const config = result.files.find((file) => file.path === configPath);
    expect(config?.outcome).toBe('kept');
    expect(await readFile(configPath, 'utf8')).toBe(edited);
    for (const file of result.files) {
      expect(file.outcome).toBe('kept');
    }
  });

  it('keeps an existing first document when it writes the config', async () => {
    const documentPath = path.join(
      rootDir,
      'content',
      'posts',
      'hello-world.mdx'
    );
    const edited = '---\ntitle: Mine\n---\n';
    await mkdir(path.dirname(documentPath), { recursive: true });
    await writeFile(documentPath, edited);

    const result = await runInit({ rootDir });

    expect(result.files).toEqual([
      { path: path.join(rootDir, 'tina', 'config.ts'), outcome: 'created' },
      { path: documentPath, outcome: 'kept' },
    ]);
    expect(await readFile(documentPath, 'utf8')).toBe(edited);
  });

  it('keeps the sample and writes the config on a second run after the config write failed', async () => {
    const configPath = path.join(rootDir, 'tina', 'config.ts');
    const documentPath = path.join(
      rootDir,
      'content',
      'posts',
      'hello-world.mdx'
    );
    const actual =
      await vi.importActual<typeof import('node:fs/promises')>(
        'node:fs/promises'
      );
    vi.mocked(writeFile).mockImplementation(async (...args) => {
      if (args[0] !== configPath) return actual.writeFile(...args);
      vi.mocked(writeFile).mockImplementation(actual.writeFile);
      throw new Error('disk full');
    });

    await expect(runInit({ rootDir })).rejects.toThrow('disk full');
    const written = await readFile(documentPath, 'utf8');
    await expect(readFile(configPath, 'utf8')).rejects.toThrow('ENOENT');

    const result = await runInit({ rootDir });

    expect(result.files).toEqual([
      { path: configPath, outcome: 'created' },
      { path: documentPath, outcome: 'kept' },
    ]);
    expect(await readFile(documentPath, 'utf8')).toBe(written);
  });

  it('reports every path under the root it was given', async () => {
    const result = await runInit({ rootDir });
    for (const file of result.files) {
      expect(file.path.startsWith(rootDir)).toBe(true);
    }
  });
});
