import { execFile } from 'node:child_process';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { INIT_FILES } from './commands/init';

const packageDir = path.resolve(__dirname, '../..');
const bin = path.join(packageDir, 'bin', 'tinacms.mjs');

let rootDir: string;

beforeEach(async () => {
  rootDir = await mkdtemp(path.join(tmpdir(), 'tina-bin-'));
  const scopeDir = path.join(rootDir, 'node_modules', '@tinacms');
  await mkdir(scopeDir, { recursive: true });
  await symlink(packageDir, path.join(scopeDir, 'tinacms'), 'junction');
});

afterEach(async () => {
  await rm(rootDir, { recursive: true, force: true });
});

// execFile rejects on a non-zero exit, with the child's stderr in the message.
const runBin = (command: string) =>
  promisify(execFile)(process.execPath, [bin, command], {
    cwd: rootDir,
    timeout: 25_000,
  });

describe('the tinacms bin', () => {
  it('runs codegen on the config that init wrote, with no edits', async () => {
    await runBin('init');
    await runBin('codegen');

    await expect(
      access(path.join(rootDir, 'tina', 'tina-lock.json'))
    ).resolves.toBeUndefined();
  }, 60_000);

  it('leaves the lock alone when init runs while the config link is broken', async () => {
    const config = path.join(rootDir, 'shared', 'config.tsx');
    const lock = path.join(rootDir, 'tina', 'tina-lock.json');
    await mkdir(path.join(rootDir, 'shared'));
    await mkdir(path.join(rootDir, 'tina'));
    await writeFile(
      config,
      INIT_FILES[0].content.replace("name: 'post'", "name: 'product'")
    );
    await symlink(config, path.join(rootDir, 'tina', 'config.tsx'));
    await runBin('codegen');
    const committed = await readFile(lock, 'utf8');

    await rename(config, `${config}.away`);
    await runBin('init');
    await rename(`${config}.away`, config);
    await runBin('codegen');

    expect(await readFile(lock, 'utf8')).toBe(committed);
  }, 60_000);
});
