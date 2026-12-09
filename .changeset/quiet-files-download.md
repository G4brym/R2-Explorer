---
"r2-explorer": patch
---

Fix dashboard download, preview, metadata, share creation, and email attachment URLs for object keys whose Base64 encoding contains a slash. For example, the UTF-8 bytes of `testfolder/사과.png` encode to `dGVzdGZvbGRlci/sgqzqs7wucG5n` in standard Base64. The dashboard now percent-encodes the Base64 value before inserting it into the URL path, so the slash becomes `%2F` and the Worker receives the full key as a single path parameter.
