# Public API

> **Canonical sources:** [Architecture Overview](../architecture/overview.md); [ADR-001](../001-single-package-architecture.md), [ADR-007](../007-full-stack-plugins-client-backend-segments.md), [ADR-002](../002-plugin-first-architecture.md).

The public API of `@tinacms/tinacms` for application developers. Plugin authors should also read [Internal APIs](./internal-apis.md).

## Installation

```bash
npm install @tinacms/tinacms
```

Single package per [ADR-001](../001-single-package-architecture.md). Per-framework adapters and the server-side surface are subpath exports — they ship inside the same package but are *not* imported by the client entry. ([ADR-007 amendment](../007-full-stack-plugins-client-backend-segments.md))

## Entry points

| Import path | Where it runs | Contains |
|---|---|---|
| `@tinacms/tinacms` | universal (config + types) | `defineConfig`, `defineCollection`, `definePlugin`, `FieldDefinition` type, `t` schema helpers, `Permission` type, `mcpPlugin` |
| `@tinacms/tinacms/react` | browser | `TinaProvider`, `useTinaStore`, address-keyed hooks (`useFieldValue`, `useFieldAddress`, `useFieldActivation`, `useFieldErrors`, `useFieldFrame`, `useChildKeys`, `useSiblingValue`, `useFormActions`, `useHasPermission`) |
| `@tinacms/tinacms/client` | browser | client-segment authoring (`defineClientPlugin`), the `server` RPC proxy |
| `@tinacms/tinacms/server` | server only | `defineServerPlugin`, `protectedOp`, `publicOp`, `publicRoute`, `RouteHandler`, `RouteContext`, `RouteCaller`, `RouteAuth`, `use(...)`, `requestContext()`, `mountHandler`, `defineServerHook`, `reject`, `HookRejectedError`, `ServerHookScope`, `ServerFormHooks`, `ServerHookFactory` |
| `@tinacms/tinacms/next`, `@tinacms/tinacms/express`, … | server only | per-framework adapters that mount the RPC handler |

The client entry never imports backend code; the `server`/adapter entries never end up in the browser bundle. Type-only crossings between segments use `import type`.

## `defineConfig`

```ts
import { defineConfig, defineCollection, required } from '@tinacms/tinacms'
import { tinaCloud }       from '@tinacms/cloud'
import { s3Media }         from '@tinacms/s3-media'
import { algoliaSearch }   from '@tinacms/algolia-search'
import { editorialWorkflow } from './plugins/editorial-workflow'

export default defineConfig({
  plugins: [
    tinaCloud(),                            // provides: ['content', 'auth']
    s3Media({ bucket: '…', region: '…' }),  // provides: ['media']
    algoliaSearch({ appId: '…' }),          // provides: ['search']
    editorialWorkflow(),                    // provides: [], dependsOn: ['content', 'auth']
  ],

  schema: {
    collections: [
      defineCollection({
        name: 'post',
        label: 'Blog Posts',
        path: 'content/posts',
        format: 'mdx',
        fields: [
          { type: 'string', name: 'title', label: 'Title', validators: [required()] },
          { type: 'rich-text', name: 'body', label: 'Body' },
        ],
      }),
    ],
  },

  // Optional: middleware injected into the static store composition
  middleware: [/* … */],

  // Optional: persist subset / storage backend overrides
  store: { persist: { name: 'tina-store' } },

  // Optional: branch preview URL pattern
  branchPreview: (branch, path) =>
    branch === 'main' ? `${SITE}/${path}` : `${SITE}/preview/${branch}/${path}`,
})
```

Notes:

- **`plugins` is the only registration mechanism.** No `modules` array — the module system was removed ([ADR-006](../006-plugin-dependency-resolution.md)).
- **Built-in providers are still plugins.** A bare `defineConfig({ schema })` with no plugins won't work — at minimum you need one provider for `content` (and usually `auth`, often bundled as `tinaCloud()` provides both).
- **No `modules: [...]` and no auto-discovery.** Only what's in `plugins:` participates.

## `definePlugin`

The single plugin manifest. See [Plugin System](../architecture/plugin-system.md) and [Custom Plugins](../plugins/custom-plugins.md).

```ts
import { definePlugin } from '@tinacms/tinacms'

definePlugin({
  name: 'my-plugin',
  provides: ['some-capability'],
  dependsOn: ['auth'],
  client: () => import('./client'),
  server: () => import('./server'),
  permissions: [{ name: 'my:thing', description: '…' }],
  requires: { permission: 'content:publish' },   // optional plugin-level gate
  routes: ['my-route'],                          // optional server segment routes (ADR-007)
  auth: { authorizationServer: 'https://…' },    // optional, auth providers only (ADR-023 §8)
})
```

- `routes?: string[]` lists the plugin's server segment routes. Each name mounts at `<rpcUrl>/<name>`, and the server segment holds one `publicRoute()` handler for it under the reserved `routes` key ([ADR-007](../007-full-stack-plugins-client-backend-segments.md), Server segment routes).
- `auth?: { authorizationServer?: string }` names the OAuth authorization server where a third-party client (for example an MCP client) gets its token. Only an `auth` provider sets it. The value is a public URL, not a secret.

There is **no** `defineFieldPlugin` / `defineMediaPlugin` / `defineAuthPlugin` / `defineFeaturePlugin`. A plugin's kind is expressed by `provides`.

## `mcpPlugin`

```ts
import { defineConfig, mcpPlugin } from '@tinacms/tinacms'

export default defineConfig({
  plugins: [tinaCloud(), mcpPlugin()],
  // …
})
```

`mcpPlugin()` takes no options. Its manifest name is `tina-mcp`. It lists the route `mcp`, so the site answers MCP at `<rpcUrl>/mcp` (`/api/tina/mcp` by default). It depends on `content` and has no client segment.

## `defineCollection` and fields

A field is a plain object, as in v3. Its `type` decides which options it takes:

```ts
defineCollection({
  name, label, path, format,           // 'md' | 'mdx' | 'json' | 'yaml'
  fields: [
    { type: 'string', name, label, description, defaultValue, hidden, validators: [required(), min(3), max(80), pattern(/^[a-z]+$/)] },
    { type: 'rich-text', name, label },
    { type: 'number', name, label, validators: [min(0), max(10)], step },
    { type: 'boolean', name, label },
    { type: 'datetime', name, label },
    { type: 'object', name, label, fields: [...] },
    { type: 'array', name, label, of: { type: 'string', name: 'item' } },
    { type: 'reference', name, label, collections: ['post'] },
    // … and custom field types registered via field plugins
  ],
})
```

The field's `type` names the **`field` capability key** to render. The `t.*` helpers (`t.string`, `t.richText`, …) return the same objects. Field options sit at the top level of the field; there is no `ui` wrapper ([ADR-029](../029-field-ui-options.md)). Custom field types are added by registering a `field` plugin at that key and adding its schema to the `FieldTypes` interface — see [Field Plugins](../plugins/field-plugins.md).

## React API (`@tinacms/tinacms/react`)

### Provider

```tsx
import { TinaProvider } from '@tinacms/tinacms/react'

<TinaProvider config={tinaConfig}>
  {/* … */}
</TinaProvider>
```

### Store hook

```ts
import { useTinaStore } from '@tinacms/tinacms/react'

const user = useTinaStore((s) => s.auth.user)
const current = useTinaStore((s) => s.branch.current)
```

### Field hooks (inside field plugin Components)

| Hook | Subscription |
|---|---|
| `useFieldAddress()` | identity of *this* field |
| `useFieldValue<T>(address)` | one leaf value (stable reference) |
| `useFieldErrors(address)` | every error at an address, shown at once |
| `useFieldFrame()` | props for `FieldWrapper`: label, ids, required, and the errors to show now (after the field is left, or after a save was tried). Reads the address from context. It also returns `active`, which `FieldWrapper` renders as `data-active` |
| `useFieldActivation(handler)` | opt-in callback when this field becomes active |
| `useSiblingValue(address, name)` | sibling leaf |
| `useChildKeys(address)` | ordered child keys at a composite address |
| `useFormActions()` | atomic structural ops (`addItem`, `removeItem`, `moveItem`, `duplicateItem`) |

See [Field Plugins](../plugins/field-plugins.md) for usage.

### Permission UX hook

```ts
import { useHasPermission } from '@tinacms/tinacms/react'

const canDelete = useHasPermission('media:delete')   // UX only — server is enforcement
```

## Server API (`@tinacms/tinacms/server`)

For plugin authors writing server segments:

```ts
import { defineServerPlugin, protectedOp, publicOp, use } from '@tinacms/tinacms/server'
```

| Symbol | Role |
|---|---|
| `defineServerPlugin` | Declare a plugin's server segment |
| `protectedOp({ permission })` | Wrap an op to require a permission |
| `publicOp()` | Greppable opt-out for unauthenticated endpoints |
| `publicRoute(handler)` | Wrap a server segment route handler. Every route must use it, so `grep publicRoute` lists every route ([ADR-008](../008-authorization-permissions-roles.md) §1) |
| `RouteHandler` | A route's type: `(request: Request, route: RouteContext) => Promise<Response>` |
| `RouteContext` | What a route receives: `url` (its public mount URL), `authorizationServer`, `auth`, `as(request)` and `schema` |
| `RouteAuth` | The value of `RouteContext.auth`: `'session'`, `'open-local'` or `'none'` |
| `RouteCaller` | What `route.as(request)` returns for a valid session: `session`, and `server`, an in-process RPC proxy that runs the same checks as an RPC request |
| `use('cap')` | In-process accessor for another capability's server segment |
| `requestContext()` | The request, session and auth provider of the op that is running ([ADR-028](../028-server-save-hooks.md)) |
| `mountHandler` | Internal — used by per-framework adapters |
| `defineServerHook` | Type a server hook's factory, so `doc` and `session` are typed ([ADR-028](../028-server-save-hooks.md)) |
| `reject(message)` | Stop the save from a server `beforeSave` by throwing a `HookRejectedError`. The message reaches the editor |
| `ServerHookScope` | What a server hook receives: `{ path, collection, session, branch }` |
| `ServerFormHooks` | A server hook's shape: `{ beforeSave?, afterSave? }` |

## Per-framework adapters

```ts
// app/api/tina/[...slug]/route.ts (Next.js App Router)
import { mountHandler } from '@tinacms/tinacms/next'
import config from '../../../../tina.config'

export const { GET, POST } = mountHandler(config)
```

The adapter mounts the runtime-composed server-segment handler (all server segments + RPC transport). It needs the config's `schema` once a plugin registers a server hook or a custom validator ([ADR-028](../028-server-save-hooks.md)). Express, Hono, Remix, etc. have equivalent adapters.

## Stability

All `@tinacms/tinacms` exports follow semver. Anything documented under `@tinacms/tinacms/server` is part of the public plugin-author contract; anything under a future `@tinacms/tinacms/internal` (if introduced) is not.

## Related

- [Internal APIs](./internal-apis.md) — plugin-author contracts in depth
- [Plugin System](../architecture/plugin-system.md)
- [Field Plugins](../plugins/field-plugins.md) — `@tinacms/tinacms/react` hooks in context
