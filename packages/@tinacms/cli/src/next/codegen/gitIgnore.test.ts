import { spawnSync } from 'child_process';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { isPathGitIgnored } from './gitIgnore';

describe('isPathGitIgnored', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'tina-git-ignore-'));
    const result = spawnSync('git', ['init', '--quiet'], { cwd: dir });
    expect(result.status).toBe(0);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('reports an ignored lockfile path', async () => {
    await writeFile(path.join(dir, '.gitignore'), 'tina/tina-lock.json\n');

    await expect(
      isPathGitIgnored(dir, 'tina/tina-lock.json')
    ).resolves.toBe(true);
  });

  it('reports a tracked-capable path as not ignored', async () => {
    await writeFile(path.join(dir, '.gitignore'), 'tina/__generated__/\n');

    await expect(
      isPathGitIgnored(dir, 'tina/tina-lock.json')
    ).resolves.toBe(false);
  });
});
