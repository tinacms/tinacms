---
"@tinacms/cli": patch
---

Fix `tinacms dev`, `build` and `audit` failing to reach the local datalayer server in Docker and Devcontainers, where `localhost` can resolve to a different address for the server and the client.
