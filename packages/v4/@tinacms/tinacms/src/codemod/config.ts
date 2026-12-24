import ts from 'typescript';
import { commentsIn, indentAt, insertProperty, keptComments } from './edits';
import { addFormats } from './collection';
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
import { traceExport } from './trace';
import { follow, peek, walkList } from './walk';

const V4_ONLY = ['rpcUrl', 'projectName'];

const defaultExport = (
  checker: ts.TypeChecker,
  source: ts.SourceFile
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
    const value = constValue(declaration);
    const node = value && unwrap(value);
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
): { call: ts.CallExpression; v4: boolean } => {
  const call = defaultExport(checker, source);
  if (call && ts.isCallExpression(call) && ts.isIdentifier(call.expression)) {
    const from = importOf(checker, call.expression);
    const v3 =
      from?.module === V3_PACKAGE &&
      ['defineConfig', 'defineStaticConfig'].includes(from.imported);
    const v4 = from?.module === V4_PACKAGE && from.imported === 'defineConfig';
    if ((v3 || v4) && editable.has(call.getSourceFile())) return { call, v4 };
  }
  throw new Error(
    `tinacms codemod found no \`defineConfig\` call from \`tinacms\` behind the default export of ${source.fileName}. Export the call as the default, from a file of your project, or pass the config with \`--config <path>\`. No file was written.`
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

const need = (
  pass: Pass,
  expression: ts.Expression | undefined,
  role: 'config' | 'schema',
  what: string
) => {
  const found = expression && follow(pass, expression, role);
  if (found) return found;
  throw new Error(
    `tinacms codemod cannot read ${what}. Write it as an object literal or a \`const\`.`
  );
};

export const walkConfig = (
  pass: Pass,
  source: ts.SourceFile,
  call: ts.CallExpression
) => {
  traceExport(pass, source, 'default');
  const scanned = new Set([source, call.getSourceFile()]);
  for (const file of scanned) {
    pass.files.add(file);
    reportEnvironment(pass, file);
  }
  const unreadable =
    'tinacms codemod cannot read the argument of `defineConfig`. Write it as an object literal or a `const`.';
  const { node: config } = need(
    pass,
    call.arguments[0],
    'config',
    'the argument of `defineConfig`'
  );
  if (!ts.isObjectLiteralExpression(config)) throw new Error(unreadable);
  // An imported options object goes into the browser too.
  if (!scanned.has(config.getSourceFile())) {
    reportEnvironment(pass, config.getSourceFile());
  }
  // The command leaves this object whole, so its call keeps the v3 name.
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
  convertConfig(pass, config);
};

const walkSchema = (pass: Pass, expression: ts.Expression | undefined) => {
  let found = need(pass, expression, 'schema', '`schema`');
  const { node } = found;
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    const from = importOf(pass.project.checker, node.expression);
    const argument = node.arguments[0];
    if (
      from?.module === V3_PACKAGE &&
      from.imported === 'defineSchema' &&
      argument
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
    }
  }
  const schema = found.node;
  if (!ts.isObjectLiteralExpression(schema)) {
    throw new Error(
      'tinacms codemod cannot read `schema`. Write it as an object literal or a `const`.'
    );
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
  if (!collections || !walkList(pass, collections, 'collections')) {
    throw new Error(
      'tinacms codemod cannot read `schema.collections`. Write it as an array or a `const` array.'
    );
  }
  addFormats(pass);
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

// v3 strips one slash from each end of `mediaRoot`.
const stripSlashes = (value: string): string =>
  value.replace(/^\//, '').replace(/\/$/, '');

// An object that the command can read in full.
const wholeObject = (
  pass: Pass,
  property: ts.ObjectLiteralElementLike
): ts.ObjectLiteralExpression | undefined => {
  const value = valueOf(property);
  const node = value && peek(pass, value);
  return node &&
    ts.isObjectLiteralExpression(node) &&
    !hasSpreadOrComputed(node)
    ? node
    : undefined;
};

const quoted = (value: string, quote: string): string => {
  const escaped = JSON.stringify(value).slice(1, -1).replaceAll('\\"', '"');
  return `${quote}${escaped.replaceAll(quote, `\\${quote}`)}${quote}`;
};

/**
 * Reports `media` and the limits in it, and returns the `mediaRoot` to copy
 * onto an added plugin, as source text.
 */
const reportMedia = (
  pass: Pass,
  config: ts.ObjectLiteralExpression
): string | undefined => {
  const property = findProperty(config, 'media');
  if (!property) return undefined;
  const item = (
    node: ts.ObjectLiteralElementLike,
    title: string,
    action: string
  ) => reportSetting(pass, node, 'config', undefined, title, action);

  const media = wholeObject(pass, property);
  const tinaProperty = media && findProperty(media, 'tina');
  const tina = tinaProperty && wholeObject(pass, tinaProperty);
  if (!media || (tinaProperty && !tina)) {
    item(property, 'media', REASONS.unreadableMedia);
    return undefined;
  }
  const accept = findProperty(media, 'accept');
  if (accept) item(accept, 'media.accept', REASONS.accept);
  const readOnly = tina && findProperty(tina, 'static');
  if (readOnly) item(readOnly, 'media.tina.static', REASONS.static);
  if (findProperty(media, 'loadCustomStore')) {
    item(property, 'media', REASONS.customStore);
    return undefined;
  }
  const value = tina && literalValue(tina, 'mediaRoot');
  const root = value && peek(pass, value);
  if (!root || !ts.isStringLiteralLike(root)) {
    item(property, 'media', REASONS.media);
    return undefined;
  }
  const stripped = stripSlashes(root.text);
  item(property, 'media', stripped ? REASONS.media : REASONS.emptyMedia);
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

const convertConfig = (pass: Pass, config: ts.ObjectLiteralExpression) => {
  const mediaRoot = reportMedia(pass, config);

  for (const property of config.properties) {
    const key = propertyName(property)!;
    const value = valueOf(property);
    if (key === 'plugins' || key === 'media' || V4_ONLY.includes(key)) {
      continue;
    }
    if (key === 'schema') {
      walkSchema(pass, value);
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

  if (!findProperty(config, 'plugins')) {
    addPlugins(pass, config, mediaRoot);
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
    // v4 has `build`, and has no `ui` to write a value for.
    const action =
      prefix === 'build'
        ? REASONS.literal('a plain object')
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
