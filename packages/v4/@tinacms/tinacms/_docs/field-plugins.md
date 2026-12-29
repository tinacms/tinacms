# Field plugins

A field plugin renders one schema field `type`, and it validates that field.

A field plugin supplies the `field` capability at a key. Its key is the schema
`type` that it controls. Many field plugins can operate at the same time. The
registry holds one descriptor for each type.

## The four files

Each field plugin has four small files. Give each file the name of the `type`
that the plugin controls, in the format `<type>-field.*`:

| File | Role |
|---|---|
| `<type>-field.plugin.ts` | The manifest: `definePlugin({ name, provides:['field'], field: { type, contractVersion }, client })` |
| `<type>-field.schema.ts` | The schema interface, its `FieldTypes` entry, and its Zod validator. A built-in field also has a `t.<type>()` helper, which is optional |
| `<type>-field.client.tsx` | The client segment: `defineClientPlugin({ field: descriptor })` |
| `<type>-field.ui.tsx` | The React component that the editor renders |

The files are separate for one reason. The browser bundle gets the large UI file
(`.ui.tsx`) only when the `client()` import of the plugin operates.

The `string` field (`plugins/fields/string/`) is the example in the sections
below. Use your own `type` in place of `string`. For the config options and the
validation rules of that field, refer to [`string-field.md`](./string-field.md).

For a complete, working field plugin in one file — manifest, descriptor, and
component together — copy `packages/v4/examples/barebones/tina/rating-field.tsx`.
It defines a five-star rating field end to end, including the `field: { type,
contractVersion }` manifest property that the sections below walk through.

v4 supplies four more examples:

- The `boolean` field ([`boolean-field.md`](./boolean-field.md)) is a checkbox
  with two states. For that field, `required` has no effect.
- The `number` field ([`number-field.md`](./number-field.md)) holds a string
  value in the editor and a numeric value in the document. `parse` and
  `serialize` do the conversion. The field reads its own config option, `step`,
  with `useFieldSchema`.
- The `datetime` field ([`datetime-field.md`](./datetime-field.md)) holds a
  string on both sides. It defines `parse`, but no `serialize` and no
  `defaultValue`.
- The `array` field ([`array-field.md`](./array-field.md)) repeats a fixed set
  of item fields. Its items reuse the ordinary field contract through
  `<FieldNode>` and `validateField` — see
  [Compound fields](#compound-fields) below.
- The `object` field ([`object-field.md`](./object-field.md)) groups a fixed
  set of nested fields under one name. It is the `array` field without the
  repetition, and it uses the same compound-field mechanism.
- The `select` field ([`select-field.md`](./select-field.md)) picks one value
  from a fixed `options` list. Its Zod validator is a `z.enum` with a custom
  `errorMap`, and it has no `defaultValue`, `parse`, or `serialize`.
- The `reference` field ([`reference-field.md`](./reference-field.md)) points
  at another document, and stores that document's path. Its options come from
  the content capability, not from a fixed list.
- The `image` field ([`image-field.md`](./image-field.md)) stores the media
  path of one image. It depends on the `media` capability, and it picks with
  the media picker (`useMediaPicker()`).
- The `rich-text` field ([`rich-text-field.md`](./rich-text-field.md)) uses the
  `block` layout. With `isBody`, it controls the markdown body of the file.

### 1. The manifest (`.plugin.ts`)

```ts
import { definePlugin } from '../../../core/plugin';
import { STRING_FIELD_TYPE } from './string-field.schema';

export default definePlugin({
  name: 'tina:field:string',
  provides: ['field'],
  field: { type: STRING_FIELD_TYPE, contractVersion: 1 },
  client: () => import('./string-field.client'),
});
```

`name` can be any unique string. The built-in Tina plugins use the convention
`tina:<capability>:<key>`. In this example the name is `tina:field:string`. The
capability is `field`, and the key is `string`.

`field` is necessary for a field plugin. It has two properties: `type`, the
schema type this plugin owns and the registry key, and `contractVersion`, a
number the codegen lock file records for that type
(`codegen/compile-schema.ts`). Without `field`, the registry throws
`field-plugin-no-provision` (`core/field/registry.ts`) as soon as the client
segment resolves a descriptor.

If a custom field stores a number, put `storageType: 'number'` on the field.
For example, the barebones rating field is
`{ type: 'rating', name: 'stars', storageType: 'number' }`. Its schema interface
requires `storageType`, so TypeScript reports a field that omits it. Keep
`field: { type: 'rating', contractVersion: 1 }` on the plugin manifest. Codegen
records the contract version in the lock, and the GraphQL builder uses the
storage type to index the value as a number without loading the editor plugin.
The lock reader rejects a custom numeric field without a matching version 1
contract.

### 2. The client segment and the descriptor (`.client.tsx`)

The `field` property of the segment is a `FieldDescriptor`
(`core/field/contract.ts`):

```tsx
import { defineClientPlugin } from '../../../client';
import { stringSchema } from './string-field.schema';
import { StringField } from './string-field.ui';

export default defineClientPlugin({
  field: {
    Component: StringField,
    defaultValue: '',
    metadata: { layout: 'inline' }, // 'inline' | 'block' layout hint
    schema: stringSchema,           // node -> ZodType, run by the form resolver
  },
});
```

The descriptor does not carry `type`. The registry key comes from the
manifest's `field.type` (step 1) — the resolver assigns this descriptor to
that key (`core/field/registry.ts`).

The properties of the descriptor:

- `Component` (necessary) — It has no props. It gets all its data from the
  hooks below.
- `defaultValue` — The initial value for a new or absent field, applied on
  ingest. Without it, the field starts as `null`.
- `metadata.layout` — The layout hint: `inline` or `block`.
- `metadata.labelable` — Set it to `false` to hide the outer field label. The
  `rich-text` field sets it to `false` because it renders its own label area.
- `metadata.drillable` — Set it to `true` when the field can open as its own form
  level. The editor drills in at nesting depth 3 and deeper, unless
  `drillsIn` or a list's `display: 'collapsible'` says otherwise.
- `metadata.drillsIn(node)` — Answers for one node at any level: `true`
  drills in, `false` opens in place, `undefined` leaves it to the depth rule. The
  `object` field returns it from `display`.
- `metadata.inlineBox(node)` — For a single-value field. It returns the box a
  list card holds in place of the field's widget, with the settings of that
  widget, or `undefined` to keep the widget. The `string` field returns
  `{ type: 'text', placeholder }` unless the node sets `multiline` or `mono`.
  The `number` field returns `{ type: 'number', min, max, step }`, and the card
  shows step buttons. The `array` field reads it for the items of an `of` list.
- `DrillInComponent` — Draws the field in place of the drill-in button when the
  field drills in. Without it, the editor draws its generic button. The `object`
  and `array` fields supply a card. The items of an `array` also open as a form
  level, one level below the array (see [the array field](./array-field.md#opening-an-item)).
- `schema(node)` — It returns a Zod schema for the validation in layer 1.
- `isEmpty(value)` — What the built-in `required` validator asks of this field
  type. Declare it when the generic check is wrong.
- `measure(value)` — What the built-in `min` and `max` validators compare, as
  `{ amount, unit? }`. Declare it when the generic measure is wrong.
- `validate(value, context)` — A custom check for layer 1. It returns one
  message, a list of messages, or `null`. `context` is
  `{ node, address }`: the field's own schema node and its current address.
- `parse` and `serialize` — Optional conversions between the stored value and
  the editor value. Do not add them if the two values are the same. Each one
  also receives the field's own schema node and a `FieldTransformContext`
  (`core/field/contract.ts`) as a second and third argument:
  `parse(stored, node, context)` and `serialize(value, node, context)`. Use
  them when the conversion depends on the field's config — the `rich-text`
  field reads `templates` off the node to parse markdown. Ignore them when the
  conversion is value-only, as `number` does. Returning `undefined` from
  `serialize` omits the document key or scalar list item. Explicit `null`
  list items keep their positions relative to the remaining items.
- `isEqual` — An optional custom equality check,
  `isEqual(a, b, node, context) => boolean`. The form calls it instead of
  structural equality when it decides whether a field's value changed
  (`core/form/compare.ts`). The `rich-text` field uses it to treat two AST
  values as equal when they serialize to the same markdown source. The form
  applies `isEqual` to a top-level field. A top-level field with no `isEqual`
  and a `serialize` compares what it serializes, so a field nested in it with
  its own `isEqual` (rich text in an object) counts as unchanged the same way.
- `resolveChild(value, node, segment)` — Optional. It resolves an address
  segment below the field that its `fields` cannot name into a form level:
  `{ label, fields, order }`, or `undefined`. The address walk (`fieldsAlong`)
  and the error order call it, so core never names a field type. The
  `rich-text` field resolves an anchor key (`body.anchor-0`).
- `toDocumentValue(value, node, context)` — Optional. The value the preview
  reads, when the form value holds more than the document does. The `rich-text`
  field folds its anchor entries back into their nodes.
- `validateChildren(value, node, address, registry, scope)` — An optional
  function for a compound field. It returns a flat map of nested address to messages.
  `address` is this field's own current address — not always `node.name`, since
  a nested compound field is not addressed by its bare name. Refer to
  [Compound fields](#compound-fields) below.

### 3. The schema type and the validator (`.schema.ts`)

An author writes a field as a plain object: `{ type: 'string', name: 'title' }`.
The plugin adds its schema interface to `FieldTypes`. TypeScript then knows
which options go with that `type`, at every level of a collection.
`FieldDefinition` is the union of every entry in `FieldTypes`.

```ts
declare module '../../../core/schema/field-types' {
  interface FieldTypes {
    string: StringFieldSchema;
  }
}
```

A plugin outside this package declares the module `'@tinacms/tinacms'` instead.
`packages/v4/examples/barebones/tina/rating-field.tsx` is an example.

End a collection that you keep in a variable with `satisfies CollectionSchema`.
Without it, TypeScript reads `type` as any string and refuses the collection.

`t.string({...})` is a helper that returns the same object. A new field does not
need one. The related function `stringSchema(node)`
converts `required`, `min`, `max`, and `pattern` into Zod rules.

```ts
export const string: ValueFieldHelper<StringFieldSchema> = (config) => ({
  ...config,
  type: 'string',
});
```

The type of the result keeps whether the author set `hidden` or `description`,
because the `of` field of an array refuses both. To set one of them after the
call, annotate the variable with the schema type:

```ts
const title: StringFieldSchema = t.string({ name: 'title' });
title.hidden = true;
```

Without the annotation, the assignment is a type error. TypeScript refuses an
annotated field in `of`, so pass the helper's result there directly.

### 4. The component (`.ui.tsx`)

The component gets its address and its resolved schema node from the context.
`<Field>` supplies both of them. The component gets the value and the errors
from hooks that use the address (`editor/hooks.ts`). The component has no
`value` prop and no `onChange` prop. Thus each field is one react-hook-form
subscription, and a keystroke does not render the full form again.

```tsx
import { useRef } from 'react';
import {
  useFieldActivation, useFieldAddress, useFieldErrors, useFieldValue,
} from '../../../editor';

export function StringField() {
  const address = useFieldAddress();
  const [value, setValue] = useFieldValue<string>(address);
  const errors = useFieldErrors(address);
  const inputRef = useRef<HTMLInputElement>(null);

  useFieldActivation(() => inputRef.current?.focus()); // opt-in focus when active

  return (
    <div>
      <input ref={inputRef} id={address} value={value ?? ''}
        onChange={(e) => setValue(e.target.value)} />
      {errors.map((e) => <span key={e} role='alert'>{e}</span>)}
    </div>
  );
}
```

Hooks:

| Hook | Function |
|---|---|
| `useFieldAddress()` | Gives the address of this field |
| `useFieldSchema<T>()` | Gives the resolved schema node of this field, which holds the render hints such as `step` |
| `useFieldValue<T>(address)` | Gives `[value, setValue]` from the react-hook-form controller |
| `useFieldErrors(address)` | Gives every validation message at `address` or under it |
| `useFieldActivation(handler)` | Runs `handler` when this field becomes the active field, for visual editing |
| `useFieldFrame(options?)` | Gives the label, `htmlFor`, errors, help, `disabled` and `readOnly` for `FieldWrapper`. `disabled` and `readOnly` come from the field's schema or from an enclosing field. `{ warnings }` adds amber messages that do not block Save. `{ ownErrorsOnly: true }` keeps only the errors on this field's own address. It also returns `active`, which is `true` while the preview points at the field; `FieldWrapper` renders it as `data-active`. |
| `useOpenLevel()` | Gives a function that opens this field as the next form level |
| `useInvalidFieldCount()` | Gives how many fields under this field show an error. It counts fields, not messages. |
| `useIsOpenLevel()` | Gives `true` when this field is the open form level |
| `useInvalidFieldCounts(addresses)` | Gives the `useInvalidFieldCount()` value for each address, in the same order. A list field reads it for its items. |
| `useListItems()` | Gives `openLevel`, `isRevealed` and `touch` for the items of a list field, by item address, plus `insert`, `move` and `remove`, which a list field uses for every insert, move or remove (append and replace need none) so the error summary follows the items |

A field that supplies a `DrillInComponent` builds it from these hooks and
`@tinacms/ui` only:

```tsx
function SettingsCard() {
  const open = useOpenLevel();
  const count = useInvalidFieldCount();
  const { label } = useFieldFrame({ ownErrorsOnly: true });
  return (
    <DrillInCard
      label={String(label)}
      invalidCount={count}
      onOpen={open}
    />
  );
}
```

## Options every field takes

These options sit at the top level of a field. v4 has no `ui` wrapper
([ADR-029](../../../../../adr/v4/029-field-ui-options.md)).

| Key | Type | Effect |
|---|---|---|
| `description` | `string` | Help text under the label. It is the input's accessible description. |
| `defaultValue` | `JsonValue` (not `null`) | The value the field starts with in a new item. |
| `hidden` | `boolean` | Renders no label, description or editor. The value is kept. |

### `defaultValue`

- It fills the field when an editor adds a new item to an array, for example
  with the Add button of a list of objects or a block. Fields inside an object
  of the new item get theirs too. A loaded document never gets it, so a
  cleared field stays cleared.
- It is a stored-form value: what the file would hold, not what the editor
  holds. It runs through the plugin's `parse`. A falsy default (`0`, `''`,
  `false`) is a real default.
- Precedence in a new item: the array's or template's `defaultItem`, then the
  field's `defaultValue`, then the plugin's own default, then `null`. The
  plugin's default is an editor value and skips `parse`.
- An object default is cloned for each new item.
- A rich-text default is written in stored form. With the default codec, that
  is markdown:

```ts
import type { FieldDefinition } from '@tinacms/tinacms';

const body: FieldDefinition = {
  type: 'rich-text',
  name: 'body',
  defaultValue: 'Write something here.\n\n- First point',
};
```

### `hidden`

- The value is loaded, parsed, serialized and saved like any other value.
- A hidden field is skipped by editor validation, so it never blocks Save. A
  hidden object or array also skips its children.
- It works on any field type, at the top level and inside an item.
- `hidden` wins over `description`.
- On the `of` field of a scalar array, `hidden` and `description` fail the
  build. Set them on the array.

### What is not a field option

Widgets, `parse`, `format` and validation belong to the field plugin and to
validators. To show a value with another widget, register a field plugin for
it. For a one-off transform on one field, use a collection hook. Array-only
options (`defaultItem`, `itemLabel`, `picker`, `previewImage`) are in
[array-field.md](./array-field.md).

### Dropped options fail the build

`tinacms build` fails when a field sets a v3 option that v4 does not have. The
error names the field and the collection, and says what to use instead:

| Option | Use instead |
|---|---|
| `ui` | Top-level `description`, `defaultValue`, `hidden`, `itemLabel`, `picker`, `display`. |
| `component` | A field plugin for the widget. |
| `parse` | `parse` on the field plugin, or a collection hook. |
| `format` | `serialize` on the field plugin, or a collection hook. |
| `validate` | Named validators in `validators`. |
| `min`, `max` | The `min()` and `max()` validators. |

A templates array that sets `defaultItem` fails the build too. Set it on each
template. A `picker` value other than `'list'` or `'grid'`, or a `picker` on an
array without `templates`, fails the build. So does an object `display` other
than `'fieldset'`, `'collapsible'` or `'drillIn'`.

## Validation in two layers

The form resolver (`editor/resolver.ts`) calls `validateField`
(`core/validation.ts`). `validateField` runs the two layers in order and joins
their messages. The spec is
[the field plugins spec, Validation section](../../../../../adr/v4/plugins/field-plugins.md#validation).

1. **Plugin-level** — `descriptor.validate(value, context)`. It runs on every
   field of the `type` the plugin owns. `context` is `PluginValidationContext`,
   `{ node, address }`.
2. **Field-level** — each `{ name, args }` entry in the node's `validators`
   list, in order. A plugin registers a `ValidatorFactory` under `name`; the
   factory takes `args` and returns the rule. The rule gets
   `FieldValidationContext`: `{ node, address, siblings, values, isEmpty,
   measure }`.

A save through the Backend runs only layer 2, the field-level named validators.
It runs them on stored values: a number field holds `5`, not `'5'`, and a
rich-text field holds its Markdown source. A field plugin's `descriptor.validate`
and `descriptor.schema` stay client only.

Both layers return the same shape, `string | string[] | null`
(`Validate<TValue, TContext>` in `core/field/contract.ts`). Only layer 2 sees
`siblings`; a plugin-level rule is scoped to its own field.

`descriptor.schema(node)` still runs first, but it is not a layer of rules. It
gives the shape of the value and the coercion the editor needs: a number field
holds a string in the form and a number in the document. A field type declares
no `required`, `min`, `max` or `pattern` there.

### The rules that v4 supplies

`required`, `min`, `max` and `pattern` are field-level validators that a core
plugin registers (`plugins/validators/`). A collection attaches them like any
other:

```ts
import { type FieldDefinition, max, min, required } from '@tinacms/tinacms';

const title: FieldDefinition = {
  type: 'string',
  name: 'title',
  validators: [required(), min(3)],
};
const tags: FieldDefinition = {
  type: 'array',
  name: 'tags',
  of: { type: 'string', name: 'tag' },
  validators: [max(5)],
};
```

Two descriptor hooks let a field type answer them:

- `isEmpty(value)` — what `required` asks. The default counts `null`,
  `undefined`, `''`, an empty array and an empty object as empty. The
  rich-text field declares its own, because an empty paragraph is an empty
  document. The boolean field declares `() => false`, so `required` has no
  effect on a checkbox.
- `measure(value)` — what `min` and `max` compare, as
  `{ amount, unit? }`. A string measures its length in `characters`, an array
  its `items`, a number its own value. The number field declares its own,
  because the editor holds a string.

`min` and `max` pass an empty value, so a field with `required()` and `min(3)`
reports one message, not two.

The Backend has no descriptor, so a field type that stores a value in a
different form declares `stored` on its manifest `field`:
`stored?: { isEmpty?, measure? }`. Both are pure functions with no client
import. The Backend falls back to the default helpers when a field omits them.

- The boolean field is never empty.
- The rich-text field is empty when its Markdown is blank. Its `measure`
  returns `null`, so `min` and `max` do not run on it.
- The object field is empty only when its value is `null` or `undefined`.
  It also sets `childrenWhenAbsent`, so an absent object still has its
  subfields checked, as the form does with an empty object.

A plugin registers factories through the `validator` capability
([plugins.md](./plugins.md#validator-plugins)). `TinaProvider` builds the
`ValidatorRegistry` from every installed plugin at boot, and `FormProvider`
hands it to the resolver. `compileSchema` fails on a `name` no installed
plugin registers, and `validateField` throws `validator-unknown` for the same
case at runtime. The barebones example registers `matches` and `differentFrom`
(`packages/v4/examples/barebones/tina/validators.ts`).

### `args` holds data, never a function

`args` is `JsonValue[]` (`core/json.ts`), because `compileSchema` writes each
`{ name, args }` entry into `tina-lock.json`. A function does not survive
JSON, so it cannot be an argument. The logic of a rule stays in the factory,
in the plugin; the collection supplies only the data that configures it.

```ts
import type { FieldDefinition } from '@tinacms/tinacms';
import { minLength } from './validators';

// Wrong. A function is not JSON, and this does not compile.
const wrong: FieldDefinition = {
  type: 'string',
  name: 'slug',
  validators: [{ name: 'custom', args: [(value) => value.length > 3] }],
};

// Correct. The plugin holds the logic; the collection supplies the number.
const slug: FieldDefinition = {
  type: 'string',
  name: 'slug',
  validators: [minLength(3)],
};
```

A rule that one collection needs, and that no data can configure, is a field
plugin of its own, not a validator.

A compound field sets `siblings` for its children: the `array` field passes
the item, the `object` field passes the object
(`array-field.client.tsx`, `object-field.client.tsx`).

## Replace a built-in field

If you register a second plugin at a `type` that is already in use, the registry
throws an error (`core/field/registry.ts`). To prevent the error, declare the
override:

```ts
definePlugin({
  name: 'my:field:string',
  provides: ['field'],
  field: { type: 'string', contractVersion: 1 },
  client: () => import('./my-string.client'),
  overrides: [{ capability: 'field', key: 'string' }],
});
```

## Write a new field plugin

This example makes a color field:

1. Make the folder `plugins/fields/color/` with the four files above.
2. In `.plugin.ts`, set `field.type` to `'color'`. In `.client.tsx`, use an
   `<input type="color">` component. Set `defaultValue` to `'#000000'`. Add an
   optional `validate` function for the hexadecimal value.
3. In `.schema.ts`, write `ColorFieldSchema` with `type: 'color'`, and add it
   to `FieldTypes`.
4. Add the plugin to `corePlugins` in `plugins/fields/index.ts`.
5. Confirm the new field works as an `array` item field, not only at the top
   level of a collection. Put `{ type: 'color', ... }` in an `array`'s own `fields`, and
   render it nested (`items.0.swatch`). An item field renders through
   `<FieldNode>`, not `<Field>` — refer to
   [Compound fields](#compound-fields). A field that reads something only a
   top-level field has (the collection, a top-level-only address assumption)
   breaks there; a field built only from its own node, its own address, and
   the hooks above does not.
6. Add the field to `FIELDS` in `plugins/fields/stored-values.test.tsx`. A
   hand-edited file can hold any value in any field, so the component must
   render a value of any type without a crash.

Do no more steps. You do not change the registry.

## Adapt a v3 field

A v3 custom field is a component that gets `input`, `meta` and `field` as
props. A v4 field component has no props. A small adapter reads the v4 hooks
and gives the v3 component the props it expects. Thus the v3 component runs
without a rewrite.

```tsx
import type { ComponentType } from 'react';
import type { FieldSchema } from '@tinacms/tinacms';
import {
  useFieldAddress, useFieldErrors, useFieldSchema, useFieldValue,
} from '@tinacms/tinacms/react';

interface V3FieldProps<T> {
  input: { name: string; value: T; onChange: (value: T) => void };
  meta: { error?: string };
  field: FieldSchema;
}

export function fromV3Field<T>(V3Component: ComponentType<V3FieldProps<T>>) {
  return function V3FieldAdapter() {
    const address = useFieldAddress();
    const [value, setValue] = useFieldValue<T>(address);
    const errors = useFieldErrors(address);
    const field = useFieldSchema();

    return (
      <div>
        <V3Component
          input={{ name: address, value, onChange: setValue }}
          meta={{ error: errors[0] }}
          field={field}
        />
        {errors.map((e) => <span key={e} role='alert'>{e}</span>)}
      </div>
    );
  };
}
```

Give the adapted component to the descriptor. The manifest is the same as for
any field plugin (step 1):

```tsx
import { defineClientPlugin } from '@tinacms/tinacms/client';
import { MyV3ColorPicker } from './my-v3-color-picker';

export default defineClientPlugin({
  field: {
    Component: fromV3Field(MyV3ColorPicker),
    defaultValue: '#000000',
    metadata: { layout: 'inline' },
  },
});
```

What the adapter supplies:

| v3 prop | v4 source |
|---|---|
| `input.name` | `useFieldAddress()` |
| `input.value`, `input.onChange` | `useFieldValue(address)` |
| `meta.error` | The first message from `useFieldErrors(address)` |
| `field` | `useFieldSchema()` |

Limits:

- Remove `wrapFieldsWithMeta` from the v3 component. `<Field>` renders the
  label, and the adapter renders the errors.
- The adapter does not supply `form` or `tinaForm`. Those props are the v3
  Final Form API, and v4 has no equivalent. A component that uses them needs a
  rewrite as a v4 field (refer to [Write a new field plugin](#write-a-new-field-plugin)).
- The adapter does not supply `input.onBlur`, `input.onFocus` or the other
  `meta` flags. Remove those calls from the v3 component.

## Addresses

`<Field>` compares `address` to the field `name` in the collection
(`editor/field.tsx`). The two values must be the same. `useFieldErrors` uses
that same name as the key of the errors.

## Compound fields

A compound field holds a value built from other fields — `array` is the
shipped example. Its item fields are not in the collection schema, so they
need three extra pieces. Each one has a plain, ordinary counterpart; refer to
[`array-field.md`](./array-field.md) for the full, worked example.

- **Rendering** — `<FieldNode address node>` (`editor/field.tsx`) renders one
  resolved node at an address, the same way `<Field>` does after it resolves a
  node by name. A compound field's component renders one child field per row
  with `<NestedFieldRow address node>` (`editor/field.tsx`) — the label and
  `<FieldNode>` pair, with a nested address such as `items.0.title`. `array`
  and `object` both use it; a new compound field imports it, it does not copy
  it.
- **Parse and serialize** — `context.registry` (`FieldTransformContext`,
  `core/field/contract.ts`) carries the registry into `parse` and `serialize`.
  A compound field's `parse`/`serialize` calls `ingestDocument`/
  `digestDocument` again, with its own item `fields` and that registry, so its
  items go through the same conversion path as the top-level form.
- **Validation** — `validateChildren(value, node, address, registry, scope)`
  on the descriptor calls `validateFieldTree(subfield, subDescriptor, subValue,
  \`${address}.${index}.${subfield.name}\`, registry, { ...scope, siblings: item
  })` (`core/validation.ts`), once for each item field, and merges what it
  returns. Set `siblings` to the item, so a field-level validator on an item
  field reads the item, not the document root. Build the item's
  address from the `address` parameter, not from `node.name` — a nested
  compound field (an array inside an array) is not addressed by its bare name.
  `validateFieldTree` runs `validateField`, then — if the item field is itself
  compound — calls its `validateChildren` too, so the recursion is not
  something you write by hand; it falls out of every compound field calling
  `validateFieldTree` the same way. The top-level resolver
  (`editor/resolver.ts`) starts this same call for each collection field, then
  merges what it returns.

  `validateFieldTree` does not additionally write a message onto a compound
  field's own address — do not add that yourself either. react-hook-form
  represents a registered `useFieldArray` address as a real array of its
  items' errors, and drops anything else — including your own descriptor's
  `type`/`message` — sitting alongside it. `useFieldErrors(address)`
  (`editor/hooks.ts`) gets a compound field's own message from its children
  instead, by reading: `collectFieldErrorMessages`
  (`editor/field-errors.ts`) walks every node under `address` in whatever
  tree react-hook-form actually kept, and collects every message it finds.
  So `useFieldErrors('authors')` sees an item's message the same way
  `useFieldErrors('authors.0.name')` does, at any depth, without the resolver
  needing to place it there.

This makes every ordinary field an item field for free — an `array`'s `fields`
accepts any registered type, unmodified. One descriptor hook does not cross the
boundary: `isEqual` runs for a top-level field only. A nested `rich-text` item
uses structural equality for dirty tracking, not its source-level check, so
editor-only changes to its tree read as an edit. The converse is not automatic:
a new field type is not confirmed to work as an item field until you put one
inside an `array` and render it nested. Refer to
[Write a new field plugin, step 5](#write-a-new-field-plugin). Two compound
fields nest for free too, as long as each one's `validateChildren` calls
`validateFieldTree` with its own current `address` rather than `node.name` —
`array` inside `array` is the test in `array-field.test.tsx`, and a future
`reference` gets the same recursion without either field knowing about the
other.
