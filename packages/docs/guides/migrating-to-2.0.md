# Migrating to 2.0

Version 2.0 is secure by default and needs a D1 database. Your files stay where they are.

If something is missing, the dashboard shows a page that tells you what to change. Until then nobody can access your
buckets.

## 1. Update the package

Do this together with the next steps. Version 1 ignores the new `auth` setting and would leave your files public.

```bash
npm install r2-explorer@beta # or @latest, when 2.0 is no longer a beta
npm install -D wrangler@latest
```

Older versions of wrangler can't create the database and stop with `must have a "database_id" field`.

## 2. Add the database

Add this to your `wrangler.toml`. Wrangler creates the database on the next deploy, and R2 Explorer creates its tables.

```toml
[[d1_databases]]
binding = "DB"
database_name = "r2-explorer"

[triggers]
crons = ["0 * * * *"]
```

The cron trigger is recommended: it cleans the recycle bin and finds photos uploaded by other tools.

If you deploy with an API token, it also needs the **D1 Edit** permission.

## 3. Choose who has access

Without authentication, 2.0 blocks everyone. The old settings were replaced:

| Before | Now |
|---|---|
| `basicAuth: { username, password }` | `auth: { users: { username, password } }` |
| `cfAccessTeamName`, `cfAccessAudience` | `auth: { access: { team, audience } }` |
| No authentication | `public: true` |

The configuration can now be a function, so passwords can stay out of your code:

```ts
import { R2Explorer } from 'r2-explorer';

export default R2Explorer((env) => ({
  readonly: false,
  auth: { users: { username: 'admin', password: env.PASSWORD } },
}));
```

```bash
npx wrangler secret put PASSWORD
```

With Cloudflare Access, `audience` is now required. It's the **AUD tag** of your Access application. Without it, a login
for any other application of your team would be accepted. Service tokens are identified by their **Client ID**, use it as
the `user` in `permissions`.

## 4. Emails

Receiving and reading emails was removed. Emails already in your bucket are **not deleted**, they stay in
`.r2-explorer/emails/`.

Before you update, change your Email Routing rules, or new emails will be rejected. To keep receiving emails, use
[Email Explorer](https://github.com/G4brym/email-explorer).

## Other changes

- **Share links** keep working. They move to the database the first time they are used, and the number of password
  attempts is now limited.
- **Recycle bin** is on by default and keeps files for 30 days. Use `recycleBin: false` to delete files immediately.
- **Search index:** `searchIndex: true` uses the `DB` database. Remove the `EXPLORER_INDEX` binding and your calls to
  `indexBucket`, the cron trigger replaces them.
- **ESM only:** use `import`, `require("r2-explorer")` no longer works. Projects created from the template already do.
- **Notes and Photos** are new. Turn them off with `apps: { notes: false, photos: false }`.
- **API:** there is a new [`/api/v2`](./api.md) with access tokens. The API without a version is used by the dashboard and can
  change at any time.
- `move` and `copy` answer `409` instead of replacing an existing file, unless `replace: true` is sent.

## Going back

Share links created in 2.0, albums and favorites only exist in the database, so version 1 doesn't show them. Links
created before 2.0 still work in version 1, but not the changes made to them after the update. When you update again,
links created in the meantime are imported.

Write the old settings again **before** going back. Version 1 ignores `auth`, so it would leave your files public.
