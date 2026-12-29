# Configuration

:::warning
This page is for version 2. Version 1 ignores the `auth` setting and leaves your files open to everyone. Check that your
`package.json` has `"r2-explorer": "^2.0.0"` or a `2.0.0-beta` version.
:::

All customizations are applied in the `src/index.ts` file.

Here is all the available options:

| Name | Type | Description | Default |
|---|---|---|---|
| `auth` | `object` | Who can sign in, [read more](./security.md). Required unless `public` is `true` | |
| `public` | `boolean` | Let anyone with the URL in, without signing in | `false` |
| `permissions` | `array` | Limit people to some buckets or folders, [example](./security.md#public-access) | Everyone signed in has full access |
| `readonly` | `boolean` | Block every change | `true` |
| `recycleBin` | `boolean` or `{ retentionDays: number }` | Keep deleted files for some days | `true`, 30 days |
| `searchIndex` | `boolean` | Search in the database instead of R2. Needs the cron trigger, which finds the files changed outside R2 Explorer | `false` |
| `apps` | `object` | Settings of [Notes](/guides/notes.md) and [Photos](/guides/photos.md), or `false` to turn them off | Both on |
| `cors` | `boolean` | Allow other websites to call the API | `false` |
| `showHiddenFiles` | `boolean` | Show files that start with a dot | `false` |
| `buckets` | `object` | Settings of each bucket, like its public URL | |

The configuration can also be a function that receives the Worker bindings, to read secrets:

```ts
export default R2Explorer((env) => ({
  auth: { users: { username: 'admin', password: env.PASSWORD } },
}));
```

R2 Explorer needs a D1 database with the binding `DB`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "r2-explorer"
```

`buckets` options (per bucket):

| Name        | Type(s)                  | Description                              | Examples                  |
|-------------|--------------------------|------------------------------------------|---------------------------|
| `publicUrl` | `string` or `undefined`  | Public URL prefix for the bucket's files | `https://cdn.example.com` |

## Disabling readonly mode

For security reasons, by default your application will be in read only mode, to disable this, just update your
`src/index.ts` file, like this:

```ts
import { R2Explorer } from 'r2-explorer';

export default R2Explorer((env) => ({
  readonly: false,
  auth: { users: { username: 'admin', password: env.PASSWORD } },
}));
```

After this, just deploy your application normally with:

```bash
wrangler deploy
```

## Setup Custom Domain

To setup a custom domain, just open
the [Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/workers/services/view/:worker/production/settings#domains)
and go to Workers & Pages ->
your worker -> Triggers. And click "Add Custom Domain".

![Cloudflare Workers Dashboard](/assets/custom-domain.png)

## Configuring Bucket Public URLs

If your R2 bucket is connected to a public domain (via Custom Domains or r2.dev), you can configure a public URL for it. This enables the "Copy Public URL" option in the file context menu, allowing you to quickly copy shareable links to your files.

```ts
import { R2Explorer } from 'r2-explorer';

export default R2Explorer({
  // ...
  buckets: {
    'my-bucket': {
      publicUrl: 'https://cdn.example.com'
    }
  }
});
```

When configured, right-clicking a file in the specified bucket will show a "Copy Public URL" option that copies a URL like `https://cdn.example.com/path/to/file.jpg` to your clipboard.

:::tip
The `publicUrl` should be the base URL without a trailing slash. The file path will be appended automatically.
:::