# Notes

Write notes in Markdown. Each note is a normal `.md` file in the `Notes/` folder of your bucket, so you can also edit them
with other tools.

- Notes are saved automatically. Use `Ctrl+S` to save immediately.
- Write `#tags` anywhere in the text to organize notes.
- Paste an image to add it. It's saved in an `attachments` folder next to the note.
- If the note was changed somewhere else, you can keep both versions.

Change the folder, or turn the app off, in the configuration:

```ts
export default R2Explorer({
  // ...
  apps: { notes: { folder: 'Documents/Notes/' } }, // or notes: false
});
```

Notes are limited to 1 MB each.
