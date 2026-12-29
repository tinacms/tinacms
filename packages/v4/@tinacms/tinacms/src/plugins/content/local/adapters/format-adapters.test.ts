import matter from 'gray-matter';
import { describe, expect, it } from 'vitest';
import {
  adapterForPath,
  collectionFormats,
  formatAdapterFor,
  formatAdaptersFor,
} from './format-adapters';

const MDX_RAW = `---
title: Hello World
date: 2024-01-01
featured: false
category: not-in-schema
---

Body prose the schema does not know about.
`;

const overTheWire = (document: object) => JSON.parse(JSON.stringify(document));

describe('markdown adapter', () => {
  const adapter = formatAdapterFor('mdx');

  it('parses frontmatter as the document', () => {
    expect(adapter.parse(MDX_RAW)).toEqual({
      title: 'Hello World',
      date: '2024-01-01',
      featured: false,
      category: 'not-in-schema',
    });
  });

  it('preserves unknown frontmatter keys and the body across a save', () => {
    const saved = adapter.serialize(
      { title: 'Renamed', featured: true },
      MDX_RAW
    );
    expect(adapter.parse(saved)).toEqual({
      title: 'Renamed',
      date: '2024-01-01',
      featured: true,
      category: 'not-in-schema',
    });
    expect(saved).toContain('Body prose the schema does not know about.');
  });

  it('removes a schema field the save leaves out, and keeps unknown keys', () => {
    const saved = adapter.serialize({ title: 'Renamed' }, MDX_RAW, undefined, [
      'title',
      'featured',
    ]);
    expect(adapter.parse(saved)).toEqual({
      title: 'Renamed',
      date: '2024-01-01',
      category: 'not-in-schema',
    });
  });

  it('serializes a fresh document without a previous file', () => {
    const saved = adapter.serialize({ title: 'New' });
    expect(adapter.parse(saved)).toEqual({ title: 'New' });
  });

  it('parses the body under the collection body field', () => {
    expect(adapter.parse(MDX_RAW, 'body')).toEqual({
      title: 'Hello World',
      date: '2024-01-01',
      featured: false,
      category: 'not-in-schema',
      body: 'Body prose the schema does not know about.\n',
    });
  });

  it('writes an edited body back as markdown, not frontmatter', () => {
    const saved = adapter.serialize(
      { title: 'Hello World', body: 'Rewritten prose.\n' },
      MDX_RAW,
      'body'
    );
    expect(saved).not.toContain('body:');
    expect(adapter.parse(saved, 'body')).toMatchObject({
      title: 'Hello World',
      body: 'Rewritten prose.\n',
    });
  });

  it('rewrites the file byte-identically when nothing changed', () => {
    const document = adapter.parse(MDX_RAW, 'body');
    expect(adapter.serialize(document, MDX_RAW, 'body')).toBe(MDX_RAW);
  });

  it('rewrites the file byte-identically when the client echoes the document back over the wire', () => {
    const document = overTheWire(adapter.parse(MDX_RAW, 'body'));
    expect(adapter.serialize(document, MDX_RAW, 'body')).toBe(MDX_RAW);
  });

  it('keeps an untouched unquoted date line as it was when another field changes', () => {
    const document = overTheWire(adapter.parse(MDX_RAW, 'body'));
    const saved = adapter.serialize(
      { ...document, title: 'Renamed' },
      MDX_RAW,
      'body'
    );
    expect(saved).toContain('\ndate: 2024-01-01\n');
    expect(adapter.parse(saved).date).toBe('2024-01-01');
  });

  describe('a YAML date', () => {
    const DATES_RAW = `---
title: Dates
date: 2024-01-15
quoted: "2024-01-15"
timed: 2024-01-15T10:30:00.000Z
midnight: 2024-01-15T00:00:00Z
event:
  starts: 2024-02-01
  name: Launch
history:
  - at: 2024-03-01
    note: First
---

Body.
`;

    it('reads an unquoted date as the date only at every depth, and leaves quoted values and timestamps alone, midnight UTC included', () => {
      expect(adapter.parse(DATES_RAW)).toEqual({
        title: 'Dates',
        date: '2024-01-15',
        quoted: '2024-01-15',
        timed: new Date('2024-01-15T10:30:00.000Z'),
        midnight: new Date('2024-01-15T00:00:00.000Z'),
        event: { starts: '2024-02-01', name: 'Launch' },
        history: [{ at: '2024-03-01', note: 'First' }],
      });
    });

    it('reads dates used as map keys as their text', () => {
      const raw =
        '---\nreleases:\n  2024-01-01: First\n  2024-02-01: Second\n---\n';
      expect(adapter.parse(raw).releases).toEqual({
        '2024-01-01': 'First',
        '2024-02-01': 'Second',
      });
      expect(adapter.serialize(overTheWire(adapter.parse(raw)), raw)).toBe(raw);
    });

    it('reads frontmatter that is only a date as no fields', () => {
      expect(adapter.parse('---\n2024-01-15\n---\nBody.\n')).toEqual({});
    });

    it('saves an untouched document byte-identically', () => {
      const document = overTheWire(adapter.parse(DATES_RAW, 'body'));
      expect(adapter.serialize(document, DATES_RAW, 'body')).toBe(DATES_RAW);
    });

    it('keeps unquoted dates unquoted at every depth when a sibling changes', () => {
      const document = overTheWire(adapter.parse(DATES_RAW, 'body'));
      const saved = adapter.serialize(
        {
          ...document,
          title: 'Renamed',
          event: { ...document.event, name: 'Relaunch' },
          history: [{ ...document.history[0], note: 'Second' }],
        },
        DATES_RAW,
        'body'
      );
      expect(saved).toContain('\ndate: 2024-01-15\n');
      expect(saved).toContain('\n  starts: 2024-02-01\n');
      expect(saved).toContain('\n  - at: 2024-03-01\n');
      expect(saved).toContain('\ntimed: 2024-01-15T10:30:00.000Z\n');
      expect(adapter.parse(saved, 'body')).toEqual({
        ...document,
        title: 'Renamed',
        event: { starts: '2024-02-01', name: 'Relaunch' },
        history: [{ at: '2024-03-01', note: 'Second' }],
        timed: new Date('2024-01-15T10:30:00.000Z'),
        midnight: new Date('2024-01-15T00:00:00.000Z'),
      });
    });
  });

  it('writes an edited date as the save sends it', () => {
    const saved = adapter.serialize(
      { title: 'Hello World', date: '2025-06-15' },
      MDX_RAW
    );
    expect(adapter.parse(saved).date).toBe('2025-06-15');
  });

  it('leaves the body alone when the save omits the body field', () => {
    const saved = adapter.serialize({ title: 'Renamed' }, MDX_RAW, 'body');
    expect(saved).toContain('Body prose the schema does not know about.');
  });

  it('ignores a stale frontmatter key sharing the body field name', () => {
    const withStaleKey = `---\ntitle: Hello\nbody: stale frontmatter value\n---\n\nThe real body.\n`;
    const saved = adapter.serialize({ title: 'Renamed' }, withStaleKey, 'body');
    expect(adapter.parse(saved, 'body').body).toBe('The real body.\n');
  });

  it('drops a stale body key even when the save never mentions the body', () => {
    const withStaleKey = `---\ntitle: Hello\nbody: stale frontmatter value\n---\n\nThe real body.\n`;
    const saved = adapter.serialize({ title: 'Renamed' }, withStaleKey, 'body');
    expect(saved).not.toContain('stale frontmatter value');
    expect(saved).toBe('---\ntitle: Renamed\n---\n\nThe real body.\n');
  });

  it('rejects a non-string body rather than coercing it', () => {
    for (const body of [{ type: 'root', children: [] }, 42, null]) {
      expect(() =>
        adapter.serialize({ title: 'Renamed', body }, MDX_RAW, 'body')
      ).toThrow(/Expected a string for body field/);
    }
  });

  it('refuses to run code in frontmatter', () => {
    const globals = globalThis as Record<string, unknown>;
    for (const language of ['js', 'javascript', 'coffee', 'coffeescript']) {
      const raw = `---${language}\n{ pwned: (globalThis.PWNED = true) }\n---\n`;
      expect(() => adapter.parse(raw)).toThrow(/not allowed for security/);
      expect(() => adapter.serialize({ body: 'x\n' }, raw, 'body')).toThrow(
        /not allowed for security/
      );
      const saved = adapter.serialize({ body: raw }, undefined, 'body');
      expect(adapter.parse(saved, 'body').body).toBe(raw);
      expect(matter(saved, {}).content).toBe(raw);
      expect(globals.PWNED).toBeUndefined();
    }
  });
});

describe('markdown adapter — documents with and without frontmatter', () => {
  const adapter = formatAdapterFor('md');

  const NO_FRONTMATTER_RAW = 'Body prose with no frontmatter block.\n';
  const FRONTMATTER_RAW =
    '---\ntitle: Hello\n---\n\nBody prose with frontmatter.\n';

  it('rewrites a frontmatter-less document byte-identically when nothing changed', () => {
    const document = adapter.parse(NO_FRONTMATTER_RAW, 'body');
    expect(adapter.serialize(document, NO_FRONTMATTER_RAW, 'body')).toBe(
      NO_FRONTMATTER_RAW
    );
  });

  it('rewrites a document with frontmatter byte-identically when nothing changed', () => {
    const document = adapter.parse(FRONTMATTER_RAW, 'body');
    expect(adapter.serialize(document, FRONTMATTER_RAW, 'body')).toBe(
      FRONTMATTER_RAW
    );
  });

  it('writes an edited body in a frontmatter-less document with no leading blank line', () => {
    const document = adapter.parse(NO_FRONTMATTER_RAW, 'body');
    const saved = adapter.serialize(
      { ...document, body: 'Rewritten prose.\n' },
      NO_FRONTMATTER_RAW,
      'body'
    );
    expect(saved).toBe('Rewritten prose.\n');
  });

  it('writes an edited body in a document with frontmatter, keeping the blank line', () => {
    const document = adapter.parse(FRONTMATTER_RAW, 'body');
    const saved = adapter.serialize(
      { ...document, body: 'Rewritten prose.\n' },
      FRONTMATTER_RAW,
      'body'
    );
    expect(saved).toBe('---\ntitle: Hello\n---\n\nRewritten prose.\n');
  });
});

describe.each(['md', 'mdx'] as const)(
  'markdown adapter — a %s body that starts with ---',
  (format) => {
    const adapter = formatAdapterFor(format);
    const read = (raw: string) => adapter.parse(raw, 'body');
    const write = (document: Record<string, unknown>, previous?: string) =>
      adapter.serialize(document, previous, 'body');

    it.each([
      '---\nRest\n',
      '---\nIntro\n---\nRest\n',
      '---\ntitle: x\n---\nRest\n',
      '---\n',
      '---\n---\nRest\n',
      '---\n## Heading\n---\nRest\n',
      '---\n- a\n---\nRest\n',
      '---   \nRest\n',
      '---Intro\n',
      '---toml\nRest\n',
      '---json\nRest\n',
      '\uFEFF---\nRest\n',
    ])('reads %j back identical, new file or existing', (body) => {
      for (const previous of [undefined, 'Old prose.\n']) {
        const saved = write({ body }, previous);
        expect(read(saved)).toEqual({ body });
        expect(matter(saved, {}).content).toBe(body);
      }
    });

    it.each([
      '---\nIntro\n---\nRest\n',
      '---\n- a\n---\nRest\n',
      '---\n12\n---\nRest\n',
      '---\n2024-01-15\n---\nRest\n',
      '---\nnull\n---\nRest\n',
      '---\n# Heading\n---\nRest\n',
      '---\n## Heading\n\n---\nRest\n',
      '---\nRest\n',
      '---\n\n---foo\nRest\n',
      '---\n**Note:** read this\n---\nRest\n',
      '---\n*Updated today*\n---\nRest\n',
      '---Intro\n---\nRest\n',
    ])('reads the hand-written %j as body and keeps it all', (raw) => {
      expect(read(raw)).toEqual({ body: raw });
      expect(write({ body: raw }, raw)).toBe(raw);
      const body = `${raw}Edited.\n`;
      expect(read(write({ body }, raw))).toEqual({ body });
    });

    it('returns the file as it was for an undefined field and no change', () => {
      const raw = '---\ncount: 1\n---\n\nRest\n';
      expect(write({ ...read(raw), title: undefined }, raw)).toBe(raw);
    });

    it('keeps an existing empty block around a --- body', () => {
      const raw = '---\n---\n---\nRest\n';
      expect(read(raw)).toEqual({ body: '---\nRest\n' });
      expect(write(read(raw), raw)).toBe(raw);
      expect(write({ body: '---\nEdited\n' }, raw)).toBe(
        '---\n---\n---\nEdited\n'
      );
    });

    it('adds and clears a field without touching a --- body', () => {
      const body = '---\nIntro\n---\nRest\n';
      const bare = write({ body });
      const titled = write({ title: 'T', body }, bare);
      expect(read(titled)).toEqual({ title: 'T', body });
      const cleared = adapter.serialize({ body }, titled, 'body', ['title']);
      expect(read(cleared)).toEqual({ body });
    });

    it.each([
      ['---\n## H\n---\nRest\n', '---\n## H\n---\nRest\n'],
      ['---\ntitle: Old\n---\n---\nRest\n', '---\nRest\n'],
    ])('keeps the content of %j when only a field is saved', (raw, body) => {
      expect(read(adapter.serialize({ title: 'T' }, raw, 'body'))).toEqual({
        title: 'T',
        body,
      });
      expect(read(adapter.serialize({ title: 'T' }, raw))).toEqual({
        title: 'T',
        body,
      });
      expect(
        adapter.parse(adapter.serialize({ title: 'T' }, raw), 'body').body
      ).toBe(body);
    });

    it('keeps --- content after the last field is cleared with no body sent', () => {
      const raw = '---\ntitle: Old\n---\n---\nRest\n';
      const saved = adapter.serialize({}, raw, 'body', ['title']);
      expect(read(saved)).toEqual({ body: '---\nRest\n' });
    });

    it('keeps CRLF, and ignores a BOM before the block', () => {
      const body = '---\nRest\n';
      const saved = write({ body }, 'Old.\r\n');
      expect(saved).toBe('---\r\n---\r\n---\r\nRest\r\n');
      expect(read(saved)).toEqual({ body });
      for (const raw of ['---\ntitle: x\n---\nRest\n', '---\nRest\n']) {
        expect(read(`\uFEFF${raw}`)).toEqual(read(raw));
      }
    });

    it('adds no empty block before ----', () => {
      expect(write({ body: '----\nRest\n' })).toBe('----\nRest\n');
      expect(read('----\nRest\n')).toEqual({ body: '----\nRest\n' });
    });

    it('drops a BOM at the start of a body without ---', () => {
      expect(write({ body: '\uFEFFRest\n' })).toBe('Rest\n');
    });

    it('reads a block behind two BOMs as body, and keeps its text', () => {
      const text = '---\ntitle: x\n---\nRest\n';
      const raw = `\uFEFF\uFEFF${text}`;
      const { body, ...fields } = read(raw);
      expect(fields).toEqual({});
      expect(body).toContain(text);
      expect(read(write({ title: 'T' }, raw))).toMatchObject({ title: 'T' });
      expect(read(write({ title: 'T' }, raw)).body).toContain(text);
      const edited = `${body}More\n`;
      expect(read(write({ body: edited }, raw)).body).toContain(
        `${text}More\n`
      );
    });

    it.each(['\uFEFF', '\uFEFF\uFEFF'])(
      'keeps a --- body behind the BOMs %j, with no fields',
      (boms) => {
        const body = `${boms}---\nRest`;
        expect(read(write({ body }))).toEqual({ body });
      }
    );

    it.each(['js', ' JavaScript', 'coffee', 'coffeescript'])(
      'refuses a ---%s block with text only, and saves such a body',
      (language) => {
        for (const block of ['', '# c\n']) {
          const raw = `---${language}\n${block}---\nRest\n`;
          expect(read(raw)).toEqual({ body: 'Rest\n' });
        }
        const raw = `---${language}\na = 1\n---\nRest\n`;
        expect(() => read(raw)).toThrow(/not allowed for security/);
        expect(() => write({ body: 'x\n' }, raw)).toThrow(
          /not allowed for security/
        );
        for (const previous of [undefined, 'Old.\n']) {
          const saved = write({ body: raw }, previous);
          expect(read(saved)).toEqual({ body: raw });
          expect(matter(saved, {}).content).toBe(raw);
        }
        expect(read(write({ title: 'T', body: raw }))).toEqual({
          title: 'T',
          body: raw,
        });
      }
    );

    const conflicts = {
      'fields, first line':
        '<<<<<<< HEAD\ntitle: a\n=======\ntitle: b\n>>>>>>> x',
      headings: '<<<<<<< HEAD\n## A\n=======\n## B\n>>>>>>> x',
      'comments that look like fields':
        '<<<<<<< HEAD\n# title: a\n=======\n# title: b\n>>>>>>> x',
      'an MDX comment': '{/* a */}\n<<<<<<< HEAD',
      'braces with no value': '{a,\n<<<<<<< HEAD\nb}',
      'prose, later line': 'Intro\n<<<<<<< HEAD',
      'a list, closing marker alone': '- a\n>>>>>>> x',
      'a bare marker': '<<<<<<<\nfoo',
    };

    it.each(Object.entries(conflicts))(
      'refuses merge conflict markers in the leading block: %s',
      (_name, block) => {
        for (const opener of ['---', '---yaml', '--- yml']) {
          for (const close of ['\n---\nRest\n', '\n']) {
            const unix = `${opener}\n${block}${close}`;
            for (const raw of [unix, unix.replace(/\n/g, '\r\n')]) {
              expect(() => read(raw)).toThrow(/merge conflict markers/);
              expect(() => write({ body: 'New.\n' }, raw)).toThrow(
                /merge conflict markers/
              );
              expect(() => write({ title: 'New' }, raw)).toThrow(
                /merge conflict markers/
              );
            }
          }
        }
      }
    );

    it.each([
      'author: Bob\n<<<<<<< HEAD\ntitle: a\n>>>>>>> x',
      'title: "x\n>>>>>>>',
    ])('throws the YAML error for the broken fields %j', (block) => {
      const raw = `---\n${block}\n---\nRest\n`;
      for (const act of [
        () => read(raw),
        () => write({ body: 'New.\n' }, raw),
        () => write({ title: 'New' }, raw),
      ]) {
        expect(act).toThrow(expect.objectContaining({ name: 'YAMLException' }));
      }
    });

    it.each([
      'author: Bob\nexample: "\n<<<<<<< HEAD\n"',
      '{author: Bob, example: "\n\n<<<<<<< HEAD\n\n"}',
    ])('opens and saves %j, with a marker line in a value', (block) => {
      const raw = `---\n${block}\n---\nRest\n`;
      const fields = read(raw);
      expect(fields).toMatchObject({ author: 'Bob', body: 'Rest\n' });
      const document = { ...fields, title: 'New' };
      expect(read(write(document, raw))).toEqual(document);
    });

    it.each([
      '---\nTitle\n=======\nText\n',
      '---\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n',
    ])('saves the body %j with marker lines and reads it back', (body) => {
      const saved = write({ body });
      expect(read(saved)).toEqual({ body });
      expect(read(write({ body }, saved))).toEqual({ body });
    });

    it('reads a lone ======= line in a hand-written block', () => {
      const raw = '---\nTitle\n=======\nText\n';
      expect(read(raw)).toEqual({ body: raw });
    });

    it('reads marker lines after a closed field block as body', () => {
      const body = '<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n';
      expect(read(`---\ntitle: x\n---\n${body}`)).toEqual({ title: 'x', body });
    });

    it('refuses an existing ---toml file, and saves a ---toml body', () => {
      const raw = '---toml\nRest\n';
      expect(() => read(raw)).toThrow(/toml/);
      expect(() => write({ body: 'New.\n' }, raw)).toThrow(/toml/);
      expect(() => write({ title: 'New' }, raw)).toThrow(/toml/);
      expect(read(write({ body: raw }))).toEqual({ body: raw });
    });

    it.each(['---\ntitle: x\n', '---\ntitle: x\n---foo\nRest\n'])(
      'still reads the field in %j',
      (raw) => {
        expect(adapter.parse(raw).title).toBe('x');
      }
    );

    it.each([
      '---\ntitle: "unclosed\n---\nRest\n',
      '---\nPublish Date: "x\n---\nRest\n',
      '---\n title: Hello\nauthor: Bob\n---\nRest\n',
    ])('still throws on the broken block %j', (raw) => {
      expect(() => read(raw)).toThrow();
      expect(() => write({ body: 'New.\n' }, raw)).toThrow();
    });

    it.each([
      '{title: Draft',
      '{title: Draft,',
      '{title: Draft\nauthor: Bob',
      '{\n  title: Draft',
      '{"title": "x"',
      '{"title" : "x"',
      '{title:Draft',
      '{title: "Draft}',
      '{title: Draft, tags: [a, b}',
      '{a: {b: 1}, c: 2',
      '{title: Draft}\nauthor: Bob',
      '# a comment\n{title: Draft',
      '{ # meta\n  title: Draft',
      '{$schema: x',
      '{title: Draft}, author: Bob',
      '{x: {y: 1}} text',
    ])('refuses the broken flow mapping %j', (block) => {
      for (const close of ['\n---\nRest\n', '\nRest\n']) {
        const raw = `---\n${block}${close}`;
        expect(() => read(raw)).toThrow();
        expect(() => write({ body: 'New.\n' }, raw)).toThrow();
        expect(() => write({ title: 'New' }, raw)).toThrow();
      }
    });

    it.each([
      ['{title: Draft}', { title: 'Draft' }],
      ['{"title" : "x"}', { title: 'x' }],
      ['{title: "a \\"} b"}', { title: 'a "} b' }],
      ['{"a \\"b\\"": 1, title: T}', { 'a "b"': 1, title: 'T' }],
      ['{\n  "a": {\n    "b": 1\n  }\n}', { a: { b: 1 } }],
      ['{}', {}],
      [
        '{$schema: x, title: T, draft: true}',
        { $schema: 'x', title: 'T', draft: true },
      ],
      ['{ # meta\n  title: T, draft: true }', { title: 'T', draft: true }],
      ['{title: null, draft: null}', { title: null, draft: null }],
      ['{title: null}', { title: null }],
      ['{"og:title": null}', { 'og:title': null }],
      ['{title:Draft}', { 'title:Draft': null }],
      [
        '{ /* meta */ title: T, draft: true }',
        { '/* meta */ title': 'T', draft: true },
      ],
      ['{cond ? a : b}', { 'cond ? a': 'b' }],
      ['{title, draft: true}', { title: null, draft: true }],
      ['{$n: 0}', { $n: 0 }],
      ['{$b: false}', { $b: false }],
      ['{$s: ""}', { $s: '' }],
      [
        "{title: Don't panic, seo: {note: it's fine}, draft: true}",
        { title: "Don't panic", seo: { note: "it's fine" }, draft: true },
      ],
    ])(
      'reads the flow mapping %j as fields and keeps them',
      (block, fields) => {
        const raw = `---\n${block}\n---\nRest\n`;
        expect(read(raw)).toEqual({ ...fields, body: 'Rest\n' });
        const saved = write({ title: 'New', body: 'Rest\n' }, raw);
        expect(read(saved)).toEqual({
          ...fields,
          title: 'New',
          body: 'Rest\n',
        });
        expect(matter(saved, {}).content.trim()).toBe('Rest');
      }
    );

    it.each([
      '{/* note */}',
      '{/* note */}:',
      '{/* note */} text',
      '{Meet at 10:30}',
      '{"Time: 3 PM"}',
      '{"Note: hi"}',
      '{"Note}: hi"}',
      "{'a: b'}",
      '{"a:b"}',
      '{["a: b"]}',
      '{? "a: b"}',
      '{/* TODO: tidy */}',
      '{props.title}',
      '{props.title} is here',
      '{https://x}',
      '{title}',
      '{{title}} text',
      '{...props} text',
      "{/* don't edit */}\n**Author's note:** hi",
      '{items.map((item) => (\n  <li>{item}</li>\n))}',
      "{/* don't edit */} **Author's note:** hi",
      "{tags.join(', ')} are the author's picks: enjoy",
      '{x.join(", ")} see "docs": here',
    ])('reads the brace block %j as body and keeps it', (block) => {
      for (const inside of [block, `${block}\n## Release notes`]) {
        const raw = `---\n${inside}\n---\nRest\n`;
        expect(read(raw)).toEqual({ body: raw });
        const body = `${raw}Edited.\n`;
        expect(read(write({ body }, raw))).toEqual({ body });
      }
    });

    const expectRefused = (block: string, message?: RegExp) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(() => read(raw)).toThrow(message);
      expect(() => write({ body: 'New.\n' }, raw)).toThrow(message);
      expect(() => write({ title: 'New' }, raw)).toThrow(message);
    };

    it('refuses brace text with a colon that is not YAML', () => {
      expectRefused('{name: value} is the syntax');
    });

    const saveThrice = (block: string, eol = '\n') => {
      const raw = `---\n${block}\n---\nRest\n`.replace(/\n/g, eol);
      const { body, ...fields } = read(raw);
      expect(body).toBe('Rest\n');
      let file = raw;
      for (const [title, next] of [
        ['New', 'Rest\n'],
        ['New', 'More\n'],
        ['Newer', 'More\n'],
      ]) {
        const document = { ...fields, title, body: next };
        file = write(document, file);
        expect(read(file)).toEqual(document);
      }
      return { fields, saved: file };
    };

    it.each([
      ['{title: Draft,\n # Optional\n draft: false}', { title: 'Draft' }],
      ['# c\n{title: T}', { title: 'T' }],
      ['{title: T}\n# c', { title: 'T' }],
      ['{title: T}\n  # c', { title: 'T' }],
      ['{$schema: x, title: T}\n# c', { $schema: 'x', title: 'T' }],
      ['{cond ? a : b}\n## Release notes', { 'cond ? a': 'b' }],
      ['## Release notes\n{title: T}', { title: 'T' }],
      ['title: T\n# c\ndraft: false', { title: 'T', draft: false }],
    ])('opens and saves %j, a mapping with comments', (block, fields) => {
      for (const eol of ['\n', '\r\n']) {
        const result = saveThrice(block, eol);
        expect(result.fields).toMatchObject(fields);
        expect(result.saved).not.toMatch(/# (c|Optional|#)/);
      }
    });

    it.each([
      '{user.name}: hi there',
      '{title: T, hero: {{name}}, draft: true}',
      '{style: {{color: red}}}',
      '{{title}: }',
      'note: >\n  [object\n  Object]\ntitle: T',
    ])('opens and saves %j, as main does', (block) => {
      const raw = `---\n${block}\n---\n\nRest\n`;
      const fields = read(raw);
      expect(fields.body).toBe('Rest\n');
      expect(write(fields, raw)).toBe(raw);
      for (const change of [{ title: 'New' }, { body: 'New.\n' }]) {
        const document = { ...fields, ...change };
        expect(read(write(document, raw))).toEqual(document);
      }
    });

    it('saves a title and keeps body text that reads [object Object]', () => {
      const raw = '---\n{user.name}: hi\n---\n\nDebugging [object Object]\n';
      const document = { ...read(raw), title: 'New' };
      const saved = read(write(document, raw));
      expect(saved.title).toBe('New');
      expect(saved.body).toBe('Debugging [object Object]\n');
    });

    it.each([
      "hero:\n  '[object Object]': null",
      'note: \'Why "[object Object]": a guide\'',
    ])('saves over %j, which holds that text itself', (block) => {
      const raw = `---\n${block}\n---\nRest\n`;
      const fields = read(raw);
      const saved = write({ ...fields, title: 'New' }, raw);
      expect(read(saved)).toEqual({ ...fields, title: 'New' });
    });

    it.each([
      ['{cond ? a : b}', { 'cond ? a': 'b' }],
      ['{$schema: x, title: T}', { $schema: 'x', title: 'T' }],
      ['{title: T}', { title: 'T' }],
      ['{ /* meta */ title: T }', { '/* meta */ title': 'T' }],
      ['{/* a */ x: 1}', { '/* a */ x': 1 }],
      ['{3:1 odds}', { '3:1 odds': null }],
      ['{/* note */}: text', { '[object Object]': 'text' }],
      ['{/* note */} : text', { '[object Object]': 'text' }],
      [
        '{/* note */}: text\n_template: a\ntitle: Draft',
        { '[object Object]': 'text', _template: 'a', title: 'Draft' },
      ],
      [
        '{/* note */} : text\n_template: a\ntitle: Draft',
        { '[object Object]': 'text', _template: 'a', title: 'Draft' },
      ],
      ['{mailto:x}', { 'mailto:x': null }],
      [
        '{title: T, hero: "{{name}}", draft: true}',
        { title: 'T', hero: '{{name}}', draft: true },
      ],
    ])('reads the block %j as fields', (block, fields) => {
      expect(read(`---\n${block}\n---\nRest\n`)).toEqual({
        ...fields,
        body: 'Rest\n',
      });
    });

    it.each([
      ['{"label}": null}', { 'label}': null }],
      ["{'it''s}': null}", { "it's}": null }],
      ["{'label}': null}", { 'label}': null }],
      ['{"a}": null, "b}": null}', { 'a}': null, 'b}': null }],
      ['{a, "b}": null}', { a: null, 'b}': null }],
      ['{"a}", title:Draft}', { 'a}': null, 'title:Draft': null }],
    ])('reads %j, a } inside a quoted key, as fields', (block, fields) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(read(raw)).toEqual({ ...fields, body: 'Rest\n' });
      const saved = write({ ...fields, title: 'New', body: 'Rest\n' }, raw);
      expect(saved).not.toContain('{');
      expect(read(saved)).toEqual({ ...fields, title: 'New', body: 'Rest\n' });
      expect(read(`---\n${block}\n## H\n---\nRest\n`)).toEqual({
        ...fields,
        body: 'Rest\n',
      });
    });

    it('refuses a broken quoted key that holds a }', () => {
      expectRefused('{"a}b": "x');
    });

    it.each([
      ['{? "label}" : null}', { 'label}': null }],
      ['{? "label}" : }', { 'label}': null }],
      ["{? 'a}' : ~}", { 'a}': null }],
      ['{? "a}"\n: null}', { 'a}': null }],
      ['{&x "a}": null}', { 'a}': null }],
      ['{!!str "a}": null}', { 'a}': null }],
      ['{? "a}" : !!null null}', { 'a}': null }],
      ['{a, ? "b}" : }', { a: null, 'b}': null }],
      ['{? [a, "}"] : null}', { 'a,}': null }],
      ['{ # }\ntitle: null}', { title: null }],
    ])('reads %j, a key with a colon, as fields', (block, fields) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(read(raw)).toEqual({ ...fields, body: 'Rest\n' });
      let file = raw;
      for (const [title, body] of [
        ['New', 'Rest\n'],
        ['New', 'More\n'],
        ['Newer', 'More\n'],
      ]) {
        const document = { ...fields, title, body };
        file = write(document, file);
        expect(read(file)).toEqual(document);
        expect(matter(file, {}).content.trim()).toBe(body.trim());
      }
      expect(read(`---\n${block}\n## H\n---\nRest\n`)).toEqual({
        ...fields,
        body: 'Rest\n',
      });
    });

    it.each([
      '{? "a}": "x',
      '{? "a}" : null',
      '{&x "a}": "x',
      '{!!str "a}": "x',
      '{"a}"\n: null}',
      '{"a}" # } c\n: null}',
      '{"label}: null}',
      "{'label}: null}",
    ])('refuses %j, a key read before YAML stops', (block) => {
      expectRefused(block);
    });

    it.each([
      '{? a}',
      '{? "label}"}',
      '{&x title}',
      '{[name]}',
      '{{title}}',
      '{props.title}:',
      '{props.title}: a: b',
      '{https://x} a: b',
      '{"hello"} Note: hi',
    ])('reads %j, which has no key with a colon, as body', (block) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(read(raw)).toEqual({ body: raw });
      const body = `${raw}Edited.\n`;
      expect(read(write({ body }, raw))).toEqual({ body });
    });

    const SPACES = ' '.repeat(80_000);

    it.each([
      ['a key and text', `{title${SPACES}x`, {}],
      ['a key and text in braces', `{title${SPACES}x}`, {}],
      ['a key', `{title${SPACES}`, {}],
      ['a mapping', `{a${SPACES}?: 1}`, { [`a${SPACES}?`]: 1 }],
    ])('reads long spaces after %s', (_name, block, fields) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(read(raw)).toEqual({
        ...fields,
        body: Object.keys(fields).length > 0 ? 'Rest\n' : raw,
      });
    });

    it.each([
      '$schema: "unclosed',
      '@context: x',
      '@type: x\ntitle: y',
      '.hidden: "x',
      '/path: "x',
      'og/title: "x',
      'price(eu): "x',
      'C#: "x',
      '"a\\"b": "x',
      '"C:\\": x',
      '"title: Draft\nauthor: Bob',
      "'title: Draft",
      'title: a\ntitle: b',
      '~~x: y~~: z',
      'Re: your mail\n\nMore.',
      'Warning: read this.\n\nMore.',
      'Meet at 10:30: bring food\n\nMore.',
    ])('refuses the broken frontmatter %j', (block) => {
      expectRefused(block);
    });

    const PROSE = [
      'Meet at 10:30.',
      'Mix 3:1.',
      '3:1 odds',
      'C:\\Users\\bob',
      'See https://x.y for more.',
      '"Time: flies," he said.',
    ].map((line) => `${line}\n\n## Next\n\nMore.`);
    const ABOVE_A_NOTE = [
      'Meet at 10:30.',
      '10:30 start',
      '10:30',
      'C:\\Users\\bob',
      'Dear reader,',
      'See https://x.y',
    ].flatMap((line) => [`${line}\nNote: x`, `${line}\n\nNote: x`]);

    it.each([
      ...PROSE,
      ...ABOVE_A_NOTE,
      '9:30 Registration\n10:00 Keynote: The future',
    ])('reads the prose %j as body', (block) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(read(raw)).toEqual({ body: raw });
      const body = `${raw}Edited.\n`;
      expect(read(write({ body }, raw))).toEqual({ body });
      expect(read(`---\n---\n${raw}`)).toEqual({ body: raw });
    });

    it.each([
      'title:Hello',
      'title:Hello\nauthor: Bob',
      'title:Hello\ntags:\n  - a',
    ])('reads %j, with no space after the colon, as body', (block) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(read(raw)).toEqual({ body: raw });
      const body = `${raw}Edited.\n`;
      expect(read(write({ body }, raw))).toEqual({ body });
      expect(read(write({ title: 'New', body: raw }, raw))).toEqual({
        title: 'New',
        body: raw,
      });
    });

    it.each([
      '{/* TODO: tidy */}',
      '{/* TODO: tidy */}\n## Release notes',
      '{/* TODO: tidy */}\n\nIntro',
      '{/* TODO: tidy */}\n{/* b: c */}',
      '{/* TODO: tidy */} text: x',
      '{/* TODO: tidy **now** */}\n## Release notes',
      '{/**\n * Note: x\n */}',
    ])('reads %j, which starts with an MDX comment, as body', (block) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(read(raw)).toEqual({ body: raw });
      for (const document of [
        { title: 'New', body: raw },
        { body: `${raw}Edited.\n` },
      ]) {
        expect(read(write(document, raw))).toEqual(document);
      }
    });

    it('refuses an MDX comment that never closes', () => {
      expectRefused('{/* open: x');
    });

    const BODIES = [
      '---\nRest',
      '---\nIntro\n---\nRest',
      '---',
      '---\ntitle: x\n---\nRest',
    ].flatMap((body) => [body, `${body}\n`, `${body}\n\n`]);
    const PREVIOUS = [
      undefined,
      '',
      'Old.\n',
      '---\nOld',
      '---\nOld\n',
      '---\n---\nOld\n',
      'Old.\r\n',
      '---\n# a: 1\n---\nOld\n',
    ];

    it.each(BODIES)('keeps the ending of the body %j', (body) => {
      for (const previous of PREVIOUS) {
        const saved = write({ body }, previous);
        expect(read(saved)).toEqual({ body });
        expect(write({ body }, saved)).toBe(saved);
        const other = write({ body: `${body}x` }, saved);
        expect(write({ body }, other)).toBe(saved);
        const crlf = previous?.includes('\r\n') ?? false;
        expect(saved.includes('\r\n')).toBe(crlf);
      }
      // A body with no line ending cannot show a CRLF.
      if (!body.includes('\n')) return;
      const sent = body.replace(/\n/g, '\r\n');
      for (const previous of [undefined, 'Old.\n', 'Old.\r\n']) {
        const saved = write({ body: sent }, previous);
        expect(saved.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
        expect(saved.endsWith(sent)).toBe(true);
        expect(read(saved)).toEqual({ body });
      }
      expect(write({ title: 'T', body }).endsWith('\n')).toBe(true);
    });

    it.each([
      '---\n__proto__: x\n---\n---\nRest\n',
      '---\n__proto__: x\n---\n---\nIntro\n---\nRest\n',
    ])('adds the empty block when the fields of %j write none', (raw) => {
      const { body } = read(raw);
      expect(write(read(raw), raw)).toBe(raw);
      const stale = JSON.parse('{"__proto__": "y"}');
      for (const [document, expected] of [
        [stale, body],
        [{ body: '---\nNew' }, '---\nNew'],
      ]) {
        const saved = write(document, raw);
        expect(saved.startsWith('---\n---\n---\n')).toBe(true);
        expect(read(saved)).toEqual({ body: expected });
      }
      const titled = write({ title: 'N' }, raw);
      expect(read(titled)).toMatchObject({ title: 'N', body });
    });

    it.each([
      '**Note:** x',
      '*Updated: today*',
      '`cmd: x`: y',
      '[a: b](x): c: d',
      '> q: a: b"',
      '- a: "x',
      '![a](https://x.y): c: d',
      'Term\n: Definition',
      '- Tip: a: b',
    ])('reads the block %j, which starts as Markdown, as body', (block) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(read(raw)).toEqual({ body: raw });
    });

    it('reads a prefixed key that is valid YAML as a field', () => {
      expect(read('---\n$ref: x\n---\nRest\n')).toEqual({
        $ref: 'x',
        body: 'Rest\n',
      });
    });

    it.each([
      ['{"a\\"}": null}', { 'a"}': null }],
      ['{x, "a\\"}": null}', { x: null, 'a"}': null }],
    ])('reads %j, an escaped quote in a key, as fields', (block, fields) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(read(raw)).toEqual({ ...fields, body: 'Rest\n' });
      const saved = write({ ...fields, title: 'New', body: 'Rest\n' }, raw);
      expect(saved).not.toContain('{');
      expect(read(saved)).toEqual({ ...fields, title: 'New', body: 'Rest\n' });
      expect(read(`---\n${block}\n## H\n---\nRest\n`)).toEqual({
        ...fields,
        body: 'Rest\n',
      });
    });

    it('refuses a broken flow mapping with an escaped quote in its key', () => {
      expectRefused('{"a\\"}": "x');
    });

    it.each([
      '# title: My post',
      '#title: My post',
      '# title: A\n# draft: true',
      '# title: A\n\n# draft: true',
      '# tags:\n#   - a',
      '# title: "unclosed',
      '# $schema: x',
      '# {{ site.name }}: x',
      '# Note: hi',
    ])('drops the disabled fields %j on a save', (block) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(read(raw)).toEqual({ body: 'Rest\n' });
      expect(write(read(raw), raw)).toBe(raw);
      let file = raw;
      for (const [title, body] of [
        ['A', 'Rest\n'],
        ['B', 'Rest\n'],
        ['B', 'More\n'],
        ['B', '---\nMore\n'],
        [undefined, '---\nMore\n'],
      ] as const) {
        const document = title ? { title, body } : { body };
        // A save that leaves out the schema field `title` removes it.
        file = adapter.serialize(document, file, 'body', ['title']);
        expect(file).not.toContain('#');
        expect(read(file)).toEqual(document);
      }
      expect(file).toBe('---\n---\n---\nMore\n');
    });

    it.each(['', 'title: A\n'])(
      'reads a comment and text split by a lone CR as body, over %j',
      (fields) => {
        const raw = `---\n# a: 1\rtext\n${fields}---\nRest\n`;
        expect(read(raw)).toEqual({ body: raw });
      }
    );

    it.each([
      ['a heading behind a no-break space', '\u00a0## Note: x'],
      [
        'a comment behind a no-break space under a heading',
        '## Release notes\n\u00a0# Note: x',
      ],
      ['a heading, a lone CR and a field', '## Release\rtitle: x'],
      ['a comment, a lone CR and a field', '# a: 1\rtitle: A'],
    ])('reads %s as body and keeps it all', (_name, block) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(read(raw)).toEqual({ body: raw });
      const titled = write({ title: 'New', body: raw }, raw);
      expect(read(titled)).toEqual({ title: 'New', body: raw });
      const body = `${raw}More\n`;
      const saved = write({ title: 'New', body }, titled);
      expect(read(saved)).toEqual({ title: 'New', body });
    });

    it('keeps the body when gray-matter writes no block for the fields', () => {
      const raw = '---\n# a: b\n__proto__: x\n---\nRest\n';
      const saved = write({ body: 'New body\n' }, raw);
      expect(read(saved)).toEqual({ body: 'New body\n' });
    });

    it.each([
      '## Release notes',
      '# Release notes',
      '## Note: hi',
      '# # title: x',
      '# title: a\n## H',
      '# My settings\n# title: x',
      '# https://x.y',
      '# title: x\ntext',
    ])('reads the comment block %j as body', (block) => {
      const raw = `---\n${block}\n---\nRest\n`;
      expect(read(raw)).toEqual({ body: raw });
    });

    it.each([
      ['fields', '---\n# note: x\ntitle: A\n---\nRest\n'],
      ['templated fields', '---\n# {{ site.name }}: x\ntitle: A\n---\nRest\n'],
      ['CRLF', '---\r\n# note: x\r\ntitle: A\r\n---\r\nRest\r\n'],
      ['a BOM', '\uFEFF---\n# note: x\ntitle: A\n---\nRest\n'],
      ['---yaml', '---yaml\n# note: x\ntitle: A\n---\nRest\n'],
      ['no closing line', '---\n# note: x\ntitle: A\n'],
      ['no last newline', '---\n# note: x'],
    ])('drops disabled fields on a save with %s', (_name, raw) => {
      const saved = write({ title: 'New', body: 'Rest\n' }, raw);
      expect(saved).not.toContain('#');
      expect(read(saved)).toEqual({ title: 'New', body: 'Rest\n' });
    });

    it.each(['# My settings\n# title: x\ntitle: A', 'title: A\n# old: x'])(
      'drops the other comments of %j on a save, as before',
      (block) => {
        const raw = `---\n${block}\n---\nRest\n`;
        expect(write({ title: 'New', body: 'Rest\n' }, raw)).not.toContain('#');
      }
    );

    it('says how to keep marker lines that are meant as text', () => {
      const raw = '---\n>>>>>>> a quote\n';
      expect(() => read(raw)).toThrow(
        /merge conflict markers \(.*add an empty --- block at the top of the file\)$/
      );
      expect(read(`---\n---\n${raw}`)).toEqual({ body: raw });
    });

    it('reads a block of prose with a colon as a field, and keeps it', () => {
      const raw = '---\nNote: x\n---\n';
      expect(read(raw)).toEqual({ Note: 'x', body: '' });
      const saved = write({ Note: 'x', body: 'Edited.\n' }, raw);
      expect(read(saved)).toEqual({ Note: 'x', body: 'Edited.\n' });
    });
  }
);

describe('json adapter', () => {
  const adapter = formatAdapterFor('json');

  it('round-trips and preserves unknown keys', () => {
    const previous = JSON.stringify({ title: 'Old', extra: 'kept' });
    const saved = adapter.serialize({ title: 'New' }, previous);
    expect(adapter.parse(saved)).toEqual({ title: 'New', extra: 'kept' });
    expect(saved.endsWith('\n')).toBe(true);
  });

  it('removes a schema field the save leaves out, and keeps unknown keys', () => {
    const previous = JSON.stringify({
      title: 'Old',
      hero: 'a.jpg',
      extra: 'kept',
    });
    const saved = adapter.serialize({ title: 'New' }, previous, undefined, [
      'title',
      'hero',
    ]);
    expect(adapter.parse(saved)).toEqual({ title: 'New', extra: 'kept' });
  });
});

it('throws on an unsupported format', () => {
  expect(() => formatAdapterFor('yaml')).toThrow(/No format adapter/);
});

describe('multi-format collections', () => {
  it('reads a single format and a list of one as the same collection', () => {
    expect(collectionFormats('mdx')).toEqual(['mdx']);
    expect(collectionFormats(['mdx'])).toEqual(['mdx']);
    expect(collectionFormats(['mdx', 'json'])).toEqual(['mdx', 'json']);
  });

  it('resolves one adapter per declared format, in schema order', () => {
    expect(
      formatAdaptersFor(['mdx', 'json']).map((adapter) => adapter.extension)
    ).toEqual(['.mdx', '.json']);
  });

  it('picks the adapter by the file extension, not the collection', () => {
    const adapters = formatAdaptersFor(['mdx', 'json']);
    expect(adapterForPath(adapters, 'content/posts/a.mdx')?.extension).toBe(
      '.mdx'
    );
    expect(adapterForPath(adapters, 'content/posts/b.json')?.extension).toBe(
      '.json'
    );
    expect(adapterForPath(adapters, 'content/posts/c.txt')).toBeUndefined();
  });

  it('picks the adapter whatever the case of the extension', () => {
    const adapters = formatAdaptersFor(['mdx', 'json']);
    expect(adapterForPath(adapters, 'content/posts/Hello.MDX')?.extension).toBe(
      '.mdx'
    );
    expect(adapterForPath(adapters, 'content/posts/A.Json')?.extension).toBe(
      '.json'
    );
    expect(
      adapterForPath(formatAdaptersFor(['md', 'mdx']), 'a.MD')?.extension
    ).toBe('.md');
  });

  it('keeps md and mdx distinct', () => {
    const adapters = formatAdaptersFor(['md', 'mdx']);
    expect(adapterForPath(adapters, 'a.md')?.extension).toBe('.md');
    expect(adapterForPath(adapters, 'a.mdx')?.extension).toBe('.mdx');
  });

  it('rejects formats that collide on one extension', () => {
    expect(() => formatAdaptersFor(['mdx', 'mdx'])).toThrow(
      /duplicate extensions/
    );
  });

  it('rejects a collection with no format at all', () => {
    expect(() => formatAdaptersFor([])).toThrow(/at least one `format`/);
  });
});
