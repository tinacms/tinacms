---
'tinacms': patch
---

Editors are no longer signed out when TinaCloud is briefly unavailable during a session refresh. The editor now sends one refresh request at a time instead of one for every waiting request, and keeps using a session that is still valid while TinaCloud is unavailable. The error shown at load now offers **Retry**, which checks the session again, alongside **Sign in again**. Signing out while a refresh is in flight now stays signed out. A custom auth provider can throw the new `SessionCheckUnavailableError` from `getUser` or `isAuthenticated` to get the same **Retry** when it cannot reach its own service.
