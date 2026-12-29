# Codemod

`tinacms codemod` moves the config of a v3 project to v4. It reads `tina/config` and follows the schema through your imports. It lists what it sees is left by file and line, with an action. It also lists the v3 module names in your site code.

## The one rule for edits

Only fields change values. The command never changes a setting of the config, a collection or a template. It makes only these changes:

- It changes a v3 import name to the v4 name.
- It changes the type `Collection` to `CollectionSchema`.
- It changes the type `TinaField` to `FieldSchema` on the way to a field that converts or to a list of fields.
- It takes `defineSchema(...)` off the object that it returns.
- It adds `plugins` to a config that has none, when its object is inside the `defineConfig` call.
- It writes a v3 field as its `t.*` call, as [Fields](#fields) says.

It adds no `plugins` to an object that has a name, such as a `const` or an import. Another config can read that object. The list says what to write.

Other code can read a converted object. `required`, `list`, `ui`, `options` and `type` can be different for that code. The command does not look for that code. It lists each `const` and default export that holds a converted value. Search your project for each name. `git diff` shows the converted objects too.

Some things also change for code that reads the config or its types:

- `defineConfig` from v4 returns only `plugins`, `schema`, `build`, `rpcUrl` and `projectName`. Code that reads another setting from the result must get it from another place.
- A config that spreads this result also gets its `plugins`. Write that config's own `plugins` after the spread.
- `CollectionSchema` has fewer names than the v3 type `Collection`. The type checker finds the code that needs one of those.

## Before you run it

- Install `vite` and TypeScript 5 or 6 in your project. TypeScript 7 has no compiler API.
- Commit your work. The command writes only files that git can give back.
- Do not edit the config while the command runs.
- The v3 package `@tinacms/cli` owns the `tinacms` command. While you have that package, use this command:

  ```sh
  node node_modules/@tinacms/tinacms/bin/tinacms.mjs codemod
  ```

## Run order

1. `tinacms codemod --dry-run` prints a diff and the list. It leaves your source files unchanged. Run `git apply` on the diff from the root of the repository. It gives the same files as a run without `--dry-run`.
2. `tinacms codemod` writes the files and prints each path.
3. Format the changed files.
4. Run `tinacms codegen` until it passes. Run the type checker until it passes. Give `codegen` the same `--root` and `--config`.
5. `codegen` keeps an `index.html` in the admin folder (`<publicFolder>/<outputFolder>`). If that file is the v3 admin, delete that one file. Then run `codegen` again. The v4 file loads `/tina/admin.tsx`. The v3 file does not.
6. If the admin folder has a `.gitignore` with an `index.html` line, remove the line.

You can run the command again after a change by hand. A second run leaves converted code unchanged.

Options:

- `--root <dir>` sets the project root.
- `--config <path>` names the config.

The exit code is 1 only when the command cannot run.

## What it handles

- The config that the default export of the config file leads to.
- `defineConfig` and `defineStaticConfig` from `tinacms`.
- `defineSchema(...)` with one argument.
- A config with no `plugins`, when its object is inside the `defineConfig` call. It gets `localContentPlugin()` and `localMediaPlugin()`.
- A `media.tina.mediaRoot` that is a string in place. It also goes to the `localMediaPlugin` that the command adds.
- The type `Collection`.

## Fields

The command converts each single-value and object field that the schema reaches. It also converts fields in a `const`, in a template and inside a `t.*` call. A field with `list: true` stays.

| v3 | v4 |
|---|---|
| `type: 'string'`, `'number'`, `'boolean'`, `'datetime'`, `'image'`, `'reference'`, `'rich-text'`, `'object'` | `t.string` to `t.richText` and `t.object`. `type` goes. |
| A string with `options` | `t.select`. A string `'a'` becomes `{ value: 'a' }`. |
| `required: true` | `validators: [required()]` |
| `required: false`, `list: false` | Removed. |
| `ui.label`, `ui.description` | `label`, `description` |
| `ui.component: 'textarea'` on a string without `options` | `multiline: true` |
| `ui.component: 'hidden'` or `null` | `hidden: true` |
| `ui.component` with the name that v3 uses for that field | Removed. |

`ui` goes when it is empty. `name`, `description`, `fields`, a text `label`, `collections` of a reference, and `isBody`, `overrides` and `templates` of a rich-text field stay as they are. `validators`, `multiline`, `hidden`, `defaultValue` and `defaultItem` also stay.

The command can read `options` when the array is written in place and has at least one entry. Each entry must be a string, or an object with only `value` and `label`.

The command never writes a name that the object has already. For example, a field has `label` and `ui.label`. Both stay, and the list names `ui.label`.

### Settings that stay

The run that converts a field lists each other setting of that field. A later run does not list it again. Keep the first list.

| Setting | Action |
|---|---|
| `ui.defaultValue`, `ui.defaultItem` | Move it to the top level as a plain value in the form that v4 stores. |
| `required` that is not `true` or `false` | Use `required()` in `validators`. Then delete it. |
| `required: true` beside `validators` | Add `required()` to `validators`. Then delete it. |
| A v3 setting whose v4 name is on the field | Keep the v4 one. Delete this one. |
| `label` of `true` or `false` | Write a string. |
| `isTitle` | Delete it. |
| `isBody` on a string | Keep it. Use `t.richText`, or a cast. |
| `ui.validate` | Use a validator in `validators`. |
| Another `ui.component` | Register a field plugin. Use its type. |
| `ui.parse`, `ui.format` | Declare it on a field plugin, or use a collection hook. |
| `toolbarOverride` | Use `overrides: { toolbar: [ … ] }`. |
| `searchable` | Use `defineSearchPlugin` or `tinaCloud({ search })`. |
| `ui.dateFormat`, `ui.timeFormat`, `ui.collectionFilter`, `ui.optionComponent`, `ui.colorFormat`, `ui.widget`, `ui.width`, `ui.colors`, `uploadDir`, `accept`, `parser`, `uid`, `nameOverride` | Not in v4 yet. |
| `indexed`, `ui.visualSelector`, `ui.itemProps`, `ui.previewSrc`, `ui.min`, `ui.max` | Delete it. |
| `templateKey` | v4 stores the name of a block under `_template`. |
| Another v3 name | v4 has no such setting. |
| A name that v3 does not have | The type checker names it if v4 does not take it. |

### Fields that stay whole

A field stays as written, with all that is inside it, in these cases. The list names it on each run.

| Field | Action |
|---|---|
| A spread or computed key | Write the settings out. Then run again. |
| `type` or `list` that is not a literal, or no `type` | Write it with the `t.*` builder that fits. |
| `list: true` | Write the list with `t.array`. |
| An object with `templates` and no `list` | Write it with `t.array` or `t.object`. |
| `password`, `displayOnly` | Register a field plugin, or remove the field. |
| `options` that the command cannot read | Write it with `t.select`. |
| `ui` that is not a plain object, or has a spread | Write `ui` out. Then run again. |

### Templates

The fields of a template convert. The other settings of the template stay. The list names these settings on each run:

| Setting | Action |
|---|---|
| `ui.defaultItem` | Move it to the top level of the template. |
| `ui.previewSrc` | On a block, set `previewImage`. Else delete it. |
| `ui.itemProps` | On a block, write `itemLabel`. Else delete it. |
| Another name in `ui` | v4 has no such setting. |
| `ui` that is empty | Delete it. |
| `match`, `nameOverride` | Not in v4 yet. |
| `label` of `true` or `false` | Write a string. |

### Images

A v4 media path has no `/` at the start, is not a full URL and does not include the media root. The command changes no document.

### Client components

A schema in a component file now imports `t`. Move schemas out of `'use client'` files.

## The site section

The second part of the list shows where your project still names v3 packages. The command changes nothing that this part lists.

### Source files

The command searches the files that git lists under the root with one of these endings: `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.mts`, `.cts`, `.cjs`, `.astro`, `.vue` and `.svelte`. It does not search `node_modules` or `__generated__` folders.

It lists each line that holds one of these names in quotes:

- `tinacms`, or a path that starts with `tinacms/`.
- A package in [`DEPRECATIONS.md`](../../../DEPRECATIONS.md) or [`INTEGRATIONS.md`](../../../INTEGRATIONS.md), or a path inside one.
- A path with `tina/__generated__` in it. The command reads a path that starts with `.` from the folder of its file.

A listed line is not always an import. It can be a comment or a bundler option. The command also shows each name of a default import, of `import { … }` and of `export { … } from`. An `.astro`, `.vue` or `.svelte` file shows no imported names.

### `package.json`

The command lists each script with the word `tinacms`. It does not list the script when `init`, `codegen`, `codemod` or `search` follows each such word. It also lists each v3 package in the dependencies.

`init backend` is not v4's `init`. The command lists it, because v4 has no `init backend`.

v4 has no `dev` or `build` command. Run `tinacms codegen` when the schema changes. Start the site with its own command. Build it with its own command too. In place of `tinacms search-index`, run `tinacms search reindex`.

### Files that the command cannot read

The site section lists a source file or a `package.json` that the command cannot read. Restore read access. Then run the same command again. An unreadable config file stops the run.

### How the v4 calls differ

Change these calls by hand. A new module path alone breaks the page.

- `useTina` from `@tinacms/tinacms/adapters/react` takes `{ data, document }`. v3 takes `{ query, variables, data }`. v4 returns `data`, `isEditing` and `tinaField`.
- `tinaField` takes `(address, document)`. v3 takes `(object, property)`. v4 returns attributes. Spread them on the element.
- `TinaMarkdown` does not take `null` or `undefined` as `content`. A `table` component gets its rows as `children`, not as `tableRows`.
- v4 has no generated client.

## What you do by hand

- Lists, blocks and embeds. Write them with `t.array` and the other `t.*` builders.
- Default values of fields.
- All settings in the list. Each group says what to do.
- A missing `plugins` that the command does not add.
- A collection with no `format`. v4 requires a format. The v3 default is `md`. The command adds no `format`, because it can change another collection. For example, another collection is `{ format: 'mdx', ...Post }`. A `format` on `Post` wins over `mdx`. First, give that other collection its own `format` after `...Post`. Then write `format: 'md'` on `Post`.
- `media`, a `path` with a slash at an end and `ui.allowedActions`. They stay until you change them.
- Code that the command cannot read: function calls, ternaries, computed keys and `let`.
- Code in `node_modules`, in a file that git ignores, or outside the root.
- The site code, the custom field components and `package.json`. The command never edits them.

Other code can read an object that you change. Search your project for its name first.

## The list is not complete

The command does not check these:

- Settings inside a `t.*` call that is there before the run.
- Settings of a template that v3 did not have.
- A module name that your code builds from parts.
- Other file types, such as `.mdx`, `.css` and `.json`. It reads only `package.json` of the JSON files.

`tinacms codegen` and the type checker name most of what is left. `git grep tinacms` finds every other use of the package.

The type checker reads a JavaScript file only with `// @ts-check` or `checkJs`. Give a `const` that holds a field, a template or a collection its v4 type. Without one, the checker misses v3 settings in it.

## Notes for v4

- A `format` of `yaml` needs an adapter of your own in `formatAdapters` of `tinaLocalDataLayerVitePlugin`. The command `tinacms search reindex` cannot read YAML.
- `static` and `accept` of `media` have no setting in v4. A media plugin of your own can do both.
- v3 stores an image as `/uploads/hero.jpg`. v4 stores `hero.jpg`. The command changes no document. A `t.image` field cannot save the v3 form.
- `required()` has no effect on a boolean field.
- The templates of one collection must give their `isBody` field the same name.
- `codegen` loads the config and every file that it imports without the `paths` of your `tsconfig`. Make an alias import there relative, or move the schema out of the component file.
- TypeScript can read `post.ts` while `codegen` loads `post.js`. Check that the changed file is the one that you use.
