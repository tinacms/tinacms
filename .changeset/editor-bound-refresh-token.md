---
'tinacms': patch
---

The editor no longer keeps a refresh token that works on its own, or an access token, in localStorage when signed in to TinaCloud. The stored refresh token only works together with a signing key that stays in this browser and cannot be exported, so a copy of localStorage does not work anywhere else. It does not protect against script running on the editor page, which can still use the key while it runs there. Editing feels the same: after a reload the editor renews the session with one background request, without a redirect or a sign-in prompt. This takes effect once TinaCloud supports it; until then the editor behaves as before.
