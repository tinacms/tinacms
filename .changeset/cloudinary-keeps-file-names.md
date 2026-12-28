---
"tinacms": patch
"next-tinacms-cloudinary": patch
---

Uploads to Cloudinary keep the file's own name instead of getting a random one. A taken name gets a number (`photo-1`), and a message gives the new name. When a later file in the same upload fails, the failure alert lists the new names already saved. Upgrade `next-tinacms-cloudinary` for this: both its handler and its media store changed.

Deleting a video or a raw file on Cloudinary now removes that file. Before, only images were removed.

Deleting a social, fetched or other special file on Cloudinary now asks for that delivery type, so an uploaded file with the same id stays.

Browse and upload on Cloudinary accounts in dynamic folder mode, the default since June 2024. The handler asks Cloudinary for the account's folder mode once per server process.

Cloudinary uploads ask for the finished file, even when the upload preset is set to upload in the background.

An image field with `accept` takes a saved name with a dot in it, such as `photo.jpg-1`, when the file's address has an accepted type.

Browse Cloudinary folders whose name has `&`, `+` or `#`.

Write `uploadDir` unencoded, because the media list now uses its literal name, as uploads do.

The Cloudinary handler now uses a separate temp folder per upload.

Extra fields passed to `cms.media.persist` reach the media store again.
