---
"@tinacms/cli": patch
"tinacms": patch
"@tinacms/app": patch
"next-tinacms-azure": patch
"next-tinacms-dos": patch
---

The local dev server and Azure now refuse an upload whose name is taken instead of replacing the existing file. On DigitalOcean Spaces the name is looked up before the write and refused if it is found; two uploads of one name running at the same moment can still replace each other. If the lookup can't confirm that the name is free, nothing is written, so a DigitalOcean key that can't look files up can no longer upload: check the key's permissions. The admin saves an upload whose name is already taken under a number.

When several files are uploaded together, the local, Azure and DigitalOcean media stores now try every file and then report each one that failed. The alert for such a batch starts "Not every file was uploaded.", and the media manager lists the folder again. Release these packages together.

The other media stores, custom ones included, handle a batch as before and stop at the first failed file, but a failed upload of several files now shows the same new alert and lists the folder again. This also reaches custom alerts, `media:upload:failure` listeners and code that calls `cms.media.persist` with several files.

On the local dev server, a file or top media folder whose name starts with "upload" no longer blocks deleting. Listing, uploading and deleting now act on the exact folder when its name holds "#", "?" or "%", and deleting on the exact file, never on a folder. A picture in such a folder is saved with those characters encoded, so its address loads, except with `media.tina.static: true` or when `media.tina.mediaRoot` itself holds one of them. A field's `uploadDir` may still be URL-encoded. It separates folders with "/". An upload to `album%20one` is then saved with a space instead of `%20`, as a picked file already was. Code that calls `cms.media` itself should pass the plain folder name.

Azure uploads now carry a random `tinaupload` id in their metadata. The Azure and DigitalOcean handlers answer a failed write with a fixed message.

The local dev server and the DigitalOcean handler now use a separate temp folder per upload.
