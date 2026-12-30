import ts from 'typescript';
import { commentsIn, indentAt, insertProperty, keptComments } from './edits';
import { addImport } from './imports';
import type { Project } from './project';
import { REASONS } from './report';
import { V3_OPTIONS } from './v3-options';
import {
  addEdits,
  constValue,
  declarationOf,
  findProperty,
  hasSpreadOrComputed,
  importOf,
  literalValue,
  nameOf,
  type Pass,
  propertyName,
  report,
  reportSetting,
  unwrap,
  V3_PACKAGE,
  V4_PACKAGE,
  valueOf,
} from './pass';
import { allKnown, follow, walkList } from './walk';

const V4_ONLY = ['rpcUrl', 'projectName'];

const defaultExport = (
  checker: ts.TypeChecker,
  source: ts.SourceFile,
  types: ts.TypeNode[]
): ts.Expression | undefined => {
  const module = checker.getSymbolAtLocation(source);
  let symbol =
    module &&
    checker
      .getExportsOfModule(module)
      .find((exported) => exported.name === 'default');
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
    symbol = checker.getAliasedSymbol(symbol);
  }
  let declaration = symbol?.valueDeclaration ?? symbol?.declarations?.[0];
  const seen = new Set<ts.Declaration>();
  while (declaration && !seen.has(declaration)) {
    seen.add(declaration);
    if (ts.isVariableDeclaration(declaration) && declaration.type) {
      types.push(declaration.type);
    }
    const value = constValue(declaration);
    const node = value && unwrap(value, types);
    const id = node && nameOf(checker, node);
    if (!id) return node;
    declaration = declarationOf(checker, id);
  }
  return undefined;
};

/**
 * The `defineConfig` call that the config file exports, from either version of
 * Tina. `codegen` loads the default export, so no other call counts.
 */
export const findDefineConfig = (
  { checker, editable }: Project,
  source: ts.SourceFile
): { call: ts.CallExpression; v4: boolean; types: ts.TypeNode[] } => {
  const types: ts.TypeNode[] = [];
  const call = defaultExport(checker, source, types);
  if (call && ts.isCallExpression(call) && ts.isIdentifier(call.expression)) {
    const from = importOf(checker, call.expression);
    const v3 =
      from?.module === V3_PACKAGE &&
      ['defineConfig', 'defineStaticConfig'].includes(from.imported);
    const v4 = from?.module === V4_PACKAGE && from.imported === 'defineConfig';
    if ((v3 || v4) && editable.has(call.getSourceFile()))
      return { call, v4, types };
  }
  throw new Error(
    `tinacms codemod finds no \`defineConfig\` call from \`tinacms\` behind the default export of ${source.fileName}. Export the call as the default from a file of your project. You can also pass the config with \`--config <path>\`. The command writes no file.`
  );
};

const reportEnvironment = (pass: Pass, source: ts.SourceFile) => {
  const visit = (node: ts.Node) => {
    if (
      (ts.isPropertyAccessExpression(node) ||
        ts.isElementAccessExpression(node)) &&
      node.expression.getText(source) === 'process.env'
    ) {
      report(pass, node, {
        kind: 'config',
        title: node.getText(source),
        action: REASONS.env,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
};

// The last item since `before` says why the command cannot read `what`.
const cannotRead = (
  pass: Pass,
  before: number,
  what: string,
  instead = 'an object literal, or a `const` that holds one'
): Error => {
  const why = pass.items.slice(before).at(-1);
  const start = `tinacms codemod cannot read ${what}.`;
  const rewrite = `Write it as ${instead}.`;
  if (!why) return new Error(`${start} ${rewrite}`);
  const source = pass.project.program.getSourceFile(why.file)!;
  const line = source.getLineAndCharacterOfPosition(why.pos).line + 1;
  const name = why.name === undefined ? '' : ` "${why.name}"`;
  const action = why.action === REASONS.byHand ? rewrite : why.action;
  return new Error(
    `${start} ${action}\n  ${why.file}:${line}  ${why.kind}${name}`
  );
};

const unreadableAt = (pass: Pass, node: ts.Node, what: string): Error => {
  const before = pass.items.length;
  const kind = what.replaceAll('`', '');
  report(pass, node, { kind, title: 'check by hand', action: REASONS.byHand });
  return cannotRead(pass, before, what);
};

const need = (
  pass: Pass,
  expression: ts.Expression | undefined,
  role: 'config' | 'schema',
  what: string
) => {
  const before = pass.items.length;
  const found = expression && follow(pass, expression, role);
  if (found) return found;
  throw cannotRead(pass, before, what);
};

export const walkConfig = (
  pass: Pass,
  source: ts.SourceFile,
  call: ts.CallExpression,
  types: ts.TypeNode[]
) => {
  const scanned = new Set([source, call.getSourceFile()]);
  for (const file of scanned) {
    pass.files.add(file);
    reportEnvironment(pass, file);
  }
  const what = 'the argument of `defineConfig`';
  const argument = call.arguments[0];
  const found = need(pass, argument, 'config', what);
  const config = found.node;
  const known = allKnown(pass, [...types, ...found.types]);
  if (!ts.isObjectLiteralExpression(config)) {
    throw unreadableAt(pass, config, what);
  }
  // An imported options object goes into the browser too.
  if (!scanned.has(config.getSourceFile())) {
    reportEnvironment(pass, config.getSourceFile());
  }
  // The command leaves this object whole. Its call keeps the v3 name.
  if (hasSpreadOrComputed(config)) {
    report(pass, config, {
      kind: 'config',
      title: 'spread or computed key',
      action: REASONS.spread,
    });
    return;
  }
  if (!pass.v4 && ts.isIdentifier(call.expression)) {
    pass.replaced.set(call.expression, 'defineConfig');
  }
  // Other code can read an object that has a name. Nothing goes into it.
  convertConfig(pass, config, unwrap(argument!) === config, known);
};

const walkSchema = (
  pass: Pass,
  expression: ts.Expression | undefined,
  knownAbove: boolean
) => {
  let found = need(pass, expression, 'schema', '`schema`');
  const { node } = found;
  let known = knownAbove && allKnown(pass, found.types);
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    const from = importOf(pass.project.checker, node.expression);
    const argument = node.arguments[0];
    if (
      from?.module === V3_PACKAGE &&
      from.imported === 'defineSchema' &&
      // Another argument can change the schema, so that call stays.
      node.arguments.length === 1
    ) {
      const source = node.getSourceFile();
      pass.replaced.set(node.expression, null);
      const unwrapped = (start: number, end: number) => ({
        start,
        end,
        text: keptComments(
          source,
          commentsIn(source, start, end),
          indentAt(source.text, node.getStart(source))
        ),
      });
      addEdits(
        pass,
        source,
        unwrapped(node.getStart(source), argument.getStart(source)),
        unwrapped(argument.end, node.end)
      );
      found = need(pass, argument, 'schema', '`schema`');
      known &&= allKnown(pass, found.types);
    }
  }
  const schema = found.node;
  if (!ts.isObjectLiteralExpression(schema)) {
    throw unreadableAt(pass, schema, '`schema`');
  }
  if (hasSpreadOrComputed(schema)) {
    report(pass, schema, {
      kind: 'schema',
      title: 'spread or computed key',
      action: REASONS.spread,
    });
    return;
  }
  const property = findProperty(schema, 'collections');
  const collections = property && valueOf(property);
  const before = pass.items.length;
  if (!collections || !walkList(pass, collections, 'collections', known)) {
    const array = 'an array, or a `const` that holds one';
    throw cannotRead(pass, before, '`schema.collections`', array);
  }
  for (const other of schema.properties) {
    const key = propertyName(other);
    if (key && key !== 'collections') {
      reportSetting(pass, other, 'config', undefined, `schema.${key}`);
    }
  }
};

const objectOf = (
  object: ts.ObjectLiteralExpression | undefined,
  key: string
): ts.ObjectLiteralExpression | undefined => {
  const value = object && literalValue(object, key);
  return value && ts.isObjectLiteralExpression(value) ? value : undefined;
};

const writtenOut = (
  object: ts.ObjectLiteralExpression | undefined,
  key: string
): ts.ObjectLiteralExpression | undefined => {
  const value = objectOf(object, key);
  return value && !hasSpreadOrComputed(value) ? value : undefined;
};

// A slash left at the start would make the media URL name another host.
const stripSlashes = (value: string): string => value.replace(/^\/+|\/+$/g, '');

const quoted = (value: string, quote: string): string => {
  const escaped = JSON.stringify(value).slice(1, -1).replaceAll('\\"', '"');
  return `${quote}${escaped.replaceAll(quote, `\\${quote}`)}${quote}`;
};

const writtenMediaRoot = (
  config: ts.ObjectLiteralExpression
): string | undefined => {
  const tina = writtenOut(writtenOut(config, 'media'), 'tina');
  const root = tina && literalValue(tina, 'mediaRoot');
  if (!root || !ts.isStringLiteralLike(root)) return undefined;
  const stripped = stripSlashes(root.text);
  const quote = root.getText().startsWith('"') ? '"' : "'";
  return stripped ? quoted(stripped, quote) : undefined;
};

const addPlugins = (
  pass: Pass,
  config: ts.ObjectLiteralExpression,
  mediaRoot: string | undefined
) => {
  const source = config.getSourceFile();
  const content = addImport(pass, source, 'localContentPlugin');
  const local = addImport(pass, source, 'localMediaPlugin');
  const options = mediaRoot ? `{ mediaRoot: ${mediaRoot} }` : '';
  addEdits(
    pass,
    source,
    ...insertProperty(
      source,
      config,
      `plugins: [${content}(), ${local}(${options})]`
    )
  );
};

const convertConfig = (
  pass: Pass,
  config: ts.ObjectLiteralExpression,
  inCall: boolean,
  known: boolean
) => {
  for (const property of config.properties) {
    const key = propertyName(property)!;
    const value = valueOf(property);
    if (key === 'plugins' || V4_ONLY.includes(key)) {
      continue;
    }
    if (key === 'schema') {
      walkSchema(pass, value, known);
    } else if (key === 'build' || key === 'ui') {
      reportKeys(
        pass,
        property,
        objectOf(config, key),
        key,
        key === 'build' ? ['publicFolder', 'outputFolder'] : []
      );
    } else if (!pass.v4 || V3_OPTIONS.config.has(key)) {
      reportSetting(pass, property, 'config', undefined, key);
    }
  }
  if (!findProperty(config, 'schema')) {
    need(pass, undefined, 'schema', '`schema`');
  }

  if (findProperty(config, 'plugins')) return;
  if (inCall) addPlugins(pass, config, writtenMediaRoot(config));
  else {
    report(pass, config, {
      kind: 'config',
      title: 'no `plugins`',
      action: REASONS.noPlugins,
    });
  }
};

const reportKeys = (
  pass: Pass,
  property: ts.ObjectLiteralElementLike,
  object: ts.ObjectLiteralExpression | undefined,
  prefix: string,
  known: string[]
) => {
  if (!object || hasSpreadOrComputed(object)) {
    const action =
      prefix === 'build'
        ? REASONS.build
        : object
          ? REASONS.spread
          : REASONS.plainObject;
    reportSetting(pass, property, 'config', undefined, prefix, action);
    return;
  }
  // A `ui` with nothing in it is still a setting that v4 lacks.
  if (prefix === 'ui' && !object.properties.length) {
    reportSetting(pass, property, 'config', undefined, prefix, REASONS.delete);
  }
  for (const setting of object.properties) {
    const key = propertyName(setting)!;
    if (!known.includes(key)) {
      reportSetting(pass, setting, 'config', undefined, `${prefix}.${key}`);
    }
  }
};
