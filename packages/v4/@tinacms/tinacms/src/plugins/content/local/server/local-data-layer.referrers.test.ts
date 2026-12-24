import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollectionSchema } from '../../../../core/schema/types';
import { t } from '../../../fields';
import { createGraphQLPipeline } from '../graphql/graphql-pipeline';
import { type LocalDataLayer, createLocalDataLayer } from './local-data-layer';

vi.mock('../graphql/graphql-pipeline', () => ({
  createGraphQLPipeline: vi.fn(),
}));

const AUTHOR: CollectionSchema = {
  name: 'author',
  path: 'content/authors',
  format: 'md',
  fields: [t.string({ name: 'title' })],
};

const GUIDE: CollectionSchema = {
  name: 'guide',
  path: 'content/guides',
  format: 'md',
  fields: [t.string({ name: 'title' })],
};

const POST: CollectionSchema = {
  name: 'post',
  path: 'content/posts',
  format: ['md', 'json'],
  fields: [
    t.string({ name: 'title' }),
    t.reference({ name: 'lead', collections: ['author', 'guide'] }),
    t.reference({ name: 'only', collections: ['author'] }),
    t.object({
      name: 'meta',
      fields: [t.reference({ name: 'editor', collections: ['author'] })],
    }),
    t.array({
      name: 'related',
      of: t.reference({ name: 'item', collections: ['post', 'author'] }),
    }),
    t.array({
      name: 'blocks',
      templates: [
        {
          name: 'feature',
          fields: [t.reference({ name: 'pick', collections: ['author'] })],
        },
      ],
    }),
  ],
};

const ADA = 'content/authors/ada.md';
const START = 'content/guides/start.md';

const markdown = (title: string, body = '') =>
  `---\ntitle: ${title}\n${body}---\n`;

const FILES: Record<string, string> = {
  [ADA]: markdown('Ada'),
  'content/authors/bob.md': markdown('Bob'),
  [START]: markdown('Start'),
  'content/posts/nested.md': markdown('Nested', `meta:\n  editor: ${ADA}\n`),
  'content/posts/list.md': markdown(
    'List',
    `related:\n  - ${ADA}\n  - content/posts/target.md\n`
  ),
  'content/posts/block.md': markdown(
    'Block',
    `blocks:\n  - _template: feature\n    pick: ${ADA}\n`
  ),
  'content/posts/second.json': `{\n  "title": "Second",\n  "lead": "${ADA}"\n}\n`,
  'content/posts/multi.md': markdown('Multi', `lead: ${START}\n`),
  'content/posts/wrong.md': markdown('Wrong', `only: ${START}\n`),
  'content/posts/target.md': markdown(
    'Target',
    'related:\n  - content/posts/target.md\n'
  ),
};

const ADA_REFERRERS = [
  { collection: 'post', path: 'content/posts/block.md', title: 'Block' },
  { collection: 'post', path: 'content/posts/list.md', title: 'List' },
  { collection: 'post', path: 'content/posts/nested.md', title: 'Nested' },
  { collection: 'post', path: 'content/posts/second.json', title: 'Second' },
];

let rootDir: string;
let layer: LocalDataLayer;

const write = async (relative: string, content: string) => {
  await fs.mkdir(path.dirname(path.join(rootDir, relative)), {
    recursive: true,
  });
  await fs.writeFile(path.join(rootDir, relative), content);
};
const read = (relative: string) =>
  fs.readFile(path.join(rootDir, relative), 'utf8');
const pathsOf = (referrers: { path: string }[]) =>
  referrers.map(({ path }) => path);

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(tmpdir(), 'tina-referrers-'));
  vi.mocked(createGraphQLPipeline).mockReset();
  for (const [file, content] of Object.entries(FILES)) {
    await write(file, content);
  }
  layer = createLocalDataLayer({
    rootDir,
    collections: [POST, AUTHOR, GUIDE],
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(rootDir, { recursive: true, force: true });
});

describe('referrers', () => {
  it('lists a nested, an `of` array, a block template and a second-format referrer, sorted by path', async () => {
    expect(await layer.referrers('author', ADA)).toEqual(ADA_REFERRERS);
  });

  it('returns [] for a document nothing references', async () => {
    expect(await layer.referrers('author', 'content/authors/bob.md')).toEqual(
      []
    );
  });

  it('refuses a path outside the collection', async () => {
    for (const outside of [
      'content/posts/list.md',
      'content/authors/../posts/list.md',
    ]) {
      await expect(layer.referrers('author', outside)).rejects.toMatchObject({
        code: 'invalid-path',
      });
    }
  });

  it('resolves a reference that names two collections from each of them', async () => {
    expect(pathsOf(await layer.referrers('author', ADA))).toContain(
      'content/posts/second.json'
    );
    expect(await layer.referrers('guide', START)).toEqual([
      { collection: 'post', path: 'content/posts/multi.md', title: 'Multi' },
    ]);
  });

  it('gives no referrer for a value naming a collection the field does not allow', async () => {
    expect(pathsOf(await layer.referrers('guide', START))).not.toContain(
      'content/posts/wrong.md'
    );
  });

  it('never lists a document that references itself as its own referrer', async () => {
    expect(await layer.referrers('post', 'content/posts/target.md')).toEqual([
      { collection: 'post', path: 'content/posts/list.md', title: 'List' },
    ]);
  });
});

describe('referrers after a delete', () => {
  it('stops listing a deleted referrer', async () => {
    await layer.delete('post', 'content/posts/nested.md');
    expect(pathsOf(await layer.referrers('author', ADA))).not.toContain(
      'content/posts/nested.md'
    );
  });

  it('leaves the referrers of a deleted target on disk and still lists them', async () => {
    await layer.delete('author', ADA);
    for (const { path: referrer } of ADA_REFERRERS) {
      expect(await read(referrer)).toBe(FILES[referrer]);
    }
    expect(await layer.referrers('author', ADA)).toEqual(ADA_REFERRERS);
  });
});

describe('referrers after a rename', () => {
  it('lists a renamed referrer under its new path only', async () => {
    await layer.rename(
      'post',
      'content/posts/nested.md',
      'content/posts/moved.md'
    );
    const paths = pathsOf(await layer.referrers('author', ADA));
    expect(paths).toContain('content/posts/moved.md');
    expect(paths).not.toContain('content/posts/nested.md');
  });

  it('rewrites every referrer of a renamed target, reports exactly those files, and moves the referrers to the new path', async () => {
    const renamed = 'content/authors/ada-l.md';
    const result = await layer.rename('author', ADA, renamed, {
      maySave: true,
    });
    const rewritten: string[] = [];
    for (const [file, before] of Object.entries(FILES)) {
      if (file === ADA) continue;
      if ((await read(file)) !== before) rewritten.push(file);
    }
    expect([...result.referrers].sort()).toEqual(rewritten.sort());
    expect(rewritten.sort()).toEqual(pathsOf(ADA_REFERRERS));
    expect(await layer.referrers('author', renamed)).toEqual(ADA_REFERRERS);
    expect(await layer.referrers('author', ADA)).toEqual([]);
  });

  it('refuses a save of a referrer from before the rename, and keeps the new reference', async () => {
    const referrer = 'content/posts/nested.md';
    const opened = await layer.get('post', referrer);
    await layer.rename('author', ADA, 'content/authors/ada-l.md', {
      maySave: true,
    });
    await expect(
      layer.update('post', referrer, { title: 'Mine' }, opened?.version)
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await read(referrer)).toContain('content/authors/ada-l.md');
  });

  it('rewrites a self-reference in the renamed target too', async () => {
    const renamed = 'content/posts/goal.md';
    const result = await layer.rename(
      'post',
      'content/posts/target.md',
      renamed
    );
    expect([...result.referrers].sort()).toEqual([
      renamed,
      'content/posts/list.md',
    ]);
    expect(await read(renamed)).toContain(`  - ${renamed}`);
    expect(await read('content/posts/list.md')).toContain(`  - ${renamed}`);
    expect(pathsOf(await layer.referrers('post', renamed))).toEqual([
      'content/posts/list.md',
    ]);
    expect(await layer.referrers('post', 'content/posts/target.md')).toEqual(
      []
    );
  });
});

describe('referrers after folder changes', () => {
  beforeEach(async () => {
    await write(
      'content/posts/series/ref.md',
      markdown('Ref', `lead: ${ADA}\n`)
    );
    await write('content/posts/pair/target.md', markdown('Pair target'));
    await write(
      'content/posts/pair/fan.md',
      markdown('Fan', 'related:\n  - content/posts/pair/target.md\n')
    );
    await write(
      'content/posts/out.md',
      markdown('Out', 'related:\n  - content/posts/pair/target.md\n')
    );
  });

  it('lists the referrers in a renamed folder under their new paths', async () => {
    await layer.renameFolder('post', 'series', 'saga');
    const paths = pathsOf(await layer.referrers('author', ADA));
    expect(paths).toContain('content/posts/saga/ref.md');
    expect(paths).not.toContain('content/posts/series/ref.md');
  });

  it('rewrites references to the targets of a renamed folder, from inside and outside it', async () => {
    const moved = 'content/posts/duo/target.md';
    await layer.renameFolder('post', 'pair', 'duo', { maySave: true });
    expect(await read('content/posts/duo/fan.md')).toContain(`  - ${moved}`);
    expect(await read('content/posts/out.md')).toContain(`  - ${moved}`);
    expect(pathsOf(await layer.referrers('post', moved))).toEqual([
      'content/posts/duo/fan.md',
      'content/posts/out.md',
    ]);
  });

  it('lists no document of a deleted folder', async () => {
    await layer.deleteFolder('post', 'series');
    expect(await layer.referrers('author', ADA)).toEqual(ADA_REFERRERS);
  });
});
