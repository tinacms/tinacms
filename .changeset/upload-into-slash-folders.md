---
"next-tinacms-azure": patch
"next-tinacms-s3": patch
---

Uploading no longer fails into Azure's top folder, or on Azure and S3 into a folder reached with the back arrow or a breadcrumb. An image field whose `uploadDir` starts with `/` now uploads too. The leading slash is dropped from the folder.
