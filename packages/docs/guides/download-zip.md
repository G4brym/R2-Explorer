# Download as ZIP

Download whole folders, or several files at once, as a single ZIP archive. The archive is built in your browser, so it needs no extra configuration and works in readonly mode.

## Usage

Right-click a folder (or use its **⋮** menu) and choose **Download ZIP**. A notification shows the progress and lets you cancel.

Folders are included recursively, and empty folders created from the dashboard are kept.

## Browser support

| Browser | Behavior |
| --- | --- |
| Chrome, Edge and other browsers with the [File System Access API](https://developer.mozilla.org/en-US/docs/Web/API/Window/showSaveFilePicker) | You choose where to save first, and the archive is then streamed to disk. Memory usage stays low whatever the size. |
| Firefox, Safari, or a dashboard not served over HTTPS | The archive is assembled by the browser and saved when complete. Its size is limited by the memory and temporary storage available. |

## Good to know

- Files are stored without compression, so the ZIP is slightly larger than the sum of its files.
- Archives over 4 GiB or 65,535 files use ZIP64, which very old extraction tools can't open.
- Hidden files (names starting with `.`) inside folders are only included when `showHiddenFiles` is enabled. The final notification tells you how many were left out.
- Files are downloaded one at a time, each one being a request to your Worker and a read from R2.
- If any file fails, the whole download fails and no partial content is saved. Browsers that ask for a location first may leave an empty file there.
- Names that are unsafe to extract are adjusted: `\`, `:`, control characters and `..` become `_`, and conflicting names get a suffix such as `file (1).txt`.
- Keep the tab open until the download finishes.
