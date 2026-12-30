---
"tinacms": minor
"next-tinacms-cloudinary": minor
---

Uploads to Cloudinary keep the file's own name instead of getting a random one. A taken name gets a number (`photo-1`), and a message gives the new name. When a later file in the same upload fails, the failure alert lists the new names already saved. Upgrade `next-tinacms-cloudinary` for this: both its handler and its media store changed.

Deleting a video or a raw file on Cloudinary now removes that file. Before, only images were removed.

Only uploaded files can be deleted on Cloudinary. Deleting a social, fetched, private or authenticated file removes nothing and shows an alert.

A delete on Cloudinary that fails for any reason now shows an alert, and `cms.media.delete` rejects. Before, it was reported as done.

When thousands of files share a taken name, the upload stops with a message to rename the file.

Browse and upload on Cloudinary accounts in dynamic folder mode, the default since June 2024. The handler asks Cloudinary for the account's folder mode and remembers the answer.

Cloudinary uploads ask for the finished file, even when the upload preset is set to upload in the background.

An image field with `accept` reads the file type from a Cloudinary address, so a saved name such as `photo.jpg-1` is accepted. A file whose address shows another type is now refused, such as `photo.png` stored as `photo.png.tiff` in a PNG field.

Browse Cloudinary folders whose name has `&`, `+` or `#`.

Write `uploadDir` unencoded, because the media list now uses its literal name, as uploads do.

The Cloudinary handler now uses a separate temp folder per upload.
