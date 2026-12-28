# @tinacms/graphql

[Tina](https://tina.io) indexes Markdown, MDX, JSON and YAML files for [GraphQL queries](https://tina.io/docs/graphql/queries). Install with `pnpm add @tinacms/graphql`.

## Indexing

Pass a parsed lock to `await loadTinaLock(input)`. The reader validates the v3 schema and lookup or generates both from v4 collections without running project plugins. Local v4 apps use `buildV4GraphQL(collections)`.

- [Lock formats, field behavior and reindexing](https://github.com/tinacms/tinacms/blob/main/packages/@tinacms/graphql/_docs/Loading-a-lock.md)
- [Index and query a Markdown post](https://github.com/tinacms/tinacms/blob/main/packages/@tinacms/graphql/_docs/Query-a-Markdown-post.md)

## Drafts

V4 keeps unsaved drafts in the browser and calls `createDocument` on save. The legacy `addPendingDocument` mutation writes an incomplete document to storage. The local v4 GraphQL endpoint rejects mutations.

[Documentation](https://tina.io/docs/) · [Discussions](https://github.com/tinacms/tinacms/discussions) · [Discord](https://discord.com/invite/zumN63Ybpf) · [Contributing](https://github.com/tinacms/tinacms/blob/main/CONTRIBUTING.md)
