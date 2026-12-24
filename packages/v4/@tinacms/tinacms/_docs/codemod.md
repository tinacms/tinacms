# Codemod

`tinacms codemod` moves the config of a v3 project to v4. It reads `tina/config` and follows the schema through your imports. It lists what it does not convert by file and line, with an action.

## The one rule for edits

The command never changes or removes a value that you wrote. It only does these:

- It changes a v3 import name to the v4 name.
- It changes the type `Collection` to `CollectionSchema`.
- It takes `defineSchema(...)` off the object that it returns.
- It adds `plugins` to a config that has none.
- It adds `format: 'md'` to a collection that has none, because v3 assumes it. See [A missing `format`](#a-missing-format).

Other code reads the same values as before. Two things change for that code:

- `defineConfig` from v4 returns only `plugins`, `schema`, `build`, `rpcUrl` and `projectName`. Code that reads another setting from the result must get it from another place.
- `CollectionSchema` has fewer names than the v3 type `Collection`. The type checker finds the code that needs one of those.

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
4. Run `tinacms codegen` and the type checker until both pass. Give `codegen` the same `--root` and `--config`.
5. `codegen` keeps an `index.html` in the admin folder (`<publicFolder>/<outputFolder>`). If that file is the v3 admin, delete that one file and run `codegen` again. The v4 file loads `/tina/admin.tsx`, and the v3 file does not.
6. If the admin folder has a `.gitignore` with an `index.html` line, remove the line.

You can run the command again after a change by hand. A second run does not write converted code again.

Options:

- `--root <dir>` sets the project root.
- `--config <path>` names the config.

The exit code is 1 only when the command cannot run.

## A missing `format`

The command adds a `format` only when it can read every collection in the config. A collection that it cannot read can take its `format` from another collection. For example, `{ format: 'mdx', ...Post }` stays `mdx` only while `Post` has no `format`.

If it cannot read one, the command lists each missing `format`. Write out the collection that it cannot read. Then run the command again.

## Two files with the same name

TypeScript can read `post.ts` while `codegen` loads `post.js`. The command then stops and names both files. Delete or rename the file that you do not use. Then run the command again.

## What it handles

- The config that the default export of the config file leads to.
- `defineConfig` and `defineStaticConfig` from `tinacms`.
- `defineSchema(...)`.
- A config with no `plugins`. It gets `localContentPlugin()` and `localMediaPlugin()`.
- A literal `media.tina.mediaRoot`. It goes to the `localMediaPlugin` that the command adds.
- The type `Collection`.
- A collection with no `format`, when the command can read every collection.

## What you do by hand

- Fields, templates, blocks and embeds. Write them with the `t.*` builders.
- All settings in the list. Each group says what to do.
- `media`, a `path` with a slash at an end and `ui.allowedActions` stay until you change them.
- Code that the command cannot read: function calls, ternaries, computed keys and `let`.
- Code in `node_modules`, in a file that git ignores, or outside the root.
- The site code, the custom field components and `package.json`.

Other code can read an object that you change. Search your project for its name first.

## Notes for v4

- `media.tina.static` and `media.accept` have no setting in v4. A media plugin of your own can do both.
- v3 stores an image as `/uploads/hero.jpg`. v4 stores `hero.jpg`. The command changes no document. A `t.image` field cannot save the v3 form.
- `required()` has no effect on a boolean field.
- The templates of one collection must give their `isBody` field the same name.
- `codegen` loads the config and every file that it imports without the `paths` of your `tsconfig`. Make an alias import there relative, or move the schema out of the component file.
