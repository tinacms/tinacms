import matter from 'gray-matter';
import yaml from 'js-yaml';
import type { FormatAdapter } from './format-adapters';

const dropLayoutBlankLine = (body: string): string =>
  body.startsWith('\n') ? body.slice(1) : body;

const refuse = (language: string) => {
  const reject = () => {
    throw new Error(
      `${language} execution in frontmatter is not allowed for security reasons`
    );
  };
  return { parse: reject, stringify: reject };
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
    js: refuse('JavaScript'),
    javascript: refuse('JavaScript'),
    coffee: refuse('CoffeeScript'),
    coffeescript: refuse('CoffeeScript'),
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

type FrontmatterSegment =
  | { kind: 'comment'; raw: string }
  | { kind: 'field'; key: string; raw: string };

const TOP_LEVEL_KEY_PATTERN =
  /^("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^#:\s\-?][^:]*?)\s*:(?:[ \t]|\n|$)/;

const parseTopLevelKey = (line: string): string | null => {
  const match = TOP_LEVEL_KEY_PATTERN.exec(line);
  if (!match) return null;
  const parsed = yaml.safeLoad(`${match[1]}: null`, {
    schema: FRONTMATTER_SCHEMA,
  });
  if (!isPlainObject(parsed)) return null;
  const keys = Object.keys(parsed);
  return keys.length === 1 ? keys[0] : null;
};

const extractFrontmatterRange = (normalizedRaw: string): string | null => {
  if (!normalizedRaw.startsWith('---\n')) return null;
  const bodyStart = 4;
  const closingIndex = normalizedRaw.indexOf('\n---', bodyStart - 1);
  if (closingIndex === -1) return null;
  const afterClosing = normalizedRaw.slice(closingIndex + 4);
  if (afterClosing !== '' && !afterClosing.startsWith('\n')) return null;
  return normalizedRaw.slice(bodyStart, closingIndex + 1);
};

const splitFrontmatterSegments = (
  rawFrontmatter: string
): FrontmatterSegment[] => {
  const lines = rawFrontmatter.match(/[^\n]*\n/g) ?? [];
  const segments: FrontmatterSegment[] = [];
  let current: { key: string; lines: string[] } | null = null;

  const flushCurrent = () => {
    if (!current) return;
    const trailingBlanks: string[] = [];
    while (
      current.lines.length > 1 &&
      current.lines[current.lines.length - 1].trim() === ''
    ) {
      trailingBlanks.unshift(current.lines.pop()!);
    }
    segments.push({
      kind: 'field',
      key: current.key,
      raw: current.lines.join(''),
    });
    for (const blank of trailingBlanks) {
      segments.push({ kind: 'comment', raw: blank });
    }
    current = null;
  };

  for (const line of lines) {
    const key = parseTopLevelKey(line);
    if (key !== null) {
      flushCurrent();
      current = { key, lines: [line] };
      continue;
    }
    if (line.startsWith('#')) {
      flushCurrent();
      segments.push({ kind: 'comment', raw: line });
      continue;
    }
    if (current) {
      current.lines.push(line);
    } else {
      segments.push({ kind: 'comment', raw: line });
    }
  }
  flushCurrent();
  return segments;
};

const dumpFrontmatterField = (key: string, value: unknown): string =>
  yaml.safeDump({ [key]: value }, { schema: FRONTMATTER_SCHEMA });

const stringifyPreservingFrontmatter = (
  previousRaw: string,
  previousData: Record<string, unknown>,
  frontmatter: Record<string, unknown>,
  content: string
): string => {
  const rawFrontmatter = extractFrontmatterRange(toLineFeeds(previousRaw));
  if (rawFrontmatter === null) {
    return matter.stringify(content, frontmatter, MATTER_OPTIONS);
  }
  const segments = splitFrontmatterSegments(rawFrontmatter);
  const emitted = new Set<string>();
  const output: string[] = [];

  for (const segment of segments) {
    if (segment.kind === 'comment') {
      output.push(segment.raw);
      continue;
    }
    if (!(segment.key in frontmatter) || emitted.has(segment.key)) {
      continue;
    }
    emitted.add(segment.key);
    const nextValue = frontmatter[segment.key];
    output.push(
      isSameValue(nextValue, previousData[segment.key])
        ? segment.raw
        : dumpFrontmatterField(segment.key, nextValue)
    );
  }

  for (const [key, value] of Object.entries(frontmatter)) {
    if (!emitted.has(key)) {
      output.push(dumpFrontmatterField(key, value));
    }
  }

  const body = content.endsWith('\n') ? content : `${content}\n`;
  return `---\n${output.join('')}---\n${body}`;
};

export const markdownAdapter = (extension: string): FormatAdapter => ({
  extension,
  parse: (raw, bodyField) => {
    const { data, content } = matter(toLineFeeds(raw), MATTER_OPTIONS);
    const document = mapEntries(data, withDateText);
    return bodyField
      ? { ...document, [bodyField]: dropLayoutBlankLine(content) }
      : document;
  },
  serialize: (document, previousRaw, bodyField, schemaKeys) => {
    const crlf = previousRaw?.includes(CRLF) ?? false;
    const previous = matter(toLineFeeds(previousRaw ?? ''), MATTER_OPTIONS);
    const frontmatter = mergeFrontmatter(
      document,
      previous.data,
      schemaKeys?.filter((key) => key !== bodyField)
    );
    if (bodyField != null) {
      delete frontmatter[bodyField];
    }
    const hasFrontmatter = Object.keys(frontmatter).length > 0;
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
    const serialized =
      previousRaw !== undefined && hasFrontmatter
        ? stringifyPreservingFrontmatter(
            previousRaw,
            previous.data,
            frontmatter,
            content
          )
        : matter.stringify(content, frontmatter, MATTER_OPTIONS);
    return toDocumentEol(serialized, crlf);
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
