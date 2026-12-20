import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../.github/scripts/check-changeset.mjs'
);

let repo: string;

const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args],
    { cwd: repo, encoding: 'utf8' }
  );

const write = (file: string, content: string) => {
  const target = path.join(repo, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
};

const commit = () => {
  git('add', '-A');
  git('commit', '-q', '--no-gpg-sign', '-m', 'change');
};

const runCheck = () => {
  commit();
  return spawnSync(process.execPath, [script, 'base'], {
    cwd: repo,
    encoding: 'utf8',
  });
};

const manifest = (pkg: object) => JSON.stringify(pkg);

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'check-changeset-'));
  git('init', '-q');
  write('.changeset/config.json', manifest({ ignore: ['@examples/*'] }));
  write('.changeset/on-main.md', `---\n'@tinacms/tinacms': patch\n---\n\nv4\n`);
  write('packages/tinacms/package.json', manifest({ name: 'tinacms' }));
  write(
    'packages/@tinacms/cli/package.json',
    manifest({ name: '@tinacms/cli' })
  );
  write(
    'packages/v4/@tinacms/tinacms/package.json',
    manifest({ name: '@tinacms/tinacms', private: true })
  );
  commit();
  git('branch', 'base');
});

afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

describe('check-changeset', () => {
  it('fails a changeset that names a v4 package', () => {
    write('.changeset/new.md', `---\n'@tinacms/tinacms': minor\n---\n\nv4\n`);
    const { status, stderr } = runCheck();
    expect(status).toBe(1);
    expect(stderr).toContain('.changeset/new.md names @tinacms/tinacms');
  });

  it('names only the unreleased package when a changeset also has a released one', () => {
    write(
      '.changeset/new.md',
      `---\n"tinacms": patch\n"@tinacms/tinacms": minor\n---\n\nboth\n`
    );
    const { status, stderr } = runCheck();
    expect(status).toBe(1);
    expect(stderr).toContain('names @tinacms/tinacms');
    expect(stderr).not.toContain('names tinacms');
  });

  it('passes a changeset that names only released packages', () => {
    write(
      '.changeset/new.md',
      `---\n'tinacms': patch\n"@tinacms/cli": minor\n---\n\nMentions '@tinacms/tinacms': minor\n`
    );
    expect(runCheck().status).toBe(0);
  });

  it('passes an empty changeset', () => {
    write('.changeset/new.md', '---\n---\n');
    expect(runCheck().status).toBe(0);
  });

  it('passes a changeset with a YAML comment in its front matter', () => {
    write(
      '.changeset/new.md',
      `---\n#note: release context\n'tinacms': patch\n---\n\nfix\n`
    );
    expect(runCheck().status).toBe(0);
  });

  it('fails a v4 changeset whose filename is not ASCII', () => {
    write('.changeset/é.md', `---\n'@tinacms/tinacms': minor\n---\n\nv4\n`);
    const { status, stderr } = runCheck();
    expect(status).toBe(1);
    expect(stderr).toContain('names @tinacms/tinacms');
  });

  it('passes a PR that deletes a changeset naming a v4 package', () => {
    fs.rmSync(path.join(repo, '.changeset/on-main.md'));
    expect(runCheck().status).toBe(0);
  });

  it('ignores a v4 changeset that is already on main', () => {
    write('docs.md', 'docs\n');
    expect(runCheck().status).toBe(0);
  });

  it('still fails a released package manifest change with no changeset', () => {
    write(
      'packages/tinacms/package.json',
      manifest({ name: 'tinacms', dependencies: { zod: '1.0.0' } })
    );
    const { status, stderr } = runCheck();
    expect(status).toBe(1);
    expect(stderr).toContain('No changeset found');
  });
});
