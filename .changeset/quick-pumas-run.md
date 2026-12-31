---
"@tinacms/cli": patch
"create-tina-app": patch
---

Support Node 26. On Node 26, `npm install @tinacms/cli` and `npm install create-tina-app` now pick the latest version. If you already installed `@tinacms/cli` 3.0.0, run `npm install @tinacms/cli@latest`, because a `^3.0.0` range never moves to 4.x.
