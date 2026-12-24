# ADR-018: Save Flow

## Status
**Accepted**, amended by [ADR-028](./028-server-save-hooks.md): a save to a collection with a server hook or a custom validator goes through the Backend, which runs the validators and the hooks before the write; amended for #8210. Resolves the **save-path** question deferred by [ADR-015](./015-execution-boundary.md). Builds on [ADR-004](./004-git-editorial-workflow.md) (git inside the Data Layer), [ADR-007](./007-full-stack-plugins-client-backend-segments.md) (Capability RPC / Backend), [ADR-008](./008-authorization-permissions-roles.md) (enforcement), [ADR-010](./010-form-state-model.md) (reconstruct), [ADR-014](./014-document-lifecycle-hooks.md) (`beforeSave`/`afterSave`), and [ADR-017](./017-content-model.md) (Format adapters).

## Context
ADR-015 flagged "the save path" as an open dependency: whether content writes route **Client → Backend → Data Layer** or **Client → Data Layer directly** — which decides where enforcement lives, and therefore what custom logic can run on managed TinaCloud. This ADR resolves it and pins what is **v4 core** versus what belongs to the **Data Layer**.

## Decision

### 1. Content writes go Client → Data Layer directly (path A)
The `content` capability's provider **is the Data Layer** — *not* a Backend plugin server segment. (Media/search/custom RPC go through Backend server segments; the **content write hits the Data Layer directly**, authenticated.) **Enforcement of the content write lives at the Data Layer write point:** (A save to a collection with a server hook or a custom validator is the exception. It goes through the Backend first, per [ADR-028](./028-server-save-hooks.md).)
- **Permissions** → enforced **everywhere**, including TinaCloud (they're in `tina-lock.json`). **Declarative validation** is in `tina-lock.json` too, but TinaCloud does not run it yet. The Backend runs it for a collection that saves through the Backend ([ADR-028](./028-server-save-hooks.md) §9).
- **Custom `beforeSave` enforcement** → a **server hook** on the collection ([ADR-028](./028-server-save-hooks.md)). Saves to that collection go through the Backend, which runs the hook before the write, on every Data Layer including TinaCloud. A client `beforeSave` is **client-UX only**.
- **Custom validators** → run on the Backend before the server hooks ([ADR-028](./028-server-save-hooks.md) §9). Saves to a collection with a custom validator go through the Backend.
- **A client `beforeSave` that calls the Backend:** still allowed. It may be async and call a Server segment via Capability RPC, but it stays **advisory/UX** (client-orchestrated, bypassable). Use a server hook to enforce.

### 2. The core save is small
`reconstruct` the document from the address map + structure index (ADR-010) → run `beforeSave` (ADR-014) → **write the JSON content value** to the `content` capability → on success **mark clean**; on failure **stay dirty** (the draft is retained — never lose the edit) and **surface the error** (validation → field flags; permission → ADR-008; network → retry). `afterSave` observers then fire.

### 3. Serialization and git live *behind* the content write
The client sends the **JSON content value**; the Data Layer serializes it via the **Format adapter** (ADR-017) and performs all git. **What a save does to git is the Data Layer's call:**
- **Local Data Layer**: write the file to disk, uncommitted — **Tina runs no git locally**; the dev's own flow handles commits.
- **TinaCloud**: blackbox (its own branches/commits/PRs).
- **Self-Hosted**: its own implementation.

Commit granularity, branching, publish, squash, and PRs are therefore **not v4 core**.

### 4. A save says which version it started from
A read returns an opaque `version`. A save sends it back as `baseRef`. The Data Layer refuses a save from another version with `conflict`, and writes nothing. The admin then shows the saved document and keeps the editor's changes for Resume. Nobody is locked out of editing.

- **Local Data Layer:** checks. The version is a SHA-256 hash of the file text. The comparison and the write run in one queued step for the file. A save with a `baseRef` to a deleted file is `not-found`, and never creates it.
- **Other Data Layers:** detection is their concern (like granularity). The **content contract carries the version**, and the client handles the refusal. A provider with no version saves as before.
- A save with no `baseRef` overwrites, as before.
- The check does not lock a second server process, or a program that writes the file between the check and the write.
- A server `beforeSave` hook runs before the comparison. A refused save can thus still run the side effects of the hook.

## Consequences

### Positive
- The core save-flow is tiny and storage-agnostic. Custom enforcement lives on the Backend, in validators and server hooks ([ADR-028](./028-server-save-hooks.md)). Declarative enforcement can live in the Data Layer, which reads it from `tina-lock.json`.
- Local dev is dead simple: write a file.
- Custom enforcement works on TinaCloud through server hooks. The known gap is explicit: a request written by hand straight to TinaCloud skips them until TinaCloud requires a server secret for those writes ([ADR-028](./028-server-save-hooks.md) §8).
- A second tab, an MCP agent or a file edit cannot lose a change without a warning on the Local Data Layer.

### Negative
- Custom content-write *enforcement* needs a server runtime, because the collection's saves go through the Backend. A static-only site can't save to a server-hooked collection ([ADR-028](./028-server-save-hooks.md)).
- A Data Layer that returns no version has no conflict detection, so behaviour can differ across Data Layers.

## Alternatives Considered
- **Route content writes through the Backend (path B)** — *rejected* as the default: an extra hop, and only a true gate if the Data Layer refuses direct writes; an advanced self-hosting pattern, not the model. [ADR-028](./028-server-save-hooks.md) takes path B only for collections with a server hook, and accepts the direct-write gap until TinaCloud closes it.
- **Mandate conflict detection in core** — *rejected*: a Data-Layer concern. The Local Data Layer does it, because one user can have two tabs, an MCP agent and a text editor on one file.
- **Auto-commit-per-save in core** — *rejected*: git granularity is the Data Layer's call (ADR-004).

## References
- [CONTEXT.md](./CONTEXT.md) — `content` capability, Data Layer, Local Data Layer, Backend, Format adapter, Execution boundary
- [ADR-004](./004-git-editorial-workflow.md), [ADR-007](./007-full-stack-plugins-client-backend-segments.md), [ADR-008](./008-authorization-permissions-roles.md), [ADR-010](./010-form-state-model.md), [ADR-014](./014-document-lifecycle-hooks.md), [ADR-015](./015-execution-boundary.md), [ADR-017](./017-content-model.md), [ADR-028](./028-server-save-hooks.md)
