import path from 'node:path';
import ts from 'typescript';
import type { Edit } from './edits';
import type { Item } from './report';

const ADAPTER = '`@tinacms/tinacms/adapters/react`';
const NOT_YET = 'No v4 replacement yet.';
const TINACMS_PACKAGE =
  'Replace it with `@tinacms/tinacms` when no import needs it.';
const OTHER_NAMES = 'Another name of this module has no v4 replacement yet.';
const GENERAL =
  'v4 has no `tinacms` package. Replace this. Admin code, such as a custom field, becomes a v4 plugin (`_docs/plugins.md`).';
const USE_TINA = `\`useTina\` from ${ADAPTER} takes \`{ data, document }\`. v3 takes \`{ query, variables, data }\`. v4 returns \`data\`, \`isEditing\` and \`tinaField\`, and no \`isClient\`.`;
const TINA_FIELD = `\`tinaField\` from ${ADAPTER} takes \`(address, document)\`. v3 takes \`(object, property)\`. v4 returns attributes, not a string. Spread them on the element.`;
const RICH_TEXT = `${ADAPTER} has the names of this module. \`TinaMarkdown\` does not take \`null\` or \`undefined\` as \`content\`. A \`table\` component gets its rows as \`children\`, not as \`tableRows\`.`;

type Entry = (name?: string) => string;

const same =
  (action: string): Entry =>
  () =>
    action;

const reactModule: Entry = (name) => {
  if (name === 'useTina') return USE_TINA;
  if (name === 'tinaField') return TINA_FIELD;
  return name === undefined
    ? `${USE_TINA} ${TINA_FIELD} ${OTHER_NAMES}`
    : NOT_YET;
};

const fieldModule: Entry = (name) => {
  if (name === 'tinaField') return TINA_FIELD;
  return name === undefined ? `${TINA_FIELD} ${OTHER_NAMES}` : NOT_YET;
};

const schemaName = (v4: string) => `Use ${v4} from \`@tinacms/tinacms\`.`;

const TINACMS_NAMES = new Map([
  ['defineConfig', schemaName('`defineConfig`')],
  ['defineStaticConfig', schemaName('`defineConfig`')],
  ['defineSchema', 'Replace the call with its argument.'],
  ['Collection', schemaName('`CollectionSchema`')],
  ['TinaField', schemaName('`FieldDefinition`')],
  [
    'Template',
    'From `@tinacms/tinacms`, use `ArrayTemplateSchema` for a block, `RichTextTemplate` for an embed, and `TemplateSchema` for a collection template.',
  ],
]);

const tinacms: Entry = (name) => TINACMS_NAMES.get(name ?? '') ?? GENERAL;

// The rows of `DEPRECATIONS.md` and `INTEGRATIONS.md`.
const INTERNAL = 'Remove it. v4 has this inside `@tinacms/tinacms`.';
const planned = (name: string) =>
  `No v4 package yet. The plan names it \`${name}\`.`;
const useCli = 'Use the `tinacms` CLI in `@tinacms/tinacms`.';

const PACKAGES: Record<string, string> = {
  '@tinacms/datalayer':
    'Use the Level adapter for your database and the local content plugin in `@tinacms/tinacms`.',
  '@tinacms/metrics': INTERNAL,
  '@tinacms/schema-tools':
    '`@tinacms/tinacms` has the v4 schema types. Some names differ.',
  '@tinacms/scripts': 'No action. It is internal tooling.',
  '@tinacms/vercel-previews': NOT_YET,
  '@tinacms/cli':
    'Install `@tinacms/tinacms` in its place. The `tinacms` command moves with it.',
  '@tinacms/react-modals': 'Use the Headless UI or Radix primitives.',
  '@tinacms/react-screens': 'Use the v4 admin shell in `@tinacms/tinacms`.',
  '@tinacms/sharedctx': 'The v4 store composer replaces it.',
  '@tinacms/toolkit':
    'The v4 admin shell replaces it: `@tinacms/app` and `@tinacms/tinacms/react`.',
  '@tinacms/webpack-helpers': 'Remove it. v4 releases ESM only.',
  '@tinacms/core': INTERNAL,
  '@tinacms/ui': 'The admin UI is in `@tinacms/app`.',
  'react-tinacms-editor': 'Use the v4 rich-text field in `@tinacms/tinacms`.',
  'tina-cloud-next':
    '`@tinacms/tinacms/adapters/next` has the TinaCloud integration.',
  'tina-graphql': 'Change it to `@tinacms/graphql`.',
  'tina-graphql-gateway': 'Use `@tinacms/graphql` or the TinaCloud API.',
  'tina-graphql-gateway-cli': useCli,
  'tina-graphql-helpers': 'Use the types and helpers in `@tinacms/graphql`.',
  'tina-graphql-primitives': 'Use the primitives in `@tinacms/graphql`.',
  'next-tinacms-cloudinary': planned('@tinacms/cloudinary'),
  'next-tinacms-s3': planned('@tinacms/s3'),
  'next-tinacms-dos': planned('@tinacms/digitalocean-spaces'),
  'next-tinacms-azure': planned('@tinacms/azure-blob'),
  'tinacms-clerk': planned('@tinacms/clerk'),
  'tinacms-authjs': planned('@tinacms/authjs'),
  'tinacms-gitprovider-github': planned('@tinacms/gitprovider-github'),
};

const MODULES = new Map<string, Entry>([
  ['tinacms', tinacms],
  ['tinacms/dist/react', reactModule],
  ['tinacms/react', reactModule],
  ['tinacms/tina-field', fieldModule],
  ['tinacms/dist/tina-field', fieldModule],
  ['tinacms/dist/rich-text', same(RICH_TEXT)],
  ['tinacms/dist/rich-text/static', same(RICH_TEXT)],
  ['tinacms/dist/rich-text/prism', same(NOT_YET)],
  ['tinacms/dist/client', same(NOT_YET)],
]);

const GENERATED = 'tina/__generated__';

const packageOf = (specifier: string): string | undefined =>
  Object.keys(PACKAGES).find(
    (name) => specifier === name || specifier.startsWith(`${name}/`)
  );

/** The group of a quoted text in `file`, if it names a v3 module. */
const moduleOf = (
  specifier: string,
  file: string
): { title: string; entry: Entry } | undefined => {
  const known = MODULES.get(specifier);
  if (known) return { title: specifier, entry: known };
  if (specifier.startsWith('tinacms/')) {
    return { title: specifier, entry: same(GENERAL) };
  }
  const name = packageOf(specifier);
  if (name) return { title: name, entry: same(PACKAGES[name]!) };
  const target = specifier.startsWith('.')
    ? path.posix.join(path.posix.dirname(file), specifier)
    : specifier;
  return target.includes(GENERATED)
    ? { title: GENERATED, entry: same(NOT_YET) }
    : undefined;
};

export interface SiteFile {
  file: string;
  /** `undefined` when the command cannot read the file. */
  text: string | undefined;
  edits: Edit[];
}

const replaced = (edits: Edit[], pos: number): boolean =>
  edits.some((edit) => edit.start <= pos && pos < edit.end);

const PARSED = /\.[cm]?[jt]sx?$/;

interface Imported {
  name: string;
  pos: number;
}

/** The names of each static import and re-export, by where its module starts. */
const importedNames = (file: string, text: string): Map<number, Imported[]> => {
  const found = new Map<number, Imported[]>();
  if (!PARSED.test(file)) return found;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const add = (
    specifier: ts.Expression | undefined,
    names: { name: string; node: ts.Node }[]
  ) => {
    if (!specifier || !ts.isStringLiteral(specifier)) return;
    found.set(
      specifier.getStart(source),
      names.map(({ name, node }) => ({ name, pos: node.getStart(source) }))
    );
  };
  const specifiers = (
    elements: ts.NodeArray<ts.ImportSpecifier | ts.ExportSpecifier>
  ) =>
    elements.map((node) => ({
      name: (node.propertyName ?? node.name).text,
      node,
    }));
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      add(node.moduleSpecifier, [
        ...(clause?.name ? [{ name: 'default', node: clause.name }] : []),
        ...(bindings && ts.isNamedImports(bindings)
          ? specifiers(bindings.elements)
          : []),
      ]);
    } else if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause;
      add(
        node.moduleSpecifier,
        clause && ts.isNamedExports(clause) ? specifiers(clause.elements) : []
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

const QUOTED =
  /(['"`])(?=((?:(?:\.{0,2}|[~@#])\/(?:(?!\1).)+|(?:(?!\1)\S)+))\1)/g;

type ReadFile = SiteFile & { text: string };

const sourceItems = ({ file, text, edits }: ReadFile): Item[] => {
  const found = [...text.matchAll(QUOTED)].flatMap((match) => {
    const specifier = match[2]!;
    const module = moduleOf(specifier, file);
    return module && !replaced(edits, match.index)
      ? [{ ...module, specifier, pos: match.index }]
      : [];
  });
  if (!found.length) return [];
  const imports = importedNames(file, text);
  return found.flatMap(({ title, entry, specifier, pos }) => {
    const names = imports.get(pos);
    if (!names?.length) {
      const action = entry();
      return [{ file, pos, kind: 'names', name: specifier, title, action }];
    }
    return names
      .filter((imported) => !replaced(edits, imported.pos))
      .map(({ name }) => ({
        file,
        pos,
        kind: 'import',
        name,
        title,
        action: entry(name),
      }));
  });
};

const V4_OPTION = /^(--(root|config|dry-run|check|help)|-h)(=|$)/;
const DEV_OR_BUILD =
  'v4 has only the `init`, `codegen`, `codemod` and `search` commands. It has no `dev` or `build`. Run `tinacms codegen` when the schema changes. Start the site with its own command. Build it with its own command too.';
const INIT_BACKEND = 'v4 has no `init backend`.';
const SEARCH_INDEX = 'For `search-index`, run `tinacms search reindex`.';
const NO_MOVE = 'v4 has no `move-tina-folder`.';
const ROOT_PATH = 'v4 has no `--rootPath`. Use `--root`.';
const V3_CLI =
  '`@tinacms/cli` is the v3 CLI. Use the `tinacms` command of `@tinacms/tinacms`.';
const DEPENDENCY_LISTS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];
// A shell operator ends a word, as a space does.
const COMMAND =
  /(?<!@tinacms\/)(?<=^|[\s'"`/&|;()<>])tinacms(?=[\s'"`&|;()<>]|$)/g;
const CLI_PACKAGE =
  /(?<=^|[\s'"`/&|;()<>])@tinacms\/cli(@[^\s'"`&|;()<>]+)?(?=[\s'"`&|;()<>]|$)/;
// A runner starts the package. The word after the package is the v3 command.
const CLI_RUN =
  /(?<![^\s&|;()<>])(?:npx|bunx|(?:pnpm|yarn) dlx|npm exec)\s+(?:(?:-y|--yes|-q|--quiet|--)\s+)*@tinacms\/cli(?:@[^\s'"`&|;()<>]+)?(?![^\s&|;()<>])/g;
// The shell drops the quotes around one word alone.
const QUOTED_WORD =
  /(?<![^\s&|;()<>])(['"])([^\s'"`&|;()<>]+)\1(?![^\s&|;()<>])/g;
const NEXT_WORDS = /^\s+([^\s'"`&|;()<>]+)(?:\s+([^\s'"`&|;()<>]+))?/;

const commandAction = (word?: string, then?: string): string | undefined => {
  if (word === 'codegen' || word === 'search') return undefined;
  if (word === 'search-index') return SEARCH_INDEX;
  if (word !== 'init' && word !== 'codemod') return DEV_OR_BUILD;
  if (then === undefined || V4_OPTION.test(then)) return undefined;
  if (word === 'init' && then === 'backend') return INIT_BACKEND;
  if (word === 'codemod' && then === 'move-tina-folder') return NO_MOVE;
  if (/^--rootPath(=|$)/.test(then)) return ROOT_PATH;
  return `v4 does not take \`${then}\` after \`${word}\`.`;
};

/** Empty when the script needs no change. */
const scriptAction = (script: string): string => {
  const words = script.replace(QUOTED_WORD, '$2');
  const nextWords = (match: RegExpExecArray) =>
    NEXT_WORDS.exec(words.slice(match.index + match[0].length));
  const actions = [...words.matchAll(COMMAND)].map((match) => {
    const next = nextWords(match);
    return commandAction(next?.[1], next?.[2]);
  });
  for (const match of words.matchAll(CLI_RUN)) {
    const next = nextWords(match);
    if (next) actions.push(commandAction(next[1], next[2]));
  }
  if (CLI_PACKAGE.test(words)) actions.push(V3_CLI);
  return [...new Set(actions.filter(Boolean))].join(' ');
};

const aliasTarget = (value: string): string | undefined => {
  if (!value.startsWith('npm:')) return undefined;
  const spec = value.slice('npm:'.length);
  const at = spec.lastIndexOf('@');
  return at > 0 ? spec.slice(0, at) : spec;
};

const actionOf = (name: string): string | undefined => {
  if (name === 'tinacms') return TINACMS_PACKAGE;
  return Object.hasOwn(PACKAGES, name) ? PACKAGES[name] : undefined;
};

/** `key` is the name in the list, which an alias can differ from. */
const dependencyAction = (key: string, value: string): string | undefined => {
  // An `npm:` value can also hold only a range or a tag, as `npm:^3.1.0` does.
  const target = aliasTarget(value);
  const name = target && actionOf(target) ? target : key;
  // The v4 `@tinacms/ui` is private. Only a workspace can hold it.
  if (name === '@tinacms/ui' && value.startsWith('workspace:'))
    return undefined;
  const action = actionOf(name);
  if (!action || name === key) return action;
  return `It is an alias of \`${name}\`. ${action}`;
};

const propertiesOf = (node: ts.Node | undefined) =>
  node && ts.isObjectLiteralExpression(node)
    ? node.properties.filter(ts.isPropertyAssignment)
    : [];

const packageItems = ({ file, text }: ReadFile): Item[] => {
  try {
    JSON.parse(text);
  } catch {
    return [
      {
        file,
        pos: 0,
        kind: 'file',
        title: 'invalid `package.json`',
        action: 'This command cannot parse it. Check it by hand.',
      },
    ];
  }
  const source = ts.parseJsonText(file, text);
  const sections = propertiesOf(source.statements[0]?.expression);
  return sections.flatMap((section) => {
    const list = ts.isStringLiteral(section.name) ? section.name.text : '';
    return propertiesOf(section.initializer).flatMap((property): Item[] => {
      const { name, initializer } = property;
      if (!ts.isStringLiteral(name)) return [];
      const at = { file, pos: name.getStart(source), name: name.text };
      const value = ts.isStringLiteral(initializer) ? initializer.text : '';
      if (list === 'scripts') {
        const action = scriptAction(value);
        const title = 'script that names `tinacms`';
        return action ? [{ ...at, kind: 'script', title, action }] : [];
      }
      if (!DEPENDENCY_LISTS.includes(list)) return [];
      const action = dependencyAction(name.text, value);
      return action
        ? [{ ...at, kind: 'dependency', title: name.text, action }]
        : [];
    });
  });
};

const unreadable = (file: string): Item => ({
  file,
  pos: 0,
  kind: 'file',
  title: 'unreadable file',
  action:
    'The command cannot read it. Restore read access. Then run the same command again.',
});

export const siteItems = (files: SiteFile[]): Item[] =>
  files.flatMap(({ file, text, edits }) => {
    if (text === undefined) return [unreadable(file)];
    const items =
      path.posix.basename(file) === 'package.json' ? packageItems : sourceItems;
    return items({ file, text, edits });
  });
