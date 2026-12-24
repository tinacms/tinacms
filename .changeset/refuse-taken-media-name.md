---
"@tinacms/cli": patch
"tinacms": patch
"@tinacms/app": patch
"next-tinacms-azure": patch
"next-tinacms-dos": patch
---

Uploading a file whose name is taken is now refused instead of replacing the existing file, on the local dev server, Azure and DigitalOcean Spaces. To replace a file, delete it first. On DigitalOcean the name is checked before the write, so two uploads of one name running at the same moment can still replace each other.

When several files are uploaded together, the local, Azure and DigitalOcean media stores now try every file and then report each one that failed. The alert for such a batch starts "Not every file was uploaded.", and the media manager lists the folder again. Release these packages together.

The other media stores, custom ones included, are unchanged and still stop at the first failed file, but a failed upload of several files now shows the same new alert and lists the folder again. This also reaches custom alerts, `media:upload:failure` listeners and code that calls `cms.media.persist` with several files.

On the local dev server, a file or top media folder whose name starts with "upload" no longer blocks deleting, and deleting a local file whose name holds "#" or "%" removes that file only.

Azure uploads now carry a random `tinaupload` id in their metadata. The Azure and DigitalOcean handlers answer a failed write with a fixed message.

The DigitalOcean handler now also uses a separate temp folder per upload.
