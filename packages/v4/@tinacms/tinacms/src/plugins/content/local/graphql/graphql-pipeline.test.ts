import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadTinaLock } from '@tinacms/graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileSchema } from '../../../../codegen/compile-schema';
import { asResolvedConfig } from '../../../../config';
import { corePlugins, required, t } from '../../../../plugins/fields';
import { dispatchContentRequest } from '../server/content-request';
import {
  createLocalDataLayer,
  type LocalDataLayer,
} from '../server/local-data-layer';

it('loads the current compiler output with the installed field contracts', async () => {
  const lock = compileSchema(
    asResolvedConfig({
      plugins: corePlugins,
      schema: {
        collections: [
          {
            name: 'page',
            path: 'content/pages',
            format: 'mdx',
            fields: [
              t.string({ name: 'title' }),
              t.boolean({ name: 'featured' }),
              t.datetime({ name: 'date' }),
              t.number({ name: 'score' }),
              t.image({ name: 'hero' }),
              t.select({ name: 'status', options: [{ value: 'draft' }] }),
              t.array({ name: 'tags', of: t.string({ name: 'tag' }) }),
              t.object({ name: 'meta', fields: [t.string({ name: 'label' })] }),
              t.reference({ name: 'related', collections: ['page'] }),
              t.richText({ name: 'body', isBody: true }),
            ],
          },
          {
            name: 'doc',
            path: 'content/docs',
            format: 'mdx',
            templates: [
              { name: 'article', fields: [t.string({ name: 'title' })] },
              { name: 'note', fields: [t.string({ name: 'text' })] },
            ],
          },
        ],
      },
    })
  );
  const loaded = await loadTinaLock(JSON.parse(JSON.stringify(lock)));
  expect(loaded.schema).toMatchObject({
    collections: [
      { name: 'page' },
      { name: 'doc', templates: [{ name: 'article' }, { name: 'note' }] },
    ],
  });
});

const HELLO_RAW = `---
title: Hello World
featured: false
status: draft
author: content/authors/ada.md
---

Body prose.
`;

const ADA_RAW = `---
name: Ada
---
`;

let rootDir: string;
let dataLayer: LocalDataLayer;

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(tmpdir(), 'tina-graphql-'));
  await fs.mkdir(path.join(rootDir, 'content/posts'), { recursive: true });
  await fs.writeFile(path.join(rootDir, 'content/posts/hello.mdx'), HELLO_RAW);
  await fs.mkdir(path.join(rootDir, 'content/authors'), { recursive: true });
  await fs.writeFile(path.join(rootDir, 'content/authors/ada.md'), ADA_RAW);
  dataLayer = createLocalDataLayer({
    rootDir,
    collections: [
      {
        name: 'post',
        path: 'content/posts',
        format: 'mdx',
        fields: [
          { name: 'title', type: 'string', validators: [required()] },
          { name: 'featured', type: 'boolean' },
          t.select({ name: 'status', options: [{ value: 'draft' }] }),
          { name: 'author', type: 'reference', collections: ['author'] },
          { name: 'body', type: 'rich-text', isBody: true },
        ],
      },
      {
        name: 'author',
        path: 'content/authors',
        format: 'md',
        fields: [{ name: 'name', type: 'string', validators: [required()] }],
      },
    ],
  });
});

afterEach(() => fs.rm(rootDir, { recursive: true, force: true }));

describe('graphql (the v3 pipeline)', () => {
  it('answers a v3 single-document query', async () => {
    const result = await dataLayer.graphql(
      'query($relativePath: String!) { post(relativePath: $relativePath) { title featured status } }',
      { relativePath: 'hello.mdx' }
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.post).toMatchObject({
      title: 'Hello World',
      featured: false,
      status: 'draft',
    });
  });

  it('resolves a reference into the document it points at', async () => {
    const result = await dataLayer.graphql(
      'query($relativePath: String!) { post(relativePath: $relativePath) { title author { ... on Author { name } } } }',
      { relativePath: 'hello.mdx' }
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.post).toMatchObject({
      title: 'Hello World',
      author: { name: 'Ada' },
    });
  });

  it('answers a v3 connection (list) query', async () => {
    const result = await dataLayer.graphql(
      'query { postConnection { edges { node { title } } } }'
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.postConnection).toMatchObject({
      edges: [{ node: { title: 'Hello World' } }],
    });
  });

  it('sees a save made after the pipeline booted (reindex-on-save)', async () => {
    await dataLayer.graphql('query { postConnection { totalCount } }');
    await dataLayer.update('post', 'content/posts/hello.mdx', {
      title: 'Renamed',
      featured: true,
    });
    const result = await dataLayer.graphql(
      'query { post(relativePath: "hello.mdx") { title } }'
    );
    expect(result.data?.post).toMatchObject({ title: 'Renamed' });
  });

  it('serves the markdown body as the v3 mdx AST, surviving a frontmatter save', async () => {
    const query = 'query { post(relativePath: "hello.mdx") { body } }';
    const before = await dataLayer.graphql(query);
    expect(before.errors).toBeUndefined();
    expect(before.data?.post).toMatchObject({
      body: {
        type: 'root',
        children: [
          { type: 'p', children: [{ type: 'text', text: 'Body prose.' }] },
        ],
      },
    });
    await dataLayer.update('post', 'content/posts/hello.mdx', {
      title: 'Renamed',
      featured: true,
    });
    const after = await dataLayer.graphql(query);
    expect(after.data).toEqual(before.data);
  });

  it('dispatches over the wire protocol', async () => {
    const result = await dispatchContentRequest(dataLayer, {
      op: 'graphql',
      query: 'query { post(relativePath: "hello.mdx") { title } }',
    });
    expect(result).toMatchObject({
      data: { post: { title: 'Hello World' } },
    });
  });
});

describe('structural writes through the v3 pipeline', () => {
  const titles = async () =>
    (
      await dataLayer.graphql(
        'query { postConnection { edges { node { _sys { relativePath } title } } } }'
      )
    ).data?.postConnection;

  it('serves the new state after create, rename, delete and the folder operations', async () => {
    await dataLayer.graphql('query { postConnection { totalCount } }');

    await dataLayer.create('post', 'content/posts/fresh.mdx', {
      title: 'Fresh',
    });
    await dataLayer.createFolder('post', 'series');
    expect(await titles()).toMatchObject({
      edges: [
        { node: { _sys: { relativePath: 'fresh.mdx' } } },
        { node: { _sys: { relativePath: 'hello.mdx' } } },
      ],
    });

    await dataLayer.rename(
      'post',
      'content/posts/fresh.mdx',
      'content/posts/renamed.mdx'
    );
    await dataLayer.create('post', 'content/posts/series/one.mdx', {
      title: 'One',
    });
    await dataLayer.renameFolder('post', 'series', 'saga');
    const afterRename = JSON.stringify(await titles());
    expect(afterRename).toContain('renamed.mdx');
    expect(afterRename).toContain('saga/one.mdx');
    expect(afterRename).not.toContain('fresh.mdx');
    expect(afterRename).not.toContain('series/one.mdx');
    expect(afterRename).not.toContain('gitkeep');

    await dataLayer.delete('post', 'content/posts/renamed.mdx');
    await dataLayer.deleteFolder('post', 'saga');
    const afterDelete = JSON.stringify(await titles());
    expect(afterDelete).not.toContain('renamed.mdx');
    expect(afterDelete).not.toContain('one.mdx');
    expect(afterDelete).toContain('hello.mdx');
  });

  it('follows a rename of a referenced document into the reference', async () => {
    await dataLayer.graphql('query { postConnection { totalCount } }');
    await dataLayer.rename(
      'author',
      'content/authors/ada.md',
      'content/authors/ada-l.md',
      { maySave: true }
    );
    const result = await dataLayer.graphql(
      'query { post(relativePath: "hello.mdx") { author { ... on Author { name } } } }'
    );
    expect(result.data?.post).toMatchObject({ author: { name: 'Ada' } });
  });
});

describe('a mixed-format collection through the v3 pipeline', () => {
  let mixed: LocalDataLayer;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    await fs.writeFile(
      path.join(rootDir, 'content/posts/settings.json'),
      '{ "title": "From JSON" }\n'
    );
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mixed = createLocalDataLayer({
      rootDir,
      collections: [
        {
          name: 'post',
          path: 'content/posts',
          format: ['mdx', 'json'],
          fields: [{ name: 'title', type: 'string', validators: [required()] }],
        },
      ],
    });
  });

  afterEach(() => warn.mockRestore());

  it('indexes the primary format and warns about the rest', async () => {
    const result = await mixed.graphql(
      'query { postConnection { edges { node { title } } } }'
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.postConnection).toMatchObject({
      edges: [{ node: { title: 'Hello World' } }],
    });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('GraphQL indexes "mdx" only')
    );
  });

  it('still reads and writes the unindexed format through the fs provider', async () => {
    const saved = await mixed.update('post', 'content/posts/settings.json', {
      title: 'Edited anyway',
    });
    expect(saved.document.title).toBe('Edited anyway');
  });
});

describe('arrays through the v3 pipeline', () => {
  let pages: LocalDataLayer;

  beforeEach(async () => {
    await fs.mkdir(path.join(rootDir, 'content/pages'), { recursive: true });
    await fs.writeFile(
      path.join(rootDir, 'content/pages/home.json'),
      JSON.stringify({
        tags: [null, 'docs', 'news'],
        writers: ['content/authors/ada.md'],
        links: [{ label: 'Docs', url: '/docs' }],
        blocks: [
          { _template: 'hero', headline: 'Welcome' },
          { _template: 'cta', link: '/start' },
        ],
      })
    );
    pages = createLocalDataLayer({
      rootDir,
      collections: [
        {
          name: 'page',
          path: 'content/pages',
          format: 'json',
          fields: [
            t.array({ name: 'tags', of: t.string({ name: 'tag' }) }),
            t.array({
              name: 'writers',
              of: t.reference({ name: 'writer', collections: ['author'] }),
            }),
            t.array({
              name: 'links',
              fields: [t.string({ name: 'label' }), t.string({ name: 'url' })],
            }),
            t.array({
              name: 'blocks',
              templates: [
                { name: 'hero', fields: [t.string({ name: 'headline' })] },
                { name: 'cta', fields: [t.string({ name: 'link' })] },
              ],
            }),
          ],
        },
        {
          name: 'author',
          path: 'content/authors',
          format: 'md',
          fields: [t.string({ name: 'name' })],
        },
      ],
    });
  });

  it('queries an `of` list, a `fields` list and a `templates` list', async () => {
    const result = await pages.graphql(`query {
      page(relativePath: "home.json") {
        tags
        writers { edges { node { ... on Author { name } } } }
        links { label url }
        blocks {
          __typename
          ... on PageBlocksHero { headline }
          ... on PageBlocksCta { link }
        }
      }
    }`);
    expect(result.errors).toBeUndefined();
    expect(result.data?.page).toEqual({
      tags: [null, 'docs', 'news'],
      writers: { edges: [{ node: { name: 'Ada' } }] },
      links: [{ label: 'Docs', url: '/docs' }],
      blocks: [
        { __typename: 'PageBlocksHero', headline: 'Welcome' },
        { __typename: 'PageBlocksCta', link: '/start' },
      ],
    });
  });
});

describe('graphql over a collection with templates', () => {
  it('returns the documents of each template', async () => {
    await fs.mkdir(path.join(rootDir, 'content/docs'), { recursive: true });
    await fs.writeFile(
      path.join(rootDir, 'content/docs/a.mdx'),
      '---\n_template: article\ntitle: Alpha\n---\n\nBody prose.\n'
    );
    await fs.writeFile(
      path.join(rootDir, 'content/docs/b.mdx'),
      '---\n_template: note\ntext: Beta\n---\n'
    );
    const layer = createLocalDataLayer({
      rootDir,
      collections: [
        {
          name: 'doc',
          path: 'content/docs',
          format: 'mdx',
          templates: [
            {
              name: 'article',
              fields: [
                t.string({ name: 'title' }),
                { name: 'body', type: 'rich-text', isBody: true },
              ],
            },
            { name: 'note', fields: [t.string({ name: 'text' })] },
          ],
        },
      ],
    });
    const result = await layer.graphql(
      '{ docConnection { edges { node { ... on DocArticle { title } ... on DocNote { text } } } } }'
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.docConnection).toMatchObject({
      edges: [{ node: { title: 'Alpha' } }, { node: { text: 'Beta' } }],
    });
    await layer.close();
  });

  it('skips and reports files with an unknown or missing _template so valid documents remain queryable', async () => {
    await fs.mkdir(path.join(rootDir, 'content/docs'), { recursive: true });
    await fs.writeFile(
      path.join(rootDir, 'content/docs/a.mdx'),
      '---\n_template: article\ntitle: Alpha\n---\n\nBody prose.\n'
    );
    await fs.writeFile(
      path.join(rootDir, 'content/docs/retired.mdx'),
      '---\n_template: retired\ntitle: Old\n---\n'
    );
    await fs.writeFile(
      path.join(rootDir, 'content/docs/missing.mdx'),
      '---\ntitle: Untemplated\n---\n'
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const layer = createLocalDataLayer({
      rootDir,
      collections: [
        {
          name: 'doc',
          path: 'content/docs',
          format: 'mdx',
          templates: [
            {
              name: 'article',
              fields: [
                t.string({ name: 'title' }),
                { name: 'body', type: 'rich-text', isBody: true },
              ],
            },
          ],
        },
        {
          name: 'author',
          path: 'content/authors',
          format: 'md',
          fields: [{ name: 'name', type: 'string', validators: [required()] }],
        },
      ],
    });
    try {
      const other = await layer.graphql(
        '{ authorConnection { edges { node { name } } } }'
      );
      expect(other.errors).toBeUndefined();
      expect(other.data?.authorConnection).toMatchObject({
        edges: [{ node: { name: 'Ada' } }],
      });

      const docs = await layer.graphql(
        '{ docConnection { edges { node { ... on DocArticle { title } } } } }'
      );
      expect(docs.errors).toBeUndefined();
      expect(docs.data?.docConnection).toMatchObject({
        edges: [{ node: { title: 'Alpha' } }],
      });

      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(/content\/docs\/retired\.mdx.*template "retired"/)
      );
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(/content\/docs\/missing\.mdx.*_template/)
      );
      expect(warn).not.toHaveBeenCalledWith(
        expect.stringContaining('content/docs/a.mdx')
      );

      warn.mockClear();
      await layer.rename(
        'doc',
        'content/docs/retired.mdx',
        'content/docs/retired-moved.mdx'
      );
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(
          /content\/docs\/retired-moved\.mdx.*template "retired"/
        )
      );
      const afterRename = await layer.graphql(
        '{ docConnection { edges { node { ... on DocArticle { title } } } } }'
      );
      expect(afterRename.errors).toBeUndefined();
      expect(afterRename.data?.docConnection).toMatchObject({
        edges: [{ node: { title: 'Alpha' } }],
      });
    } finally {
      warn.mockRestore();
      await layer.close();
    }
  });
});
