import matter from 'gray-matter';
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

/**
 * gray-matter runs `---js` front matter through eval(). Replace the engines
 * that execute code, so a document cannot run code when the adapter reads or
 * writes it. An options object also turns off the gray-matter parse cache.
 */
const MATTER_OPTIONS = {
  engines: {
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

const UTC_MIDNIGHT = 'T00:00:00.000Z';

const dateOnlyOf = (date: Date): string | undefined => {
  if (Number.isNaN(date.getTime())) return undefined;
  const instant = date.toISOString();
  return instant.endsWith(UTC_MIDNIGHT) ? instant.slice(0, 10) : undefined;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const mapEntries = (
  record: Record<string, unknown>,
  map: (value: unknown, key: string) => unknown
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, map(value, key)])
  );

const mapDates = (value: unknown, map: (date: Date) => unknown): unknown => {
  if (value instanceof Date) return map(value);
  if (Array.isArray(value)) return value.map((item) => mapDates(item, map));
  if (isPlainObject(value)) {
    return mapEntries(value, (item) => mapDates(item, map));
  }
  return value;
};

const toDateOnly = (data: Record<string, unknown>): Record<string, unknown> =>
  mapEntries(data, (value) =>
    mapDates(value, (date) => dateOnlyOf(date) ?? date)
  );

const keepStoredDates = (next: unknown, previous: unknown): unknown => {
  if (previous instanceof Date) {
    return typeof next === 'string' && next === dateOnlyOf(previous)
      ? previous
      : next;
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

// js-yaml writes a `Date` as its `toISOString()`, unquoted.
class YamlDateOnly extends Date {
  toISOString(): string {
    return super.toISOString().slice(0, 10);
  }
}

const writeDatesOnly = (
  frontmatter: Record<string, unknown>
): Record<string, unknown> =>
  mapEntries(frontmatter, (value) =>
    mapDates(value, (date) =>
      dateOnlyOf(date) === undefined ? date : new YamlDateOnly(date)
    )
  );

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
    const { data, content } = matter(toLineFeeds(raw), MATTER_OPTIONS);
    const document = toDateOnly(data);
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
    return toDocumentEol(
      matter.stringify(content, writeDatesOnly(frontmatter), MATTER_OPTIONS),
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
