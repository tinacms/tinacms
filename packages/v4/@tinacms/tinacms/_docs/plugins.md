# Plugins

v4 has one type of plugin: a manifest that you give to `definePlugin`. The
capabilities in the `provides` property give the type of the plugin. v4 has no
different functions such as `defineFieldPlugin` or `defineMediaPlugin`.

```ts
// core/plugin.ts
import { definePlugin } from '@tinacms/tinacms';

definePlugin({
  name: 'tina:field:string',                       // unique identity
  provides: ['field'],                              // capabilities it satisfies
  field: { type: 'string', contractVersion: 1 },    // the field it provides
  client: () => import('./string-field.client'),    // lazy client segment
});
```

`definePlugin` is an identity function. It applies the types to the manifest,
then it returns the manifest.

## The manifest

The manifest of a field plugin (`PluginManifest`, `core/plugin.ts`) has four
properties:

| Property | Role |
|---|---|
| `name` | The unique identity. Any string is permitted. The core plugins use the format `tina:<capability>:<key>`. |
| `provides` | The capabilities that the plugin supplies. A field plugin uses `['field']`. |
| `field` | The field provision: `{ type, contractVersion }`. `type` is the schema type this plugin owns and the registry key. `contractVersion` is a number that the codegen lock file records for that type (`codegen/compile-schema.ts`). |
| `client` | A lazy import of the client segment, which holds the descriptor. |

A field plugin needs `field`. Without it, the registry throws
`field-plugin-no-provision` (`core/field/registry.ts`) as soon as it finds a
field descriptor in the client segment. `type` lives here, on the manifest —
not on the descriptor. Refer to
[field-plugins.md](./field-plugins.md#2-the-client-segment-and-the-descriptor-clienttsx).

A field plugin can also have a fifth property, `overrides`. Add `overrides` to
replace a built-in field at a key that is already in use. Refer to
[field-plugins.md](./field-plugins.md#replace-a-built-in-field).

## Capabilities

`Capability` has these values: `'field'`, `'validator'`, `'hooks'`, `'content'`,
`'auth'`, `'media'`, `'search'`, and `'screen'`. `field`, `validator` and `hooks` are keyed
capabilities. Many field plugins can operate at the same time, one plugin for
each schema `type` such as `string` or `image`. Many validator plugins can
operate at the same time, and one plugin can register many validators; the key
is the validator's name. Many hook plugins can operate at the same time, and
one plugin can register many hooks; the key is the hook's name.

`auth`, `content`, `media` and `search` are singleton capabilities. One plugin
provides each, and its store slice mounts at the capability key, for example
`store.media`. One plugin can provide several singletons, such as
`provides: ['auth', 'media']`. Its client segment then sets `slices`, keyed by
capability, instead of `slice`, and its server segment routes under each
capability, for example `auth/<op>` and `media/<op>`. Another plugin can
replace one of those capabilities with `overrides`, and the rest stay with the
first plugin.

## Validator plugins

A validator plugin registers named, parameterised rules that a collection
attaches to individual fields. The manifest lists the names in `validators`,
so `compileSchema` can check a collection without loading client code. The
client segment and the server segment each hold one factory for each name. A
name that the manifest lists without a factory, or a factory the manifest does
not list, throws at boot. A plugin with no server segment stops the whole RPC
handler from composing.

```ts
// manifest
definePlugin({
  name: 'acme:validators',
  provides: ['validator'],
  validators: ['after'],
  client: () => import('./validators.client'),
  server: () => import('./validators.server'),
});

// validators.client.ts
export default defineClientPlugin({
  validators: {
    after:
      (other) =>
      (value, { siblings }) =>
        typeof value === 'string' &&
        typeof siblings[String(other)] === 'string' &&
        value <= siblings[String(other)]
          ? `Must be after ${other}`
          : null,
  },
});

// validators.server.ts: the same factories, from a module with no client import
import { after } from './validator-factories';

export default defineServerPlugin({ validators: { after } });

// in a collection
const endDate: FieldDefinition = {
  type: 'datetime',
  name: 'endDate',
  validators: [{ name: 'after', args: ['startDate'] }],
};
```

Where a validator runs:

- The built-in validators (`required`, `min`, `max`, `pattern`) run in the
  form. They also run on the Backend when the collection saves through it.
- A custom validator runs in the form and on the Backend. A collection with a
  custom validator saves through the Backend, so it needs the site's server
  route, and `mountHandler(config)` needs the schema.

### Names are global, so give them a prefix

The registry key is the validator name alone, not the plugin name. Two plugins
that register `after` are a conflict, and the second one throws at boot. Give
each name a prefix that is unique to the plugin, in the same way that a plugin
name does:

```ts
validators: ['acme.after', 'acme.matches'];
```

A first-party validator that v4 supplies uses a bare name, such as `after`.

Declare `overrides: [{ capability: 'validator', key: 'after' }]` to replace a
name on purpose.
Refer to [Validation in two layers](./field-plugins.md#validation-in-two-layers)
for the context a rule receives and the order the layers run in.

## Form hook plugins

A form hook plugin registers named hooks that a collection attaches to its
forms. The manifest lists the names in `hooks`, so `compileSchema` can check
a collection without loading client code. The client segment holds one
factory for each name. A factory takes the `args` the collection wrote and
returns the hooks to run. Every hook is optional.

```ts
// tina/hooks.ts
import { defineHook, defineHooksPlugin } from '@tinacms/tinacms';

export const trimTitle = defineHook('trimTitle', () => ({
  beforeSave: (document) => ({
    ...document,
    title: String(document.title ?? '').trim(),
  }),
}));

export const logSave = defineHook('logSave', (prefix: string) => ({
  afterSave: (_document, { path }) => {
    console.info(`${prefix} ${path}`);
  },
}));

export const hooksPlugin = defineHooksPlugin('example:hooks', [
  trimTitle,
  logSave,
]);

// tina/config.ts
import { hooksPlugin, logSave, trimTitle } from './hooks';

export default defineConfig({
  plugins: [localContentPlugin(), hooksPlugin],
  schema: { collections: [postCollection] },
});

export const postCollection = {
  name: 'post',
  hooks: [trimTitle(), logSave('saved')],
  fields: [...],
};
```

`defineHook` names a hook and types its arguments. The helper it returns
builds the `HookRef` a collection lists. `defineHooksPlugin` builds the
manifest and the client segment from a list of hooks. It loads the hook
bodies with the manifest, so a hook that imports browser-only code uses the
long form.

### The long form

```ts
// tina/hooks.ts
import { type HookRef, definePlugin } from '@tinacms/tinacms';
import { type JsonValue, defineClientPlugin } from '@tinacms/tinacms/client';

export const trimTitle = (): HookRef => ({ name: 'trimTitle' });
export const logSave = (prefix: string): HookRef => ({ name: 'logSave', args: [prefix] });

export const hooksPlugin = definePlugin({
  name: 'example:hooks',
  provides: ['hooks'],
  hooks: ['trimTitle', 'logSave'],
  client: async () => ({
    default: defineClientPlugin({
      hooks: {
        trimTitle: () => ({
          beforeSave: (document) => ({
            ...document,
            title: String(document.title ?? '').trim(),
          }),
        }),
        logSave: (prefix: JsonValue) => ({
          afterSave: (_document, { path }) => console.info(`${String(prefix)} ${path}`),
        }),
      },
    }),
  }),
});
```

The long form keeps the client segment behind `() => import(...)`, the same
as a field plugin.

| Hook | Runs | Receives | Returns |
|---|---|---|---|
| `beforeSave` | after validation passes, before `onSave` | the digested document | the document to save, or a Promise of it |
| `afterSave` | after `onSave` resolves and the form is clean | the saved document | `void` or a Promise |
| `onChange` | on every field value change | `{ address, value }` of the changed field; `value` is the form value, not the stored one | `void`, synchronously |

Every client hook also receives a scope: `{ formId, path, collection }`.

A hook transforms the document. A rule about a field is a field validator,
also when the rule reads other fields. The validator reads them through
`siblings`, and the form shows its message at that field. A `beforeSave`
throw cannot point at a field, so the editor sees it only at the save button.

A hook from the forms above runs in the browser. A `beforeSave` throw stops
the save in the form only. A direct call to the content API does not run it.
To enforce a rule, give the hook a server side
([Client and server hooks](#client-and-server-hooks)).

A collection runs the hooks it lists, in the order it lists them. A
collection with no `hooks` runs no hooks. `config.plugins` order and
`dependsOn` do not change hook order.

After a save, the form shows the document that the save stored. A value
that a `beforeSave` hook changed shows at once, with no reload. A key that
the collection does not declare does not go through `serialize`, and the
form does not show it.

`beforeSave` hooks form a pipeline. Each one receives the document the
previous one returned. A hook that throws stops the save. `onSave` does not
run. The form stays dirty. A throw from `afterSave` reaches the caller of
`useFormSave` as an `AfterSaveHookError`. The save has already landed. A
throw from `onChange` goes to the console. The next hook still runs.
TinaCMS does not await an `onChange` hook.

Names are global, so a third-party plugin gives them a prefix
(`acme.logSave`). Declare `overrides: [{ capability: 'hooks', key }]` to
replace a name on purpose. Refer to
[ADR-025](../../../../../adr/v4/025-form-hook-registration.md)
for the decision.

A `beforeSave` hook can move, add or remove list items. To change an item,
change it in place or spread the original item. The file can hold fields that
the schema does not declare, and TinaCMS follows the original item to keep them.

```ts
// Good: each item is the original item, with a new label.
beforeSave: (document) => ({
  ...document,
  blocks: document.blocks.map((item) => ({ ...item, label: item.label.trim() })),
});

// Refused: each item is a new object, and the original items are gone.
beforeSave: (document) => ({
  ...document,
  blocks: document.blocks.map(({ _template, label }) => ({
    _template,
    label: label.trim(),
  })),
});
```

This rule applies when the content provider gives a `revision`, as
`tinaCloud()` does. The save stops before the write, with the code
`untraceable-items`, when a hook makes one of these changes and an item can hold
such a field. The edits stay in the form.

- A hook builds or deep-copies an item and also changes it, as in the second
  example.
- A hook removes an item and adds another one in the same save, in any list. To
  TinaCMS, this looks the same as an item that the hook built again. When you
  want both changes, delete in one save and add in the next one.
- A hook moves an item to another list, or changes its template.
- A hook puts two copies of an item that holds such a field in the document.

A hook that only removes items, only adds items, or only changes their order
does not stop the save. An editor can remove and add items by hand in one save.

The check covers list items only. TinaCMS does not see these changes, and the
undeclared fields are lost or stay on the wrong item with no message:

- A hook deletes a list item and builds its content again in an object field.
- A hook deletes an object field and builds its content again as a list item.
- A hook spreads one original item and gives it the content of another one. The
  item keeps the undeclared fields of the item that the hook spread.

### Client and server hooks

A hook can have a server side. The server side runs on the site's own server
(the Backend) for every save to a collection that lists the hook. It runs for
every Data Layer, TinaCloud included.

```ts
// tina/hooks.ts
import { defineHook, defineHooksPlugin } from '@tinacms/tinacms';

export const slug = defineHook('slug', {
  client: () => ({
    beforeSave: (document) => ({ ...document, slug: String(document.slug ?? '').toLowerCase() }),
  }),
  server: () => import('./slug.server'),
});

export const hooksPlugin = defineHooksPlugin('example:hooks', [slug]);

// tina/slug.server.ts
import { defineServerHook, reject } from '@tinacms/tinacms/server';

export default defineServerHook(() => ({
  beforeSave: (document, { session }) => {
    if (document.published && !session?.roles.includes('admin')) {
      reject('Only admins can publish');
    }
    return document;
  },
}));
```

`client` and `server` are both optional. `defineHook(name, factory)` stays
client only. Both sides take the same `args`, and `defineHook` checks that
their types agree. `server` is a lazy `() => import(...)`, so the browser
never loads it.

A server hook receives `{ path, collection, session, branch }`. It has no
`formId`, because a server save has no form. `session` is the saving user's
`Session`, or `null` when no auth plugin verifies the request. `branch` is the
branch the provider writes to. `tinaCloud()` gives the project's default
branch when the editor picked none. A Data Layer with no branches, such as the
local one, gives `undefined`.

A save to a collection that lists a hook with a server side goes to the
`content/update` op of the site's server. That op verifies the session, runs
the server `beforeSave` hooks in the collection's order, writes through the
content provider, and then runs every server `afterSave`. A save to any other
collection goes straight to the content provider.

- `reject(message)` stops the save. The editor sees `message` at the save
  button, and the form stays dirty. The provider does not write.
- Any other throw stops the save with a generic error. The response does not
  carry the message, so no internal detail reaches the browser.
- A server `afterSave` throw does not undo the save. Every other `afterSave`
  still runs, and the form raises an `AfterSaveHookError`.
- A slow server hook slows every save to its collection.

The save needs the site's server route. Mount the RPC handler with the
whole config, `mountHandler(config)`, so it gets the schema. The admin calls
it at `/api/tina`. Set `rpcUrl` in `defineConfig` when the site mounts it
somewhere else, and the handler pins its route to the same value. A site with no server runtime cannot save to the
collection, and the save fails with "This collection runs checks on the site's
server, so it needs the site's server route." Core never falls back to a direct write. On
`vite dev`, `tinaLocalDataLayerVitePlugin` serves the route for the local
Data Layer.

Import a `*.server.*` file only through a `server` loader.
`tinaLocalDataLayerVitePlugin` replaces each `*.server.*` module under
`tina/` with a stub in a client build. A Next.js site has no such step, so
the rule is the only guard there.

TinaCloud still accepts a write that an editor's token sends straight to it.
Such a write skips the server hooks. Until TinaCloud requires a server-only
secret for writes to a hooked collection, server hooks guard saves that go
through the admin, not every possible write. Refer to
[ADR-028](../../../../../adr/v4/028-server-save-hooks.md) for the decision.

## Server segment routes

Capability RPC carries JSON ops only. Some protocols need their own HTTP
surface: their own methods, paths, status codes and headers. A plugin can
declare **routes** for them. The MCP plugin uses one
([MCP](./mcp.md)).

```ts
definePlugin({
  name: 'tina-mcp',
  routes: ['mcp'],
  server: () => import('./server'),
})

// server.ts
defineServerPlugin({
  routes: {
    mcp: publicRoute((request, route) => handleMcp(request, route)),
  },
})
```

- `routes` on the manifest lists the route names. The server segment holds
  one handler for each name under the reserved `routes` key. A name with no
  handler, a handler with no name, or a handler not wrapped in
  `publicRoute()` fails when the handler composes.
- A route mounts at `<rpcUrl>/<name>`. Without an `rpcUrl`, the handler matches
  the last path segment that names a route, under any prefix, as it matches an
  op. The route receives every request at that path or below it, with any
  method and any body.
- A route name is one path segment: letters, digits, `-`, `.`, `_` and `~`
  (the unreserved characters of a URL, RFC 3986). It cannot be empty, `.` or
  `..`. Any other name fails compose with `route-name-invalid`.
- A route name must not equal a capability, the name of a plugin that mounts
  ops, or `session`. Two plugins with the same route name are a conflict.
- A plugin that lists routes needs the schema on the handler:
  `mountHandler(config)`. Without it, a request to a
  route answers `500` with `route-needs-schema`, and the other requests work.

`publicRoute` comes from `@tinacms/tinacms/server`, with the types
`RouteHandler`, `RouteContext`, `RouteCaller` and `RouteAuth`. A route has no
transport authentication, because its protocol defines its own `401`. So
every route must use `publicRoute()`, and `grep publicRoute` lists every
route, as `grep publicOp` lists every public op.

### Authenticate with `route.as()`

The second argument of a route is its `RouteContext`. `route.as(request)` runs
the `getSession` of the `auth` provider on the request. It returns `null`, or
a caller for that session:

```ts
const caller = await route.as(request);
if (!caller) return new Response(null, { status: 401 });

const doc = await caller.server.content.get({ collection: 'post', path: 'hello.md' });
```

`caller.server` is an in-process `RpcProxy`, the same typed proxy the admin
uses. It calls ops through the host's own dispatch, with the request's bearer
token. Each call runs the same checks as an RPC request from the admin: the
session, the plugin-level `requires` permission and the op permissions. A
`content/update` or `content/create` runs the validators and the server save hooks. A failure
throws the same `RpcError`. Do not check permissions by hand.

`route.auth` tells the route what `as()` does on this host:

- `'session'`: an auth plugin verifies a session.
- `'open-local'`: the Local Data Layer with no auth plugin. `as()` returns a
  caller with a `null` session and checks nothing.
- `'none'`: the RPC handler with no auth plugin.

Two hosts mount routes: the RPC handler, and `tinaLocalDataLayerVitePlugin`
when `localContentPlugin()` provides `content`. The Vite plugin sends a route
only requests from a loopback host. With another content provider, it answers
`503 route-needs-backend`.

### Trust

A route reads the raw request, so it can read the editor's bearer token. Any
server segment can do the same through `requestContext().request`. Install a
route plugin only if you trust it with editor sessions.

Refer to
[ADR-007](../../../../../adr/v4/007-full-stack-plugins-client-backend-segments.md)
for the decision.

## Replace or remove a screen

A plugin replaces the screen of a different plugin with an override. The
plugin declares `provides: ['screen']` and
`overrides: [{ capability: 'screen', key }]`, and contributes a screen with the
same `name`:

```ts
definePlugin({
  name: 'my:media',
  provides: ['screen'],
  overrides: [{ capability: 'screen', key: 'media' }],
  client: () => import('./my-media.client'),
});
```

If the plugin contributes no screen with that `name`, the override removes the
screen. A `globalNav` entry that targets a removed screen does not render.
Two overrides of one screen throw an error at boot
(`core/screen/registry.ts`).

### Home

Home is the screen with the name `home`. The core plugin
(`plugins/home/home.plugin.ts`) contributes it, with a `globalNav` entry that
targets it. The admin shows Home at `#/`, with no panel header and no Close
button. `#/screens/home` shows the same screen.

To replace Home, override the key `home` and contribute a screen with that
name:

```ts
definePlugin({
  name: 'my:home',
  provides: ['screen'],
  overrides: [{ capability: 'screen', key: 'home' }],
  client: async () => ({
    default: defineClientPlugin({
      screens: [{ name: 'home', label: 'Home', component: MyHome }],
    }),
  }),
});
```

The shell scrolls a Home screen that is taller than the window and adds no
padding, as it does for each other screen. Thus the component sets its own
padding and needs no scroll container.

After a replace:

- `#/` shows `MyHome` with `segments: []`. `#/screens/home/a/b` shows it with
  `segments: ['a', 'b']`.
- The panels and the page head of the default Home do not show. They are parts
  of the screen that the plugin replaced. To get the same look, use
  `HomePanelTray` from `@tinacms/ui/components/home-panel-tray`.
- The sidebar keeps the Home row, and Search keeps the Home entry. They stay
  because the core plugin `tina:home:core` still contributes the `globalNav`
  entry that targets `home`. The replacement plugin does not contribute one.

To remove Home, override the key `home` and contribute no screen with that
name. After a remove:

- `#/` shows the sentence "Pick a place from the sidebar."
- The sidebar has no Home row, and Search has no Home entry.
- A Close button still opens `#/`.
- `#/screens/home` shows "No screen named “home”."

A second screen with the name `home` and no override throws an error at boot.
A plugin cannot add, remove or move one panel of the default Home.

## More data

- [Field plugins](./field-plugins.md) — how to write a field plugin
  - [The `string` field](./string-field.md) — the text input that v4 supplies
  - [The `boolean` field](./boolean-field.md) — the checkbox that v4 supplies
  - [The `number` field](./number-field.md) — the numeric input that v4 supplies
  - [The `datetime` field](./datetime-field.md) — the datetime-local input that
    v4 supplies
  - [The `array` field](./array-field.md) — the repeatable field that v4 supplies
  - [The `object` field](./object-field.md) — the field group that v4 supplies
  - [The `select` field](./select-field.md) — the fixed-option picker that v4
    supplies
  - [The `reference` field](./reference-field.md) — the document picker that v4
    supplies
  - [The `image` field](./image-field.md): the media picker that v4 supplies,
    when a media plugin is installed
  - [The `rich-text` field](./rich-text-field.md) — the Plate editor that v4
    supplies, and the markdown body that it controls
- [Media plugins](./media-plugins.md) — how a plugin stores media, and the local media plugin
  - [The Media Manager](./media-manager.md) — the pane to browse, upload, move, download and delete media, and the media picker (`useMediaPicker()`)
- [Search plugins](./search-plugins.md) — how a plugin gives a site full-text search
- [Auth plugins](./auth-plugins.md): how a plugin verifies a request and signs the editor in
- [MCP](./mcp.md): how an AI assistant reads and edits content through the site
- [UI slots](./ui-slots.md) — how a plugin adds entries to the admin sidebar
- [Architecture](./architecture.md) — how a plugin gets to the screen

## The admin shell

`defineConfig` takes an optional `projectName`. The Top bar shows it after the
logo and omits it when unset.

A content provider tells the shell where it reads from:

- `branches: { list, defaultBranch }` on the content slice gives the Branch
  switcher its branches. `list` returns `{ name, protected?, pullRequestUrl? }`
  for each branch. `pullRequestUrl` is the address of the pull request of the
  branch. The Branch panel on Home links to it. A branch without a pull request
  omits the property.
- `local: true` on the content slice makes the Status bar read "Local files"
  and removes the branch button.

A content slice with neither `branches` nor `local` shows no branch spot.

`list` on the content slice returns a `DocumentSummary` for each document
(`core/content/contract.ts`). `path` is the only required property. Three
properties are optional, and a provider supplies only the ones it knows:

| Property | Type | Role |
|---|---|---|
| `title` | `string` | The name of the document for people. Pickers and Home show it instead of the file name. |
| `updatedAt` | `string` | The time of the last change, as an ISO 8601 string in UTC. Recent documents on Home sorts by it. A string that is not a date counts as no time. |
| `lastAuthor` | `{ name: string }` | The person who made the last change. Recent documents shows the name. |

`get` and `update` return a `DocumentEntry`, which can hold the same
properties. The local content plugin sets `updatedAt` from the modified time
of the file. It does not set `lastAuthor`, because it does not read git.
Do not set `updatedAt` from a time that is not the time of the last change,
such as the time of an index.

`get` and `update` can also return a `revision`, a string that names the version
of the document. It turns on two things:

- **Conflict checks.** A save sends the revision that the editor opened as
  `baseRef`. The provider must refuse the save with the code `conflict` when the
  stored document has another revision.
- **Item tracking.** A save sends `blockOrigins`, the stored position of each item
  of each object list. The provider uses it to keep the fields that the schema
  does not declare. A list that `blockOrigins` leaves out has no known positions.
  Refuse a change to it when it can lose such a field. A duplicate item then
  holds its declared fields only.

Return a `revision` from both methods, or from neither. Refer to
[Where an item was stored](./array-field.md#where-an-item-was-stored).

A `search` slice with a
`search(query, { limit, collections?, filters?, cursor? })` method adds content
results to the Search dialog. The Search control and the ⌘K shortcut always
show, because the dialog also finds screens. Refer to
[Search plugins](./search-plugins.md) for the contract.
