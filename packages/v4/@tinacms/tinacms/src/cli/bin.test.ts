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
const runBin = (...args: string[]) =>
  promisify(execFile)(process.execPath, [bin, ...args], {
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

  it('keeps the lock of a config outside tina/ when init and codegen run', async () => {
    const lock = path.join(rootDir, 'tina', 'tina-lock.json');
    await mkdir(path.join(rootDir, 'app'));
    await writeFile(
      path.join(rootDir, 'app', 'config.tsx'),
      INIT_FILES[0].content.replace("name: 'post'", "name: 'product'")
    );
    await runBin('codegen', '--config', 'app/config.tsx');
    const committed = await readFile(lock, 'utf8');

    await expect(runBin('init')).rejects.toThrow('lock-without-config');
    await expect(runBin('codegen')).rejects.toThrow('config-not-found');

    expect(await readFile(lock, 'utf8')).toBe(committed);
    await expect(
      access(path.join(rootDir, 'tina', 'config.ts'))
    ).rejects.toThrow('ENOENT');
  }, 60_000);

  it('keeps both ways on of init --root inside that project', async () => {
    const parentLock = path.join(rootDir, 'tina', 'tina-lock.json');
    const site = path.join(rootDir, 'site');
    const siteLock = path.join(site, 'tina', 'tina-lock.json');
    const siteConfig = path.join(site, 'app', 'config.tsx');
    const configured = (name: string) =>
      INIT_FILES[0].content.replace("name: 'post'", `name: '${name}'`);
    const codegen = [
      'codegen',
      '--root',
      'site',
      '--config',
      'site/app/config.tsx',
    ];
    await runBin('init');
    await runBin('codegen');
    const committed = await readFile(parentLock, 'utf8');
    await mkdir(path.join(site, 'app'), { recursive: true });
    await writeFile(siteConfig, configured('product'));
    await runBin(...codegen);
    await writeFile(siteConfig, configured('article'));

    await expect(runBin('init', '--root', 'site')).rejects.toThrow(
      'add the same `--root`'
    );
    await runBin(...codegen);
    await runBin(...codegen, '--check');
    expect(await readFile(siteLock, 'utf8')).toContain('article');

    await rm(siteLock);
    await runBin('init', '--root', 'site');
    await expect(
      access(path.join(site, 'tina', 'config.ts'))
    ).resolves.toBeUndefined();

    expect(await readFile(parentLock, 'utf8')).toBe(committed);
  }, 60_000);
});
