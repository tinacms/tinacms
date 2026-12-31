---
'@tinacms/graphql': patch
'@tinacms/schema-tools': patch
---

Fix `sequential` to preserve falsy callback results while keeping `displayOnly` fields out of generated GraphQL types.