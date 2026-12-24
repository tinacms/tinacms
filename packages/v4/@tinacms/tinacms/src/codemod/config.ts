import path from 'node:path';
import ts from 'typescript';
import { stripLiteral, stripSlashes } from './collection';
import { commentsIn, indentAt, insertProperty, keptComments } from './edits';
import { addImport } from './imports';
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
  stringOf,
  unwrap,
  V3_PACKAGE,
  V4_PACKAGE,
  valueOf,
} from './pass';
import { follow, walkList } from './walk';

const V4_ONLY = ['rpcUrl', 'projectName'];

/**
 * The `defineConfig` call that the config file exports, from either version of
 * Tina. `codegen` loads the default export, so another call does not count.
 */
export const findDefineConfig = (
  checker: ts.TypeChecker,
  source: ts.SourceFile
): { call: ts.CallExpression; v4: boolean } | undefined => {
  const calls = new Map<ts.Node, { call: ts.CallExpression; v4: boolean }>();
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const from = importOf(checker, node.expression);
      const v3 =
        from?.module === V3_PACKAGE &&
        ['defineConfig', 'defineStaticConfig'].includes(from.imported);
      const v4 =
        from?.module === V4_PACKAGE && from.imported === 'defineConfig';
      if (v3 || v4) calls.set(node, { call: node, v4 });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  const exported = source.statements.find(ts.isExportAssignment)?.expression;
  let node = exported && unwrap(exported);
  const id = node && nameOf(checker, node);
  if (id) {
    const declaration = declarationOf(checker, id);
    const value = declaration && constValue(declaration);
    node = value && unwrap(value);
  }
  const found = node && calls.get(node);
  if (found) return found;
  if (calls.size > 1) {
    throw new Error(
      `tinacms codemod cannot tell which \`defineConfig\` call ${source.fileName} exports. Make it the default export.`
    );
  }
  return calls.values().next().value;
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

// Follows a value that the walk cannot do without.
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
  pass.files.add(source);
  reportEnvironment(pass, source);
  if (!pass.v4 && ts.isIdentifier(call.expression)) {
    pass.replaced.set(call.expression, 'defineConfig');
  }
  const found = need(
    pass,
    call.arguments[0],
    'config',
    'the argument of `defineConfig`'
  );
  if (found === 'left') {
    pass.replaced.delete(call.expression as ts.Identifier);
    return;
  }
  const config = found.node;
  if (!ts.isObjectLiteralExpression(config)) {
    throw new Error(
      'tinacms codemod cannot read the argument of `defineConfig`. Write it as an object literal or a `const`.'
    );
  }
  if (hasSpreadOrComputed(config)) {
    pass.replaced.delete(call.expression as ts.Identifier);
    report(pass, config, {
      kind: 'config',
      title: 'spread or computed key',
      action: REASONS.spread,
    });
    return;
  }
  convertConfig(pass, config);
};

const walkSchema = (pass: Pass, expression: ts.Expression | undefined) => {
  let found = need(pass, expression, 'schema', '`schema`');
  if (found === 'left') return;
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
      if (found === 'left') return;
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
  }
  const property = findProperty(schema, 'collections');
  const collections = property && valueOf(property);
  if (!collections || !walkList(pass, collections, 'collections')) {
    throw new Error(
      'tinacms codemod cannot read `schema.collections`. Write it as an array or a `const` array.'
    );
  }
  for (const other of schema.properties) {
    const key = propertyName(other);
    if (key && key !== 'collections') {
      reportSetting(pass, other, 'config', undefined, `schema.${key}`);
    }
  }
};

// The admin folder that v3 built. `undefined` when `build` does not say it,
// because a guess can name a folder that a person must keep.
const adminFolder = (
  build: ts.ObjectLiteralExpression | undefined
): string | undefined => {
  if (!build || hasSpreadOrComputed(build)) return undefined;
  const [publicFolder, outputFolder] = ['publicFolder', 'outputFolder'].map(
    (name) => {
      const value = stringOf(build, name);
      return value === undefined ? undefined : stripSlashes(value);
    }
  );
  // v3 takes './' as the root for `publicFolder`.
  if (publicFolder === undefined || !outputFolder) return undefined;
  const folder = path.posix.join(publicFolder, outputFolder);
  return folder === '.' || folder.split('/').includes('..')
    ? undefined
    : folder;
};

const reportMediaRoot = (pass: Pass, node: ts.Node) =>
  report(pass, node, {
    kind: 'config',
    title: 'media.mediaRoot',
    action: REASONS.mediaRoot,
  });

// True when the argument of `localMediaPlugin` can set a root but `uploads`.
const hasOwnRoot = (
  checker: ts.TypeChecker,
  argument: ts.Expression
): boolean => {
  let node = unwrap(argument);
  const id = nameOf(checker, node);
  if (id) {
    const declaration = declarationOf(checker, id);
    const value = declaration && constValue(declaration);
    if (!value) return true;
    node = unwrap(value);
  }
  if (!ts.isObjectLiteralExpression(node) || hasSpreadOrComputed(node)) {
    return true;
  }
  return (
    !!findProperty(node, 'mediaRoot') &&
    stringOf(node, 'mediaRoot') !== 'uploads'
  );
};

// The Vite plugin needs the same root as each `localMediaPlugin` in `plugins`,
// also one behind a condition or a `const`.
const checkMediaPlugins = (pass: Pass, plugins: ts.Expression) => {
  const { checker } = pass.project;
  const seen = new Set<ts.Node>();
  const visit = (node: ts.Node) => {
    if (seen.has(node)) return;
    seen.add(node);
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const from = importOf(checker, node.expression);
      const [argument] = node.arguments;
      if (
        from?.module === V4_PACKAGE &&
        from.imported === 'localMediaPlugin' &&
        argument &&
        hasOwnRoot(checker, argument)
      ) {
        reportMediaRoot(pass, node);
      }
    }
    if (ts.isIdentifier(node)) {
      const declaration = declarationOf(checker, node);
      const value = declaration && constValue(declaration);
      if (value) visit(value);
    }
    ts.forEachChild(node, visit);
  };
  visit(plugins);
};

const convertConfig = (pass: Pass, config: ts.ObjectLiteralExpression) => {
  const source = config.getSourceFile();
  // The argument of a v4 `defineConfig` is a v4 node: report, do not edit.
  const v4Node = pass.v4;
  const plugins = findProperty(config, 'plugins');
  const media = findProperty(config, 'media');
  const buildValue = literalValue(config, 'build');
  const build =
    buildValue && ts.isObjectLiteralExpression(buildValue)
      ? buildValue
      : undefined;
  let moved: ts.ObjectLiteralElementLike | undefined;
  let mediaRoot: string | undefined;
  if (findProperty(config, 'build')) pass.build = adminFolder(build);

  if (media) {
    const reason = mediaProblem(config, build);
    if (reason || plugins || v4Node) {
      report(pass, media, {
        kind: 'config',
        title: 'media',
        action: reason ?? REASONS.media,
      });
    } else {
      const root = movableRoot(config)!;
      mediaRoot = stripLiteral(root, source);
      moved = media;
      if (stripSlashes(root.text) !== 'uploads') reportMediaRoot(pass, media);
    }
  }
  const pluginList = plugins && valueOf(plugins);
  if (pluginList) checkMediaPlugins(pass, pluginList);

  for (const property of config.properties) {
    const key = propertyName(property)!;
    const value = valueOf(property);
    if (key === 'plugins' || key === 'media' || V4_ONLY.includes(key)) {
      continue;
    }
    if (key === 'schema') {
      walkSchema(pass, value);
    } else if (key === 'build') {
      reportKeys(pass, property, build, 'build', [
        'publicFolder',
        'outputFolder',
      ]);
    } else if (key === 'ui') {
      const ui = literalValue(config, 'ui');
      reportKeys(
        pass,
        property,
        ui && ts.isObjectLiteralExpression(ui) ? ui : undefined,
        'ui',
        []
      );
    } else if (!pass.v4 || V3_OPTIONS.config.has(key)) {
      reportSetting(pass, property, 'config', undefined, key);
    }
  }
  if (!findProperty(config, 'schema'))
    need(pass, undefined, 'schema', '`schema`');

  if (!plugins && !v4Node) {
    const content = addImport(pass, source, 'localContentPlugin');
    const local = addImport(pass, source, 'localMediaPlugin');
    const options = mediaRoot ? `{ mediaRoot: ${mediaRoot} }` : '';
    const plugins = `plugins: [${content}(), ${local}(${options})]`;
    if (!moved) {
      addEdits(pass, source, ...insertProperty(source, config, plugins));
      return;
    }
    // `plugins` takes the place of `media`.
    const start = moved.getStart(source);
    const comments = commentsIn(source, start, moved.end);
    addEdits(pass, source, {
      start,
      end: moved.end,
      text:
        keptComments(source, comments, indentAt(source.text, start)) + plugins,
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
    reportSetting(
      pass,
      property,
      'config',
      undefined,
      prefix,
      REASONS.literal('a plain object')
    );
    return;
  }
  for (const setting of object.properties) {
    const key = propertyName(setting)!;
    if (!known.includes(key)) {
      reportSetting(pass, setting, 'config', undefined, `${prefix}.${key}`);
    }
  }
};

const movableRoot = (
  config: ts.ObjectLiteralExpression
): ts.StringLiteralLike | undefined => {
  const media = literalValue(config, 'media');
  if (!media || !ts.isObjectLiteralExpression(media)) return undefined;
  const tina = literalValue(media, 'tina');
  if (!tina || !ts.isObjectLiteralExpression(tina)) return undefined;
  const root = literalValue(tina, 'mediaRoot');
  return root && ts.isStringLiteralLike(root) ? root : undefined;
};

// Why `media` cannot move onto `localMediaPlugin`. `undefined` means it can.
const mediaProblem = (
  config: ts.ObjectLiteralExpression,
  build: ts.ObjectLiteralExpression | undefined
): string | undefined => {
  const media = literalValue(config, 'media');
  if (!media || !ts.isObjectLiteralExpression(media)) return REASONS.media;
  if (findProperty(media, 'loadCustomStore')) return REASONS.customStore;
  const root = movableRoot(config);
  if (!root) return REASONS.media;
  if (!stripSlashes(root.text)) return REASONS.emptyMedia;
  const tina = literalValue(media, 'tina') as ts.ObjectLiteralExpression;
  const only = (object: ts.ObjectLiteralExpression, keys: string[]) =>
    !hasSpreadOrComputed(object) &&
    object.properties.every((p) => keys.includes(propertyName(p)!));
  const publicFolder = stringOf(tina, 'publicFolder');
  return only(media, ['tina']) &&
    only(tina, ['mediaRoot', 'publicFolder']) &&
    publicFolder !== undefined &&
    build &&
    publicFolder === stringOf(build, 'publicFolder')
    ? undefined
    : REASONS.media;
};
