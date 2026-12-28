# Resumable Uploads

Files bigger than 8 MiB are uploaded in parts of 8–95 MiB. The uploads panel, in the bottom right corner, shows the progress,
speed and estimated time left of each file.

## Pause, resume and cancel

- **Pause** stops the upload. Parts already sent are kept, the part in progress is sent again when you resume.
- **Cancel** stops the upload and deletes the parts already sent to R2.
- Network and server errors are retried automatically, up to 5 attempts. After that, use **Retry** to continue.

Files up to 8 MiB are sent in a single request, so they always restart from the beginning.

## Resume after a refresh

Browsers don't allow a page to reopen your files by itself. After refreshing or closing the page:

1. Open the dashboard again, in the same browser.
2. In the uploads panel, click the clip icon of the upload.
3. Select the original file.

The file is only accepted if the name, size, modification date and a sample of its contents match the original.
Uploading the same file again to the same folder also continues the existing upload.

## Good to know

- Upload progress (file name, destination and parts sent, never the contents) is stored in the browser `localStorage`
  until the upload finishes or is cancelled.
- By default, R2 deletes incomplete uploads after 7 days. If that happens, the upload starts from the beginning.
- An upload can only be active in one tab at a time.

## API

`POST /api/buckets/:bucket/multipart/abort` aborts a multipart upload, with the JSON body
`{ "key": "<base64 encoded key>", "uploadId": "<upload id>" }`. It isn't available in read-only mode.
