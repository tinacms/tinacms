# Codemod

`tinacms codemod` moves the config of a v3 project to v4. It reads `tina/config` and follows the schema through your imports. It rewrites each item that has one clear v4 form. It lists all other items by file and line.

## Before you run it

- Install `vite` and TypeScript 5 or 6. TypeScript 7 has no compiler API.
- Commit your work. The command writes only files that git can give back.
- While the v3 package `@tinacms/cli` is installed, it owns the `tinacms` command. Use this command:

  ```sh
  node node_modules/@tinacms/tinacms/bin/tinacms.mjs codemod
  ```

## Run order

1. `tinacms codemod --dry-run` prints a diff and the list. It writes nothing. `git apply` of the diff from the root of the repository gives the same files as a real run.
2. `tinacms codemod` writes the files and prints each path.
3. Format the changed files.
4. Delete the files of the admin that v3 built (`<publicFolder>/<outputFolder>`). Delete no other file. `tinacms codegen` keeps an existing `index.html`.
5. Run `tinacms codegen` and the type checker until both pass.

You can run the command again after a change by hand. A second run does not write converted code again.

The command does not read your Vite config. For a `mediaRoot` other than `uploads`, the reminder about `tinaLocalDataLayerVitePlugin` stays on each run.

Options: `--root <dir>` sets the project root. `--config <path>` names the config. The exit code is 1 only when the command cannot run.

## What it converts

- `defineConfig` and `defineStaticConfig` from `tinacms` become `defineConfig` from `@tinacms/tinacms`.
- `defineSchema(...)` goes. The object stays.
- A config with no `plugins` gets `localContentPlugin()` and `localMediaPlugin()`.
- `media.tina` with a literal `mediaRoot` and the same `publicFolder` as `build` moves to `localMediaPlugin({ mediaRoot })`.
- The type `Collection` becomes `CollectionSchema`.
- In a collection, `path` loses one slash at each end, a missing `format` becomes `md`, and `ui.allowedActions` becomes `allowedActions`.

## What you do by hand

- Fields, templates, blocks and embeds. Write them with the `t.*` builders.
- All settings in the list. Each group says what to do.
- A `const` that has a second use. The command leaves it as written.
- A use of a `const` that the command does not see. Check these by hand: `.astro`, `.vue`, `.svelte` and `.mdx` files, files that git ignores, and files outside `--root`.
- Code that the command cannot read: function calls, ternaries, computed keys and `let`.
- Code in `node_modules`, in a file that git ignores, or outside the root.
- The site code, the custom field components and `package.json`.

## Notes for v4

- `required()` has no effect on a boolean field.
- The templates of one collection must give their `isBody` field the same name.
- `codegen` loads the config and every file it imports without the `paths` of your `tsconfig`. Make an alias import there relative, or move the schema out of the component file.
