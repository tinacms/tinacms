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

/** Comments inside a range that the caller deletes or replaces. */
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

/** Removes a property and its comma. `inner` comments are those inside it. */
export const removeProperty = (
  source: ts.SourceFile,
  property: ts.ObjectLiteralElementLike,
  inner = commentsIn(source, property.getStart(source), property.end)
): Edit => {
  const { text } = source;
  let start = property.getStart(source);
  const comma = commaAfter(source, property.end);
  let end = property.end + (comma ?? 0);
  const lineStart = lineStartOf(text, start);
  const startsLine = text.slice(lineStart, start).trim() === '';
  const rest = /^[ \t]*(\r?\n)/.exec(text.slice(end));
  const comments = [...inner, ...commentsIn(source, property.end, end)];
  if (comments.length) {
    return {
      start,
      end,
      text: keptComments(source, comments, indentAt(text, start)),
    };
  }
  if (startsLine && rest) {
    return { start: lineStart, end: end + rest[0].length, text: '' };
  }
  if (comma !== undefined) end += /^[ \t]*/.exec(text.slice(end))![0].length;
  else while (/[ \t]/.test(text[start - 1]!)) start -= 1;
  return { start, end, text: '' };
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
  at +=
    /^[ \t]*(\/\/[^\r\n]*|\/\*[^*\r\n]*\*+(?:[^/*\r\n][^*\r\n]*\*+)*\/[ \t]*)/.exec(
      text.slice(at)
    )?.[0].length ?? 0;
  const indent = indentAt(text, anchor.getStart(source));
  edits.push({
    start: at,
    end: at,
    text: `${eolOf(source)}${indent}${added},`,
  });
  return edits;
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

/** Where a position of the original text lands once `edits` are applied. */
export const movedPosition = (pos: number, edits: Edit[]): number => {
  let shift = 0;
  for (const edit of ordered(edits)) {
    if (edit.start > pos) break;
    if (edit.end > pos) return edit.start + shift;
    shift += edit.text.length - (edit.end - edit.start);
  }
  return pos + shift;
};
