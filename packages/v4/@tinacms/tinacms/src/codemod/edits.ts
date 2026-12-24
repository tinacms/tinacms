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

/** Comments inside a range that is about to be deleted or replaced. */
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

const commentBlock = (
  source: ts.SourceFile,
  comments: string[],
  indent: string
): string =>
  comments.map((comment) => `${comment}${eolOf(source)}${indent}`).join('');

/** Removes a property and its comma. Comments outside it and inside it stay. */
export const removeProperty = (
  source: ts.SourceFile,
  property: ts.ObjectLiteralElementLike
): Edit => {
  const { text } = source;
  const start = property.getStart(source);
  const comma = /^[ \t]*,/.exec(text.slice(property.end));
  let end = property.end + (comma?.[0].length ?? 0);
  const inner = commentsIn(source, start, property.end);
  const lineStart = lineStartOf(text, start);
  const startsLine = text.slice(lineStart, start).trim() === '';
  const rest = /^[ \t]*(\r?\n)/.exec(text.slice(end));
  if (inner.length) {
    return {
      start,
      end,
      text: commentBlock(source, inner, indentAt(text, start)).trimEnd(),
    };
  }
  if (startsLine && rest) {
    return { start: lineStart, end: end + rest[0].length, text: '' };
  }
  const siblings = (property.parent as ts.ObjectLiteralExpression).properties;
  const previous = siblings[siblings.indexOf(property) - 1];
  if (!comma && previous && !commentsIn(source, previous.end, start).length) {
    return { start: previous.end, end, text: '' };
  }
  end += /^[ \t]*/.exec(text.slice(end))?.[0].length ?? 0;
  return { start, end, text: '' };
};

/** Adds `added` to an object literal, after `after` or after its last property. */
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
  const comma = /^\s*,/.exec(text.slice(anchor.end));
  let at = anchor.end + (comma?.[0].length ?? 0);
  const multiline = text
    .slice(object.getStart(source), object.end)
    .includes('\n');
  if (!multiline) {
    return [{ start: at, end: at, text: comma ? ` ${added},` : `, ${added}` }];
  }
  const edits: Edit[] = comma
    ? []
    : [{ start: anchor.end, end: anchor.end, text: ',' }];
  at += /^[ \t]*(\/\/[^\r\n]*|\/\*.*?\*\/[ \t]*)?/.exec(text.slice(at))![0]
    .length;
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
