---
'@tinacms/tinacms': minor
---

Add `mcpPlugin()`, which lets an AI assistant such as Claude Code list, read, create and update site content over the Model Context Protocol. The assistant works as the editor who signs in, so each tool call runs the same permission checks, validators and server save hooks as a save from the admin. `tinaCloud()` now has a server `create` op, which refuses a path that already has a document.
