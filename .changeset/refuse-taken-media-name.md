---
"@tinacms/cli": patch
"next-tinacms-azure": patch
"next-tinacms-dos": patch
---

Uploading a file whose name is taken is now refused instead of replacing the existing file, on the local dev server, Azure and DigitalOcean Spaces. To replace a file, delete it first. The DigitalOcean handler now also uses a separate temp folder per upload.
