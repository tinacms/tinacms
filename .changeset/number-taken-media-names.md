---
"tinacms": patch
---

Uploading a file whose name is taken in the media manager or on an image field now keeps both: the new file is saved with a number on the end (`photo-1.jpg`, then `photo-2.jpg`), and a message gives the new name (if TinaCloud cannot show the saved file yet, its own warning appears instead). Names are compared ignoring letter case and Unicode form. To replace a file, delete it first. If listing the folder before the upload fails, the upload fails. Only the local server and Azure always refuse a name taken between that check and the upload.

Code that calls `cms.media.persist` itself gets the numbered name in the returned items, with no message. When an upload of several files fails after one was numbered, it gets a new error that ends with the new names chosen and has the store's error as `cause`.

Custom media stores: `list` is now called before `persist`, and `persist` receives the cleaned name. A store whose `list` throws for a folder that doesn't exist yet now fails uploads to it.
