import path from 'node:path';
import ts from 'typescript';
import type { Edit } from './edits';
import type { Item } from './report';

const ADAPTER = '`@tinacms/tinacms/adapters/react`';
const NOT_YET = 'No v4 replacement yet.';
const GENERAL =
  'v4 has no `tinacms` package. Replace this. Admin code, such as a custom field, becomes a v4 plugin (`_docs/plugins.md`).';
const USE_TINA = `\`useTina\` from ${ADAPTER} takes \`{ data, document }\`. v3 takes \`{ query, variables, data }\`. It returns \`data\`, \`isEditing\` and \`tinaField\`, and no \`isClient\`.`;
const TINA_FIELD = `\`tinaField\` from ${ADAPTER} takes \`(address, document)\`. v3 takes \`(object, property)\`. It returns attributes, not a string. Spread them on the element.`;
const RICH_TEXT = `${ADAPTER} has the names of this module. \`TinaMarkdown\` does not take \`null\` or \`undefined\` as \`content\`. A \`table\` component gets its rows as \`children\`, not as \`tableRows\`.`;

type Entry = (name?: string) => string;

const same =
  (action: string): Entry =>
  () =>
    action;

const reactModule: Entry = (name) => {
  if (name === 'useTina') return USE_TINA;
  if (name === 'tinaField') return TINA_FIELD;
  const rest = 'Another name of this module has no v4 replacement yet.';
  return name === undefined ? `${USE_TINA} ${TINA_FIELD} ${rest}` : rest;
};

const fieldModule: Entry = (name) => {
  if (name === 'tinaField') return TINA_FIELD;
  const rest = 'Another name of this module has no v4 replacement yet.';
  return name === undefined ? `${TINA_FIELD} ${rest}` : rest;
};

const schemaName = (v4: string) => `Use ${v4} from \`@tinacms/tinacms\`.`;

const TINACMS_NAMES = new Map([
  ['defineConfig', schemaName('`defineConfig`')],
  ['defineStaticConfig', schemaName('`defineConfig`')],
  ['defineSchema', 'Delete the call and keep its argument.'],
  ['Collection', schemaName('`CollectionSchema`')],
  ['TinaField', schemaName('`FieldSchema`')],
  [
    'Template',
    'From `@tinacms/tinacms`, use `ArrayTemplateSchema` for a block, `RichTextTemplate` for an embed, and `TemplateSchema` for a collection template.',
  ],
]);

const tinacms: Entry = (name) => TINACMS_NAMES.get(name ?? '') ?? GENERAL;

// The rows of `DEPRECATIONS.md` and `INTEGRATIONS.md`, and the v3 entry points.
const INTERNAL = 'Remove it. v4 has this inside `@tinacms/tinacms`.';
const planned = (name: string) =>
  `No v4 package yet. The plan names it \`${name}\`.`;
const useCli = 'Use the `tinacms` CLI in `@tinacms/tinacms`.';

const PACKAGES: Record<string, string> = {
  '@tinacms/datalayer':
    'Use the Level adapter for your database and the local content plugin in `@tinacms/tinacms`.',
  '@tinacms/metrics': INTERNAL,
  '@tinacms/schema-tools': 'Use the same export from `@tinacms/tinacms`.',
  '@tinacms/scripts': 'No action. It is internal tooling.',
  '@tinacms/vercel-previews': 'Use the preview helpers in `@tinacms/bridge`.',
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

/** A file that the search reads, with what the run replaces in it. */
export interface SiteFile {
  file: string;
  text: string;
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

// The same quote directly before and after, with no space between: a path.
const QUOTED = /(['"`])(?=((?:(?!\1)\S)+)\1)/g;

const sourceItems = ({ file, text, edits }: SiteFile): Item[] => {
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

const SCRIPT =
  'v4 has no `dev` or `build`. Run `tinacms codegen` when the schema changes. Start and build the site with its own command (`packages/v4/README.md`, "The CLI stays out of the pipeline").';
const DEPENDENCY_LISTS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];
const COMMAND = /(?<=^|[\s'"`/])tinacms(?=[\s'"`]|$)/g;
const V4_COMMAND = /^\s+(init|codegen|codemod|search)(?=[\s'"`]|$)/;

const namesV3Command = (script: string): boolean =>
  [...script.matchAll(COMMAND)].some(
    (match) => !V4_COMMAND.test(script.slice(match.index + match[0].length))
  );

const propertiesOf = (node: ts.Node | undefined) =>
  node && ts.isObjectLiteralExpression(node)
    ? node.properties.filter(ts.isPropertyAssignment)
    : [];

const packageItems = ({ file, text }: SiteFile): Item[] => {
  try {
    JSON.parse(text);
  } catch {
    return [
      {
        file,
        pos: 0,
        kind: 'file',
        title: 'unreadable `package.json`',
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
      if (list === 'scripts') {
        return ts.isStringLiteral(initializer) &&
          namesV3Command(initializer.text)
          ? [
              {
                ...at,
                kind: 'script',
                title: 'script that names `tinacms`',
                action: SCRIPT,
              },
            ]
          : [];
      }
      if (!DEPENDENCY_LISTS.includes(list)) return [];
      const action = name.text === 'tinacms' ? GENERAL : PACKAGES[name.text];
      return action
        ? [{ ...at, kind: 'dependency', title: name.text, action }]
        : [];
    });
  });
};

/** Each v3 module name in quotes, and each v3 script and dependency. */
export const siteItems = (files: SiteFile[]): Item[] =>
  files.flatMap((file) =>
    path.posix.basename(file.file) === 'package.json'
      ? packageItems(file)
      : sourceItems(file)
  );
