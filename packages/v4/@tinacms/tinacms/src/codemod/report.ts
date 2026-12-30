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

export const REASONS = {
  spread: 'Write the settings out. Then run again.',
  unresolved: 'The command cannot resolve the name. Check the import.',
  outside:
    'The command does not edit this code. Move it into a file of the project that the command edits. You can also ask its package for a v4 version.',
  missingType: 'Register a field plugin with that type, or remove the field.',
  builders: 'Write it with the `t.*` builders.',
  byHand: 'This command cannot read this code.',
  unseen:
    'This command cannot read the fields of this one. Check that they use the `t.*` builders.',
  delete: DELETE,
  label: 'v4 takes a string here.',
  emptyPath:
    'v4 needs a folder. Move the documents into one. Then update the references and site code that name the old paths.',
  slash: 'Remove the slash from each end. v4 does not strip it.',
  unreadPath:
    'This command cannot read the value. v4 does not strip a slash at an end. Check that the value has none.',
  format:
    'The local content plugin reads md, mdx and json by itself. Keep each of those names that `format` gives. The plugin reads `yaml` only from `.yaml` files, through your own adapter. For `yaml`, keep the name. If you have not already done so, give the adapter to `tinaLocalDataLayerVitePlugin` in `formatAdapters`. For any other name, convert only the documents of that format to md, mdx, json or yaml. Then change only that name. List each name once.',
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
    const heading = `${item.title}: ${item.action}`;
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
