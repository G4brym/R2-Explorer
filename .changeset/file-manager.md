---
"r2-explorer": major
---

Add resumable multipart transfers with retry, progress, pause and cancel. After refreshing the dashboard, reselect the same file to continue uploading.
Download folders recursively as streaming ZIP archives.
Move and copy now reject overwrites by default with a 409 (pass `replace: true` to opt in). `GET /shares` returns 25 shares per page with a `cursor`. Set `recycleBin: true` to restore deleted files.
Use checkboxes, Ctrl/Cmd and Shift to select files for batch copy, move, delete or download.
Copy encoded HTTPS links as plain URLs, Markdown or HTML.
Choose Light, Dark or System in the responsive dashboard.
Switch to grid view for lazy image and video previews (up to 32 MiB), arrow navigation and Enter to open.
Search recursively with path fragments, extensions, sizes and dates, optionally using a scheduled D1 index.
Share virtual folders, edit existing links, page through downloads and manage limits. Use URL-safe object keys to prevent route misses and keep `/share/*` in `run_worker_first`.
Restrict buckets and prefixes with optional reader, editor and administrator permissions, including public reads with authenticated writes. Sanitize shared previews.
Redesign the dashboard with a sidebar, command palette (`Ctrl+K`), side previews, favorites, recent files, storage overview, resizable columns, drag to move and mobile navigation. Favorites and recent files are stored in the browser.
