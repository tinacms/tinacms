import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadTinaLock } from '@tinacms/graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileSchema } from '../../../../codegen/compile-schema';
import { asResolvedConfig } from '../../../../config';
import { corePlugins, required, t } from '../../../../plugins/fields';
import { formatAdapterFor } from '../adapters/format-adapters';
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

  it.each([
    '{title: T, author: content/authors/ada.md, hero: {{name}}}',
    'title: T\nauthor: content/authors/ada.md\nexample: "\n<<<<<<< HEAD\n"',
  ])('rewrites the reference on a rename in %j', async (block) => {
    const holder = path.join(rootDir, 'content/posts/hello.mdx');
    await fs.writeFile(holder, `---\n${block}\n---\nRest\n`);
    await dataLayer.graphql('query { postConnection { totalCount } }');
    await dataLayer.rename(
      'author',
      'content/authors/ada.md',
      'content/authors/ada-l.md',
      { maySave: true }
    );
    expect(await fs.readFile(holder, 'utf8')).toContain(
      'author: content/authors/ada-l.md'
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

describe('a body that starts with --- through the v3 pipeline', () => {
  const HEADING = '---\n## Release notes\n---\nRest\n';
  const WHOLE = ['hr', 'h2', 'hr', 'p'];
  const QUERY =
    '{ noteConnection { edges { node { _sys { relativePath } title body } } } }';

  interface Node {
    _sys: { relativePath: string };
    title: string | null;
    body: { children: { type: string }[] } | null;
  }

  const layers: LocalDataLayer[] = [];
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await fs.mkdir(path.join(rootDir, 'content/notes'), { recursive: true });
  });

  afterEach(async () => {
    warn.mockRestore();
    await Promise.all(layers.splice(0).map((layer) => layer.close()));
  });

  const write = (name: string, raw: string) =>
    fs.writeFile(path.join(rootDir, 'content/notes', name), raw);

  const notes = (
    format: 'md' | 'mdx' | 'json',
    options: Partial<Parameters<typeof createLocalDataLayer>[0]> = {}
  ) => {
    const layer = createLocalDataLayer({
      rootDir,
      collections: [
        {
          name: 'note',
          path: 'content/notes',
          format,
          fields: [
            { name: 'title', type: 'string' },
            { name: 'body', type: 'rich-text', isBody: true },
          ],
        },
      ],
      ...options,
    });
    layers.push(layer);
    return layer;
  };

  const served = async (layer: LocalDataLayer) => {
    const result = await layer.graphql(QUERY);
    expect(result.errors).toBeUndefined();
    const { edges } = result.data?.noteConnection as {
      edges: { node: Node }[];
    };
    return Object.fromEntries(
      edges.map(({ node }) => [
        node._sys.relativePath,
        {
          title: node.title,
          body: node.body?.children.map((child) => child.type) ?? [],
        },
      ])
    );
  };

  it.each(['md', 'mdx'] as const)(
    'serves the whole %s body on the first query, leaving the files alone',
    async (format) => {
      const files = {
        heading: HEADING,
        crlf: HEADING.replace(/\n/g, '\r\n'),
        bom: `\uFEFF${HEADING}`,
        unclosed: '---\nRest\n',
        named: '---Intro\nRest\n',
        bold: '---\n**Note:** x\n---\nRest\n',
      };
      for (const [name, raw] of Object.entries(files)) {
        await write(`${name}.${format}`, raw);
      }
      const result = await served(notes(format));
      for (const name of ['heading', 'crlf', 'bom']) {
        expect(result[`${name}.${format}`].body).toEqual(WHOLE);
      }
      expect(result[`unclosed.${format}`].body).toEqual(['hr', 'p']);
      expect(result[`named.${format}`].body).toEqual(['p']);
      expect(result[`bold.${format}`].body).toEqual(['hr', 'h2', 'p']);
      for (const [name, raw] of Object.entries(files)) {
        const file = path.join(rootDir, `content/notes/${name}.${format}`);
        expect(await fs.readFile(file, 'utf8')).toBe(raw);
      }
    }
  );

  const bodies = async (layer: LocalDataLayer) => {
    const result = await layer.graphql(QUERY);
    expect(result.errors).toBeUndefined();
    const { edges } = result.data?.noteConnection as {
      edges: { node: Node }[];
    };
    return Object.fromEntries(
      edges.map(({ node }) => [
        node._sys.relativePath,
        { title: node.title, body: node.body },
      ])
    );
  };

  it.each([
    ['md', '---yaml'],
    ['md', '---yml'],
    ['mdx', '---yaml'],
    ['mdx', '---yml'],
  ] as const)(
    'keeps shorthand fields on a %s body edit with %s',
    async (format, opener) => {
      const name = `example.${format}`;
      const file = `content/notes/${name}`;
      await write(name, `${opener}\n{title, draft}\n---\nRest\n`);
      await write(`plain.${format}`, 'Rest\nEdit.\n');
      const layer = notes(format);
      const document = (await layer.get('note', file))?.document;
      const fields = { title: null, draft: null };
      expect.soft(document).toEqual({ ...fields, body: 'Rest\n' });
      expect.soft((await served(layer))[name].body).toEqual(['p']);
      await layer.update('note', file, {
        ...document,
        body: `${document?.body}Edit.\n`,
      });
      expect.soft((await layer.get('note', file))?.document).toEqual({
        ...fields,
        body: 'Rest\nEdit.\n',
      });
      const result = await bodies(layer);
      expect(result[name]).toEqual(result[`plain.${format}`]);
    }
  );

  const under = (block: string) => `---\n${block}\n---\nRest\n`;

  const expectAsMain = async (
    format: 'md' | 'mdx',
    files: Record<string, string>
  ) => {
    for (const [name, raw] of Object.entries(files)) {
      await write(`${name}.${format}`, raw);
    }
    await write(`plain.${format}`, 'Rest\n');
    await write(`good.${format}`, HEADING);
    const layer = notes(format);
    const check = async (suffix: string) => {
      const result = await bodies(layer);
      const main = result[`plain.${format}`];
      for (const name of Object.keys(files)) {
        expect(result[`${name}${suffix}.${format}`], name).toEqual(main);
      }
      expect(result[`good.${format}`].body?.children).toHaveLength(
        WHOLE.length
      );
    };
    await check('');
    for (const [name, raw] of Object.entries(files)) {
      const file = `content/notes/${name}-moved.${format}`;
      await layer.rename('note', `content/notes/${name}.${format}`, file);
      expect(await fs.readFile(path.join(rootDir, file), 'utf8')).toBe(raw);
      expect((await layer.get('note', file))?.document.body).toBe(
        raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
      );
    }
    await check('-moved');
    expect(warn).not.toHaveBeenCalledWith(
      expect.stringContaining('Reindex failed'),
      expect.anything()
    );
  };

  it.each([
    '{/* note */}',
    '{/* note */}\n## Release notes',
    '{/* TODO: tidy */}\n## Release notes',
    '{props.title}',
    '## Hi {props.title}',
    '- a {x}',
    'Intro {x} here',
    '<Foo',
    '<!-- c -->',
  ])(
    'serves the mdx page as main does when the whole body would break it: %j',
    async (block) => {
      const raw = under(block);
      await expectAsMain('mdx', {
        lf: raw,
        crlf: raw.replace(/\n/g, '\r\n'),
        bom: `\uFEFF${raw}`,
      });
    }
  );

  it.each([
    ['md', under('<img src="b.png" />')],
    ['md', under('<script>')],
    ['md', under('~~~')],
    ['mdx', under('~~~')],
    ['md', '---\n## H\n---foo\nRest\n'],
    ['mdx', '---\n## H\n---foo\nRest\n'],
  ] as const)(
    'serves the %s page as main does when the block would swallow the text: %j',
    async (format, raw) => {
      await write(`a.${format}`, raw);
      await write(
        `main.${format}`,
        raw.includes('---foo') ? '---\n---\nfoo\nRest\n' : 'Rest\n'
      );
      const result = await bodies(notes(format));
      expect(result[`a.${format}`]).toEqual(result[`main.${format}`]);
    }
  );

  it.each(['md', 'mdx'] as const)(
    'indexes a %s block with apostrophes around the closing brace',
    async (format) => {
      await write(
        `a.${format}`,
        under("{/* don't edit */} **Author's note:** hi")
      );
      expect(await served(notes(format))).toHaveProperty([`a.${format}`]);
    }
  );

  it.each(['md', 'mdx'] as const)(
    'logs no error for a %s file that it serves correctly',
    async (format) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      await write(`bold.${format}`, under('**Note:** hi'));
      await write(`named.${format}`, '---Intro\nRest\n');
      await served(notes(format));
      expect(error).not.toHaveBeenCalled();
      error.mockRestore();
    }
  );

  const dateKeys = (first: string, second: string) =>
    under(`- ${first}: a\n  ${second}: b\n    <br>`);

  it('serves a file whose date keys main cannot read', async () => {
    await write('rolled.mdx', dateKeys('2026-02-30', '2026-03-02'));
    expect(await served(notes('mdx'))).toHaveProperty(['rolled.mdx']);
  });

  it('serves what main serves for a quoted and an unquoted date', async () => {
    await write('quoted.mdx', dateKeys('2026-01-01', '"2026-01-01"'));
    await write('plain.mdx', 'Rest\n');
    const result = await served(notes('mdx'));
    expect(result['quoted.mdx']).toEqual(result['plain.mdx']);
  });

  it('serves an empty body for a file that is only a comment block', async () => {
    await write('a.mdx', '---\n{/* note */}\n---\n');
    expect((await served(notes('mdx')))['a.mdx'].body).toEqual([]);
  });

  it.each(['{/* note */}', '<!-- c -->'])(
    'serves the whole md body over %j, which keeps the text under it',
    async (block) => {
      await write('a.md', under(block));
      expect((await served(notes('md')))['a.md'].body.at(0)).toBe('hr');
    }
  );

  it('serves the whole body when main has no readable body for the file', async () => {
    await write('invalid.mdx', '---\n{/* note */}\n---\nRest {x}\n');
    await write('fails.mdx', under('**Note:** {x}'));
    await write('named.mdx', '---Intro {x}\nRest\n');
    const result = await served(notes('mdx'));
    for (const name of ['invalid', 'fails', 'named']) {
      expect(result[`${name}.mdx`].body, name).toEqual(['invalid_markdown']);
    }
  });

  const textOf = (body: unknown) => JSON.stringify(body);

  const fileOf = (name: string) =>
    fs.readFile(path.join(rootDir, 'content/notes', name), 'utf8');

  it.each([
    '{/* note */}',
    '{/* note */}\n## Release notes',
    '{/* TODO: tidy */}\n## Release notes',
    '{props.title}',
    '## Hi {props.title}',
    '- a {x}',
    'Intro {x} here',
    '<Foo',
    '<!-- c -->',
  ])('keeps the mdx page readable after API saves over %j', async (block) => {
    const raw = under(block);
    const files = {
      'lf.mdx': raw,
      'crlf.mdx': raw.replace(/\n/g, '\r\n'),
      'bom.mdx': `\uFEFF${raw}`,
    };
    for (const [name, content] of Object.entries(files)) {
      await write(name, content);
    }
    await write('plain.mdx', 'Rest\n');
    const layer = notes('mdx');
    const expectPages = async (from: LocalDataLayer, title: string | null) => {
      const { 'plain.mdx': main, ...pages } = await bodies(from);
      for (const [name, page] of Object.entries(pages)) {
        expect(page, name).toEqual({ title, body: main.body });
      }
    };
    await expectPages(layer, null);
    for (const title of ['T', 'U']) {
      for (const name of Object.keys(files)) {
        await layer.update('note', `content/notes/${name}`, { title });
        expect(await fileOf(name)).toContain(block.split('\n')[0]);
        expect(
          (await layer.get('note', `content/notes/${name}`))?.document.body
        ).toBe(raw);
      }
      await expectPages(layer, title);
    }
    await layer.rename(
      'note',
      'content/notes/lf.mdx',
      'content/notes/moved.mdx'
    );
    await expectPages(layer, 'U');
    await expectPages(notes('mdx'), 'U');

    const whole = `${raw}More\n`;
    await layer.update('note', 'content/notes/moved.mdx', { body: whole });
    await layer.update('note', 'content/notes/crlf.mdx', { body: whole });
    await layer.create('note', 'content/notes/new.mdx', {
      title: 'N',
      body: whole,
    });
    const saved = await bodies(layer);
    for (const name of ['moved.mdx', 'crlf.mdx', 'new.mdx']) {
      expect((await fileOf(name)).replace(/\r\n/g, '\n')).toContain(whole);
      expect(textOf(saved[name].body), name).toContain('More');
      expect(textOf(saved[name].body), name).not.toContain('invalid_markdown');
    }
    await layer.update('note', 'content/notes/bom.mdx', {});
    expect((await bodies(layer))['bom.mdx']).toEqual({
      title: null,
      body: saved['plain.mdx'].body,
    });
  });

  it.each([
    ['text that does not parse', '---\n{/* note */}\n---\nRest {x}\n'],
    ['no closing line', '---\n{/* note */}\nRest\n'],
    ['a block main cannot read', '---\n**Note:** {x}\n---\nRest\n'],
  ])(
    'leaves a saved mdx page invalid when no text under the block can be read, with %s',
    async (_name, raw) => {
      await write('a.mdx', raw);
      const layer = notes('mdx');
      await layer.update('note', 'content/notes/a.mdx', { title: 'T' });
      expect((await served(layer))['a.mdx'].body).toEqual(['invalid_markdown']);
    }
  );

  it.each([
    ['md', '<img src="b.png" />', 'html'],
    ['md', '~~~', 'code_block'],
    ['mdx', '~~~', 'code_block'],
  ] as const)(
    'shows the whole saved %s page where a title save changes it: %j',
    async (format, block, type) => {
      await write(`a.${format}`, under(block));
      const layer = notes(format);
      await layer.update('note', `content/notes/a.${format}`, { title: 'T' });
      const body = (await served(layer))[`a.${format}`].body;
      expect(body).toContain(type);
      expect(body).not.toContain('invalid_markdown');
      expect(await fileOf(`a.${format}`)).toContain(under(block));
    }
  );

  const templated = (format: 'md' | 'mdx') =>
    notes(format, {
      collections: [
        {
          name: 'note',
          path: 'content/notes',
          format,
          templates: [
            {
              name: 'a',
              fields: [
                { name: 'title', type: 'string' },
                { name: 'body', type: 'rich-text', isBody: true },
              ],
            },
          ],
        },
      ],
    });

  const templatedPages = async (layer: LocalDataLayer) => {
    const result = await layer.graphql(
      '{ noteConnection { edges { node { ... on NoteA { _sys { relativePath } title body } } } } }'
    );
    expect(result.errors).toBeUndefined();
    const { edges } = result.data?.noteConnection as {
      edges: { node: Node }[];
    };
    return Object.fromEntries(
      edges.map(({ node }) => [
        node._sys.relativePath,
        { title: node.title, body: textOf(node.body) },
      ])
    );
  };

  it('keeps a templated mdx page readable after a title save', async () => {
    await write(
      'a.mdx',
      `---\n_template: a\ntitle: D\n---\n${under('{/* note */}')}`
    );
    const layer = templated('mdx');
    await layer.update('note', 'content/notes/a.mdx', {
      _template: 'a',
      title: 'T',
    });
    const page = (await templatedPages(layer))['a.mdx'];
    expect(page.title).toBe('T');
    expect(page.body).toContain('Rest');
    expect(page.body).not.toContain('invalid_markdown');
  });

  it.each(['md', 'mdx'] as const)(
    'serves templated %s files as main does',
    async (format) => {
      const files = {
        comment: ['{_template: a, title: D}\n# c', 'D'],
        mapping: ['{_template: a, title: D, x: {{y}}}', 'D'],
        braces: ['{_template: a, title: D, x: "\n\n<<<<<<< HEAD\n\n"}', 'D'],
        quoted: ['_template: a\ntitle: D\nx: "\n<<<<<<< HEAD\n"', 'D'],
        key: ['{/* note */}: text\n_template: a\ntitle: Draft', 'Draft'],
        hidden: ['{/* x, _template: a, b */}', null],
      } as const;
      for (const [name, [block]] of Object.entries(files)) {
        await write(`${name}.${format}`, under(block));
      }
      await write(
        `dates.${format}`,
        under('_template: a\n2026-02-30: a\n2026-03-02: b')
      );
      await write(`cycle.${format}`, under('_template: a\nx: &a [*a]'));
      const layer = templated(format);
      const check = async (suffix: string) => {
        const pages = await templatedPages(layer);
        for (const [name, [, title]] of Object.entries(files)) {
          const page = pages[`${name}${suffix}.${format}`];
          expect(page?.title, name).toBe(title);
          expect(page.body, name).toContain('Rest');
        }
      };
      await check('');
      for (const [name, [block, title]] of Object.entries(files)) {
        const to = `content/notes/${name}-moved.${format}`;
        await layer.rename('note', `content/notes/${name}.${format}`, to);
        const { document } = (await layer.get('note', to))!;
        if (title) expect(document.title, name).toBe(title);
        else expect(document.body).toBe(under(block));
        expect(await fileOf(`${name}-moved.${format}`)).toBe(under(block));
      }
      await check('-moved');
      for (const [message] of warn.mock.calls) {
        expect(message).toMatch(/(dates|cycle)\..*does not parse/);
      }
      expect(warn).toHaveBeenCalled();
    }
  );

  it.each(['md', 'mdx'] as const)(
    'serves a %s file of disabled fields as main does, through saves',
    async (format) => {
      await write(`a.${format}`, under('# title: My post'));
      await write(`plain.${format}`, 'Rest\n');
      const layer = notes(format);
      const expectPage = async (name: string, title: string | null) => {
        const result = await bodies(layer);
        expect(result[name]).toEqual({
          title,
          body: result[`plain.${format}`].body,
        });
      };
      await expectPage(`a.${format}`, null);
      await layer.update('note', `content/notes/a.${format}`, { title: 'T' });
      await expectPage(`a.${format}`, 'T');
      await layer.rename(
        'note',
        `content/notes/a.${format}`,
        `content/notes/b.${format}`
      );
      await expectPage(`b.${format}`, 'T');
      expect(await fileOf(`b.${format}`)).not.toContain('#');
    }
  );

  it('says that a templated file with a null block has no _template', async () => {
    await write('a.md', under('~'));
    expect(await templatedPages(templated('md'))).toEqual({});
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/a\.md.*requires `_template`/)
    );
  });

  it('skips a templated file of disabled fields, which has no _template', async () => {
    await write('a.md', under('# title: My post'));
    expect(await templatedPages(templated('md'))).toEqual({});
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/a\.md.*_template/)
    );
  });

  it('serves a heading under an MDX comment, and braces over a # line', async () => {
    await write(
      'a.md',
      '---\n{/* TODO: tidy */}\n## Release notes\n---\nRest\n'
    );
    await write('b.md', '---\n{title: T}\n# c\n---\nRest\n');
    await write('c.md', 'Rest\n');
    const result = await served(notes('md'));
    expect(result['a.md'].body).toEqual(['hr', 'p', 'h2', 'hr', 'p']);
    expect(result['b.md']).toMatchObject({ title: 'T', body: ['p'] });
    expect(result['c.md'].body).toEqual(['p']);
  });

  it.each(['md', 'mdx'] as const)(
    'serves a %s heading behind a no-break space',
    async (format) => {
      await write(`a.${format}`, under('\u00a0## Note: x'));
      const result = await served(notes(format));
      expect(result[`a.${format}`].body).toContain('h2');
    }
  );

  const KEYED = [
    '{? "label}" : null}',
    '{? "label}" : }',
    "{? 'a}' : ~}",
    '{? "a}"\n: null}',
    '{&x "a}": null}',
    '{!!str "a}": null}',
    '{? "a}" : !!null null}',
    '{a, ? "b}" : }',
    '{? [a, "}"] : null}',
    '{ # }\ntitle: null}',
  ];

  it.each(['md', 'mdx'] as const)(
    'serves %s brace keys as main does, through a title save and a rename',
    async (format) => {
      for (const [index, block] of KEYED.entries()) {
        await write(`k${index}.${format}`, under(block));
      }
      await write(`plain.${format}`, 'Rest\n');
      const layer = notes(format);
      const check = async (prefix: string, title: string | null) => {
        const result = await bodies(layer);
        for (const [index, block] of KEYED.entries()) {
          expect(result[`${prefix}${index}.${format}`], block).toEqual({
            title,
            body: result[`plain.${format}`].body,
          });
        }
      };
      await check('k', null);
      for (const index of KEYED.keys()) {
        const file = `content/notes/k${index}.${format}`;
        await layer.update('note', file, { title: 'T' });
      }
      await check('k', 'T');
      for (const index of KEYED.keys()) {
        await layer.rename(
          'note',
          `content/notes/k${index}.${format}`,
          `content/notes/moved${index}.${format}`
        );
      }
      await check('moved', 'T');
      expect(warn).not.toHaveBeenCalled();
    }
  );

  it('skips a templated file of brace keys, which has no _template', async () => {
    await write('a.md', under('{? "label}" : null}'));
    expect(await templatedPages(templated('md'))).toEqual({});
    expect(warn.mock.calls).toEqual([
      [expect.stringMatching(/a\.md.*requires `_template`/)],
    ]);
  });

  const leftOut = (name: string) => [
    `Serving "content/notes/${name}" from GraphQL index without the leading "---" text of its body: with that text, the body does not parse correctly.`,
  ];

  it.each(['plain', 'templated'] as const)(
    'warns once per index for a page served without its leading block, %s',
    async (kind) => {
      const fields =
        kind === 'templated' ? '_template: a\ntitle: D' : 'title: D';
      await write('a.mdx', `---\n${fields}\n---\n${under('Intro {x} here')}`);
      const layer = kind === 'templated' ? templated('mdx') : notes('mdx');
      const index = async () => {
        await layer.graphql('{ noteConnection { totalCount } }');
      };
      const expectOneWarning = async (name: string) => {
        await index();
        await index();
        expect(warn.mock.calls).toEqual([leftOut(name)]);
        warn.mockClear();
      };
      await expectOneWarning('a.mdx');
      const data = kind === 'templated' ? { _template: 'a' } : {};
      await layer.update('note', 'content/notes/a.mdx', {
        ...data,
        title: 'T',
      });
      await expectOneWarning('a.mdx');
      await layer.update('note', 'content/notes/a.mdx', {
        ...data,
        title: 'T',
        body: `${under('Intro {x} here')}\nMore\n`,
      });
      await expectOneWarning('a.mdx');
      await layer.rename('note', 'content/notes/a.mdx', 'content/notes/b.mdx');
      await expectOneWarning('b.mdx');
    }
  );

  it.each([
    ['mdx', under('{/* note */}')],
    ['md', under('~~~')],
    ['mdx', under('~~~')],
    ['md', under('<img src="b.png" />')],
    ['mdx', '---\n\nIntro <Foo> text\nRest\n'],
  ] as const)(
    'warns once for a %s file with no fields holding %j',
    async (format, raw) => {
      await write(`a.${format}`, raw);
      await served(notes(format));
      expect(warn.mock.calls).toEqual([leftOut(`a.${format}`)]);
    }
  );

  it('warns once for a rename of a page that refers to itself', async () => {
    await write(
      'a.mdx',
      `---\nself: content/notes/a.mdx\n---\n${under('Intro {x} here')}`
    );
    const layer = notes('mdx', {
      collections: [
        {
          name: 'note',
          path: 'content/notes',
          format: 'mdx',
          fields: [
            { name: 'self', type: 'reference', collections: ['note'] },
            { name: 'body', type: 'rich-text', isBody: true },
          ],
        },
      ],
    });
    await layer.graphql('{ noteConnection { totalCount } }');
    warn.mockClear();
    await layer.rename('note', 'content/notes/a.mdx', 'content/notes/b.mdx', {
      maySave: true,
    });
    await layer.graphql('{ noteConnection { totalCount } }');
    expect(
      await fs.readFile(path.join(rootDir, 'content/notes/b.mdx'), 'utf8')
    ).toContain('self: content/notes/b.mdx');
    expect(warn.mock.calls).toEqual([leftOut('b.mdx')]);
  });

  it.each(['md', 'mdx'] as const)(
    'logs no warning for a %s page served whole or with fields',
    async (format) => {
      await write(`heading.${format}`, under('## H'));
      await write(`invalid.${format}`, '---\nIntro {x}\n---\nRest {x}\n');
      await write(`disabled.${format}`, under('# title: x'));
      await write(`fields.${format}`, under('title: x'));
      await served(notes(format));
      expect(warn).not.toHaveBeenCalled();
    }
  );

  it('logs no warning with a custom adapter', async () => {
    await write('a.mdx', under('{/* note */}'));
    await served(
      notes('mdx', { formatAdapters: { mdx: formatAdapterFor('mdx') } })
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('serves the whole body after a rename and after a save', async () => {
    await write('a.md', HEADING);
    const layer = notes('md');
    await served(layer);
    await layer.rename('note', 'content/notes/a.md', 'content/notes/b.md');
    expect((await served(layer))['b.md'].body).toEqual(WHOLE);
    await layer.update('note', 'content/notes/b.md', {
      body: `${HEADING}\nMore\n`,
    });
    expect((await served(layer))['b.md'].body).toEqual([...WHOLE, 'p']);
    expect(warn).not.toHaveBeenCalledWith(
      expect.stringContaining('Reindex failed'),
      expect.anything()
    );
  });

  it('gives a custom md adapter, and its index, the file as it is', async () => {
    await write('a.md', HEADING);
    const custom = formatAdapterFor('md');
    const parse = vi.fn(custom.parse);
    const overrides = { md: { ...custom, parse } };
    expect(
      (await served(notes('md', { formatAdapters: overrides })))['a.md'].body
    ).toEqual(['p']);

    const templated = notes('md', {
      formatAdapters: overrides,
      collections: [
        {
          name: 'note',
          path: 'content/notes',
          format: 'md',
          templates: [{ name: 'a', fields: [{ name: 'x', type: 'string' }] }],
        },
      ],
    });
    await templated.graphql('{ noteConnection { totalCount } }');
    expect(parse).toHaveBeenCalledWith(HEADING);

    // Only the adapter decides, also for data that JSON cannot hold.
    await fs.rm(path.join(rootDir, 'content/notes/a.md'));
    await write('b.md', '---\n_template: a\nx: ok\n---\n');
    parse.mockReturnValue({ _template: 'a', big: 1n });
    const listed = await notes('md', {
      formatAdapters: overrides,
      collections: [
        {
          name: 'note',
          path: 'content/notes',
          format: 'md',
          templates: [{ name: 'a', fields: [{ name: 'x', type: 'string' }] }],
        },
      ],
    }).graphql('{ noteConnection { totalCount } }');
    expect(listed.data?.noteConnection).toEqual({ totalCount: 1 });
  });

  const COMMENTED = [
    '{$schema: x, title: T, draft: true}',
    '{ # meta\n  $schema: x, title: T, draft: true}',
    '{title: T}\n# c',
    '{title: T,\n # Optional\n draft: false}',
    '# c\n{title: T}',
    'title: T\n# c\ndraft: false',
  ];

  it.each(['md', 'mdx'] as const)(
    'serves %s mappings with comments as main does, through saves',
    async (format) => {
      for (const [index, block] of COMMENTED.entries()) {
        await write(`c${index}.${format}`, under(block));
      }
      await write(`plain.${format}`, 'Rest\n');
      const layer = notes(format);
      const check = async (prefix: string, title: string) => {
        const result = await bodies(layer);
        for (const [index, block] of COMMENTED.entries()) {
          expect(result[`${prefix}${index}.${format}`], block).toEqual({
            title,
            body: result[`plain.${format}`].body,
          });
        }
      };
      await check('c', 'T');
      for (const index of COMMENTED.keys()) {
        const file = `content/notes/c${index}.${format}`;
        await layer.update('note', file, { title: 'U' });
        await layer.update('note', file, { title: 'V' });
      }
      await check('c', 'V');
      for (const index of COMMENTED.keys()) {
        await layer.rename(
          'note',
          `content/notes/c${index}.${format}`,
          `content/notes/moved${index}.${format}`
        );
      }
      await check('moved', 'V');
      expect(warn).not.toHaveBeenCalled();
    }
  );

  const PROSE = [
    ...[
      'Meet at 10:30.',
      'Mix 3:1.',
      '3:1 odds',
      'C:\\Users\\bob',
      'See https://x.y for more.',
      '"Time: flies," he said.',
    ].map((line) => `${line}\n\n## Next\n\nMore.`),
    'Meet at 10:30.\nNote: x',
    '9:30 Registration\n10:00 Keynote: The future',
    'title:Hello\nauthor: Bob',
  ];

  it.each(['md', 'mdx'] as const)(
    'serves the whole %s body for prose with a colon',
    async (format) => {
      for (const [index, block] of PROSE.entries()) {
        await write(`p${index}.${format}`, under(block));
      }
      await write(`plain.${format}`, 'Rest\n');
      const layer = notes(format);
      const check = async (prefix: string) => {
        const result = await bodies(layer);
        for (const [index, block] of PROSE.entries()) {
          const body = JSON.stringify(result[`${prefix}${index}.${format}`]);
          expect(body, block).toContain('"hr"');
          expect(body, block).toContain('Rest');
        }
      };
      await check('p');
      for (const index of PROSE.keys()) {
        await layer.rename(
          'note',
          `content/notes/p${index}.${format}`,
          `content/notes/moved${index}.${format}`
        );
      }
      await check('moved');
    }
  );

  it.each([
    'Re: your mail\n\nMore.',
    'Warning: read this.\n\nMore.',
    'Meet at 10:30: bring food\n\nMore.',
  ])('fails the index on %j, as main does', async (block) => {
    await write('bad.md', under(block));
    await expect(notes('md').graphql(QUERY)).rejects.toThrow(
      /Unable to seed content\/notes\/bad\.md/
    );
  });

  it('names the missing _template for text that only ends like a code opener', async () => {
    await write('a.md', '## JavaScript\n');
    expect(await templatedPages(templated('md'))).toEqual({});
    expect(warn.mock.calls).toEqual([
      [expect.stringMatching(/a\.md.*requires `_template`/)],
    ]);
  });

  it('serves field, empty-block, plain and json files as before', async () => {
    await write('fields.md', '---\ntitle: T\n---\n\nRest\n');
    await write('empty.md', '---\n---\n## H\n');
    await write('plain.md', 'Rest\n');
    await write(
      'boms.md',
      '\uFEFF\uFEFF---\n2026-01-01: a\n2026-01-01T00:00:00Z: b\n---\nRest\n'
    );
    expect(await served(notes('md'))).toEqual({
      'boms.md': { title: null, body: ['hr', 'h2', 'p'] },
      'empty.md': { title: null, body: ['h2'] },
      'fields.md': { title: 'T', body: ['p'] },
      'plain.md': { title: null, body: ['p'] },
    });
    await write('data.json', '{ "title": "J" }\n');
    expect((await served(notes('json')))['data.json'].title).toBe('J');
  });

  it.each([
    ['---js\n{}\n---\nRest\n'],
    ['---\ntitle: "x\n---\nRest\n'],
    ['---\n{title: Draft\n---\nRest\n'],
    ['---\ntitle: "x\n>>>>>>> y\n---\nRest\n'],
  ])('fails the index on the refused file %j, naming it', async (raw) => {
    await write('bad.md', raw);
    await expect(notes('md').graphql(QUERY)).rejects.toThrow(
      /Unable to seed content\/notes\/bad\.md/
    );
  });

  it('keeps serving the others when a renamed file is refused', async () => {
    await write('good.md', HEADING);
    const layer = notes('md');
    await served(layer);
    await write('bad.md', '---\n{title: Draft\n---\nRest\n');
    await layer.rename(
      'note',
      'content/notes/bad.md',
      'content/notes/worse.md'
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Reindex failed'),
      expect.anything()
    );
    expect((await served(layer))['good.md'].body).toEqual(WHOLE);
  });

  it('indexes a parsable conflict block and a toml block as before', async () => {
    await write(
      'conflict.md',
      '---\n<<<<<<< HEAD\nfoo\n>>>>>>> x\n---\nRest\n'
    );
    await write('toml.md', '---toml\ntitle = "T"\n---\nRest\n');
    expect(await served(notes('md'))).toEqual({
      'conflict.md': { title: null, body: ['p'] },
      'toml.md': { title: 'T', body: ['p'] },
    });
  });

  it('skips refused and untemplated files in a templated collection', async () => {
    await write('good.md', '---\n_template: a\nx: ok\n---\n');
    await write('bad.md', '---\n{title: Draft\n---\n');
    await write('body.md', HEADING);
    const layer = notes('md', {
      collections: [
        {
          name: 'note',
          path: 'content/notes',
          format: 'md',
          templates: [{ name: 'a', fields: [{ name: 'x', type: 'string' }] }],
        },
      ],
    });
    const result = await layer.graphql(
      '{ noteConnection { edges { node { ... on NoteA { x } } } } }'
    );
    expect(result.data?.noteConnection).toMatchObject({
      edges: [{ node: { x: 'ok' } }],
    });
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/bad\.md.*does not parse/),
      expect.anything()
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/body\.md.*_template/)
    );
  });

  it.each([
    '{$schema: x, title: T, draft: true}',
    '{ # meta\n  title: T, draft: true }',
  ])('serves the fields of the brace block %j', async (block) => {
    await write('a.md', `---\n${block}\n---\nRest\n`);
    const layer = notes('md', {
      collections: [
        {
          name: 'note',
          path: 'content/notes',
          format: 'md',
          fields: [
            { name: 'title', type: 'string' },
            { name: 'draft', type: 'boolean' },
            { name: 'body', type: 'rich-text', isBody: true },
          ],
        },
      ],
    });
    const result = await layer.graphql(
      '{ noteConnection { edges { node { title draft body } } } }'
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.noteConnection).toMatchObject({
      edges: [
        {
          node: {
            title: 'T',
            draft: true,
            body: {
              children: [
                { type: 'p', children: [{ type: 'text', text: 'Rest' }] },
              ],
            },
          },
        },
      ],
    });
  });
});
