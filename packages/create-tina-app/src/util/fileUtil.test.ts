import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import { describe, expect, it } from 'vitest';
import { removeForeignPackageManager } from './fileUtil';

describe('removeForeignPackageManager', () => {
  it.each([
    ['pnpm', 'pnpm@11.7.0'],
    ['yarn', undefined],
    ['npm', undefined],
  ] as const)('for %s leaves packageManager as %s', async (manager, field) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cta-'));
    const packageJsonPath = path.join(dir, 'package.json');
    await fs.writeJson(packageJsonPath, { packageManager: 'pnpm@11.7.0' });

    removeForeignPackageManager(dir, manager);

    expect((await fs.readJson(packageJsonPath)).packageManager).toBe(field);
    await fs.remove(dir);
  });
});
