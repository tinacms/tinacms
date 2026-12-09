---
'tinacms': patch
---

The editor no longer keeps a usable refresh token or an access token in localStorage when signed in to TinaCloud. The stored refresh token only works together with a signing key that stays in the browser and cannot be exported, and the access token is kept in memory. Editing feels the same: after a reload the editor renews the session with one background request, without a redirect or a sign-in prompt. This takes effect once TinaCloud supports it; until then the editor behaves as before.
