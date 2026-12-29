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
