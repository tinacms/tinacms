# Codemod

`tinacms codemod` moves the config of a v3 project to v4. It reads `tina/config` and follows the schema through your imports. It lists what it sees is left by file and line, with an action. It also lists the v3 module names in your site code.

## The one rule for edits

The command never adds, changes or removes a setting of a collection or a field. It never changes a value of yours. It makes only these changes:

- It changes a v3 import name to the v4 name.
- It changes the type `Collection` to `CollectionSchema`.
- It takes `defineSchema(...)` off the object that it returns.
- It adds `plugins` to a config that has none, when its object is inside the `defineConfig` call.

It adds no `plugins` to an object that has a name, such as a `const` or an import. Another config can read that object. The list says what to write.

Code that reads your collections gets the same values as before. Some things change for code that reads the config or its types:

- `defineConfig` from v4 returns only `plugins`, `schema`, `build`, `rpcUrl` and `projectName`. Code that reads another setting from the result must get it from another place.
- A config that spreads this result also gets its `plugins`. Write that config's own `plugins` after the spread.
- `CollectionSchema` has fewer names than the v3 type `Collection`. The type checker finds the code that needs one of those.

## Before you run it

- Install `vite` and TypeScript 5 or 6 in your project. TypeScript 7 has no compiler API.
- Commit your work. The command writes only files that git can give back.
- Do not edit the config while the command runs.
- A file that the command has to change can have a second hard link. Then a run without `--dry-run` stops and writes no file. Replace that file with a copy of it.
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

## The site section

The site section lists where your project still names v3 packages. The command changes nothing that this section lists.

### Source files

The command searches the files that git lists under the root with one of these endings: `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.mts`, `.cts`, `.cjs`, `.astro`, `.vue` and `.svelte`. It does not search `node_modules` or `__generated__` folders.

It lists each line that holds one of these names in quotes:

- `tinacms`, or a path that starts with `tinacms/`.
- A package in [`DEPRECATIONS.md`](../../../DEPRECATIONS.md) or [`INTEGRATIONS.md`](../../../INTEGRATIONS.md), or a path inside one.
- A path with `tina/__generated__` in it. The command reads a path that starts with `.` from the folder of its file.

A listed line is not always an import. It can be a comment or a bundler option. The command also lists each name of a default import, of `import { … }` and of `export { … } from`. For an `.astro`, `.vue` or `.svelte` file, the command lists no imported names.

### `package.json`

The command lists each script with the word `tinacms`. The package name `@tinacms/tinacms` does not count. The command does not list the script when a v4 command follows each such word:

- `codegen` or `search`.
- `init` or `codemod` with nothing after it, or with a v4 option after it. The v4 options are `--root`, `--config`, `--dry-run`, `--check`, `-h` and `--help`. The command does not check that `init` or `codemod` takes the option.

Quotes around one word alone change nothing. These forms are not v4 commands. The command lists them:

- `init backend`. v4 has no `init backend`.
- `--rootPath` after `init` or `codemod`. Use `--root`.
- `codemod move-tina-folder`. v4 has no `move-tina-folder`.
- Any other word after `init` or `codemod`.

The command also lists a script that names `@tinacms/cli`, with or without a version. That is the v3 CLI. `npx`, `bunx`, `pnpm dlx`, `yarn dlx` or `npm exec` can start this package. Then the command also reads the next word as a word after `tinacms`.

It also lists each v3 package in the dependencies. An npm alias can name a v3 package, as `"cms": "npm:tinacms@^3"` does. That package then counts. The list shows your name for it. For any other `npm:` value, the key counts. A `@tinacms/ui` with a `workspace:` version is the v4 package. The command does not list it.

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

- Fields, templates, blocks and embeds. Write them with the `t.*` builders.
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

- Settings inside `t.*` calls, or beside them in a template.
- A module name that your code builds from parts.
- Other file types, such as `.mdx`, `.css` and `.json`. It reads only `package.json` of the JSON files.

`tinacms codegen` and the type checker name most of what is left. `git grep tinacms` finds every other use of the package.

The type checker reads a JavaScript file only with `// @ts-check` or `checkJs`. Give a `const` that holds a field, a template or a collection its v4 type. Without one, the checker misses v3 settings in it.

## Notes for v4

- A `format` of `yaml` needs an adapter of your own in `formatAdapters` of `tinaLocalDataLayerVitePlugin`. The command `tinacms search reindex` cannot read YAML.
- The list also names a `format` that the command cannot read, such as `FORMATS.posts`. If that `format` gives only `md`, `mdx` or `json`, keep it.
- `static` and `accept` of `media` have no setting in v4. A media plugin of your own can do both.
- v3 stores an image as `/uploads/hero.jpg`. v4 stores `hero.jpg`. The command changes no document. A `t.image` field cannot save the v3 form.
- `required()` has no effect on a boolean field.
- The templates of one collection must give their `isBody` field the same name.
- `codegen` loads the config and every file that it imports without the `paths` of your `tsconfig`. Make an alias import there relative, or move the schema out of the component file.
- TypeScript can read `post.ts` while `codegen` loads `post.js`. Check that the changed file is the one that you use.
