---
"@tinacms/cli": patch
"tinacms": patch
"next-tinacms-azure": patch
"next-tinacms-dos": patch
---

Uploading a file whose name is taken is now refused instead of replacing the existing file, on the local dev server, Azure and DigitalOcean Spaces. To replace a file, delete it first. On DigitalOcean the name is checked before the write, so two uploads of one name running at the same moment can still replace each other.

When several files are uploaded together, the local, Azure and DigitalOcean media stores now try every file and then report each one that failed. The alert for such a batch starts "Not every file was uploaded.", and the media manager lists the folder again. Release these packages together.

The DigitalOcean handler now also uses a separate temp folder per upload, and answers a failed write with a fixed message.
