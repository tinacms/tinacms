import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nodesOf } from '../../../../core/content/contract';
import { createGraphQLPipeline } from '../graphql/graphql-pipeline';
import { dispatchContentRequest } from './content-request';
import { type LocalDataLayer, createLocalDataLayer } from './local-data-layer';

vi.mock('../graphql/graphql-pipeline', () => ({
  createGraphQLPipeline: vi.fn(),
}));

const HELLO_RAW = `---
title: Hello World
featured: false
category: not-in-schema
---

Body prose.
`;

let rootDir: string;
let dataLayer: LocalDataLayer;

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(tmpdir(), 'tina-local-'));
  await fs.mkdir(path.join(rootDir, 'content/posts/nested'), {
    recursive: true,
  });
  await fs.writeFile(path.join(rootDir, 'content/posts/hello.mdx'), HELLO_RAW);
  await fs.writeFile(
    path.join(rootDir, 'content/posts/nested/deep.mdx'),
    '---\ntitle: Deep\n---\n'
  );
  await fs.writeFile(path.join(rootDir, 'content/posts/ignored.txt'), 'nope');
  dataLayer = createLocalDataLayer({
    rootDir,
    collections: [
      {
        name: 'post',
        path: 'content/posts',
        format: 'mdx',
        fields: [{ name: 'body', type: 'rich-text', isBody: true }],
      },
      { name: 'page', path: 'content/pages', format: 'mdx', fields: [] },
    ],
  });
});

afterEach(() => fs.rm(rootDir, { recursive: true, force: true }));

const modifiedTimeOf = async (relative: string): Promise<string> =>
  (await fs.stat(path.join(rootDir, relative))).mtime.toISOString();

const listed = async (layer: LocalDataLayer, collection: string) =>
  nodesOf(await layer.list(collection));

const setModifiedTime = (relative: string, time: string): Promise<void> =>
  fs.utimes(path.join(rootDir, relative), new Date(time), new Date(time));

describe('list', () => {
  it('returns matching files (recursively) with root-relative paths and their modified times', async () => {
    await setModifiedTime(
      'content/posts/hello.mdx',
      '2026-01-02T03:04:05.000Z'
    );
    await setModifiedTime(
      'content/posts/nested/deep.mdx',
      '2025-06-07T08:09:10.000Z'
    );
    const entries = await listed(dataLayer, 'post');
    expect(entries).toEqual([
      {
        path: 'content/posts/hello.mdx',
        title: 'Hello World',
        updatedAt: '2026-01-02T03:04:05.000Z',
      },
      {
        path: 'content/posts/nested/deep.mdx',
        title: 'Deep',
        updatedAt: '2025-06-07T08:09:10.000Z',
      },
    ]);
    expect(Object.keys(entries[0])).not.toContain('lastAuthor');
  });

  it('gives a linked file the modified time of the file it points to', async () => {
    await setModifiedTime(
      'content/posts/nested/deep.mdx',
      '2025-06-07T08:09:10.000Z'
    );
    await fs.symlink(
      path.join(rootDir, 'content/posts/nested/deep.mdx'),
      path.join(rootDir, 'content/posts/linked.mdx')
    );
    const entries = await listed(dataLayer, 'post');
    expect(entries).toContainEqual({
      path: 'content/posts/linked.mdx',
      title: 'Deep',
      updatedAt: '2025-06-07T08:09:10.000Z',
    });
  });

  it('lists a file whose modified time cannot be read, without `updatedAt`', async () => {
    await fs.symlink(
      path.join(rootDir, 'content/posts/no-target.mdx'),
      path.join(rootDir, 'content/posts/dangling.mdx')
    );
    const entries = await listed(dataLayer, 'post');
    const dangling = entries.find(
      (entry) => entry.path === 'content/posts/dangling.mdx'
    );
    expect(dangling).toBeDefined();
    expect(Object.keys(dangling ?? {})).toEqual(['path']);
    expect(entries).toHaveLength(3);
  });

  it('keeps the content of the documents out of the payload', async () => {
    const payload = JSON.stringify(await dataLayer.list('post'));
    expect(payload).not.toContain('Body prose');
  });

  it('lists a collection whose folder does not exist yet as empty', async () => {
    const connection = await dataLayer.list('page');
    expect(connection).toMatchObject({
      edges: [],
      totalCount: 0,
      folders: [],
    });
  });

  it('lists a file it cannot parse, which `get` then reports', async () => {
    await fs.writeFile(
      path.join(rootDir, 'content/posts/broken.mdx'),
      '---\ntitle: [unclosed\n---\n'
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const entries = await listed(dataLayer, 'post');
    expect(entries.map((entry) => entry.path)).toEqual([
      'content/posts/broken.mdx',
      'content/posts/hello.mdx',
      'content/posts/nested/deep.mdx',
    ]);
    expect(entries[0]).not.toHaveProperty('title');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('content/posts/broken.mdx'),
      expect.anything()
    );
    warn.mockRestore();
    await expect(
      dataLayer.get('post', 'content/posts/broken.mdx')
    ).rejects.toThrow();
  });

  it('refuses to save over a document it cannot parse', async () => {
    await fs.writeFile(
      path.join(rootDir, 'content/posts/broken.mdx'),
      '---\ntitle: [unclosed\n---\n'
    );
    const [broken] = await listed(dataLayer, 'post');
    await expect(
      dataLayer.update('post', broken.path, { title: 'Replacement' })
    ).rejects.toThrow(/could not be parsed/);
  });

  it('excludes a directory named *.mdx without a warning', async () => {
    await fs.mkdir(path.join(rootDir, 'content/posts/folder.mdx'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const entries = await listed(dataLayer, 'post');
    expect(entries.map((entry) => entry.path)).toEqual([
      'content/posts/hello.mdx',
      'content/posts/nested/deep.mdx',
    ]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('list with nested collections', () => {
  it('leaves out the files of a nested collection', async () => {
    const nested = createLocalDataLayer({
      rootDir,
      collections: [
        { name: 'site', path: 'content', format: 'mdx', fields: [] },
        { name: 'post', path: 'content/posts', format: 'mdx', fields: [] },
      ],
    });
    await fs.mkdir(path.join(rootDir, 'content'), { recursive: true });
    await fs.writeFile(path.join(rootDir, 'content/about.mdx'), '---\n---\n');
    expect(await listed(nested, 'site')).toEqual([
      {
        path: 'content/about.mdx',
        updatedAt: await modifiedTimeOf('content/about.mdx'),
      },
    ]);
  });
});

describe('get', () => {
  it('returns the parsed document', async () => {
    const entry = await dataLayer.get('post', 'content/posts/hello.mdx');
    expect(entry?.document).toMatchObject({ title: 'Hello World' });
  });

  it('returns the modified time of the file, and no author', async () => {
    await setModifiedTime(
      'content/posts/hello.mdx',
      '2026-01-02T03:04:05.000Z'
    );
    const entry = await dataLayer.get('post', 'content/posts/hello.mdx');
    expect(entry?.updatedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(Object.keys(entry ?? {})).not.toContain('lastAuthor');
  });

  it('returns null for a missing file', async () => {
    expect(await dataLayer.get('post', 'content/posts/gone.mdx')).toBeNull();
  });
});

describe('update', () => {
  it('writes the save, preserves unknown fields and the body, and returns the persisted entry with its title', async () => {
    const saved = await dataLayer.update('post', 'content/posts/hello.mdx', {
      title: 'Renamed',
      featured: true,
    });
    const raw = await fs.readFile(
      path.join(rootDir, 'content/posts/hello.mdx'),
      'utf8'
    );
    expect(raw).toContain('category: not-in-schema');
    expect(raw).toContain('Body prose.');
    expect(saved).toEqual({
      path: 'content/posts/hello.mdx',
      title: 'Renamed',
      updatedAt: await modifiedTimeOf('content/posts/hello.mdx'),
      document: {
        title: 'Renamed',
        featured: true,
        category: 'not-in-schema',
        body: 'Body prose.\n',
      },
      version: expect.any(String),
    });
    const entry = await dataLayer.get('post', 'content/posts/hello.mdx');
    expect(entry?.document).toEqual(saved.document);
  });

  it('returns the modified time of the file it just wrote, and no author', async () => {
    await setModifiedTime(
      'content/posts/hello.mdx',
      '2020-01-02T03:04:05.000Z'
    );
    const saved = await dataLayer.update('post', 'content/posts/hello.mdx', {
      title: 'Renamed',
    });
    expect(saved.updatedAt).toBe(
      await modifiedTimeOf('content/posts/hello.mdx')
    );
    expect(saved.updatedAt).not.toBe('2020-01-02T03:04:05.000Z');
    expect(Object.keys(saved)).not.toContain('lastAuthor');
  });

  it('removes a cleared schema field from the file, and keeps unknown keys', async () => {
    const withFeatured = createLocalDataLayer({
      rootDir,
      collections: [
        {
          name: 'post',
          path: 'content/posts',
          format: 'mdx',
          fields: [
            { name: 'title', type: 'string' },
            { name: 'featured', type: 'boolean' },
            { name: 'body', type: 'rich-text', isBody: true },
          ],
        },
      ],
    });
    const saved = await withFeatured.update('post', 'content/posts/hello.mdx', {
      title: 'Hello World',
    });
    expect(saved.document).toEqual({
      title: 'Hello World',
      category: 'not-in-schema',
      body: 'Body prose.\n',
    });
  });

  it('routes the isBody field to the markdown body, not the frontmatter', async () => {
    await dataLayer.update('post', 'content/posts/hello.mdx', {
      title: 'Renamed',
      body: 'Rewritten prose.\n',
    });
    const raw = await fs.readFile(
      path.join(rootDir, 'content/posts/hello.mdx'),
      'utf8'
    );
    expect(raw).not.toContain('body:');
    expect(raw).toContain('Rewritten prose.');
    const entry = await dataLayer.get('post', 'content/posts/hello.mdx');
    expect(entry?.document.body).toBe('Rewritten prose.\n');
  });

  it('leaves the body alone when the save omits the isBody field', async () => {
    await dataLayer.update('post', 'content/posts/hello.mdx', {
      title: 'Renamed',
    });
    const entry = await dataLayer.get('post', 'content/posts/hello.mdx');
    expect(entry?.document.body).toBe('Body prose.\n');
  });

  it('writes fresh when the file is missing (never lose the edit)', async () => {
    await dataLayer.update(
      'post',
      'content/posts/new.mdx',
      { title: 'New' },
      undefined,
      { mayCreate: true }
    );
    const entry = await dataLayer.get('post', 'content/posts/new.mdx');
    expect(entry?.document).toEqual({ title: 'New', body: '' });
  });

  it('serialises two concurrent saves of one document instead of dropping the first', async () => {
    await Promise.all([
      dataLayer.update('post', 'content/posts/hello.mdx', { title: 'A' }),
      dataLayer.update('post', 'content/posts/hello.mdx', { featured: true }),
    ]);
    const entry = await dataLayer.get('post', 'content/posts/hello.mdx');
    expect(entry?.document).toMatchObject({ title: 'A', featured: true });
  });

  it('serialises a save through a link and one through the real name on one lock', async () => {
    await fs.symlink(
      path.join(rootDir, 'content/posts/hello.mdx'),
      path.join(rootDir, 'content/posts/alias.mdx')
    );
    const [throughLink] = await Promise.all([
      dataLayer.update('post', 'content/posts/alias.mdx', { title: 'A' }),
      dataLayer.update('post', 'content/posts/hello.mdx', { featured: true }),
    ]);
    expect(throughLink.path).toBe('content/posts/hello.mdx');
    const entry = await dataLayer.get('post', 'content/posts/hello.mdx');
    expect(entry?.document).toMatchObject({ title: 'A', featured: true });
    expect(
      (
        await fs.lstat(path.join(rootDir, 'content/posts/alias.mdx'))
      ).isSymbolicLink()
    ).toBe(true);
  });

  it('saves through a collection folder that is a link', async () => {
    await fs.mkdir(path.join(rootDir, 'shared/posts'), { recursive: true });
    await fs.symlink(
      path.join(rootDir, 'shared/posts'),
      path.join(rootDir, 'content/linked')
    );
    const linked = createLocalDataLayer({
      rootDir,
      collections: [
        { name: 'linked', path: 'content/linked', format: 'mdx', fields: [] },
      ],
    });
    const canonical = await linked.canonicalPath(
      'linked',
      'content/linked/a.mdx'
    );
    expect(canonical).toBe('content/linked/a.mdx');
    const saved = await linked.update(
      'linked',
      canonical,
      { title: 'A' },
      undefined,
      { mayCreate: true }
    );
    expect(saved.path).toBe('content/linked/a.mdx');
    expect(
      await fs.readFile(path.join(rootDir, 'shared/posts/a.mdx'), 'utf8')
    ).toContain('title: A');
  });

  it('keeps saves of different documents parallel', async () => {
    await Promise.all([
      dataLayer.update('post', 'content/posts/hello.mdx', { title: 'A' }),
      dataLayer.update('post', 'content/posts/nested/deep.mdx', { title: 'B' }),
    ]);
    expect(
      (await dataLayer.get('post', 'content/posts/hello.mdx'))?.document.title
    ).toBe('A');
    expect(
      (await dataLayer.get('post', 'content/posts/nested/deep.mdx'))?.document
        .title
    ).toBe('B');
  });

  it('refuses to write over a file whose contents cannot be parsed, and names the document', async () => {
    const corrupt = '---\ntitle: [unclosed\nother: "x\n---\nbody\n';
    const file = path.join(rootDir, 'content/posts/broken.mdx');
    await fs.writeFile(file, corrupt);
    await expect(
      dataLayer.update('post', 'content/posts/broken.mdx', { title: 'Fixed' })
    ).rejects.toThrow(
      /Cannot save "content\/posts\/broken\.mdx": the contents of the file on disk could not be parsed/
    );
    expect(await fs.readFile(file, 'utf8')).toBe(corrupt);
    await fs.writeFile(file, '---\ntitle: Repaired\n---\n');
    const saved = await dataLayer.update('post', 'content/posts/broken.mdx', {
      title: 'Fixed',
    });
    expect(saved.document.title).toBe('Fixed');
  });

  it('matches a save to the collection that owns the file', async () => {
    const nested = createLocalDataLayer({
      rootDir,
      collections: [
        { name: 'site', path: 'content', format: 'mdx', fields: [] },
        { name: 'post', path: 'content/posts', format: 'mdx', fields: [] },
      ],
    });
    const file = path.join(rootDir, 'content/posts/claimed.mdx');
    await expect(
      nested.update('site', 'content/posts/claimed.mdx', { title: 'x' })
    ).rejects.toThrow(/belongs to collection "post"/);
    await expect(fs.access(file)).rejects.toThrow();
    await nested.update(
      'post',
      'content/posts/claimed.mdx',
      { title: 'x' },
      undefined,
      { mayCreate: true }
    );
    await expect(fs.access(file)).resolves.toBeUndefined();
  });

  it('saves each format to the collection that reads it in a shared folder', async () => {
    const shared = createLocalDataLayer({
      rootDir,
      collections: [
        { name: 'pages', path: 'content', format: 'mdx', fields: [] },
        { name: 'settings', path: 'content', format: 'json', fields: [] },
      ],
    });
    await shared.update(
      'settings',
      'content/x.json',
      { title: 'json' },
      undefined,
      { mayCreate: true }
    );
    await shared.update('pages', 'content/x.mdx', { title: 'mdx' }, undefined, {
      mayCreate: true,
    });
    expect((await shared.get('settings', 'content/x.json'))?.document).toEqual({
      title: 'json',
    });
    expect((await shared.get('pages', 'content/x.mdx'))?.document).toEqual({
      title: 'mdx',
    });
  });

  it('names the document when the value itself cannot be written', async () => {
    await expect(
      dataLayer.update('post', 'content/posts/hello.mdx', {
        body: { type: 'root', children: [] },
      })
    ).rejects.toThrow(
      /^Cannot save "content\/posts\/hello\.mdx": Expected a string for body field/
    );
  });

  it('recreates a parent folder deleted out-of-band (never lose the edit)', async () => {
    await fs.rm(path.join(rootDir, 'content/posts/nested'), {
      recursive: true,
    });
    await dataLayer.update(
      'post',
      'content/posts/nested/deep.mdx',
      { title: 'Restored' },
      undefined,
      { mayCreate: true }
    );
    const entry = await dataLayer.get('post', 'content/posts/nested/deep.mdx');
    expect(entry?.document).toEqual({ title: 'Restored', body: '' });
  });
});

describe('trust boundary', () => {
  it('rejects paths outside the collection folder', async () => {
    await expect(dataLayer.get('post', '../outside.mdx')).rejects.toThrow(
      /outside collection/
    );
    await expect(
      dataLayer.update('post', 'content/posts/../../escape.mdx', {})
    ).rejects.toThrow(/outside collection/);
  });

  it('rejects a path that a link points out of the collection folder', async () => {
    const outside = await fs.mkdtemp(path.join(tmpdir(), 'tina-outside-'));
    await fs.writeFile(
      path.join(outside, 'outside.mdx'),
      '---\ntitle: Outside\n---\n'
    );
    await fs.symlink(
      outside,
      path.join(rootDir, 'content/posts/linked'),
      'dir'
    );
    await expect(
      dataLayer.get('post', 'content/posts/linked/outside.mdx')
    ).rejects.toThrow(/outside collection/);
    await expect(
      dataLayer.update('post', 'content/posts/linked/new.mdx', {
        title: 'Nope',
      })
    ).rejects.toThrow(/outside collection/);
    await fs.rm(outside, { recursive: true, force: true });
  });

  it('rejects a path that a link with no target points out of the collection folder', async () => {
    const outside = await fs.mkdtemp(path.join(tmpdir(), 'tina-outside-'));
    const target = path.join(outside, 'absent.mdx');
    await fs.symlink(target, path.join(rootDir, 'content/posts/dangling.mdx'));
    await expect(
      dataLayer.update('post', 'content/posts/dangling.mdx', {
        title: 'Nope',
      })
    ).rejects.toThrow(/outside collection/);
    await expect(fs.access(target)).rejects.toThrow();
    await fs.rm(outside, { recursive: true, force: true });
  });

  it('reads a document through a link that stays inside the collection folder', async () => {
    await fs.symlink(
      path.join(rootDir, 'content/posts/nested'),
      path.join(rootDir, 'content/posts/linked-nested'),
      'dir'
    );
    const entry = await dataLayer.get(
      'post',
      'content/posts/linked-nested/deep.mdx'
    );
    expect(entry?.document.title).toBe('Deep');
  });

  it('skips a listed entry that a link points out of the collection folder', async () => {
    const outside = await fs.mkdtemp(path.join(tmpdir(), 'tina-outside-'));
    await fs.writeFile(
      path.join(outside, 'outside.mdx'),
      '---\ntitle: Outside\n---\n'
    );
    await fs.symlink(
      path.join(outside, 'outside.mdx'),
      path.join(rootDir, 'content/posts/zz-linked.mdx')
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const entries = await listed(dataLayer, 'post');
    expect(entries.map((entry) => entry.path)).toEqual([
      'content/posts/hello.mdx',
      'content/posts/nested/deep.mdx',
    ]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    await fs.rm(outside, { recursive: true, force: true });
  });

  it('rejects a path that holds a null byte', async () => {
    await expect(
      dataLayer.get('post', 'content/posts/hello.mdx\0.png')
    ).rejects.toThrow(/null byte/);
  });

  it('rejects paths with the wrong extension', async () => {
    await expect(
      dataLayer.get('post', 'content/posts/ignored.txt')
    ).rejects.toThrow(/not a \.mdx file/);
  });

  it('canonicalizes a non-canonical path in the returned entry', async () => {
    const saved = await dataLayer.update(
      'post',
      'content/posts/nested/../hello.mdx',
      { title: 'Canonical' }
    );
    expect(saved.path).toBe('content/posts/hello.mdx');
  });

  it('rejects an unknown collection', async () => {
    await expect(dataLayer.list('nope')).rejects.toThrow(/Unknown collection/);
  });
});

describe('graphql pipeline', () => {
  it('retries the boot after a failure instead of caching the rejection', async () => {
    vi.mocked(createGraphQLPipeline)
      .mockRejectedValueOnce(new Error('boot failed'))
      .mockResolvedValueOnce({
        execute: async () => ({ data: {} }),
        reindexPaths: async () => {},
        removePaths: async () => {},
        close: async () => {},
      });
    await expect(dataLayer.graphql('{}')).rejects.toThrow('boot failed');
    await expect(dataLayer.graphql('{}')).resolves.toEqual({ data: {} });
    expect(createGraphQLPipeline).toHaveBeenCalledTimes(2);
  });

  it('a reindex failure warns but does not fail the written save', async () => {
    vi.mocked(createGraphQLPipeline).mockResolvedValueOnce({
      execute: async () => ({ data: {} }),
      reindexPaths: async () => {
        throw new Error('index broke');
      },
      removePaths: async () => {},
      close: async () => {},
    });
    await dataLayer.graphql('{}');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const saved = await dataLayer.update('post', 'content/posts/hello.mdx', {
      title: 'Still saved',
    });
    expect(saved.document.title).toBe('Still saved');
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe('mixed-format collection', () => {
  let mixed: LocalDataLayer;

  beforeEach(async () => {
    await fs.writeFile(
      path.join(rootDir, 'content/posts/settings.json'),
      '{\n  "title": "From JSON",\n  "extra": "kept"\n}\n'
    );
    mixed = createLocalDataLayer({
      rootDir,
      collections: [
        {
          name: 'post',
          path: 'content/posts',
          format: ['mdx', 'json'],
          fields: [{ name: 'body', type: 'rich-text', isBody: true }],
        },
      ],
    });
  });

  it('lists documents of every declared format', async () => {
    const entries = await listed(mixed, 'post');
    expect(entries.map((entry) => entry.path)).toEqual([
      'content/posts/hello.mdx',
      'content/posts/nested/deep.mdx',
      'content/posts/settings.json',
    ]);
  });

  it('parses each document with the adapter its extension names', async () => {
    const markdown = await mixed.get('post', 'content/posts/hello.mdx');
    expect(markdown?.document).toMatchObject({
      title: 'Hello World',
      body: 'Body prose.\n',
    });
    const json = await mixed.get('post', 'content/posts/settings.json');
    expect(json?.document).toEqual({ title: 'From JSON', extra: 'kept' });
  });

  it('writes each document back in its own format', async () => {
    await mixed.update('post', 'content/posts/settings.json', {
      title: 'Renamed',
    });
    const raw = await fs.readFile(
      path.join(rootDir, 'content/posts/settings.json'),
      'utf8'
    );
    expect(JSON.parse(raw)).toEqual({ title: 'Renamed', extra: 'kept' });
    await mixed.update('post', 'content/posts/hello.mdx', {
      body: 'Rewritten prose.\n',
    });
    const mdxRaw = await fs.readFile(
      path.join(rootDir, 'content/posts/hello.mdx'),
      'utf8'
    );
    expect(mdxRaw).toContain('title: Hello World');
    expect(mdxRaw).not.toContain('body:');
  });

  it('stores the body field inline for a format without a body', async () => {
    const saved = await mixed.update('post', 'content/posts/settings.json', {
      body: 'Not a markdown body.',
    });
    expect(saved.document.body).toBe('Not a markdown body.');
    const raw = await fs.readFile(
      path.join(rootDir, 'content/posts/settings.json'),
      'utf8'
    );
    expect(JSON.parse(raw).body).toBe('Not a markdown body.');
  });

  it('still rejects an extension no declared format claims', async () => {
    await expect(
      mixed.get('post', 'content/posts/ignored.txt')
    ).rejects.toThrow(/not a \.mdx or \.json file/);
  });

  it('rejects formats colliding on one extension at construction', () => {
    expect(() =>
      createLocalDataLayer({
        rootDir,
        collections: [
          {
            name: 'post',
            path: 'content/posts',
            format: ['mdx', 'mdx'],
            fields: [],
          },
        ],
      })
    ).toThrow(/duplicate extensions/);
  });
});

describe('dispatchContentRequest', () => {
  it('dispatches ops', async () => {
    const listed = await dispatchContentRequest(dataLayer, {
      op: 'list',
      collection: 'post',
    });
    expect(listed).toMatchObject({ totalCount: 2 });
    const updated = await dispatchContentRequest(dataLayer, {
      op: 'update',
      collection: 'post',
      path: 'content/posts/hello.mdx',
      value: { title: 'Via wire' },
    });
    expect(updated).toMatchObject({
      path: 'content/posts/hello.mdx',
      document: { title: 'Via wire' },
    });
    const fetched = await dispatchContentRequest(dataLayer, {
      op: 'get',
      collection: 'post',
      path: 'content/posts/hello.mdx',
    });
    expect(fetched).toMatchObject({ document: { title: 'Via wire' } });
  });

  it('rejects a malformed request at the boundary', async () => {
    await expect(
      dispatchContentRequest(dataLayer, { op: 'drop-tables' })
    ).rejects.toThrow();
    await expect(
      dispatchContentRequest(dataLayer, { op: 'get', collection: 'post' })
    ).rejects.toThrow();
  });

  it('refuses a graphql document that is not a query', async () => {
    const file = path.join(rootDir, 'content/posts/hello.mdx');
    const before = await fs.readFile(file, 'utf8');
    for (const query of [
      'mutation Write { saveSomething(name: "x") { __typename } }',
      'query Read { post { title } } mutation Write { saveSomething { __typename } }',
      'subscription Watch { changed { __typename } }',
      'fragment PostFields on Post { title }',
      '',
      '   ',
      'query Read { post { title }',
    ]) {
      await expect(
        dispatchContentRequest(dataLayer, { op: 'graphql', query })
      ).rejects.toThrow(/queries only/);
    }
    expect(await fs.readFile(file, 'utf8')).toBe(before);
  });

  it('serves a query that holds a comment, a fragment and a braced string', async () => {
    vi.mocked(createGraphQLPipeline).mockResolvedValueOnce({
      execute: async () => ({ data: { post: { title: 'Hello World' } } }),
      reindexPaths: async () => {},
      removePaths: async () => {},
      close: async () => {},
    });
    const result = await dispatchContentRequest(dataLayer, {
      op: 'graphql',
      query: `# a comment that holds a brace {
        query Post($path: String!) {
          post(relativePath: $path, note: "a { brace } in a string") {
            ...PostFields
          }
        }
        fragment PostFields on Post { title }`,
    });
    expect(result).toMatchObject({ data: { post: { title: 'Hello World' } } });
  });

  it('serves the query shorthand, which opens with a brace', async () => {
    vi.mocked(createGraphQLPipeline).mockResolvedValueOnce({
      execute: async () => ({ data: { post: { title: 'Hello World' } } }),
      reindexPaths: async () => {},
      removePaths: async () => {},
      close: async () => {},
    });
    const result = await dispatchContentRequest(dataLayer, {
      op: 'graphql',
      query: '{ post(relativePath: "hello.mdx") { title } }',
    });
    expect(result).toMatchObject({ data: { post: { title: 'Hello World' } } });
  });
});

describe('update with a baseRef', () => {
  const HELLO = 'content/posts/hello.mdx';
  const readHello = () => fs.readFile(path.join(rootDir, HELLO), 'utf8');
  const versionOfHello = async () =>
    (await dataLayer.get('post', HELLO))?.version;

  it('saves from the version that get, create and update return', async () => {
    const first = await dataLayer.update(
      'post',
      HELLO,
      { title: 'One' },
      await versionOfHello()
    );
    expect(first.version).toBe(await versionOfHello());
    await dataLayer.update('post', HELLO, { title: 'Two' }, first.version);
    const created = await dataLayer.create('post', 'content/posts/new.mdx', {
      title: 'New',
    });
    await dataLayer.update(
      'post',
      created.path,
      { title: 'Newer' },
      created.version
    );
  });

  it.each(['old', ''])(
    'refuses the version %j as conflict and writes nothing',
    async (baseRef) => {
      await expect(
        dataLayer.update('post', HELLO, { title: 'Mine' }, baseRef)
      ).rejects.toMatchObject({ code: 'conflict' });
      expect(await readHello()).toBe(HELLO_RAW);
    }
  );

  it('refuses a deleted file as not-found, whatever mayCreate says', async () => {
    const version = await versionOfHello();
    await fs.rm(path.join(rootDir, HELLO));
    await expect(
      dataLayer.update('post', HELLO, { title: 'Mine' }, version, {
        mayCreate: true,
      })
    ).rejects.toMatchObject({ code: 'not-found' });
    await expect(readHello()).rejects.toThrow();
  });

  it('still takes options fourth, creating or overwriting with no conflict', async () => {
    await dataLayer.update(
      'post',
      'content/posts/fourth.mdx',
      { title: 'New' },
      {
        mayCreate: true,
      }
    );
    await dataLayer.update(
      'post',
      HELLO,
      { title: 'Over' },
      { mayCreate: true }
    );

    expect(
      (await dataLayer.get('post', 'content/posts/fourth.mdx'))?.document.title
    ).toBe('New');
    expect((await dataLayer.get('post', HELLO))?.document.title).toBe('Over');
  });

  it('has no type for options in both fourth and fifth', () => {
    const both = () =>
      // @ts-expect-error options go fourth or fifth, never both
      dataLayer.update('post', HELLO, {}, {}, { mayCreate: true });
    expect(both).toBeTypeOf('function');
  });

  it('saves with no baseRef when a JS caller passes null fourth', async () => {
    const saved = await dataLayer.update(
      'post',
      HELLO,
      { title: 'Null' },
      null as unknown as undefined
    );
    expect(saved.document.title).toBe('Null');
  });

  it('gives an empty file a non-empty version', async () => {
    await fs.writeFile(path.join(rootDir, HELLO), '');
    expect((await dataLayer.get('post', HELLO))?.version).toMatch(/.+/);
  });

  it('lets one of two saves from the same version through', async () => {
    const version = await versionOfHello();
    const titles = ['First', 'Second'];
    const results = await Promise.allSettled(
      titles.map((title) => dataLayer.update('post', HELLO, { title }, version))
    );
    const winner = results.findIndex((result) => result.status === 'fulfilled');
    expect(results[1 - winner]).toMatchObject({
      status: 'rejected',
      reason: { code: 'conflict' },
    });
    expect(await readHello()).toContain(`title: ${titles[winner]}`);
  });
});
