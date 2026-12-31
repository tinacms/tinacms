# Codemod

`tinacms codemod` moves the config and the fields of a v3 project to v4. It reads `tina/config` and follows the schema through your imports. It lists what it sees is left by file and line, with an action. It also lists the v3 module names in your site code.

## The one rule for edits

Only fields change values. The command never changes a setting of the config, a collection or a template. It makes only these changes:

- It changes a v3 import name to the v4 name.
- It changes the type `Collection` to `CollectionSchema`.
- It changes the type `TinaField` to `FieldDefinition` on a list of fields or on one field. It does so only when everything inside converted and it knows each type around it. See [Known types](#known-types).
- It takes `defineSchema(...)` off the object that it returns.
- It adds `plugins` to a config that has none, when its object is inside the `defineConfig` call.
- It changes the v3 settings of a field, as [Fields](#fields) says.
- It changes the everyday lists, as [Lists](#lists) says.
- It adds the v4 imports that these changes need, such as `required`.

It adds no `plugins` to an object that has a name, such as a `const` or an import. Another config can read that object. The list says what to write.

Other code can read a changed object. `required`, `list`, `ui`, `options`, `type` and `of` can be different for that code. The command does not look for that code. It lists the nearest `const` or default export around each changed value, and no other. Search your project for its name. Then search for the name of each object that holds it.

Some things also change for code that reads the config or its types:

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

The exit code is 1 when the command cannot run or does not finish.

### After a run that stops

A save or a failed write during the run stops it. The message says what to do. A save in any file that the config reaches counts.

- If the command writes files before it stops, check them with `git diff`. An editor can save over them.
- The run lists the items and the changed objects of the files that it wrote. A later run can leave them out.
- Search for each changed `const` in that list.
- If a write fails, open that file. It can be half-written. Check it. Then commit. `git show HEAD:./<path>` prints its text from the last commit.
- With `--root` and another folder, the message prints `git -C <root>`. The command works from your folder.
- If a save stops the run before the first write, check the file.
- Commit your work. Then run the same command again. It converts what still has v3 settings, and lists the rest.

A save can also come after all the writes. The command then prints the list and exits with 1. Check the file that the message names. Commit your work. Then run the same command again for a new list.

A later run can leave out the changed objects.

## What it handles

- The config that the default export of the config file leads to.
- `defineConfig` and `defineStaticConfig` from `tinacms`.
- `defineSchema(...)` with one argument.
- A config with no `plugins`, when its object is inside the `defineConfig` call. It gets `localContentPlugin()` and `localMediaPlugin()`.
- A `media.tina.mediaRoot` that is a string in place. It also goes to the `localMediaPlugin` that the command adds.
- The types `Collection` and `TinaField`.
- The fields of collections and templates. See [Fields](#fields).

## Fields

v4 takes the same plain field object as v3. The command leaves the object where it is and changes only the settings that differ. The command does not change a field that is valid in both versions. It does not list it.

Before:

```ts
{ type: 'string', name: 'mood', required: true, options: ['happy'], ui: { label: 'Mood' } }
```

After:

```ts
{ type: 'select', name: 'mood', validators: [required()], options: [{ value: 'happy' }], label: 'Mood' }
```

The command reads each field that the schema reaches, also in a `const`, in a template and inside a `t.*` call. It never changes what an `of` names. See [The `of` of an array](#the-of-of-an-array). The `fields` of each template convert, also of a rich-text embed, but not under the v3 type `Template`.

### Settings that convert

| v3 | v4 |
|---|---|
| `type: 'string'` with `options` | `type: 'select'`. A string `'a'` becomes `{ value: 'a' }`. |
| `required: true` | `validators: [required()]` |
| `required: false`, `list: false` | The command removes it. |
| `ui.label`, `ui.description` | `label`, `description` |
| `ui.component: 'textarea'` on a string without `options` | `multiline: true` |
| `ui.component: 'hidden'` or `null` | `hidden: true` |
| `ui.component` with the name that v3 uses for that field | The command removes it. |

The command removes `ui` when it is empty. It leaves these as they are:

- `type`, `name`, `description` and a text `label`.
- `fields` of an object, `options` of a select and `collections` of a reference.
- `fields` and `templates` of an array.
- `isBody`, `overrides` and `templates` of a rich-text field.

A v4 select saves only a value that is in `options`. A document with another value, such as a retired one, cannot save, also after an edit to another field. The list shows it as `now a select` only in the run that converts the string, or in a dry run. Before you deploy, check the stored values. Add each value that is still in use to `options`, or change the documents.

A rich-text field, an object or a list with `required: true` and no `validators` is checked more strictly in v4. A plain `type: 'array'` counts as a list. The v3 editor does not refuse a blank rich-text, a missing object or an empty list. It does not refuse an empty text, image, date or number in a list. In a required field, v4 refuses to save a document with one of these. It refuses it also after an edit to another field. A stored `{}` counts as an object that is there. The list shows such a field as "now `required()`" only in the run that converts it, or in a dry run. Before you deploy, check the stored documents. Fill in the empty values, or delete `required()`.

The v3 editor does not check `required` on a field with a `ui.validate`. v4 checks each required field on each save. The v3 editor checks a field inside an object or a block only while that object or block is open. Before you deploy, check the stored documents. Fill in the empty values, or delete `required()`.

The command reads an `options` array that you write in place. It needs at least one entry and no cast. Each entry must be a string, or an object with only `value` and `label`.

A `ui.label` or `ui.description` that is a getter, a setter or a method stays. Its `this` would change at the top level. Write a plain value there. Then delete it.

The command never writes a name that the object has already. For example, a field has `label` and `ui.label`. Both stay, and the list names `ui.label`.

### Settings that stay

Each run lists these until they are gone. It lists only the names from v3's field types, and each name under `ui`.

| Setting | Action |
|---|---|
| `ui.defaultValue`, `ui.defaultItem` | Write it as `defaultValue` at the top level. Use a plain value in the form v4 stores. That is markdown text for rich-text. It is a path in the media root for an image. It is an object for an object field. v4 does not call a function. Write the value that it returns. Leave out a value that is new each time, such as the date. |
| `ui.hidden` | Write it as `hidden` at the top level. Then delete it. |
| `required` that is not `true` or `false` | Use `required()` in `validators`. On an array, `validators` check the list. In its `of`, they check each item. Then delete it. |
| `required: true` beside `validators` | Check that `validators` has `required()`. Then delete it. |
| `ui.label` or `ui.description` beside the top-level one | v3 shows the `ui` text. Put the text that editors must see at the top level. Then delete it. |
| `ui.component` of `'textarea'` or hidden, beside `multiline` or `hidden` | v4 reads the top-level one. Check it. Then delete this. |
| `label` or `ui.label` of `true` or `false` | Write a string. |
| `isTitle` | Delete it. |
| `isBody` on a field that is not `rich-text` | Keep it. v4 reads it. Only the type for rich-text has it. Use `type: 'rich-text'`, or a cast to `FieldDefinition`. |
| `ui.validate` | Use a validator in `validators`. |
| `ui` with a `satisfies`, `as` or `<T>` type, when only some of its settings can move | The command can move only some of these settings. The type on `ui` can refuse the rest. Thus the command changes nothing in it. Delete the type. Then run again. A type of `const` or `any` does not count. |
| Another `ui.component` | Register a field plugin. Use its type. |
| `ui.parse`, `ui.format` | On a field plugin, `parse` turns the stored value into the form value. `serialize` turns the form value into the stored one. Declare the one that you need, or use a collection hook. |
| `toolbarOverride` | Use `overrides: { toolbar: [ … ] }`. |
| `searchable` | Use `defineSearchPlugin` or `tinaCloud({ search })`. |
| `ui.dateFormat`, `ui.timeFormat`, `ui.collectionFilter`, `ui.optionComponent`, `ui.colorFormat`, `ui.widget`, `ui.width`, `ui.colors`, `uploadDir`, `accept`, `parser`, `uid`, `nameOverride` | Not in v4 yet. |
| `indexed`, `ui.visualSelector`, `ui.itemProps`, `ui.previewSrc`, `ui.min`, `ui.max` | Delete it. |
| `templateKey` | v4 always stores the name of a block under `_template`. Existing blocks need that key. |
| Another v3 name, or another name under `ui` | v4 does not take this here. |

A field with a single value uses these rows. An array uses one only for a setting that [Settings that stay on an array](#settings-that-stay-on-an-array) does not name, such as `searchable`. An array with `hidden` and `ui.component: 'hidden'` is an exception. It uses the row above for a `ui.component` beside `hidden`. In v4, each kind of array takes different settings:

- Each array takes `min()` and `max()` in `validators`.
- An array of objects also takes `defaultItem` and `itemLabel`.
- An array of templates also takes `picker`. Each template takes `defaultItem`, `itemLabel` and `previewImage`.
- An array of single values also takes `defaultItem`, but no `itemLabel` or `picker`.

### Fields that stay whole

A field stays as written, with all that is inside it, in these cases. The list names it on each run.

| Field | Action |
|---|---|
| A spread or computed key | Write the settings out. Then run again. If all of them are v4 settings, leave it. |
| The same name twice | Keep one. Then run again. |
| `type` or `list` that is not a literal, or no `type` | Write them as plain values. Then run again. |
| `type` of a list, or of a string with `options`, with a cast other than `as const` | Write `type` as a plain value. Then run again. |
| A field that would change, with a type around it that the command does not know. See [Known types](#known-types). | v4 needs other settings here. The command does not know if each type around this field takes them. Look at the field and its list. Look at each object, template and collection that holds it. Look at the schema and the config too. Check the casts at each use. Write the v4 type there, from `@tinacms/tinacms`. Use `FieldDefinition` for a field and `CollectionSchema` for a collection. Use `TinaSchema` for the schema and `TinaConfig` for the config. For a list, add `[]` to the type of its entries. For a template, write `TemplateSchema` in a collection. Write `RichTextTemplate` in rich-text, or `ArrayTemplateSchema` in an array. Write the v4 type in place of a cast to `any` or `unknown`. An embed also needs `key` and `label`. Then run again. |
| An object that an `of` names. See [The `of` of an array](#the-of-of-an-array). | An `of` names this object, or an object that holds it. The command does not change what an `of` names. v4 takes only a single value in an `of`. An array of objects has `fields`. An array of blocks has `templates`. Neither has an `of`. [`array-field.md`](./array-field.md) has both forms. [Fields](#fields) and [Settings that stay on an array](#settings-that-stay-on-an-array) have the tables of v3 settings. A list of fields can use the same single value. Then first write a copy in its own `const`. Use the copy as the `of`. Change only the copy. Then run again. The command then converts the field. In the `of`, write the v4 settings by hand. This guide has them. v4 takes no `description`, `hidden` or `templates` there. Write `description` and `hidden` on the array. Give a `const` that is an `of` no type. End it with `satisfies FieldDefinition`. Do not write `FieldDefinition` as its type, also when the list says so for the import. Leave this if the `of` is a single value with no type `TinaField` and only settings that v4 takes there. If the `of` reads only one value from this object, write that value there. |
| A `TinaField` type that stays. See [Known types](#known-types). | This is the v3 type. The command did not convert everything inside it, or it does not know a type around it. The v4 type is `FieldDefinition`. Do the other items for this code. Then run again, or write the v4 type here. |
| A list that the command does not convert. See [Lists](#lists). | v4 takes a list as an array. See [Lists that stay](#lists-that-stay). |
| An object with `templates` | Write it with `type: 'array'`, or use `fields`. |
| `password`, `displayOnly` | Register a field plugin, or remove the field. |
| `options` that the command cannot read | Write `type: 'select'` and options of the form `{ value, label }`. v4 takes no empty value. |
| A string option with an empty value: `''` or `{ value: '' }` | v4 reads an empty value as no value. An optional select has its own "None". If this option means "no choice", delete it. If not, give it another value. Then change that value in your documents. Check your site code. Then run again. |
| `ui` that is not a plain object, or has a spread or a computed key | Write `ui` out. Then run again. |
| `required: true`, string `options` or a list of objects or blocks inside `as const` | Write `satisfies FieldDefinition` in place of `as const`. On a list of fields, write `satisfies FieldDefinition[]`. On a block, write `satisfies ArrayTemplateSchema`. On a list of blocks, write `satisfies ArrayTemplateSchema[]`. Then run again. |

v4 takes no read-only `fields` or `templates`. `fields` or `templates` can name a `const` list that ends in `as const`. The command converts that field. The type checker then reports a `readonly` list. End the `const` with `satisfies FieldDefinition[]`, or `satisfies ArrayTemplateSchema[]` for blocks, in place of `as const`.

A computed key in `ui` leaves the whole field.

### Known types

A field changes only when the command knows each type around it. The command looks at each annotation, `as`, `<T>` and `satisfies` from the default export of the config file to the field. That means the config, the schema, each list and each collection, template, parent object, alias and field. A type on a call, such as `defineConfig` or `defineSchema`, counts too. A known type is one of these, or `[]` of one:

- `TinaField` or `Collection`, imported by name from `tinacms`.
- `FieldDefinition`, `CollectionSchema`, `TemplateSchema`, `ArrayTemplateSchema`, `RichTextTemplate`, `TinaSchema` or `TinaConfig`, imported by name from `@tinacms/tinacms`.
- `const`, as in `as const`.

The command does not read what another type takes. This is true for the v3 type `Template`, `any`, `Array<TinaField>`, `Extract<…>`, the v3 types `Schema` and `Config`, or a type of your project. Each field under such a type that would change stays whole, with all that is inside it. A field that needs no change has no item for the type.

It changes the type `TinaField` to `FieldDefinition` on a list of fields or on one field. It does so only when everything inside converted and it knows each type around it. The type itself does not count as a type around it. A `TinaField` that stays also keeps each `TinaField` around it. The list names a type that stays as "still `TinaField`". A field that stays whole has only its own item.

To convert a field, write the v4 type in each place:

- `FieldDefinition` for a field, and `CollectionSchema` for a collection.
- `TinaSchema` for the schema, and `TinaConfig` for the config.
- For a list, add `[]` to the type of its entries.
- For a template, `TemplateSchema` in a collection, `RichTextTemplate` in rich-text, or `ArrayTemplateSchema` in an array.
- The v4 type in place of a cast to `any` or `unknown`.

Check the casts at each use. An embed also needs `key` and `label`. Then run again.

### The `of` of an array

The command never changes an object that an `of` names, or anything inside it. This is true for an `of` in any file that the config reaches. It also protects what a name in an `of` stands for. An `of` that takes its value from a parameter or a destructured `const` protects nothing.

The list names such an object once when it has one of these:

- A v3 setting or a `description`.
- A `hidden`, `templates` or another name that v4 does not take in an `of`.
- A spread.
- The type `object` or `array`.
- The type `TinaField`.

A single value with only names that v4 takes there has no item. A `t.*` call or a custom type has none either.

v4 takes only a single value in an `of`. An array of objects has `fields`. An array of blocks has `templates`. Neither has an `of`. [`array-field.md`](./array-field.md) has both forms. [Settings that stay on an array](#settings-that-stay-on-an-array) has the v3 settings of an array.

A list of fields can use the same single value. Then first write a copy in its own `const`. Use the copy as the `of`. Change only the copy. Then run again. The command then converts the field.

In the `of`, write the v4 settings by hand:

| v3 | v4 |
|---|---|
| `options` on a string | `type: 'select'` and options of the form `{ value, label }`. No option takes an empty value. |
| `required: true` | `validators: [required()]` |
| `list: false`, `required: false` | Delete it. |
| `ui.label` | `label` |
| `ui.component: 'textarea'` | `multiline: true` |
| `description`, `ui.description`, `ui.hidden`, a hidden `ui.component` | Write `description` or `hidden` on the array. An `of` takes neither. |

Give a `const` that is an `of` no type. End it with `satisfies FieldDefinition`. Do not write `FieldDefinition` as its type, also when the list says so for the import. If the `of` reads only one value from an object, such as its name, write that value there.

### Types

Give a `const` with a field the type `FieldDefinition`. Give one with a list of fields `FieldDefinition[]`. End a collection with `satisfies CollectionSchema`. A `const` that is the `of` of an array takes no type. End it with `satisfies FieldDefinition`. Without a type, the type checker misses v3 settings in it.

Give a block the type `ArrayTemplateSchema`. Give an embed the type `RichTextTemplate`. An embed needs `key` and `label`.

### Templates

The fields of a template convert, but not under the v3 type `Template`. That type does not take the v4 settings, so a field that would change stays whole. See [Known types](#known-types). The command changes no other setting of a block, an embed or a collection template. It does not change their `type`. See [Embeds](#embeds). The list names these settings on each run:

| Setting | Action |
|---|---|
| `ui.defaultItem` | Move it to the top level of the template, as a plain object in the form that v4 stores. v4 does not call a function. Write the object that it returns. Leave out a value that is new each time, such as the date. |
| `ui.previewSrc` | On a block, set `previewImage`. Else delete it. |
| `ui.itemProps` | On a block, write `itemLabel`. Else delete it. |
| Another name in `ui` | v4 does not take this here. |
| `ui` that is empty | Delete it. |
| `match`, `nameOverride` | Not in v4 yet. |
| `label` of `true` or `false` | Write a string. |
| A spread or a computed key in the template | This command does not read a spread. The object that it spreads can change too. Write the settings out. Then run again. If all of them are v4 settings, leave this. |

The list names a template with a spread on each run, because the spread can hide a `ui.defaultItem`. Its `fields` still convert.

### Images

A v4 media path has no `/` at the start. It is not a full URL. It does not include the media root. The command changes no document.

### Client components

A schema in a component file can now import `required`. Move schemas out of `'use client'` files.

## Lists

v4 takes a list as a plain object with `type: 'array'`. The command converts the everyday lists. It leaves the object in place. It keeps the order of its settings. It adds no `t` import.

A list of strings before:

```ts
{ type: 'string', name: 'hobbies', label: 'Hobbies', list: true }
```

After:

```ts
{ type: 'array', name: 'hobbies', label: 'Hobbies', of: { type: 'string', name: 'hobbies' } }
```

A list of objects before:

```ts
{ type: 'object', name: 'links', list: true, fields: [{ type: 'string', name: 'title' }] }
```

After:

```ts
{ type: 'array', name: 'links', fields: [{ type: 'string', name: 'title' }] }
```

A list of blocks before:

```ts
{ type: 'object', name: 'blocks', list: true, templates: [hero] }
```

After:

```ts
{ type: 'array', name: 'blocks', templates: [hero] }
```

### What converts

| v3, with `list: true` | v4 |
|---|---|
| `string`, `number`, `boolean`, `datetime` or `image`, with a `name` that is a string in place. The object holds only `type`, `name`, `label`, `description`, `required` and `list`. | `type: 'array'`. `list` becomes `of` with the old type and the name. With `required: true`, the `of` also gets `validators: [required()]`, because v3 requires each item too. v4 then refuses to save an empty text, image, date or number. |
| `object` with `fields` or `templates`, not both | `type: 'array'`. The command removes `list`. |

A list of objects or blocks with no `required: true` stays optional. In v4, its GraphQL type marks each item non-null.

An array also uses the rows of [Settings that convert](#settings-that-convert) for `required`, `list`, `ui.label`, `ui.description` and a `ui.component` of `'hidden'` or `null`. v4 has no default component name for an array. The command also removes a `list` setting from an object that is `type: 'array'` already.

The command reads each plain `type: 'array'` object, also one that you write. It converts or lists each v3 setting there.

### Lists that stay

Any other list stays whole. A list of references or of rich-text stays. So does a list of single values with any other setting, such as `options` or `ui`. [`array-field.md`](./array-field.md) has the forms of a v4 array. On an array, `validators` check the list. In its `of`, they check each item.

A list of strings with `options` before and after:

```ts
// v3
{ type: 'string', name: 'topics', label: 'Topics', options: ['a', 'b'], list: true }
// v4
{ type: 'array', name: 'topics', label: 'Topics', of: { type: 'select', name: 'topics', options: [{ value: 'a' }, { value: 'b' }] } }
```

These facts apply to rich-text:

- v4 takes no `templates` in an `of` or beside one.
- An array with `fields` can hold a rich-text field that has `templates`.
- The stored form of its items is then an object.

### Settings that stay on an array

| Setting | Action |
|---|---|
| `ui.itemProps` | The v4 setting is `itemLabel`. `_docs/array-field.md` says where it goes. Then delete this. |
| `ui.visualSelector` | The v4 setting is `picker`. `_docs/array-field.md` says where it goes. Then delete this. |
| `ui.defaultItem` | The v4 setting is `defaultItem`. `_docs/array-field.md` says where it goes. v4 does not call a function. Then delete this. |
| `ui.defaultValue` | The v4 setting is `defaultValue`, at the top level. v4 does not call a function. Then delete this. |
| `ui.min` | The v4 form is `min(n)` in `validators`. It accepts an empty list. `required()` refuses one. Then delete this. |
| `ui.max` | The v4 form is `max(n)` in `validators`. Then delete this. |
| `ui.component` | v4 does not read this. A component of your own needs a field plugin (`_docs/field-plugins.md`). Then delete this. |

### Embeds

The command changes no setting of a block or an embed. v4 needs `key` and `label` on each template of a rich-text field. v3 uses the name for both. Write `key: '<name>'` and `label: '<name>'` when they are missing. Each embed of a field needs its own `key`. The list names each embed with no `key` or no `label`. A `key` or `label` with the value `undefined` is missing.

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

- The lists that stay. See [Lists](#lists).
- The settings of a block or an embed. Its `fields` convert.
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

- Settings inside a `t.*` call.
- Settings of a template that are not in v3's types.
- A module name that your code builds from parts.
- Other file types, such as `.mdx`, `.css` and `.json`. It reads only `package.json` of the JSON files.

`tinacms codegen` and the type checker name most of what is left. `git grep tinacms` finds every other use of the package.

The type checker reads a JavaScript file only with `// @ts-check` or `checkJs`.

## Notes for v4

- A `format` of `yaml` needs an adapter of your own in `formatAdapters` of `tinaLocalDataLayerVitePlugin`. The command `tinacms search reindex` cannot read YAML.
- The list also names a `format` that the command cannot read, such as `FORMATS.posts`. If that `format` gives only `md`, `mdx` or `json`, keep it.
- `static` and `accept` of `media` have no setting in v4. A media plugin of your own can do both.
- v3 stores an image as `/uploads/hero.jpg`. v4 stores `hero.jpg`. The command changes no document. A v4 image field cannot save the v3 form.
- `required()` refuses no value of a boolean field. It still makes the GraphQL type non-null.
- The templates of one collection must give their `isBody` field the same name.
- `codegen` loads the config and every file that it imports without the `paths` of your `tsconfig`. Make an alias import there relative, or move the schema out of the component file.
- TypeScript can read `post.ts` while `codegen` loads `post.js`. Check that the changed file is the one that you use.
