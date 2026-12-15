---
'@tinacms/schema-tools': patch
---

Declare `picomatch` as a dependency and require `^4.0.4`. The build no longer inlines its own copy of picomatch 4.0.3, so sites resolve the patched version and `npm audit` can see it.
