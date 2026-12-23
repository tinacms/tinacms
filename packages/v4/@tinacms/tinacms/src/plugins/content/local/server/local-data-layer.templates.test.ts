import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CollectionSchema,
  FieldDefinition,
} from '../../../../core/schema/types';
import { t } from '../../../fields';
import { createGraphQLPipeline } from '../graphql/graphql-pipeline';
import { createLocalDataLayer, type LocalDataLayer } from './local-data-layer';
import { tinaLocalDataLayerVitePlugin } from './local-data-layer.vite';

vi.mock('../graphql/graphql-pipeline', () => ({
  createGraphQLPipeline: vi.fn(),
}));

const AUTHOR: CollectionSchema = {
  name: 'author',
  path: 'content/authors',
  format: 'md',
  fields: [t.string({ name: 'title' })],
};

const DOC: CollectionSchema = {
  name: 'doc',
  path: 'content/docs',
  format: 'mdx',
  templates: [
    {
      name: 'article',
      fields: [
        t.string({ name: 'title' }),
        t.reference({ name: 'author', collections: ['author'] }),
        { name: 'body', type: 'rich-text', isBody: true },
      ],
    },
    {
      name: 'note',
      fields: [t.string({ name: 'title' }), t.string({ name: 'author' })],
    },
  ],
};

const PLAIN: CollectionSchema = {
  name: 'plain',
  path: 'content/plain',
  format: 'md',
  fields: [t.string({ name: 'title' })],
};

const ADA = 'content/authors/ada.md';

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
const exists = (relative: string) =>
  fs.access(path.join(rootDir, relative)).then(
    () => true,
    () => false
  );

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(tmpdir(), 'tina-templates-'));
  vi.mocked(createGraphQLPipeline).mockReset();
  await write(ADA, '---\ntitle: Ada\n---\n');
  layer = createLocalDataLayer({
    rootDir,
    collections: [DOC, AUTHOR, PLAIN],
  });
});

afterEach(() => fs.rm(rootDir, { recursive: true, force: true }));

describe('create in a collection with templates', () => {
  it('writes _template first, whatever the value holds', async () => {
    await layer.create(
      'doc',
      'content/docs/a.mdx',
      { title: 'A', _template: 'note', body: 'Hi' },
      'article'
    );
    expect(await read('content/docs/a.mdx')).toBe(
      '---\n_template: article\ntitle: A\n---\n\nHi\n'
    );
  });

  it('writes frontmatter for a template whose fields are all empty', async () => {
    await layer.create('doc', 'content/docs/b.mdx', {}, 'note');
    expect(await read('content/docs/b.mdx')).toBe(
      '---\n_template: note\n---\n\n'
    );
  });

  it.each([
    ['no template', undefined],
    ['an unknown template', 'nope'],
  ])('refuses %s and writes nothing', async (_label, template) => {
    await expect(
      layer.create('doc', 'content/docs/c.mdx', { title: 'C' }, template)
    ).rejects.toMatchObject({ code: 'invalid-template' });
    expect(await exists('content/docs/c.mdx')).toBe(false);
  });

  it('refuses a template for a fields collection', async () => {
    await expect(
      layer.create('plain', 'content/plain/p.md', { title: 'P' }, 'article')
    ).rejects.toMatchObject({ code: 'invalid-template' });
    expect(await exists('content/plain/p.md')).toBe(false);
  });
});

describe('update in a collection with templates', () => {
  const FILE = 'content/docs/a.mdx';

  beforeEach(() =>
    write(FILE, '---\n_template: article\ntitle: A\nstale: keep\n---\n\nBody\n')
  );

  it.each([
    ['a missing _template', { title: 'X' }],
    ['an unknown _template', { _template: 'nope', title: 'X' }],
  ])('refuses %s', async (_label, value) => {
    await expect(layer.update('doc', FILE, value)).rejects.toMatchObject({
      code: 'invalid-template',
    });
    expect(await read(FILE)).toContain('title: A');
  });

  it('keeps keys of another template and the key order', async () => {
    await write(
      FILE,
      '---\n_template: note\ntitle: A\nauthor: x\nsummary: from article\n---\n'
    );
    await layer.update('doc', FILE, {
      _template: 'note',
      title: 'B',
      author: 'bob',
    });
    expect(await read(FILE)).toBe(
      '---\n_template: note\ntitle: B\nauthor: bob\nsummary: from article\n---\n\n'
    );
  });

  it('reads the body of a template that has one', async () => {
    const entry = await layer.get('doc', FILE);
    expect(entry.document).toMatchObject({
      _template: 'article',
      body: 'Body\n',
    });
  });
});

describe('body-field validation when collections are supplied directly', () => {
  const body = t.richText({ name: 'body', isBody: true });
  const templated = (
    templates: NonNullable<CollectionSchema['templates']>
  ): CollectionSchema[] => [
    { name: 'doc', path: 'content/docs', format: 'mdx', templates },
  ];

  it.each([
    [
      'a non-body field with the body name',
      [
        { name: 'article', fields: [t.string({ name: 'title' }), body] },
        { name: 'note', fields: [t.string({ name: 'body' })] },
      ],
      /Template "note" of collection "doc" has a field named "body" that is not `isBody`/,
    ],
    [
      'isBody fields with different names across templates',
      [
        { name: 'article', fields: [body] },
        { name: 'note', fields: [{ ...body, name: 'prose' }] },
      ],
      /templates of collection "doc" name their `isBody` field differently/,
    ],
    [
      'two isBody fields in one template',
      [{ name: 'article', fields: [body, { ...body, name: 'prose' }] }],
      /Template "article" of collection "doc" has more than one `isBody`/,
    ],
  ])(
    'refuses %s in createLocalDataLayer and tinaLocalDataLayerVitePlugin',
    (_label, templates, message) => {
      const collections = templated(templates);
      expect(() => createLocalDataLayer({ rootDir, collections })).toThrow(
        message
      );
      expect(() =>
        tinaLocalDataLayerVitePlugin({ rootDir, collections })
      ).toThrow(message);
    }
  );
});

describe('reference scans in a collection with templates', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await write(
      'content/docs/ref.mdx',
      `---\n_template: article\ntitle: Ref\nauthor: ${ADA}\n---\n`
    );
    await write(
      'content/docs/plain-string.mdx',
      `---\n_template: note\ntitle: Note\nauthor: ${ADA}\n---\n`
    );
    await write(
      'content/docs/unknown.mdx',
      `---\n_template: gone\nauthor: ${ADA}\n---\n`
    );
    await write('content/docs/missing.mdx', `---\nauthor: ${ADA}\n---\n`);
  });

  afterEach(() => warn.mockRestore());

  it('lists only documents whose own template has the reference field and warns on uncheckable templates', async () => {
    expect(await layer.referrers('author', ADA)).toEqual([
      { collection: 'doc', path: 'content/docs/ref.mdx', title: 'Ref' },
    ]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /Cannot check "content\/docs\/unknown\.mdx" for references: template "gone"/
      )
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /Cannot check "content\/docs\/missing\.mdx" for references:.*_template/
      )
    );
    expect(warn).not.toHaveBeenCalledWith(
      expect.stringContaining('content/docs/plain-string.mdx')
    );
    expect(warn).not.toHaveBeenCalledWith(
      expect.stringContaining('content/docs/ref.mdx')
    );
  });

  it('rewrites only those documents when the target is renamed and warns on uncheckable templates', async () => {
    await layer.rename('author', ADA, 'content/authors/grace.md', {
      maySave: true,
    });
    expect(await read('content/docs/ref.mdx')).toContain(
      'author: content/authors/grace.md'
    );
    for (const untouched of ['plain-string', 'unknown', 'missing']) {
      expect(await read(`content/docs/${untouched}.mdx`)).toContain(
        `author: ${ADA}`
      );
    }
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /Cannot check "content\/docs\/unknown\.mdx" for references: template "gone"/
      )
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /Cannot check "content\/docs\/missing\.mdx" for references:.*_template/
      )
    );
    expect(warn).not.toHaveBeenCalledWith(
      expect.stringContaining('content/docs/plain-string.mdx')
    );
  });
});
