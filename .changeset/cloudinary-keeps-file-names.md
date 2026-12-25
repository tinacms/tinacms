---
"tinacms": patch
"next-tinacms-cloudinary": patch
---

Uploads to Cloudinary keep the file's own name instead of getting a random one. A taken name gets a number (`photo-1`), and a message gives the new name. When a later file in the same upload fails, the failure alert lists the new names already saved. Upgrade `next-tinacms-cloudinary` for this: both its handler and its media store changed.

Deleting a video or a raw file on Cloudinary now removes that file. Before, only images were removed.

Browse Cloudinary folders whose name has `&`, `+` or `#`.

Write `uploadDir` unencoded, because the media list now uses its literal name, as uploads do.

The Cloudinary handler now uses a separate temp folder per upload.

Extra fields passed to `cms.media.persist` reach the media store again.
