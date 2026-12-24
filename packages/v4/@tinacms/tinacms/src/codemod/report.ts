import { COLLECTION_FORMATS } from '../core/schema/types';

export interface Item {
  file: string;
  pos: number;
  kind: string;
  name?: string;
  title: string;
  action: string;
  /** The use of a shared const that keeps it as written. */
  also?: { file: string; pos: number };
}

const NOT_YET = 'Not in v4 yet.';
const DELETE = 'Delete it.';
const AUTH = 'Use a v4 auth plugin (`_docs/auth-plugins.md`).';
const CALLBACK = 'No v4 equivalent. Write a plugin (`_docs/plugins.md`).';
const SEARCH = 'Use `defineSearchPlugin` or `tinaCloud({ search })`.';
const CLOUD =
  'Add `const clientId = <your value>` and `const isLocal = !clientId`. Wrap the local plugin calls in `plugins` (this command adds them if you have no `plugins`), unchanged and with their options, as `...(isLocal ? [<those calls>] : [tinaCloud({ clientId })])`. Then delete these. v4 takes no token or branch here.';
const DEFAULT_VALUE =
  'Move it to the top level as a plain value in the form v4 stores: markdown text for rich-text, a path in the media root for an image, an object for an item of an object list. On a list with `templates`, set it on each template. v4 takes no function here.';
const COLLECTION_DEFAULT =
  'Set `defaultValue` on each field, as a plain value. v4 fills a new document from those.';

export const NO_SUCH_SETTING = 'v4 has no such setting.';

export const ACTIONS: Record<string, string> = {
  clientId: CLOUD,
  token: CLOUD,
  branch: CLOUD,
  authProvider: AUTH,
  contentApiUrlOverride: AUTH,
  admin: AUTH,
  search: SEARCH,
  searchable: SEARCH,
  cmsCallback: CALLBACK,
  formifyCallback: CALLBACK,
  documentCreatorCallback: CALLBACK,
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
  isTitle: 'Delete it. v4 titles a document by its field named `title`.',
  indexed: DELETE,
  required: 'Use `validators: [required()]`.',
  list: 'Write the list with `t.array`.',
  'ui.validate':
    'Use `required`, `min`, `max`, `pattern` or a custom validator in `validators`.',
  'ui.component': 'Register a field plugin and use its type.',
  'ui.parse': 'Declare it on a field plugin, or use a collection hook.',
  'ui.format': 'Declare it on a field plugin, or use a collection hook.',
  'ui.dateFormat': NOT_YET,
  'ui.timeFormat': NOT_YET,
  'ui.colorFormat': NOT_YET,
  'ui.widget': NOT_YET,
  'ui.width': NOT_YET,
  'ui.colors': NOT_YET,
  collectionFilter: NOT_YET,
  optionComponent: NOT_YET,
  'ui.collectionFilter': NOT_YET,
  'ui.optionComponent': NOT_YET,
  toolbarOverride: NOT_YET,
  uploadDir: NOT_YET,
  accept: NOT_YET,
  parser: NOT_YET,
  uid: NOT_YET,
  nameOverride: NOT_YET,
  templateKey:
    "v4 always stores the block's name under `_template`, so existing blocks need that key.",
  options: 'Use `t.select` with `{ value }` options.',
  isBody:
    'Keep it. v4 reads it, but the `t.string` type does not list it: use `t.richText`, or a cast.',
};

// The same name means something else on a field or a template.
export const FIELD_ACTIONS: Record<string, string> = {
  'ui.defaultValue': DEFAULT_VALUE,
  'ui.defaultItem': DEFAULT_VALUE,
  'ui.visualSelector': DELETE,
  'ui.itemProps': 'Use `itemLabel` on the list, or delete it.',
  'ui.previewSrc': DELETE,
  match: NOT_YET,
};

export const TEMPLATE_ACTIONS: Record<string, string> = {
  'ui.defaultItem':
    'Move it to the top level of the template, in the form v4 stores. v4 fills a new document from it.',
  'ui.previewSrc':
    'Move the image into the media root and set `previewImage` to its path there.',
  'ui.itemProps': 'Set `itemLabel` on the template.',
  match: NOT_YET,
};

export const REASONS = {
  literal: (form: string) =>
    `v4 has this setting. Write the value as a literal in the v4 form (${form}), or convert it by hand.`,
  both: 'Keep one at the top level.',
  spread: 'Write the settings out, then run again.',
  shared: 'Give the other use its own copy, or convert both by hand.',
  twoRoles: 'One object is used in two roles. Split it in two.',
  unresolved: 'The name cannot be resolved. Check the import.',
  outside:
    'This code is outside the project, ignored by git or in `node_modules`. Copy it in, or ask its package for a v4 version.',
  missingType: 'Register a field plugin with that type, or remove the field.',
  builders: 'Write it with the `t.*` builders.',
  byHand: 'Check by hand: the codemod cannot read this code.',
  emptyPath: 'v4 needs a folder. Move the documents into one.',
  format: `v4 reads ${new Intl.ListFormat('en-GB').format(COLLECTION_FORMATS)}.`,
  noFormat: "v4 needs `format`. Add `format: 'md'`.",
  slash: 'Remove the slash from each end. v4 does not strip it.',
  picker: 'v4 has `picker` on `t.array` for this.',
  v3Import: 'v4 has no `tinacms` package. Replace this import.',
  emptyMedia:
    'v4 media needs a folder. Move the files into one and set `localMediaPlugin({ mediaRoot })`.',
  customStore: 'Uploads now go to the local folder. Use a v4 media plugin.',
  media:
    'Set your folder with `localMediaPlugin({ mediaRoot })`, then delete `media`.',
  mediaRoot:
    'Check that `tinaLocalDataLayerVitePlugin` has the same `mediaRoot`. The codemod does not read your Vite config, so this stays listed.',
  env: 'v4 also loads the config in the browser. Use what your bundler exposes there.',
};

/** One sentence on what to do per setting, then one line per place. */
export const formatReport = (
  items: Item[],
  locate: (at: { file: string; pos: number }) => { path: string; line: number }
): string => {
  const groups = new Map<string, Set<string>>();
  const placed = items
    .map((item) => ({ item, ...locate(item) }))
    .sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  for (const { item, path, line } of placed) {
    const heading = `${item.title}: ${item.action}`;
    const places = groups.get(heading) ?? new Set<string>();
    const name = item.name === undefined ? '' : ` "${item.name}"`;
    const also = item.also && locate(item.also);
    const used = also ? ` (also used at ${also.path}:${also.line})` : '';
    places.add(`  ${path}:${line}  ${item.kind}${name}${used}`);
    groups.set(heading, places);
  }
  return [...groups]
    .map(([heading, places]) => [heading, ...places].join('\n'))
    .join('\n\n');
};
