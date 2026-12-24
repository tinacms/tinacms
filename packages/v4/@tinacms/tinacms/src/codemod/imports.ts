import ts from 'typescript';
import {
  commentsIn,
  type Edit,
  eolOf,
  keptComments,
  lineStartOf,
} from './edits';
import { REASONS } from './report';
import {
  addEdits,
  type Pass,
  report,
  symbolAt,
  V3_PACKAGE,
  V4_PACKAGE,
} from './pass';

interface Wanted {
  imported: string;
  local: string;
}

const TYPE_NAMES = new Set(['CollectionSchema']);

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
        ts.isEnumDeclaration(node))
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

// A type-only import does not exist at run time, so it serves only a type.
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
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) return;
    if (
      ts.isIdentifier(node) &&
      node.text === specifier.name.text &&
      (ts.isExportSpecifier(node.parent)
        ? checker.getExportSpecifierLocalTargetSymbol(node.parent)
        : symbolAt(checker, node)) === symbol
    ) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(specifier.getSourceFile());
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

const reportImport = (pass: Pass, node: ts.Node, name: string) =>
  report(pass, node, {
    kind: 'import',
    name,
    title: 'import',
    action: REASONS.v3Import,
  });

// `import('tinacms')`, as code, as a type or in a JSDoc comment.
const importedBy = (node: ts.Node): ts.Expression | undefined => {
  if (ts.isImportTypeNode(node)) {
    return ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
      ? node.argument.literal
      : undefined;
  }
  return ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword
    ? node.arguments[0]
    : undefined;
};

// The v3 package in other places than an `import` statement.
const reportOtherUses = (pass: Pass, source: ts.SourceFile) => {
  const visit = (node: ts.Node) => {
    const specifier = importedBy(node);
    if (specifier && isV3Module(specifier)) {
      reportImport(pass, node, (specifier as ts.StringLiteral).text);
    }
    // `export * from` waits for the site imports.
    if (
      ts.isExportDeclaration(node) &&
      node.exportClause &&
      isV3Module(node.moduleSpecifier)
    ) {
      const { exportClause } = node;
      const names = ts.isNamedExports(exportClause)
        ? exportClause.elements
        : [exportClause];
      for (const name of names) reportImport(pass, name, name.name.text);
    }
    // `forEachChild` skips JSDoc.
    for (const child of node.getChildren(source)) visit(child);
  };
  visit(source);
};

const reportKept = (
  pass: Pass,
  { declaration, elements, removed }: ReturnType<typeof planImport>
) => {
  for (const specifier of elements) {
    if (!removed.has(specifier)) {
      reportImport(pass, specifier, specifier.name.text);
    }
  }
  const clause = declaration.importClause;
  const other =
    clause?.name ??
    (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)
      ? clause.namedBindings.name
      : undefined);
  if (other) reportImport(pass, other, other.text);
  // `import 'tinacms'` and `import {} from 'tinacms'` still need the package.
  else if (!elements.length) {
    reportImport(pass, declaration, declaration.moduleSpecifier.text);
  }
};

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
    reportKept(pass, plan);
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
        addEdits(pass, source, {
          start: declaration.end,
          end: declaration.end,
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
      addEdits(pass, source, {
        start: declaration.end,
        end: declaration.end,
        text: `${eolOf(source)}${added}`,
      });
    }
  }

  if (pending.length) {
    const last = declarations.at(-1);
    const at = last?.end ?? 0;
    const text = declarationText(pending, last, source);
    addEdits(pass, source, {
      start: at,
      end: at,
      text: last ? `${eolOf(source)}${text}` : `${text}${eolOf(source)}`,
    });
  }
};

export const migrateImports = (pass: Pass) => {
  for (const source of [...pass.files]) {
    if (!pass.project.editable.has(source)) continue;
    migrateFile(pass, source);
    reportOtherUses(pass, source);
  }
};
