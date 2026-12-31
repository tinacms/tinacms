import ts from 'typescript';
import {
  commentsIn,
  type Edit,
  eolOf,
  keptComments,
  lineStartOf,
} from './edits';
import { addEdits, type Pass, symbolAt, V3_PACKAGE, V4_PACKAGE } from './pass';

interface Wanted {
  imported: string;
  local: string;
}

const TYPE_NAMES = new Set(['CollectionSchema', 'FieldDefinition']);

const declaredNames = (source: ts.SourceFile): Set<string> => {
  const names = new Set<string>();
  const visit = (node: ts.Node) => {
    const name = (node as ts.NamedDeclaration).name;
    if (
      name &&
      ts.isIdentifier(name) &&
      (ts.isVariableDeclaration(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node) ||
        ts.isImportSpecifier(node) ||
        ts.isImportClause(node) ||
        ts.isNamespaceImport(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isEnumDeclaration(node) ||
        ts.isModuleDeclaration(node) ||
        ts.isImportEqualsDeclaration(node))
    ) {
      names.add(name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
};

const aliasFor = (name: string, taken: Set<string>): string => {
  const base = `tina${name[0]!.toUpperCase()}${name.slice(1)}`;
  let alias = base;
  for (let n = 2; taken.has(alias); n += 1) alias = `${base}${n}`;
  return alias;
};

const takenNames = (
  source: ts.SourceFile,
  without: Set<ts.Node>
): Set<string> => {
  const names = declaredNames(source);
  for (const node of without) {
    const name = (node as ts.NamedDeclaration).name;
    if (name && ts.isIdentifier(name)) names.delete(name.text);
  }
  return names;
};

// A type-only import does not exist at run time. It serves only a type.
const usableBindings = (
  declaration: ts.ImportDeclaration,
  imported: string
): ts.ImportSpecifier[] => {
  const clause = declaration.importClause;
  const bindings = clause?.namedBindings;
  if (!bindings || !ts.isNamedImports(bindings)) return [];
  const type = TYPE_NAMES.has(imported);
  return bindings.elements.filter(
    (element) => type || (!clause.isTypeOnly && !element.isTypeOnly)
  );
};

type NamedImport = ts.ImportDeclaration & {
  moduleSpecifier: ts.StringLiteral;
};

const importsFrom = (source: ts.SourceFile) =>
  source.statements.filter(
    (statement): statement is NamedImport =>
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier)
  );

const existingName = (
  source: ts.SourceFile,
  imported: string
): string | undefined =>
  importsFrom(source)
    .filter((declaration) => declaration.moduleSpecifier.text === V4_PACKAGE)
    .flatMap((declaration) => usableBindings(declaration, imported))
    .find((element) => (element.propertyName ?? element.name).text === imported)
    ?.name.text;

export const addImport = (
  pass: Pass,
  source: ts.SourceFile,
  imported: string
): string => {
  const existing = existingName(source, imported);
  if (existing) return existing;
  const taken = declaredNames(source);
  const local = taken.has(imported) ? aliasFor(imported, taken) : imported;
  const additions = pass.additions.get(source) ?? new Map<string, string>();
  pass.additions.set(source, additions.set(imported, local));
  return local;
};

const referencesTo = (
  checker: ts.TypeChecker,
  specifier: ts.ImportSpecifier
): ts.Identifier[] => {
  const symbol = checker.getSymbolAtLocation(specifier.name);
  const found: ts.Identifier[] = [];
  const source = specifier.getSourceFile();
  // A JSDoc type is code to the type checker only in a JavaScript file.
  const javascript = /\.(jsx?|mjs)$/.test(source.fileName);
  const visit = (node: ts.Node) => {
    if (ts.isJSDocLinkLike(node)) return;
    if (ts.isImportDeclaration(node)) {
      // The JSDoc above an import can use the name too.
      if (javascript)
        node.getChildren(source).filter(ts.isJSDoc).forEach(visit);
      return;
    }
    if (
      ts.isIdentifier(node) &&
      node.text === specifier.name.text &&
      (ts.isExportSpecifier(node.parent)
        ? checker.getExportSpecifierLocalTargetSymbol(node.parent)
        : symbolAt(checker, node)) === symbol
    ) {
      found.push(node);
    }
    // `getChildren` gives the JSDoc nodes too. `forEachChild` does not.
    if (javascript) node.getChildren(source).forEach(visit);
    else ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

const removeSpecifiers = (
  source: ts.SourceFile,
  elements: ts.NodeArray<ts.ImportSpecifier>,
  removed: Set<ts.ImportSpecifier>
): Edit[] => {
  const edits: Edit[] = [];
  for (let first = 0; first < elements.length; first += 1) {
    if (!removed.has(elements[first]!)) continue;
    let last = first;
    while (removed.has(elements[last + 1]!)) last += 1;
    const next = elements[last + 1];
    const start = next
      ? elements[first]!.getStart(source)
      : elements[first - 1]!.end;
    const end = next ? next.getStart(source) : elements[last]!.end;
    const comments = commentsIn(source, start, end);
    edits.push({
      start,
      end,
      text: comments.map((c) => `${c}${eolOf(source)}  `).join(''),
    });
    first = last;
  }
  return edits;
};

const declarationText = (
  wanted: Wanted[],
  like: ts.ImportDeclaration | undefined,
  source: ts.SourceFile
): string => {
  const typeOnly = wanted.every(({ imported }) => TYPE_NAMES.has(imported));
  const names = wanted.map((name) => specifierText(name, typeOnly));
  const quote = like?.moduleSpecifier.getText(source)[0] ?? "'";
  const semicolon = !like || like.getText(source).endsWith(';') ? ';' : '';
  return `import ${typeOnly ? 'type ' : ''}{ ${names.join(', ')} } from ${quote}${V4_PACKAGE}${quote}${semicolon}`;
};

const specifierText = ({ imported, local }: Wanted, typeOnly: boolean) => {
  const type = !typeOnly && TYPE_NAMES.has(imported) ? 'type ' : '';
  return `${type}${imported === local ? imported : `${imported} as ${local}`}`;
};

const planImport = (pass: Pass, declaration: NamedImport) => {
  const { checker } = pass.project;

  const bindings = declaration.importClause?.namedBindings;
  const elements =
    bindings && ts.isNamedImports(bindings)
      ? bindings.elements
      : ts.factory.createNodeArray<ts.ImportSpecifier>();
  const removed = new Set<ts.ImportSpecifier>();
  const renames: { specifier: ts.ImportSpecifier; ids: ts.Identifier[] }[] = [];
  for (const specifier of elements) {
    const references = referencesTo(checker, specifier);
    const replaced = references.filter((id) => pass.replaced.has(id));
    if (!replaced.length) continue;
    if (replaced.length === references.length) removed.add(specifier);
    renames.push({ specifier, ids: replaced });
  }
  return { declaration, elements, removed, renames };
};

const isV3Module = (specifier: ts.Expression | undefined): boolean =>
  !!specifier &&
  ts.isStringLiteralLike(specifier) &&
  (specifier.text === V3_PACKAGE ||
    specifier.text.startsWith(`${V3_PACKAGE}/`));

// A comment behind an import stays on its line.
const afterComments = (source: ts.SourceFile, pos: number): number =>
  ts.getTrailingCommentRanges(source.text, pos)?.at(-1)?.end ?? pos;

const migrateFile = (pass: Pass, source: ts.SourceFile) => {
  const wanted: Wanted[] = [...(pass.additions.get(source) ?? [])].map(
    ([imported, local]) => ({ imported, local })
  );
  const declarations = importsFrom(source);
  const v3 = declarations.filter((declaration) =>
    isV3Module(declaration.moduleSpecifier)
  );
  const existing = declarations.find(
    (declaration) =>
      declaration.moduleSpecifier.text === V4_PACKAGE &&
      !declaration.importClause?.isTypeOnly &&
      declaration.importClause?.namedBindings &&
      ts.isNamedImports(declaration.importClause.namedBindings)
  );
  const plans = v3.map((declaration) => planImport(pass, declaration));
  const gone = new Set<ts.Node>(plans.flatMap((plan) => [...plan.removed]));
  const taken = takenNames(source, gone);
  for (const { removed, renames } of plans) {
    for (const { specifier, ids } of renames) {
      const imported = pass.replaced.get(ids[0]!);
      if (!imported) continue;
      const userAlias = specifier.propertyName && specifier.name.text;
      let local =
        existingName(source, imported) ??
        wanted.find((w) => w.imported === imported)?.local;
      if (!local) {
        const preferred =
          userAlias && removed.has(specifier) ? userAlias : imported;
        local = taken.has(preferred) ? aliasFor(imported, taken) : preferred;
        wanted.push({ imported, local });
        taken.add(local);
      }
      for (const id of ids) {
        if (id.text === local) continue;
        const shorthand = ts.isShorthandPropertyAssignment(id.parent);
        addEdits(pass, source, {
          start: id.getStart(source),
          end: id.end,
          text: shorthand ? `${id.text}: ${local}` : local,
        });
      }
    }
  }

  let pending = wanted;
  if (existing && pending.length) {
    const bindings = existing.importClause!.namedBindings as ts.NamedImports;
    const last = bindings.elements.at(-1);
    const at = last ? last.end : bindings.end - 1;
    const names = pending.map((name) => specifierText(name, false));
    addEdits(pass, source, {
      start: at,
      end: at,
      text: `${last ? ', ' : ''}${names.join(', ')}`,
    });
    pending = [];
  }

  for (const plan of plans) {
    const { declaration, elements, removed } = plan;
    const clause = declaration.importClause;
    if (!removed.size) continue;
    const added = pending.length
      ? declarationText(pending, declaration, source)
      : '';
    pending = [];
    const commentsWithin = (start: number, end: number) =>
      keptComments(source, commentsIn(source, start, end), '');
    if (removed.size === elements.length && clause?.name) {
      const comments = commentsWithin(
        clause.name.end,
        clause.namedBindings!.end
      );
      addEdits(pass, source, {
        start: clause.name.end,
        end: clause.namedBindings!.end,
        text: comments && ` ${comments}`,
      });
      if (added) {
        const at = afterComments(source, declaration.end);
        addEdits(pass, source, {
          start: at,
          end: at,
          text: `${eolOf(source)}${added}`,
        });
      }
      continue;
    }
    if (removed.size === elements.length) {
      const start = declaration.getStart(source);
      const rest = /^[ \t]*\r?\n/.exec(source.text.slice(declaration.end));
      const comments = commentsWithin(start, declaration.end);
      const wholeLine =
        !comments &&
        !added &&
        rest &&
        lineStartOf(source.text, start) === start;
      addEdits(pass, source, {
        start,
        end: declaration.end + (wholeLine ? rest[0].length : 0),
        text: comments + added,
      });
      continue;
    }
    addEdits(pass, source, ...removeSpecifiers(source, elements, removed));
    if (added) {
      const at = afterComments(source, declaration.end);
      addEdits(pass, source, {
        start: at,
        end: at,
        text: `${eolOf(source)}${added}`,
      });
    }
  }

  if (!pending.length) return;
  const last = declarations.at(-1);
  const added = declarationText(pending, last, source);
  const at = last ? afterComments(source, last.end) : topOf(source);
  addEdits(pass, source, {
    start: at,
    end: at,
    text: last ? `${eolOf(source)}${added}` : `${added}${eolOf(source)}`,
  });
};

// Below the directives and the comments at the top, and above a JSDoc block that
// stands on the first statement. TypeScript skips a `#!` line by itself.
const topOf = (source: ts.SourceFile): number => {
  const { statements, text } = source;
  let after = 0;
  let first: ts.Statement | undefined;
  for (const statement of statements) {
    const directive =
      ts.isExpressionStatement(statement) &&
      ts.isStringLiteral(statement.expression);
    if (!directive) {
      first = statement;
      break;
    }
    after = statement.end;
  }
  if (!first) return after;
  const comment = ts.getLeadingCommentRanges(text, after)?.at(-1);
  const start = first.getStart(source);
  const documents =
    comment &&
    text.startsWith('/**', comment.pos) &&
    /^[ \t]*(\r?\n)?[ \t]*$/.test(text.slice(comment.end, start));
  return documents ? comment.pos : start;
};

export const migrateImports = (pass: Pass) => {
  for (const source of [...pass.files]) {
    if (!pass.project.editable.has(source)) continue;
    migrateFile(pass, source);
  }
};
