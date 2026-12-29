import ts from 'typescript';

export interface Edit {
  start: number;
  end: number;
  text: string;
}

export const eolOf = (source: ts.SourceFile): string =>
  source.text.includes('\r\n') ? '\r\n' : '\n';

export const lineStartOf = (text: string, pos: number): number =>
  text.lastIndexOf('\n', pos - 1) + 1;

export const indentAt = (text: string, pos: number): string =>
  /^[ \t]*/.exec(text.slice(lineStartOf(text, pos)))?.[0] ?? '';

export const commentsIn = (
  source: ts.SourceFile,
  start: number,
  end: number
): string[] => {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    source.languageVariant,
    source.text.slice(start, end)
  );
  const found: string[] = [];
  let token = scanner.scan();
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      found.push(scanner.getTokenText());
    }
    token = scanner.scan();
  }
  return found;
};

/** Comments as text that can stand in front of code on the same line. */
export const keptComments = (
  source: ts.SourceFile,
  comments: string[],
  indent: string
): string =>
  comments
    .map((comment) =>
      comment.startsWith('//') ? `${comment}${eolOf(source)}${indent}` : comment
    )
    .join('');

// The length up to and with the comma that follows `pos`, past any comments.
// A scanner, because a pattern can run a block comment past its own end.
const commaAfter = (source: ts.SourceFile, pos: number): number | undefined => {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    source.languageVariant,
    source.text,
    undefined,
    pos
  );
  return scanner.scan() === ts.SyntaxKind.CommaToken
    ? scanner.getTextPos() - pos
    : undefined;
};

// The length of the comments that follow `pos` on its line. A scanner, because
// a pattern for block comments backtracks without limit.
const commentsAfter = (source: ts.SourceFile, pos: number): number => {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    source.languageVariant,
    source.text,
    undefined,
    pos
  );
  let end = pos;
  for (;;) {
    const token = scanner.scan();
    if (token === ts.SyntaxKind.WhitespaceTrivia) continue;
    const onLine =
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      (token === ts.SyntaxKind.MultiLineCommentTrivia &&
        !scanner.getTokenText().includes('\n'));
    if (!onLine) return end - pos;
    end = scanner.getTextPos();
  }
};

export const insertProperty = (
  source: ts.SourceFile,
  object: ts.ObjectLiteralExpression,
  added: string,
  after?: ts.ObjectLiteralElementLike
): Edit[] => {
  const { text } = source;
  const anchor = after ?? object.properties.at(-1);
  if (!anchor) {
    const at = object.getStart(source) + 1;
    return [{ start: at, end: at, text: ` ${added} ` }];
  }
  const comma = commaAfter(source, anchor.end);
  let at = anchor.end + (comma ?? 0);
  const multiline = text
    .slice(object.getStart(source), object.end)
    .includes('\n');
  if (!multiline) {
    const inline = comma === undefined ? `, ${added}` : ` ${added},`;
    return [{ start: at, end: at, text: inline }];
  }
  const edits: Edit[] =
    comma === undefined
      ? [{ start: anchor.end, end: anchor.end, text: ',' }]
      : [];
  // A comment on the same line stays with the property before it.
  at += commentsAfter(source, at);
  const indent = indentAt(text, anchor.getStart(source));
  edits.push({
    start: at,
    end: at,
    text: `${eolOf(source)}${indent}${added},`,
  });
  return edits;
};

/** Removes properties of one object. Their comments stay. */
export const removeProperties = (
  source: ts.SourceFile,
  { properties }: ts.ObjectLiteralExpression,
  removed: Set<ts.ObjectLiteralElementLike>
): Edit[] => {
  const { text } = source;
  const edits: Edit[] = [];
  for (let first = 0; first < properties.length; first += 1) {
    if (!removed.has(properties[first]!)) continue;
    let last = first;
    while (removed.has(properties[last + 1]!)) last += 1;
    const next = properties[last + 1];
    const from = properties[first]!.getStart(source);
    const indent = indentAt(text, from);
    let start = from;
    let end = next?.getStart(source) ?? properties[last]!.end;
    let ownLines = false;
    if (!next) {
      end += commaAfter(source, end) ?? 0;
      const rest = /^[ \t]*\r?\n/.exec(text.slice(end));
      const lineStart = lineStartOf(text, from);
      ownLines = !!rest && !text.slice(lineStart, from).trim();
      if (ownLines) {
        start = lineStart;
        end += rest![0].length;
      } else start = properties[first - 1]?.end ?? from;
    }
    const comments = commentsIn(source, start, end);
    edits.push({
      start,
      end,
      text: ownLines
        ? comments.map((one) => `${indent}${one}${eolOf(source)}`).join('')
        : keptComments(source, comments, indent),
    });
    first = last;
  }
  return edits;
};

const commaEnd = (source: ts.SourceFile, pos: number): number | undefined => {
  const length = commaAfter(source, pos);
  return length === undefined ? undefined : pos + length;
};

/** A comment, or one setting as code. `sameLine` joins it to the part before. */
export interface Part {
  text: string;
  sameLine?: boolean;
}

// All comments between `pos` and the next token. It reads no code.
const triviaAt = (source: ts.SourceFile, pos: number): ts.CommentRange[] => [
  ...(ts.getTrailingCommentRanges(source.text, pos) ?? []),
  ...(ts.getLeadingCommentRanges(source.text, pos) ?? []),
];

const partsOf = (
  source: ts.SourceFile,
  comments: ts.CommentRange[],
  sameLine?: boolean
): Part[] =>
  comments.map(({ pos, end }) => ({
    text: source.text.slice(pos, end),
    sameLine,
  }));

/** One setting of an object, with the comments around it. */
export interface Setting {
  node: ts.ObjectLiteralElementLike;
  /** Comments above that don't belong to the setting. */
  loose: Part[];
  /** Comments on the lines straight above, and in front of it. */
  above: Part[];
  /** Comments behind it. For the last setting, all that follow it. */
  behind: Part[];
  comma?: number;
  /** The range of `above`, the setting, its comma and `behind`. */
  start: number;
  end: number;
}

const BLANK_LINE = /\n[ \t]*\r?\n/;

/** Reads only the text between settings, never the text of a value. */
export const settingsOf = (
  source: ts.SourceFile,
  object: ts.ObjectLiteralExpression
): Setting[] => {
  const { text } = source;
  let boundary = object.getStart(source) + 1;
  let taken = boundary;
  return object.properties.map((node, index) => {
    const from = node.getStart(source);
    const next = object.properties[index + 1]?.getStart(source);
    const leading = triviaAt(source, boundary).filter((c) => c.pos >= taken);
    // A comment behind `{` belongs to the object, not to the first setting.
    const opening =
      index === 0 && text.slice(boundary, from).includes('\n')
        ? (ts.getTrailingCommentRanges(text, boundary) ?? []).length
        : 0;
    let attached = leading.length;
    let reach = from;
    while (
      attached > opening &&
      !BLANK_LINE.test(text.slice(leading[attached - 1]!.end, reach))
    ) {
      attached -= 1;
      reach = leading[attached]!.pos;
    }
    const comma = commaEnd(source, node.end);
    let behind: ts.CommentRange[];
    if (next === undefined) {
      behind = [
        ...(comma === undefined ? [] : triviaAt(source, node.end)),
        ...triviaAt(source, comma ?? node.end),
      ];
    } else {
      behind = [
        ...triviaAt(source, node.end),
        ...(text.slice(comma, next).includes('\n')
          ? (ts.getTrailingCommentRanges(text, comma!) ?? [])
          : []),
      ];
    }
    boundary = comma ?? node.end;
    taken = Math.max(boundary, behind.at(-1)?.end ?? 0);
    return {
      node,
      loose: partsOf(source, leading.slice(0, attached)),
      above: partsOf(source, leading.slice(attached)),
      behind: behind.map((comment) => ({
        text: text.slice(comment.pos, comment.end),
        sameLine: !text.slice(node.end, comment.pos).includes('\n'),
      })),
      comma,
      start: leading[attached]?.pos ?? from,
      end: taken,
    };
  });
};

const isLineComment = (part: Part | undefined) => !!part?.text.startsWith('//');

/**
 * Joins parts in front of the text at `next`. Each part takes its own line in a
 * multiline object. A line comment never hides code.
 */
export const joinParts = (
  source: ts.SourceFile,
  parts: Part[],
  next: number,
  indent: string,
  multiline: boolean
): string => {
  const newLine = `${eolOf(source)}${indent}`;
  let result = '';
  for (const [index, part] of parts.entries()) {
    const previous = parts[index - 1];
    if (previous) {
      const sameLine = part.sameLine || !multiline;
      result += sameLine && !isLineComment(previous) ? ' ' : newLine;
    }
    result += part.text;
  }
  const rest = /^[^\r\n]*/.exec(source.text.slice(next))![0];
  const last = parts.at(-1);
  // A comment on its own line stays alone on it.
  const alone = multiline && !last?.sameLine && !!last?.text.startsWith('/');
  return rest.trim() && (isLineComment(last) || alone)
    ? `${result}${newLine}`
    : result;
};

/** Removes a range, and its line when nothing else is on it. `keep` stays. */
export const removeRange = (
  source: ts.SourceFile,
  start: number,
  end: number,
  keep = ''
): Edit => {
  const { text } = source;
  const lineStart = lineStartOf(text, start);
  const rest = /^[ \t]*(\r?\n|$)/.exec(text.slice(end));
  if (!keep && rest && !text.slice(lineStart, start).trim()) {
    return { start: lineStart, end: end + rest[0].length, text: '' };
  }
  const space = /^[ \t]*/.exec(text.slice(end))![0].length;
  return { start, end: end + space, text: keep };
};

/** Removes a setting whose value is a literal. Its comments stay. */
export const removeSetting = (
  source: ts.SourceFile,
  node: ts.ObjectLiteralElementLike
): Edit => {
  const start = node.getStart(source);
  const end = commaEnd(source, node.end) ?? node.end;
  const comments = commentsIn(source, start, end);
  const indent = indentAt(source.text, start);
  return removeRange(
    source,
    start,
    end,
    keptComments(source, comments, indent)
  );
};

/** Writes a new name and a new literal value. Each comment stays. */
export const renameSetting = (
  source: ts.SourceFile,
  { name, initializer }: ts.PropertyAssignment,
  to: string,
  value: string
): Edit[] => {
  const start = initializer.getStart(source);
  const comments = commentsIn(source, start, initializer.end);
  const indent = indentAt(source.text, start);
  return [
    { start: name.getStart(source), end: name.end, text: to },
    {
      start,
      end: initializer.end,
      text: `${keptComments(source, comments, indent)}${value}`,
    },
  ];
};

const ordered = (edits: Edit[]): Edit[] =>
  [...edits].sort((a, b) => a.start - b.start || a.end - b.end);

export const applyEdits = (text: string, edits: Edit[]): string => {
  let result = '';
  let copied = 0;
  for (const edit of ordered(edits)) {
    if (edit.start < copied) {
      throw new Error('tinacms codemod: two rewrites overlap.');
    }
    result += text.slice(copied, edit.start) + edit.text;
    copied = edit.end;
  }
  return result + text.slice(copied);
};

export const movedPosition = (pos: number, edits: Edit[]): number => {
  let shift = 0;
  for (const edit of ordered(edits)) {
    if (edit.start > pos) break;
    if (edit.end > pos) return edit.start + shift;
    shift += edit.text.length - (edit.end - edit.start);
  }
  return pos + shift;
};
