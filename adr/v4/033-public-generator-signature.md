# ADR-033: Public Generator Signature

## Status
**Proposed** (2026-12-29). Needs maintainer agreement. Builds on [ADR-024](./024-defineconfig-shape.md). It does not amend or supersede it.

## Context
Market share is the main measure for TinaCMS v4. A self-hosted site counts as much as a TinaCloud project, so v4 needs a count of both.

Third parties publish the numbers people trust. W3Techs, BuiltWith and Wappalyzer detect a CMS from signatures in the public HTML. The HTTP Archive Web Almanac uses Wappalyzer's detection. The `generator` meta tag is the best known signature. WordPress sites carry it.

Tina is headless. A public Tina page carries no signature, so crawlers do not count it.

The v4 framework adapters (`/adapters/next`, `/express`, `/astro`, `/hono`) mount an RPC handler only. They never render the HTML of the site, so they cannot add a tag to it.

`tinacms codegen` scaffolds `public/admin/index.html` once. The file then belongs to the project (`scaffoldOnce`, the `wx` flag). The example site (`packages/v4/examples/barebones`) has its own page. v4 starter templates do not exist yet.

## Decision

### 1. v4 emits one public meta tag
```html
<meta name="generator" content="TinaCMS 4" />
```
The value holds the **major version only**. It never holds the exact version, so the tag gives an attacker no patch level to target. The number rises with each major release.

`@tinacms/tinacms` exports the value as `TINA_GENERATOR`, so codegen, the starters and the docs read one source.

### 2. The tag lives in files the project owns
The tag goes in:
- the admin shell that `tinacms codegen` scaffolds (`public/admin/index.html`), and
- the layouts of the starter templates and the example site.

Adapters do not inject it. They cannot: they do not render HTML.

### 3. The off switch is deleting the line
The files belong to the project, as in the scaffold-once rule. A project deletes the line to opt out. Codegen never writes it back, because it never overwrites an existing file.

There is no new `defineConfig` key (ADR-024). A key would not reach the site layout, because the layout is not generated.

### 4. Stable signatures stay stable
The admin route stays `/admin`. The admin title stays "TinaCMS". Both are signatures that detectors can use. A change to either needs a new ADR.

### 5. This is a public HTML tag, not telemetry
The tag sends nothing. It shows only what a visitor can already see. It involves no consent. The docs name the opt-out.

## Consequences

### Positive
- Third-party counters can detect a v4 site, and the number is not ours.
- No runtime code, no new config key, no network call.
- The opt-out is one deleted line, easy to find.

### Negative
- A project that scaffolded its admin before this ADR has no tag. Only new scaffolds get it.
- Coverage depends on starters and on projects that keep the line. Adapter-only sites are not counted.
- The tag reveals that a site uses Tina. That is the purpose of the tag.
- The value needs a manual change at each major release.

## Alternatives Considered
- **Adapters inject the tag.** *Rejected:* impossible. The adapters mount an RPC handler. They never see the HTML of the site.
- **A `defineConfig` flag.** *Rejected:* the flag cannot reach files the project owns, and it adds a key for a one-line opt-out.
- **The exact version in the tag.** *Rejected:* it helps an attacker target a release, and detectors need only the product name.
- **No tag, rely on `/admin`, `assets.tina.io` and `data-tina-field`.** *Rejected as the only signal:* these show on some sites only. The tag is cheap and detectors read it first. They stay as extra signatures.

## References
- [ADR-024: `defineConfig` Shape](./024-defineconfig-shape.md)
- [tinacms/tinacloud#4739](https://github.com/tinacms/tinacloud/issues/4739)
- [`packages/v4/@tinacms/tinacms/src/cli/commands/codegen.ts`](../../packages/v4/@tinacms/tinacms/src/cli/commands/codegen.ts)
