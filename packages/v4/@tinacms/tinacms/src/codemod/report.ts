export interface Item {
  file: string;
  pos: number;
  kind: string;
  name?: string;
  title: string;
  action: string;
}

const NOT_YET = 'Not in v4 yet.';
const DELETE = 'Delete it.';
const AUTH = 'Use a v4 auth plugin (`_docs/auth-plugins.md`).';
const CALLBACK = 'No v4 equivalent. Write a plugin (`_docs/plugins.md`).';
const SEARCH = 'Use `defineSearchPlugin` or `tinaCloud({ search })`.';
const CLOUD =
  'Add `const clientId = <your value>`. Add `const isLocal = !clientId`. In `plugins`, write the local plugin calls as `...(isLocal ? [<those calls>] : [tinaCloud({ clientId })])`. Keep each call and its options. If you have no `plugins`, this command adds the calls or lists what to add. Then delete these. v4 takes no token or branch here.';
const COLLECTION_DEFAULT =
  'Set `defaultValue` on each field, as a plain value. v4 fills a new document from those.';

const MEDIA = [
  'v4 sets media on its plugins. Do these in order.',
  '(1) Give `localMediaPlugin` and `tinaLocalDataLayerVitePlugin` the `mediaRoot` from here, with no slash at its ends. This command gives it only to a `localMediaPlugin` that it adds itself. It does so only when it can read the value. If `mediaRoot` is empty, choose a folder. v4 needs one.',
  '(2) v4 keeps media under `build.publicFolder`. Move image files there if they are in another place.',
  '(3) v4 stores the path inside that folder, such as `hero.jpg`. A v3 document holds `/uploads/hero.jpg` or a full URL. Update the image paths in your documents. Check your site code.',
  '(4) `localMediaPlugin` and `tinaCloud` have no setting for `static`, `accept` or `loadCustomStore`. If you use one of these, write a media plugin (`_docs/media-plugins.md`). Without it, editors can upload, move and delete files.',
  '(5) Delete `media` last.',
].join(' ');

export const NO_SUCH_SETTING = 'v4 has no such setting.';

export const ACTIONS: Record<string, string> = {
  clientId: CLOUD,
  token: CLOUD,
  branch: CLOUD,
  authProvider: AUTH,
  admin: AUTH,
  contentApiUrlOverride:
    'v4 does not call a v3 GraphQL API. `localContentPlugin({ url })` takes the address of a v4 content API. Set up that API first.',
  search: SEARCH,
  searchable: SEARCH,
  cmsCallback: CALLBACK,
  formifyCallback: CALLBACK,
  documentCreatorCallback: CALLBACK,
  'ui.allowedActions':
    'Write `allowedActions` beside `ui`. If it is there already, add to it. `create` becomes `canCreate`. `delete` becomes `canDelete`. `createFolder` becomes `canCreateFolder`. `createNestedFolder` becomes `canCreateNestedFolder`. Then delete this.',
  'ui.router': 'Set `preview` on `<TinaAdmin>` in `tina/admin.tsx`.',
  'ui.beforeSubmit': 'Use a collection hook with `defineHook`.',
  'ui.filename': NOT_YET,
  'ui.global': NOT_YET,
  match: NOT_YET,
  indexes: NOT_YET,
  frontmatterFormat: NOT_YET,
  frontmatterDelimiters: NOT_YET,
  defaultItem: COLLECTION_DEFAULT,
  'ui.defaultItem': COLLECTION_DEFAULT,
  media: MEDIA,
};

const PLUGIN_HOOKS =
  'On a field plugin, `parse` turns the stored value into the form value. `serialize` turns the form value into the stored one. Declare the one that you need, or use a collection hook.';
const DEFAULT_VALUE =
  'Write it as `defaultValue` at the top level. Use a plain value in the form v4 stores. That is markdown text for rich-text. It is a path in the media root for an image. It is an object for an object field. v4 does not call a function. Write the value that it returns. Leave out a value that is new each time, such as the date.';

export const FIELD_ACTIONS = new Map(
  Object.entries({
    isTitle: 'Delete it. v4 titles a document by its field named `title`.',
    toolbarOverride: 'Use `overrides: { toolbar: [ … ] }`.',
    searchable: SEARCH,
    uploadDir: NOT_YET,
    accept: NOT_YET,
    parser: NOT_YET,
    uid: NOT_YET,
    nameOverride: NOT_YET,
    indexed: DELETE,
    templateKey:
      "v4 always stores the block's name under `_template`. Existing blocks need that key.",
    'ui.defaultValue': DEFAULT_VALUE,
    'ui.defaultItem': DEFAULT_VALUE,
    'ui.hidden': 'Write it as `hidden` at the top level. Then delete this.',
    'ui.validate':
      'Use `required`, `min`, `max`, `pattern` or a custom validator in `validators`.',
    'ui.component': 'Register a field plugin. Use its type.',
    'ui.parse': PLUGIN_HOOKS,
    'ui.format': PLUGIN_HOOKS,
    'ui.dateFormat': NOT_YET,
    'ui.timeFormat': NOT_YET,
    'ui.collectionFilter': NOT_YET,
    'ui.optionComponent': NOT_YET,
    'ui.colorFormat': NOT_YET,
    'ui.widget': NOT_YET,
    'ui.width': NOT_YET,
    'ui.colors': NOT_YET,
    'ui.visualSelector': DELETE,
    'ui.itemProps': DELETE,
    'ui.previewSrc': DELETE,
    'ui.min': DELETE,
    'ui.max': DELETE,
  })
);

const NEW_VALUE =
  'v4 does not call a function. Write the value that it returns. Leave out a value that is new each time, such as the date. Then delete this.';
const CONST_TYPE =
  'In a `const` with no type, first give the `const` its v4 type: `FieldDefinition` for a field, `ArrayTemplateSchema` for a block.';
const limit = (name: string, note?: string) =>
  [`Use \`${name}(n)\` in \`validators\`.`, note, 'Then delete this.']
    .filter(Boolean)
    .join(' ');

export const ARRAY_ACTIONS = new Map(
  Object.entries({
    'ui.itemProps': `With \`fields\`, write \`itemLabel\` at the top level. With \`templates\`, write \`itemLabel\` on each template. It is a function that returns the label text. Give its parameter no type. With \`of\`, write nothing. ${CONST_TYPE} Then delete this.`,
    'ui.visualSelector': `With \`templates\`, write \`picker\` at the top level: \`'grid'\` for \`true\`, \`'list'\` for \`false\`. ${CONST_TYPE} Then delete this.`,
    'ui.defaultItem': `With \`fields\`, write \`defaultItem\` at the top level, a plain object. With \`templates\`, write it on the block template that it fills. With \`of\`, write one plain value at the top level. Use the form v4 stores. ${NEW_VALUE}`,
    'ui.defaultValue': `Write it as \`defaultValue\` at the top level, a plain list in the form v4 stores. ${NEW_VALUE}`,
    'ui.min': limit(
      'min',
      'It accepts an empty list. If the list must have an item, also use `required()` there.'
    ),
    'ui.max': limit('max'),
    'ui.component':
      'Delete `group-list`, `blocks` or `list`. For another component, register a field plugin. Use its type.',
  })
);

export const TEMPLATE_ACTIONS = new Map(
  Object.entries({
    match: NOT_YET,
    nameOverride: NOT_YET,
    'ui.defaultItem':
      'Move it to the top level of the template, as a plain object in the form v4 stores. v4 fills a new document or block from it. v4 does not call a function. Write the object that it returns. Leave out a value that is new each time, such as the date.',
    'ui.previewSrc':
      'On a block, move the image into the media root. Set `previewImage` to its path there. On any other template, delete it.',
    'ui.itemProps':
      'On a block, write `itemLabel`, a function that returns the label. On any other template, delete it.',
  })
);

const OTHER_CODE = 'Other code can read this.';

export const OBJECT_HEADINGS = {
  const: `${OTHER_CODE} Search for its name. Then search for the name of each object that holds it.`,
  'default export': `${OTHER_CODE} Find the files that import this file. Check how they use its default export.`,
};

export const REASONS = {
  spread: 'Write the settings out. Then run again.',
  unresolved: 'The command cannot resolve the name. Check the import.',
  outside:
    'The command does not edit this code. Move it into a file of the project that the command edits. You can also ask its package for a v4 version.',
  missingType: 'Register a field plugin with that type, or remove the field.',
  plainValues: 'Write `type` and `list` as plain values. Then run again.',
  spreadField:
    'This command does not read a spread. The object that it spreads can change too. Write the settings out. Then run again. If all of them are v4 settings, leave this.',
  twice: 'Keep one. Then run again.',
  options:
    "Write `type: 'select'` and options of the form `{ value, label }`. v4 has no icon here. It takes no empty value.",
  emptyOption:
    'v4 reads an empty value as no value. An optional select has its own "None". If this option means "no choice", delete it. If not, give it another value. Then change that value in your documents. Check your site code. Then run again.',
  list: "v4 has no `list` setting. It reads this as a single value. The command converts a list of strings, numbers, booleans, dates or images only in one case. It has no settings except `type`, `name`, `label`, `description`, `required` and `list`. Its `name` is a string in place. Write `type: 'array'`. For single values, write `of` with the type and a name. Write `options`, `collections`, `overrides` and `multiline` in the `of`. A string with `options` has `type: 'select'` there. If the list has `required: true`, also write `validators: [required()]` in the `of`. Write the other settings on the array. An `of` takes no `templates`. For rich-text with `templates`, `_docs/codemod.md` has the steps. For objects, write `fields` or `templates` on the array. Then delete `list`. `_docs/codemod.md` has an example. Then run again. The next run converts or lists the settings in `ui`.",
  embed:
    "v4 needs both on an embed. v3 uses the name for both. Write `key: '<name>'` and `label: '<name>'` when they are missing. Each embed of a field needs its own `key`.",
  objectTemplates:
    "v4 has blocks only in a list. Write it with `type: 'array'`, or use `fields`.",
  readOnly:
    'v4 takes no read-only array. Write `satisfies FieldDefinition` in place of `as const`. On a list of fields, write `satisfies FieldDefinition[]`. On a block, write `satisfies ArrayTemplateSchema`. On a list of blocks, write `satisfies ArrayTemplateSchema[]`. Then run again.',
  required:
    'Use the `required()` validator in `validators` when it applies. On an array of single values, also use it in the `of`. Then delete this.',
  requiredBeside: 'Check that `validators` has `required()`. Then delete this.',
  v4Text:
    'v3 shows this text, not the one at the top level. Put the text that editors must see at the top level. Then delete this.',
  v4Flag: 'v4 reads the one at the top level. Check it. Then delete this.',
  inOf: 'An `of` names this object, or an object that holds it. The command does not change what an `of` names. v4 takes only a single value in an `of`. For an object, first copy its other settings to the array. Write `required()` in `validators`. Write `ui.itemProps` as `itemLabel`, a function that returns the label text. Write `ui.defaultItem` as `defaultItem`, a plain object. v4 does not call a function. Write the object that it returns. With `fields`, write `itemLabel` and `defaultItem` on the array. With `templates`, write them on each block template, never on the array. Then delete the `of`. Write `fields` on the array, with the fields of the object. For blocks, write `templates` on the array. A list of fields can use the same single value. Then first write a copy in its own `const`. Use the copy as the `of`. Change only the copy. Then run again. The command then converts the field. In the `of`, write the v4 settings by hand. `_docs/codemod.md` has them. v4 takes no `description`, `hidden` or `templates` there. Write `description` and `hidden` on the array. Give a `const` that is an `of` no type. End it with `satisfies FieldDefinition`. Do not write `FieldDefinition` as its type, also when the list says so for the import. Leave this if the `of` is a single value with no type `TinaField` and only settings that v4 takes there. If the `of` reads only one value from this object, write that value there.',
  isBody:
    "Keep it. v4 reads it. Only the type for rich-text has it. Use `type: 'rich-text'`, or a cast to `FieldDefinition`.",
  unknownType:
    'v4 needs other settings here. The command does not know if each type around this field takes them. Look at the field and its list. Look at each object, template and collection that holds it. Look at the schema and the config too. Check the casts at each use. Write the v4 type there, from `@tinacms/tinacms`. Use `FieldDefinition` for a field and `CollectionSchema` for a collection. Use `TinaSchema` for the schema and `TinaConfig` for the config. For a list, add `[]` to the type of its entries. For a template, write `TemplateSchema` in a collection. Write `RichTextTemplate` in rich-text, or `ArrayTemplateSchema` in an array. Write the v4 type in place of a cast to `any` or `unknown`. An embed also needs `key` and `label`. Then run again.',
  byHand: 'This command cannot read this code.',
  unseen:
    'This command cannot read the fields of this one. Check that they have only v4 settings.',
  delete: DELETE,
  label: 'v4 takes a string here.',
  emptyPath:
    'v4 needs a folder. Move the documents into one. Then update the references and site code that name the old paths.',
  slash: 'Remove the slash from each end. v4 does not strip it.',
  unreadPath:
    'This command cannot read the value. v4 does not strip a slash at an end. Check that the value has none.',
  format:
    "The local content plugin reads md, mdx and json. Convert the documents to one of these. Write that format here. To keep YAML, name the files `.yaml`. Then write `format: 'yaml'`. Also give `tinaLocalDataLayerVitePlugin` your own adapter in `formatAdapters`. If you already do, leave this.",
  noPlugins:
    "v4 needs `plugins`. The command adds none here, because another config can read this object. If another config spreads this object, first write that config's own `plugins` after the spread. Then add `plugins: [localContentPlugin(), localMediaPlugin()]` here. Import both from `@tinacms/tinacms`.",
  noFormat:
    "The v3 default is `md`. v4 has no default. Another collection can take its format from this one, as `{ format: 'mdx', ...Post }` or `Post.format ?? 'mdx'` does. Give that one its own literal `format` first, after any `...Post`. Then write `format: 'md'` here.",
  build:
    'v4 takes only `publicFolder` and `outputFolder` in `build`. Check that it holds nothing else.',
  plainObject: 'Write it as a plain object. Then run again.',
  env: 'v4 also loads the config in the browser. Use what your bundler exposes there. Only expose public values in the browser. Keep tokens and other secrets on the server. This list covers only the files that hold the config. Check the files that the config imports too.',
};

export interface Place {
  path: string;
  line: number;
  column: number;
}

export const formatReport = (
  items: Item[],
  locate: (at: { file: string; pos: number }) => Place
): string => {
  const groups = new Map<string, Map<string, { text: string; at: Place }>>();
  const placed = items
    .map((item) => ({ item, at: locate(item) }))
    .sort(
      (a, b) =>
        a.at.path.localeCompare(b.at.path) ||
        a.at.line - b.at.line ||
        a.at.column - b.at.column
    );
  for (const { item, at } of placed) {
    const heading = item.action ? `${item.title}: ${item.action}` : item.title;
    const places =
      groups.get(heading) ?? new Map<string, { text: string; at: Place }>();
    const name = item.name === undefined ? '' : ` "${item.name}"`;
    const text = `${item.kind}${name}`;
    places.set(`${item.file}:${item.pos}:${text}`, { text, at });
    groups.set(heading, places);
  }
  return [...groups]
    .map(([heading, places]) => {
      const lines = [...places.values()].map(({ text, at }) => ({
        short: `  ${at.path}:${at.line}  ${text}`,
        long: `  ${at.path}:${at.line}:${at.column}  ${text}`,
      }));
      // Two entries can share a line. Only the column tells them apart.
      const shared = (short: string) =>
        lines.filter((line) => line.short === short).length > 1;
      return [
        heading,
        ...lines.map(({ short, long }) => (shared(short) ? long : short)),
      ].join('\n');
    })
    .join('\n\n');
};
