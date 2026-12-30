# MCP

`mcpPlugin()` lets an AI assistant (Claude Code, Claude Desktop, claude.ai)
read and edit site content through the Model Context Protocol (MCP). The
assistant works as the editor who signs in. Each tool call runs the same
checks as a save from the admin: the session, the permissions, the
validators and the server save hooks.

## Set up the site

Add the plugin to `defineConfig`. It takes no options.

```ts
import { defineConfig, mcpPlugin } from '@tinacms/tinacms';

export default defineConfig({
  plugins: [tinaCloud({ clientId: '<client id>' }), mcpPlugin()],
  schema: { collections: [] },
});
```

The site then answers MCP at `<rpcUrl>/mcp`, which is `/api/tina/mcp` by
default. The plugin has no client segment, so the admin never loads the MCP
code.

The handler must receive every path below `rpcUrl`. In Next, mount it as a
catch-all route at `<rpcUrl>/[...path]`, and pass the whole config, so the
handler gets the schema:

```ts
// app/api/tina/[...path]/route.ts
import { mountHandler } from '@tinacms/tinacms/adapters/next';
import config from '../../../../tina/config';

export const { GET, POST } = mountHandler(config);
```

When you mount the handler away from `/api/tina`, set `rpcUrl` in
`defineConfig` to that path. Without `rpcUrl`, routes mount only at
`/api/tina`.

## Connect Claude Code

1. Add the server:

   ```bash
   claude mcp add --transport http tina https://<site>/api/tina/mcp
   ```

2. In Claude Code, run `/mcp` and choose **Authenticate** for `tina`.
3. Sign in with your Tina account in the browser page that opens.
4. Check it: ask Claude Code to list the collections of the site.

On TinaCloud, the site URL needs its "MCP address" setting turned on in the
TinaCloud project settings.

## The tools

| Tool | Input | Result |
|---|---|---|
| `list_collections` | none | Each collection: `name`, `label`, `format`, `path`, `hidden`, `canCreate`, and a nested summary of its fields. |
| `list_documents` | `collection`, `cursor?`, `limit?` (1 to 50, default 20), `branch?` | `{ documents: [{ path, title?, updatedAt?, lastAuthor? }], nextCursor? }` |
| `get_document` | `collection`, `path`, `branch?` | `{ path, value }`, with `value` in the stored form. |
| `update_document` | `collection`, `path`, `values`, `branch?` | `{ path, hookWarnings }` |
| `create_document` | `collection`, `path`, `value`, `branch?` | `{ path, hookWarnings }` |

- `update_document` reads the document, puts `values` over its top-level
  fields, and saves the result. Fields that `values` does not name keep their
  saved value. To change one nested field, send the whole object or list.
  The tool sends only the fields of the collection (and `_template`). A
  saved key that is not a field, such as TinaCloud's `__typename`, is not
  sent. The content provider decides what happens to it: the Local Data
  Layer keeps other front matter keys in the file.
- `update_document` never creates a document. A missing path answers
  `not-found`.
- `values` cannot be empty, and cannot hold `_sys`, `_template` or a field
  that the collection does not have.
- Send all changes to one document in one `update_document` call. Do not
  send parallel calls for one document.
- In one server process, parallel `update_document` calls on one document
  run one after the other. A call that waits more than 30 seconds behind
  another call on the same document answers `document-busy` ("Another
  change to this document is still saving. Try again in a moment.") and
  writes nothing.
- On a host with many server instances (serverless), two calls at the same
  time can go to different instances, and one edit can be lost.
- An MCP save and an admin save at the same time follow last write wins, unless
  the content provider gives a `revision`. TinaCloud does. It answers `conflict`
  if the document changes while `update_document` runs. The tool does not detect
  a change made between `get_document` and `update_document`.
- TinaCloud refuses a change to a list whose items hold fields that the schema
  does not declare. The tool cannot say which stored item each new one was.
- The `path` of `create_document` has the form
  `<collection.path>/<name>.<ext>`, the same form that `list_documents`
  returns. For example: `content/pages/new-page.md`.
- `list_collections` also lists hidden collections, with `hidden: true`.
- A failed call answers `isError: true` with `{ code, message, fieldErrors? }`.
  A failed validator answers `validation` with `fieldErrors`. A server hook's
  `reject()` answers `hook-rejected` with its message.

There is no delete, rename or folder tool.

### Client-only hooks do not run

A client `beforeSave` hook runs in the browser. MCP has no browser, so the
value from the assistant goes straight to the validators and the server
hooks. A rule that must hold over MCP needs a server side
([Client and server hooks](./plugins.md#client-and-server-hooks)).

## Local development

With the Local Data Layer (`localContentPlugin()` under
`tinaLocalDataLayerVitePlugin`) and no auth plugin, the endpoint needs no
sign-in. It answers only requests to a loopback host (`localhost`,
`127.0.0.1`, `[::1]`). `create_document` works here.

The Local Data Layer has no branches. A tool call with a `branch` input
answers `invalid-input` with "This project has no branches."

```bash
claude mcp add --transport http tina http://localhost:<port>/api/tina/mcp
```

With an auth plugin, the local endpoint checks the session as the site
server does.

Under Vite, a content provider other than `localContentPlugin()` answers
every MCP request with `503 route-needs-backend`. Its server ops run only
on the site server, so mount the Tina handler there.

## Sign-in and the MCP URL

The plugin is an OAuth resource server only. It issues no token and needs no
secret. The `auth.authorizationServer` field of the auth provider names
where a client gets its token ([auth-plugins.md](./auth-plugins.md)).

- `GET <mcp>/.well-known/oauth-protected-resource` returns the Protected
  Resource Metadata (RFC 9728).
- A request with no token answers `401` with a `WWW-Authenticate` header
  that points at that metadata. A refused token adds
  `error="invalid_token"`.

The MCP URL is the request origin plus the mount path, with no trailing
slash and no query, for example `https://site.com/api/tina/mcp`. TinaCloud
registers exactly this string. Each host of a site has its own MCP URL, so a
`www.` host and each preview deployment need their own registration.

### Optional root-level metadata

MCP clients read the metadata URL from the `401` header, so most sites need
nothing more. A client that ignores the header asks for
`/.well-known/oauth-protected-resource/<path>` at the site root, which is
outside `rpcUrl`. To serve it, rewrite it to the route. In Next:

```ts
// next.config.ts
export default {
  async rewrites() {
    return [
      {
        source: '/.well-known/oauth-protected-resource/api/tina/mcp',
        destination: '/api/tina/mcp/.well-known/oauth-protected-resource',
      },
    ];
  },
};
```

On another host, send `/.well-known/oauth-protected-resource/api/tina/mcp`
to `/api/tina/mcp/.well-known/oauth-protected-resource`.

### HTTPS

The route builds the MCP URL from the URL of the request. It does not read
`X-Forwarded-*` headers, because a client can set them. An `http:` URL on a
host that is not loopback answers every MCP request with
`500 mcp-needs-https`. The message names the URL that the server saw.

Behind a proxy that ends TLS, the server sees `http:`. State the public
origin of the site with `publicUrl`:

```ts
mcpPlugin({ publicUrl: 'https://site.example' })
```

The metadata `resource`, the `WWW-Authenticate` URL, the HTTPS check and the
Origin check all use that origin. `publicUrl` takes an origin only. A path, a
query or a fragment is a setup error. Without it, an adapter whose framework
gives the `https` URL (Next, Astro, Hono) works, or end TLS in the Node
process.

## TinaCloud status

Sign-in to MCP on TinaCloud works only after TinaCloud does three things:

1. Turn on Client ID Metadata Documents and Dynamic Client Registration in
   WorkOS Connect.
2. Register each project's MCP URL as a WorkOS MCP Resource Indicator.
3. Accept a WorkOS token that a self-registered client got for a registered
   MCP URL.

Until then, AuthKit refuses the client at sign-in, or the site answers
`401 invalid_token`.

TinaCloud accepts the token of an assistant only when WorkOS issued it for
the MCP address that the site registered. The contract is in
https://github.com/tinacms/tinacloud/issues/4759.

When it works:

- `create_document` answers `write-refused`, because creating documents through
  TinaCloud isn't supported yet. It sends nothing to TinaCloud content.
- With no `branch`, a write goes to the project's default branch. An
  editorial workflow that only the admin UI enforces does not apply.

## Rate limiting

The plugin does not limit requests. Rate limiting is the job of the host.

## Errors

| Code | Status | Meaning |
|---|---|---|
| `mcp-needs-auth` | 503 | The site server has no auth plugin. |
| `mcp-auth-unsupported` | 503 | The auth provider has no `auth.authorizationServer`. |
| `mcp-needs-https` | 500 | The site server saw an `http:` URL on a host that is not loopback. |
| `route-needs-backend` | 503 | Under Vite, the content provider is not `localContentPlugin()`. |
| `body-too-large` | 413 | The request body is larger than the limit. |
| `unauthenticated` | 401 | The request has no token, or the token is refused. A refused token adds `error="invalid_token"` to `WWW-Authenticate`. |
| `cross-origin-forbidden` | 403 | The `Origin` is not the origin of the MCP URL. |
| `host-forbidden` | 403 | On the Local Data Layer, the `Host` is not a loopback host. |
| `not-found` | 404 | The path below the MCP URL is not known. The metadata path also answers this when there is no sign-in. |
| `method-not-allowed` | 405 | The request to the MCP URL is `GET`, `DELETE` or `OPTIONS`, or the request to the metadata URL is not `GET`. |

A failed tool call answers `isError: true` with one of these codes:

- `invalid-input`: an input is not correct.
- `not-found`: the collection or document does not exist.
- `unsupported`: the content provider cannot do this operation.
- `document-busy`: another change to the same document is still saving.
- `validation`: a validator failed. `fieldErrors` names each field.
- `hook-rejected`: a server save hook refused the change.
- `unplaced-validation`: a validator failed on a value that a server save hook
  changed, and no field of the sent document matches it. The message is the
  validator's own.
- `untraceable-items`: a server save hook built, copied or moved a list item, and
  a field that only the file holds could be lost. The call sends no item
  positions, so this can also stop a hook change that saves from the admin.
  Refer to the [hook rule](./plugins.md#form-hook-plugins).
- `forbidden`: the editor has no permission for this operation.
- `unauthorized`: the session ended during the call. Sign in again.
- `name-taken`: a document with that path already exists.
- `write-refused`: the content server refused the save.
- `branch-not-found`: the branch does not exist.
- `network`: the content server could not be reached.
- `op-failed`: the operation failed for a reason that stays private.

Refer to [plugins.md](./plugins.md#server-segment-routes) for how a plugin
mounts a route.
