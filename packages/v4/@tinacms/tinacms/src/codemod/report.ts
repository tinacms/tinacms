import { COLLECTION_FORMATS } from '../core/schema/types';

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
  'ui.allowedActions':
    'Write `allowedActions` beside `ui`, or add to the one that is there. `create` becomes `canCreate`, `delete` becomes `canDelete`, `createFolder` becomes `canCreateFolder`, `createNestedFolder` becomes `canCreateNestedFolder`. Then delete this.',
  'ui.router': 'Set `preview` on `<TinaAdmin>` in `tina/admin.tsx`.',
  'ui.beforeSubmit': 'Use a collection hook with `defineHook`.',
  'ui.min': 'Use the `min()` validator in `validators`.',
  'ui.max': 'Use the `max()` validator in `validators`.',
  'ui.label': 'Write `label` beside `ui`. Then delete this.',
  'ui.description': 'Write `description` beside `ui`. Then delete this.',
  'ui.hidden': 'Write `hidden` beside `ui`. Then delete this.',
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
  required:
    'If it is `true`, use `validators: [required()]`. If it is `false`, delete it.',
  list: 'If it is `true`, write the list with `t.array`. If it is `false`, delete it.',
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
  'ui.itemProps': DELETE,
  'ui.previewSrc': DELETE,
  match: NOT_YET,
};

const ITEM_LABEL_FORM = 'a function that returns the label text';

export const TEMPLATE_ACTIONS: Record<string, string> = {
  'ui.defaultItem':
    'Move it to the top level of the template, in the form v4 stores. v4 fills a new document from it.',
  'ui.previewSrc':
    'Move the image into the media root and set `previewImage` to its path there.',
  'ui.itemProps': `Set \`itemLabel\` on the template to ${ITEM_LABEL_FORM}.`,
  'ui.hidden': NOT_YET,
  match: NOT_YET,
};

export const REASONS = {
  literal: (form: string) =>
    `v4 has this setting. Write the value as a literal in the v4 form (${form}), or convert it by hand.`,
  spread: 'Write the settings out, then run again.',
  unresolved: 'The name cannot be resolved. Check the import.',
  outside:
    'This command does not edit this code. Move it into a file of the project that the command edits, or ask its package for a v4 version.',
  missingType: 'Register a field plugin with that type, or remove the field.',
  builders: 'Write it with the `t.*` builders.',
  byHand: 'Check by hand: the codemod cannot read this code.',
  delete: DELETE,
  emptyPath:
    'v4 needs a folder. Move the documents into one. Then update the references and site code that name the old paths.',
  format: `v4 reads ${new Intl.ListFormat('en-GB').format(COLLECTION_FORMATS)}.`,
  slash: 'Remove the slash from each end. v4 does not strip it.',
  picker: 'v4 has `picker` on `t.array` for this.',
  plainObject: 'Write it as a plain object, then run again.',
  itemLabel: `Set \`itemLabel\` on the list to ${ITEM_LABEL_FORM}.`,
  templateItemLabel: `Set \`itemLabel\` on each template to ${ITEM_LABEL_FORM}.`,
  templatePreview:
    'Move the image into the media root. Set `previewImage` on each template to its path there.',
  noFormat:
    "v3 used `md` here, and v4 needs it written. First write out each collection that this list shows as a spread, that the command cannot read, or whose `format` is listed here: one of them can take its format from this one. Then run again, and the command adds `format: 'md'`. Or add it by hand, and check the format of those collections.",
  unreadableMedia:
    'This command cannot read all of `media`. Write it as a plain object, then run again. Do not delete it before that: it can hold a limit that you need.',
  static:
    'If it is `true`, editors can upload, move and delete files in v4: `localMediaPlugin` and `tinaCloud` have no such setting. A media plugin of your own can stop that with `features.readOnly` (`_docs/media-plugins.md`). If it is `false`, delete it.',
  accept:
    '`localMediaPlugin` and `tinaCloud` have no such setting. A media plugin of your own can limit file types with `features.acceptedMimeTypes` (`_docs/media-plugins.md`).',
  v3Import: 'v4 has no `tinacms` package. Replace this import.',
  media:
    'v4 takes the folder on its plugins. Give `localMediaPlugin` and `tinaLocalDataLayerVitePlugin` this `mediaRoot`, with no slash at its ends. This command does the first one only when it adds the plugin and can read the value. v4 keeps media under `build.publicFolder`: if `media.tina.publicFolder` is another folder, move the image files there and check that your site still finds them. Then delete `media`.',
  emptyMedia:
    'v4 media needs a folder. Move the image files into one under `build.publicFolder`, and set it as `mediaRoot` on `localMediaPlugin` and `tinaLocalDataLayerVitePlugin`. The address of each moved image changes, so update the image paths in your documents (v4 stores `hero.jpg`, without the folder) and in your site code. Then delete `media`.',
  customStore: 'Uploads now go to the local folder. Use a v4 media plugin.',
  env: 'v4 also loads the config in the browser. Use what your bundler exposes there.',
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
    const heading = `${item.title}: ${item.action}`;
    const places = groups.get(heading) ?? new Map();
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
      // Two entries can share a line, and then only the column tells them apart.
      const shared = (short: string) =>
        lines.filter((line) => line.short === short).length > 1;
      return [
        heading,
        ...lines.map(({ short, long }) => (shared(short) ? long : short)),
      ].join('\n');
    })
    .join('\n\n');
};
