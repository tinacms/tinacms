# Auth plugins

An auth plugin supplies the `auth` capability. `auth` is a singleton
capability: a project installs one plugin that provides `auth`. A second one
throws an error at boot, unless it declares `overrides`. Refer to
[plugins.md](./plugins.md#capabilities). Refer to
ADR-023 (not yet public)
for the mechanics and
[ADR-008](../../../../../adr/v4/008-authorization-permissions-roles.md)
for the policy.

Core implements no auth. The plugin supplies two halves: hooks on its server
segment that verify a request, and a slice on its client segment that signs
the editor in. The types live in `core/auth/contract.ts`.

## The server half

The server segment of the auth plugin holds two hooks. The RPC handler claims
them, so they are never routable ops (`rpc/handler.ts`).

| Hook | Role |
|---|---|
| `getSession(request)` | Reads the bearer token from the request, and returns a `Session` (`{ identity, roles }`), or `null`. |
| `rolePermissions(role)?` | Returns the permissions of a role. Without it, the built-in `editor` and `admin` defaults apply. |

A role saves content only if it holds `content:save`. The built-in `editor`
role holds it. A `rolePermissions` that you write must grant it too, or the
editor cannot save. With an auth plugin installed, local development checks
`content:save` on every save. On every host, a save to a collection with a
server hook needs it
([ADR-028](../../../../../adr/v4/028-server-save-hooks.md)).

The handler refuses every op that is not a `publicOp`: `401` with no session,
`403` when the roles do not grant the permission. With no auth plugin, only a
`publicOp` answers. Import `Session` and `AuthTransportHooks` from
`@tinacms/tinacms/server`.

### What the caller may do: `session/permissions`

The RPC handler and the local dev server both answer one built-in op, `session/permissions`, at
`{rpcUrl}/session/permissions` (a `POST` with no body). It returns the permissions of the
caller as a `string[]`, resolved the same way the permission check resolves
them: the `rolePermissions` of the provider when it has one, otherwise the
built-in map. `*` passes through as `*`.

- It needs a session and no permission. With no session it answers `401` and no
  list.
- Where the server checks nothing (the auth plugin has no server segment), it
  answers `['*']` with no session. That server accepts every request, and the
  answer grants nothing: the permission check stays the only enforcement.

On the signed-in slice, `can(permission)` reads this answer, so a custom
`rolePermissions` decides which actions the admin shows.

### Third-party clients: `auth.authorizationServer`

A client outside the admin, such as an MCP client, gets its own token from
the OAuth 2.1 authorization server of the provider. It does not take the
editor's token from the admin. A provider that supports this sets
`auth.authorizationServer` on its manifest to the issuer URL of that server:

```ts
definePlugin({
  name: 'tinacloud',
  provides: ['auth', 'content', 'media'],
  auth: { authorizationServer: 'https://auth.tina.io' },
});
```

- A route that serves such a client, such as the MCP route
  ([mcp.md](./mcp.md)), names this URL in its OAuth Protected Resource
  Metadata (RFC 9728).
- The client sends its token as `Authorization: Bearer`. The `getSession` of
  the provider verifies it, as for every other request.
- The `getSession` of the provider must accept only a token whose audience is
  a resource registered for this project. Tina core does no token check of
  its own, because a provider token can be opaque.
- A provider without the field does not support third-party clients. The MCP
  route answers `503 mcp-auth-unsupported`.
- The field is public. It is not a secret, so it can be in `tina/config.ts`.

## The client half

The plugin mounts a slice at `store.auth`. The slice is an `AuthSlice`:

| Member | Role |
|---|---|
| `status` | `'loading'`, `'signed-out'`, `'signed-in'` or `'forbidden'`. |
| `user` | `{ id, name?, email? }` when `status` is `'signed-in'` or `'forbidden'`, else `null`. `id` is a `UserId`; make it with `toUserId()`. |
| `roles` | The roles of the editor, when `status` is `'signed-in'`. They have the same meaning as `Session.roles` on the server. |
| `getToken()` | Resolves to the current bearer token, or `undefined`. It refreshes a token that is about to expire. |
| `login()` | Runs the sign-in flow of the provider: a redirect, a popup, or a hosted page. |
| `logout()` | Ends the session. |
| `LoginScreen?` | A component the admin shows instead of its default sign-in screen, for example an email and password form. It signs the editor in through the plugin, and sets `signed-in`. |

The slice updates `status`, `user` and `roles` with `set`, so the admin
renders again.

`'forbidden'` means that the editor is signed in, but the account cannot edit
the project. The admin does not render. It shows a "You don't have access"
screen with the user and a "Sign out" button.

`useOptionalAuthSlice()` (`@tinacms/tinacms/react`) gives the slice, or `null`
when no plugin provides `auth`. These slices throw
`auth-capability-malformed`:

- A slice that lacks a member.
- A slice that is `signed-in` or `forbidden` with no `user`.
- A slice that is `signed-in` with no `roles` array.
- A slice whose `LoginScreen` is not a component. A function component and a
  `memo` or `forwardRef` component are valid.

A failure in `login()`, `logout()` or `getToken()` is an `AuthError`. It has a `code`, a
`message` to show the user, and an optional `detail` for logs:

| Code | Meaning |
|---|---|
| `unauthenticated` | No session exists. |
| `expired` | The session expired and did not refresh. |
| `no-access` | The account has no access to this project. |
| `popup-blocked` | The browser blocked the sign-in window. |
| `network` | The sign-in service did not answer. |
| `invalid-response` | The sign-in service sent a response that the plugin cannot read. |

## The login flow

1. The admin boots. The slice starts at `loading` while it checks for a
   session, then sets `signed-in`, `forbidden` or `signed-out`.
2. At `signed-out`, the admin shows the `LoginScreen` of the slice. Without
   one, it shows a default screen whose button calls `login()`.
3. `login()` completes, and the slice sets `signed-in`, `user` and `roles`.
   If the account cannot edit the project, the slice sets `forbidden` and
   `user`.
4. The sidebar footer shows the user and a "Sign out" button that calls
   `logout()`.

Core scopes unsaved form state and `localStorage` drafts to `user.id`.
Signing out clears the in-memory forms. Each editor keeps separate drafts on a
shared browser.

The slice must leave `loading`. If the session check fails, the slice sets
`signed-out`. A slice that stays at `loading` shows the loading screen with
no end, and core does not stop it.

With no auth plugin, the admin shows no sign-in screen. A local setup works
with no login.

## Token rules

- The token is a bearer token in the `Authorization` header, not a cookie
  (ADR-023 §4).
- Keep the token in memory, in a closure of the slice. Do not put it in slice
  state, because devtools show slice state. Never put it in `localStorage`.
- Keep the token short-lived. `getToken()` refreshes it.
- `useRpcClient({ url })` (`@tinacms/tinacms/react`) creates an RPC client
  that calls `getToken()` before each request and attaches the token. A
  plugin does not attach the token itself.
- The local content and media plugins attach the token the same way. Each
  request reads `store.auth` and calls `getToken()` at the time it is sent.
- A request to the site's own server carries the token only when the winning
  auth plugin has a server segment that checks it. The store records this at
  mount. `useRpcClient` and the local content and media plugins read the
  same record. A plugin that calls its own backend reads the token through
  `getToken()` with no such check. `tinaCloud()` is different: it sends
  TinaCloud its own token and does not read `store.auth`.
- The local Data Layer (`tinaLocalDataLayerVitePlugin`) authorizes the
  content and media requests as the RPC handler does. It answers `401` when
  there is no session, or when the winning auth plugin has no `getSession`.
  It answers `403` when the roles do not grant the `requires` permission of
  the winning content or media plugin. With no auth plugin, or when the winning one has
  no server segment, it checks nothing.
- The local Data Layer runs no `onInit`. A `getSession` must not depend on
  state that `onInit` sets.
- Roles and permissions are runtime data of the provider. They are not in
  `defineConfig`.
- `roles` on the slice and a permission check in the client are for the UI
  only. They hide controls that the editor cannot use. The server check is
  the security boundary.

## TinaCloud

`tinaCloud({ clientId })` is the reference auth plugin. It provides `auth`,
`media` and `content` from one plugin, and optionally `search`
(see [search-plugins.md](./search-plugins.md#tinacloud)).

- `login()` signs in the way `https://identity.tinajs.io/v2/auth/config`
  says, as v3 does:
  - With `workosEnabled` off, it opens the TinaCloud sign-in popup at
    `https://app.tina.io/signin`. The slice accepts the tokens only from a
    message that the popup posts from the `https://app.tina.io` origin.
  - With `workosEnabled` on, it redirects to
    `https://identity.tinajs.io/v2/auth/tinacms` with a PKCE challenge. When
    the browser returns with a `code` and the `state` this tab sent, the slice
    exchanges the code at `/oauth/token` and restores the admin URL. The
    verifier stays in `sessionStorage` for the round trip; the tokens do not.
    A sign-in that fails on the way back sets `signed-out` with an `error`,
    which the sign-in screen shows.
- The slice reads the user from
  `https://identity.tinajs.io/v2/apps/{clientId}/currentUser`, and their role
  in the project from `https://identity.tinajs.io/v2/apps/{clientId}`. A
  project `owner` or `admin`, or an org admin, gets the `admin` role, and any
  other user gets `editor`.
- An account with no access to the project fails with `no-access`.
- An account that is not verified sets `forbidden`, and the slice keeps no
  token for it. TinaCloud refuses a disabled account, so it fails with
  `no-access`.
- The tokens stay in a closure of the slice. A full reload signs the editor
  out (ADR-023).
- The media and content slices of `tinaCloud()` send the TinaCloud token to
  TinaCloud. They do not read `store.auth`, because TinaCloud accepts no
  token from another auth plugin.
- Before a request, the closure refreshes the token through
  `https://identity.tinajs.io/oauth/token` when it expires in less than two
  minutes. A refused refresh sets `signed-out` and throws `expired`.

The server segment holds `getSession`. It sends the bearer token to the same
`currentUser` and project endpoints as the slice, and maps the role the same
way. An account that is not verified, or that TinaCloud refuses, gets no
session. When TinaCloud cannot be reached, `getSession` throws, so the
request fails closed. `tinaCloud()` has no `rolePermissions`, so the built-in
defaults apply.

The manifest of `tinaCloud()` sets `auth.authorizationServer` to the TinaCloud
AuthKit URL, so MCP clients sign in through TinaCloud. Refer to
[mcp.md](./mcp.md#tinacloud-status) for what works today.

Because `tinaCloud()` has a server segment, requests to the site's own server
carry the TinaCloud token. For now that is the token of the whole TinaCloud
account, not of one project. ADR-023 §7 replaces it with a short-lived,
project-scoped editor token before v4 ships, once TinaCloud can issue one.

```ts
defineConfig({
  plugins: [tinaCloud({ clientId: '<client id>' })],
  schema: { collections: [] },
});
```

## Swap a provider

Core reads only the contract, so a change of provider is a change of plugin.
A plugin that needs a signed-in editor declares `dependsOn: ['auth']`, and any
auth plugin satisfies it.

To replace an auth plugin that another plugin installs, add a second auth
plugin that declares `overrides`:

```ts
defineConfig({
  plugins: [
    teamAuth(),
    { ...acmeAuth(), overrides: [{ capability: 'auth' }] },
  ],
  schema: { collections: [] },
});
```

The overriding plugin mounts `store.auth` and answers `getSession`, so an
override with no server segment leaves the RPC handler with no session. For a
plugin that provides more than one capability, the override replaces `auth`
only, and the first plugin keeps its other capabilities.

`tinaCloud()` keeps its media and content, but they need its own sign-in.
With `auth` overridden, each of their operations fails with
`tinacloud-auth-overridden`. Replace media and content too, or remove the
override.

## Not supported yet

- Sign-out on a `401`. A request that carried a token and gets `401` fails,
  and the slice does not change its status.
- `onLogin` and `onLogout` hooks in the config. A plugin does its own work
  inside its `login()` and `logout()`.

## From v3

| v3 | v4 |
|---|---|
| `authProvider.authorize()` | The slice sets `forbidden` when the account cannot edit the project. |
| `admin.authHooks.onLogin` and `onLogout` | No config hooks. The plugin does the work inside `login()` and `logout()`. |
