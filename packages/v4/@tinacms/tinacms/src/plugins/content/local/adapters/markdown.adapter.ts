import matter from 'gray-matter';
import yaml from 'js-yaml';
import type { FormatAdapter } from './format-adapters';

const dropLayoutBlankLine = (body: string): string =>
  body.startsWith('\n') ? body.slice(1) : body;

const rejectCode = (language: string): never => {
  throw new Error(
    `${language} execution in frontmatter is not allowed for security reasons`
  );
};

const refuse = (language: string) => {
  const reject = () => rejectCode(language);
  return { parse: reject, stringify: reject };
};

const CODE_LANGUAGES: Record<string, string> = {
  js: 'JavaScript',
  javascript: 'JavaScript',
  coffee: 'CoffeeScript',
  coffeescript: 'CoffeeScript',
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

class YamlDate {
  constructor(readonly text: string) {}
  get [Symbol.toStringTag](): string {
    return 'YamlDate';
  }
  toString(): string {
    return this.text;
  }
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const yamlDateType = new yaml.Type('tag:tina.io,2026:date', {
  kind: 'scalar',
  resolve: (data: unknown) => typeof data === 'string' && DATE_ONLY.test(data),
  construct: (data: string) => new YamlDate(data),
  instanceOf: YamlDate,
  represent: (date: object) => String(date),
});

const FRONTMATTER_SCHEMA = new yaml.Schema({
  include: [
    new yaml.Schema({ implicit: [yamlDateType] }),
    yaml.DEFAULT_SAFE_SCHEMA,
  ],
});

const CODE_ENGINES = Object.fromEntries(
  Object.entries(CODE_LANGUAGES).map(([name, label]) => [name, refuse(label)])
);

/**
 * gray-matter runs `---js` front matter through eval(). Replace the engines
 * that execute code, so a document cannot run code when the adapter reads or
 * writes it. An options object also turns off the gray-matter parse cache.
 */
const MATTER_OPTIONS = {
  engines: {
    yaml: {
      parse: (text: string): object => {
        const data = yaml.safeLoad(text, { schema: FRONTMATTER_SCHEMA });
        return isPlainObject(data) ? data : {};
      },
      stringify: (data: object): string =>
        yaml.safeDump(data, { schema: FRONTMATTER_SCHEMA }),
    },
    ...CODE_ENGINES,
  },
};

const CRLF = '\r\n';

/**
 * gray-matter and the markdown parser both carry a carriage return through to
 * the field value. The adapter reads a document in line feeds and writes it
 * back in the line ending the document came with.
 */
const toLineFeeds = (text: string): string => text.replace(/\r\n/g, '\n');

const toDocumentEol = (text: string, crlf: boolean): string =>
  crlf ? text.replace(/\n/g, CRLF) : text;

// Three dashes, not four: the only opening gray-matter treats as frontmatter.
const OPENS_BLOCK = /^---(?!-)/;
const YAML_NAMES = new Set(['', 'yaml', 'yml']);
const DATA_NAMES = new Set(['json', 'cson', 'toml']);
const CONFLICT_MARKER = /^(<<<<<<<|>>>>>>>)(\s|$)/m;
// YAML stops at once on these first characters, so it reads no key.
const REJECTED_KEY = /^\{?\s*["'@].*:\s/;
// YAML allows blanks and comments between a key and its colon.
const COLON_NEXT = /^(?:\s|#[^\r\n]*[\r\n])*:/;
/** A key with no value and a forgotten space: `{title:Draft}`. */
const WORD_COLON = /^[^\s:]+:(?!\/\/)/;
const LEADING_BOMS = /^\uFEFF+/;
const MDX_COMMENT = /^\{\s*\/\*(?:[^*]|\*(?!\/))*\*\/\s*\}/;
/** Put before a body that starts with `---`, so that it reads as body. */
export const EMPTY_BLOCK = '---\n---\n';
const COMMENT = /^[ \t]*#/;

const openerName = (text: string): string =>
  text.split('\n', 1)[0].slice(3).trim().toLowerCase();

const refuseCodeOpener = (text: string): void => {
  if (!OPENS_BLOCK.test(text)) return;
  const name = openerName(text);
  if (Object.hasOwn(CODE_LANGUAGES, name)) rejectCode(CODE_LANGUAGES[name]);
};

/** The lines of a block that are not blank, split where YAML splits them. */
const linesOf = (block: string): string[] =>
  block.split(/\r|\n/).filter((line) => line.trim() !== '');

const withoutBlanksAndComments = (block: string): string =>
  linesOf(block)
    .filter((line) => !COMMENT.test(line))
    .join('\n');

/**
 * Whether each line of a block is a `#` comment, and the text without the `#`
 * is fields. `## Heading` is not.
 */
const isDisabledFields = (block: string): boolean => {
  const lines = linesOf(block);
  const isSingleHash = (line: string) =>
    COMMENT.test(line) && !/^[ \t]*#\s*#/.test(line);
  return (
    lines.length > 0 &&
    lines.every(isSingleHash) &&
    isFieldBlock(lines.map((line) => line.replace(/^[ \t]*# ?/, '')).join('\n'))
  );
};

/** The disabled fields at the top of a file's frontmatter, or ''. */
const disabledFieldsOf = (raw: string): string => {
  const text = toLineFeeds(raw).replace(LEADING_BOMS, '');
  if (!OPENS_BLOCK.test(text) || !YAML_NAMES.has(openerName(text))) return '';
  if (isAllBody(text)) return '';
  const lines = linesOf(text.slice(text.indexOf('\n') + 1));
  const end = [...lines, ''].findIndex((line) => !COMMENT.test(line));
  const run = lines.slice(0, end).join('\n');
  return isDisabledFields(run) ? `${run}\n` : '';
};

/**
 * Whether a block that is not empty holds fields, or was meant to. YAML decides.
 * A block that YAML cannot parse counts if YAML read a key before it stopped, so
 * that gray-matter throws on it.
 */
const isFieldBlock = (block: string): boolean => {
  const text = withoutBlanksAndComments(block).trimStart();
  // gray-matter reads no fields from a block it finds empty by this pattern.
  const emptyToGrayMatter = block.replace(/^\s*#[^\n]+/gm, '').trim() === '';
  if (text === '' || emptyToGrayMatter) return isDisabledFields(block);
  if (MDX_COMMENT.test(text)) return false;
  const inBraces = text.startsWith('{');
  // Undefined until YAML reads a node.
  let hasKey: boolean | undefined;
  const starts: number[] = [];
  const listener = (event: yaml.EventType, state: yaml.State) => {
    if (event === 'open') {
      starts.push(state.position);
      return;
    }
    const node = state.input.slice(starts.pop(), state.position).trimStart();
    if (node !== '') hasKey ??= false;
    const colon = COLON_NEXT.exec(state.input.slice(state.position))?.[0];
    // The keys of a block are at depth 2, and the keys in braces below that.
    if (inBraces) {
      hasKey ||= starts.length > 1 && (!!colon || WORD_COLON.test(node));
    } else if (starts.length === 1 && state.kind === 'scalar' && colon) {
      // YAML takes the lines of a paragraph above `Note: x` as one key.
      hasKey ||= !/[\r\n]/.test(node + colon);
    }
  };
  let data: unknown;
  try {
    data = yaml.safeLoad(block, { schema: FRONTMATTER_SCHEMA, listener });
  } catch {
    return hasKey ?? REJECTED_KEY.test(`${text}\n`);
  }
  if (!isPlainObject(data)) return false;
  if (!inBraces || hasKey) return true;
  // YAML reads prose such as `{props.title}` as a mapping with no values.
  const values = Object.values(data);
  return values.length === 0 || values.some((value) => value !== null);
};

/** Whether a leading `---` starts the body rather than a frontmatter block. */
const isAllBody = (text: string): boolean => {
  if (!OPENS_BLOCK.test(text)) return false;
  refuseCodeOpener(text);
  const name = openerName(text);
  if (DATA_NAMES.has(name)) return false;
  if (!YAML_NAMES.has(name)) return true;

  const newline = text.indexOf('\n');
  const rest = newline === -1 ? '' : text.slice(newline);
  const close = rest.indexOf('\n---');
  const block = close === -1 ? rest : rest.slice(0, close);
  if (CONFLICT_MARKER.test(block)) {
    throw new Error(
      'The frontmatter has merge conflict markers (if they are meant as text, add an empty --- block at the top of the file)'
    );
  }
  if (block.trim() === '') {
    return (
      close === -1 || !/^---\s*$/.test(rest.slice(close + 1).split('\n', 1)[0])
    );
  }
  return !isFieldBlock(block);
};

const readMarkdown = (
  raw: string
): { data: Record<string, unknown>; content: string } => {
  const text = toLineFeeds(raw).replace(LEADING_BOMS, '');
  return isAllBody(text)
    ? { data: {}, content: text }
    : matter(text, MATTER_OPTIONS);
};

/**
 * The file text to hand the v3 indexer, which drops a leading block this
 * adapter reads as body. A file the adapter refuses is passed on as it is.
 */
export const markdownForIndex = (raw: string): string => {
  const text = raw.replace(LEADING_BOMS, '');
  try {
    // v3 skips one BOM only, and would read a block behind a second as body.
    return isAllBody(toLineFeeds(text))
      ? `${EMPTY_BLOCK}${text}`
      : raw.replace(LEADING_BOMS, '\uFEFF');
  } catch {
    return raw;
  }
};

/** Splits a file as the v3 indexer does. Unlike v3's `parseFile`, logs nothing. */
export const readForIndex = (raw: string) => {
  refuseCodeOpener(raw.replace(LEADING_BOMS, ''));
  // v3 reads a date as a Date value, not as text. Thus two different dates can
  // be the same key, and v3 rejects the file.
  const { data, content } = matter(raw, { engines: CODE_ENGINES });
  return { data, content };
};

/** The body the v3 indexer takes from a file, or undefined if it cannot. */
export const bodyForIndex = (raw: string): string | undefined => {
  try {
    return readForIndex(raw).content;
  } catch {
    return undefined;
  }
};

/** What v3 reads under a closed block at the start of a body, if there is one. */
export const bodyUnderBlock = (body: string): string | undefined => {
  const text = body.replace(/^[\r\n]+/, '');
  return OPENS_BLOCK.test(text) && text.includes('\n---')
    ? bodyForIndex(text)
    : undefined;
};

const isSameValue = (next: unknown, previous: unknown): boolean =>
  JSON.stringify(next) === JSON.stringify(previous);

const mapEntries = (
  record: Record<string, unknown>,
  map: (value: unknown, key: string) => unknown
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, map(value, key)])
  );

const withDateText = (value: unknown): unknown => {
  if (value instanceof YamlDate) return value.text;
  if (Array.isArray(value)) return value.map(withDateText);
  if (isPlainObject(value)) return mapEntries(value, withDateText);
  return value;
};

const keepStoredDates = (next: unknown, previous: unknown): unknown => {
  if (previous instanceof YamlDate) {
    return next === previous.text ? previous : next;
  }
  if (Array.isArray(next) && Array.isArray(previous)) {
    return next.map((item, index) => keepStoredDates(item, previous[index]));
  }
  if (isPlainObject(next) && isPlainObject(previous)) {
    return mapEntries(next, (item, key) =>
      keepStoredDates(item, previous[key])
    );
  }
  return next;
};

const mergeFrontmatter = (
  document: Record<string, unknown>,
  previousData: Record<string, unknown>,
  schemaKeys: readonly string[] = []
): Record<string, unknown> => {
  const frontmatter: Record<string, unknown> = { ...previousData };
  for (const key of schemaKeys) {
    if (!(key in document)) delete frontmatter[key];
  }
  for (const [key, value] of Object.entries(document)) {
    const kept = keepStoredDates(value, previousData[key]);
    frontmatter[key] = isSameValue(kept, previousData[key])
      ? previousData[key]
      : kept;
  }
  return frontmatter;
};

export const markdownAdapter = (extension: string): FormatAdapter => ({
  extension,
  parse: (raw, bodyField) => {
    const { data, content } = readMarkdown(raw);
    const document = mapEntries(data, withDateText);
    return bodyField
      ? { ...document, [bodyField]: dropLayoutBlankLine(content) }
      : document;
  },
  serialize: (document, previousRaw, bodyField, schemaKeys) => {
    const stored = previousRaw ?? '';
    const crlf = stored.includes(CRLF);
    const previous = readMarkdown(stored);
    const frontmatter = mergeFrontmatter(
      document,
      previous.data,
      schemaKeys?.filter((key) => key !== bodyField)
    );
    if (bodyField != null) {
      delete frontmatter[bodyField];
    }
    // gray-matter drops a `__proto__` key like this, and then writes no block.
    const hasFrontmatter =
      Object.keys(Object.assign({}, frontmatter)).length > 0;
    const content = bodyToWrite(
      document,
      previous.content,
      hasFrontmatter,
      bodyField
    );
    if (
      previousRaw !== undefined &&
      content === previous.content &&
      isSameValue(frontmatter, previous.data)
    ) {
      return previousRaw;
    }
    // js-yaml gives this name to a mapping used as a field name.
    const losesName = [previous.data, frontmatter].every((data) =>
      JSON.stringify(data).includes('[object Object]')
    );
    if (losesName && !stored.includes('[object Object]')) {
      throw new Error(
        'The frontmatter has a mapping such as {name} as a field name, and a save would lose its text (put it in quotes)'
      );
    }
    const opening = `---\n${disabledFieldsOf(stored)}`;
    if (
      !hasFrontmatter &&
      OPENS_BLOCK.test(content.replace(LEADING_BOMS, ''))
    ) {
      return toDocumentEol(
        toLineFeeds(`${opening}---\n${content}`),
        crlf || content.includes(CRLF)
      );
    }
    // gray-matter parses a string for frontmatter again, so pass an object.
    const text = matter.stringify({ content }, frontmatter, MATTER_OPTIONS);
    if (opening === '---\n') return toDocumentEol(text, crlf);
    return toDocumentEol(
      opening + (hasFrontmatter ? text.slice(4) : `---\n${text}`),
      crlf
    );
  },
});

const bodyToWrite = (
  document: Record<string, unknown>,
  previousContent: string,
  hasFrontmatter: boolean,
  bodyField?: string
): string => {
  if (bodyField == null || !(bodyField in document)) return previousContent;
  const body = document[bodyField];
  if (typeof body !== 'string') {
    throw new Error(
      `Expected a string for body field "${bodyField}", received ${typeof body}.`
    );
  }
  return hasFrontmatter ? `\n${body}` : body;
};
