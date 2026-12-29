# Notes

Write notes in Markdown. Each note is a normal `.md` file in the `Notes/` folder of your bucket, so you can also edit them
with other tools.

- Notes are saved automatically. Use `Ctrl+S` to save immediately.
- Use the toolbar, `Ctrl+B`, `Ctrl+I` and `Ctrl+K` to format the text. Enter continues a list.
- Complete tasks in the preview, without editing the text.
- Link to another note with `[text](Other%20note.md)`.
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
