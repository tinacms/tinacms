---
"next-tinacms-s3": patch
"next-tinacms-dos": patch
---

Open and page through media folders whose name has `&`, `+` or `#`.

Write `uploadDir` unencoded, because the media list now uses its literal name, as uploads do (`album%20one` used to list `album one`).
