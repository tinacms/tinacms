---
'tinacms': patch
---

Load `posthog-js` only when telemetry is on. With `telemetry: 'disabled'`, the admin no longer imports or runs any PostHog code.
