# The `datetime` field

One of the field plugins v4 ships: the browser's own `<input type="datetime-local">`, at a fixed width of 240px, laid out as the Design reference shows.

## Files

All seven live in `plugins/fields/datetime/`:

| File | Role |
|---|---|
| `datetime-field.schema.ts` | the `t.datetime()` helper + the `datetimeSchema` validator |
| `datetime-field.client.tsx` | the descriptor — claims the `datetime` key |
| `datetime-field.ui.tsx` | the `DatetimeField` component: reads the form and does the zone work |
| `datetime-field.view.tsx` | `DatetimeFieldView`, the props-only box inside the Field Wrapper |
| `datetime-field.states.ts` | `datetimeFieldStates`, the state catalogue, with `datetimeFieldState(name)` |
| `datetime-field.states.test.tsx` | renders every catalogue state |
| `datetime-field.plugin.ts` | the manifest — `tina:field:datetime` |

## Authoring

A datetime field has `type: 'datetime'` (`DATETIME_FIELD_TYPE`). `t.datetime({...})` is a
helper that returns the same object:

```ts
import { type CollectionSchema, required } from '@tinacms/tinacms';

const collection = {
  name: 'post',
  path: 'content/posts',
  format: 'mdx',
  fields: [
    { type: 'datetime', name: 'published', label: 'Published', validators: [required()] },
  ],
} satisfies CollectionSchema;
```

`DatetimeFieldSchema` extends `BaseFieldSchema` — `name`, `label`, and
`required`. There's no `min`/`max`/`pattern`; a date has nothing else to
constrain.

Every field also takes `description`, `defaultValue` and `hidden`. Refer to
[Options every field takes](./field-plugins.md#options-every-field-takes).

There is no `dateFormat` or `timeFormat` option. The field uses the native
`datetime-local` input, which has no format tokens.

## Descriptor

The client segment (`datetime-field.client.tsx`) claims the `datetime` key:

```tsx
defineClientPlugin({
  field: {
    Component: DatetimeField,
    metadata: { layout: 'inline' },
    schema: datetimeSchema,
    parse: (stored) => {
      if (stored instanceof Date) return stored.toISOString();
      return stored == null ? undefined : String(stored);
    },
  },
});
```

There's no `defaultValue` and no `serialize` — see below.

## What a `datetime` value means

A `datetime` value is an **instant** — one point in time. `parse` shows this:
it makes a `Date` into `toISOString()`, which carries a zone.

The stored string says whether it carries a zone, and the field obeys it:

| Stored form | Example | Meaning |
|---|---|---|
| Zone-qualified | `2024-05-01T09:30:00.000Z`, `2024-05-01T09:30+10:00` | an instant |
| No zone | `2024-05-01T09:30` | the wall clock it spells |
| Date only | `2024-05-01` | that date at midnight |

An unquoted YAML date (`date: 2024-05-01`) is a date only too. The markdown
adapter reads it as the `YYYY-MM-DD` it spells, and writes it back unquoted. An
unquoted YAML timestamp with a time stays an instant, midnight UTC included.

The field never changes whether a value carries a zone. A zone-qualified value
goes back as UTC, so a touch cannot move the instant. A value with no zone
stays without one, because the field cannot know which zone another writer
meant. A new value gets UTC.

## Why there is no `defaultValue` and no `serialize`

- **`defaultValue`** — `datetime` follows the same rule as `number`: an absent
  field stays empty. `ingestDocument` seeds a field only when the descriptor
  sets `defaultValue` (`core/form/ingest.ts`), and holds it as `null`
  otherwise; `datetime` opts out, so a document with no stored date shows an
  empty input instead of a fabricated one. This matches an established pattern, so it reads as deliberate.

- **`serialize`** — The editor value and the stored value use one
  representation: an ISO 8601 string. `digestDocument` writes the editor value
  unchanged when `serialize` is absent (`core/form/ingest.ts`), and that value
  is already the stored form. `parse` exists only to make the `Date` that YAML
  frontmatter gives into that string. This is unlike `number`, which needs
  `serialize` because its editor value is a string and its stored value is a
  number.

  The component does the zone work, not `serialize`: `fromInputValue` puts the
  wall clock from the input back into the form of the stored value.

## Validation

`datetimeSchema(node)` (`datetime-field.schema.ts`) preprocesses the value,
then validates the result:

1. A `Date` instance becomes its ISO string (`value.toISOString()`).
2. `''`, `null`, and `undefined` become `undefined`.
3. Anything else passes through unchanged.

| Config | Rule | Message |
|---|---|---|
| — | The value must be a string | `<label> must be a date string` |
| — | The string must be an ISO 8601 date or date-time, and it must parse with `Date.parse` | `<label> must be a valid date` |
| — | An optional empty value passes as `.optional()` | — |

The shape rule keeps the schema and the component in agreement. `Date.parse`
takes more shapes than ISO 8601 — `May 1, 2024` for one — and the input cannot
show them.

This runs through the shared path (`validateField`). Refer to
[`field-plugins.md`](./field-plugins.md#validation-in-two-layers).

## Component

`DatetimeField` (`datetime-field.ui.tsx`) takes no props. It reads its
address, value and frame from the editor hooks, converts with `toInputValue` /
`fromInputValue`, and renders `DatetimeFieldView`:

```tsx
export function DatetimeField() {
  const address = useFieldAddress();
  const [value, setValue] = useFieldValue<string | null>(address);
  const frame = useFieldFrame();
  const inputRef = useRef<HTMLInputElement>(null);

  useFieldActivation(() => inputRef.current?.focus());

  return (
    <DatetimeFieldView
      {...frame}
      ref={inputRef}
      id={address}
      value={toInputValue(value)}
      onChange={(wallClock) => setValue(fromInputValue(wallClock, value))}
    />
  );
}
```

`DatetimeFieldView` holds no editor state. Its `value` is the input string
(`YYYY-MM-DDTHH:mm`, or `''` when empty). It calls `onChange` only when the
field is editable (not disabled, not read-only). `disabled` and `readOnly` are
props only the catalogue sets today; no schema option feeds them yet.

`toInputValue` makes a stored value into what `datetime-local` accepts
(`YYYY-MM-DDTHH:mm`). A zone-qualified value becomes the local wall clock of
that instant. A value with no zone keeps its first 16 characters. A date-only
string becomes midnight of that date.

`fromInputValue` does the opposite, and it keeps the form of the stored value.
Refer to "What a `datetime` value means" above.

The input has minute granularity, so a stored value that carries seconds or
milliseconds loses them on edit. The field writes the precision the editor can
see.

Typing only some parts of the date reads as empty, and that clears the stored
value. A stored plain date shows as midnight, and once touched it saves as
`YYYY-MM-DDTHH:mm` (or a UTC instant, if the form carries a zone).

## Design behaviours

- The box is 240px wide (`w-60 max-w-full`) and never stretches with the form.
- Empty shows the browser's pattern in muted text (`data-empty` on the input).
- A pick from the calendar counts as a change at once.
- Read-only hides the calendar button. Disabled and read-only stay still: no
  hover change, no calendar, no `onChange`, no tooltip.
- Required, error, help and warning come from the Field Wrapper. There is no
  unsaved marker on the field.
- There is no date-only variant: no schema option makes a field date-only, and
  the value helpers cannot serve a `date` input.

## State catalogue

`datetimeFieldStates` lists every look: empty, filled, required, invalid,
disabled, read-only, long label, and help and warning. The states test renders
each one.

## Where it's wired

- Manifest: `datetime-field.plugin.ts` — `tina:field:datetime`, exported as
  `datetimeFieldPlugin`.
- Registration: `plugins/fields/index.ts` adds it to `corePlugins` and exposes
  `t.datetime`.

## Tests

`datetime-field.states.test.tsx` renders every catalogue state and checks the
label, required marker, error, warning, help, `data-empty` and value. It also
checks that disabled and read-only never call `onChange`, and that a change on
an editable state does.

`datetime-field.test.tsx` covers rendering a stored instant as the local wall
clock, rendering a value with no zone as the wall clock it spells, rendering a
date-only value as midnight, rendering empty when the value is absent, writing
a picked value back through the form store, accepting an ISO datetime and a
plain date, accepting a `Date` instance, rejecting a non-date string, accepting
an absent value as optional, rejecting an absent value when `required` is true,
and ingest/digest round-trips of an unedited stored value (a full ISO string, a
date-only string, and a `Date` instance).

Three tests hold the zone contract:

- **keeps the instant when an editor opens the field and touches it** — the
  load-bearing one. Run it with a non-zero `TZ`. A zone with no offset hides
  the fault: `TZ=UTC` passes it even with no zone math.
- **keeps the value zone-qualified when an editor touches it** — catches the
  stored form dropping its zone. This one fails in every zone.
- **leaves a stored value with no zone without one** — catches the field giving
  a zone to a value that another writer made.

Run the file with at least `TZ=UTC` and one zone with an offset, for example
`TZ=Australia/Sydney`.
