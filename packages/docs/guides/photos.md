# Photos

A timeline of your photos and videos, with albums and favorites. Photos are normal files in your bucket, and only the
folders you choose are shown.

## Library folders

`Photos/` is the default. Administrators can add more in **Library**, or in the configuration:

```ts
export default R2Explorer({
  // ...
  apps: { photos: { folders: ['Photos/', 'Pictures/Holidays/'] } },
});
```

Removing a folder from the library never deletes its files.

## Photos that already exist

Open **Library** and select **Scan**. Only the first 128 KB of each photo are read, to find the date and the small preview
that most cameras include.

With the [cron trigger](./migrating-to-2.0.md#_2-add-the-database), new photos uploaded by other tools are found
automatically.

## Thumbnails

Thumbnails are created by your browser, so there is no image service to pay for:

- When you upload in the Photos app.
- When a photo without a thumbnail appears on the screen for the first time.
- With **Create all**, which downloads every original once. Keep the page open; you can pause and continue later.

They are saved in `.r2-explorer/thumbnails/` in the same bucket.

## Uploads

New photos are saved in a folder for the month they were taken, like `Photos/2026/08/`. A photo with the same name never
replaces another one, and files with the same name and size are skipped.

## Albums

Albums are lists, so a photo can be in many without using more space. Moving a photo in R2 Explorer, or restoring it from
the recycle bin, keeps its albums. Moving it with another tool doesn't.

A copy of each album is saved in `.r2-explorer/albums/`.

## Limitations

- HEIC photos only get a thumbnail when they are opened in Safari. Other browsers show it afterwards.
- Images over 80 MB and videos over 100 MB don't get a thumbnail.
- Files are downloaded before they open. Above 200 MB you are asked first.
- Dates are the local time of the camera, without its time zone.
- Videos aren't converted. They play when your browser supports the format.
