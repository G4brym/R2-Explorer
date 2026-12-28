# Security

:::warning
This page is for version 2. Version 1 ignores the `auth` setting and leaves your files open to everyone. Check that your
`package.json` has `"r2-explorer": "^2.0.0"` or a `2.0.0-beta` version.
:::

Access is blocked until you choose one of these options.

## Username and password

Create a secret for each password, so it never goes into your code:

```bash
npx wrangler secret put PASSWORD
```

Then use it in your `src/index.ts` file:

```ts
import { R2Explorer } from 'r2-explorer';

export default R2Explorer((env) => ({
  readonly: false,
  auth: { users: { username: 'admin', password: env.PASSWORD } },
}));
```

For more than one person, use a list:

```ts
auth: {
  users: [
    { username: 'admin', password: env.ADMIN_PASSWORD },
    { username: 'anna', password: env.ANNA_PASSWORD },
  ],
},
```

## Cloudflare Access

You need two values from the Zero Trust dashboard:

- **Team name:** in Settings -> Custom Pages -> Team domain.
- **Audience:** the **AUD tag** of the Access application that protects your R2 Explorer.

![Cloudflare Zero Trust Dashboard](/assets/cloudflare-access.png)

```ts
import { R2Explorer } from 'r2-explorer';

export default R2Explorer({
  readonly: false,
  auth: { access: { team: 'r2explorer', audience: 'your-aud-tag' } },
});
```

## Public access

:::danger
Anyone with the URL can read every file in your buckets. With `readonly: false`, they can also change and delete them.
:::

```ts
export default R2Explorer({ public: true });
```

To make only some folders public, configure `auth` and add a `permissions` entry with `public: true`:

```ts
export default R2Explorer((env) => ({
  readonly: false,
  auth: { users: { username: 'admin', password: env.PASSWORD } },
  permissions: [
    { bucket: 'MY_BUCKET', role: 'admin', user: 'admin' },
    { bucket: 'MY_BUCKET', role: 'reader', public: true, prefix: 'catalog/' },
  ],
}));
```

With `auth.users`, visitors see a **Sign in** link. With Cloudflare Access there is no such link: Access must let visitors
through with a **Bypass** policy, and nobody is asked to sign in. Use a second hostname, protected by an **Allow** policy, for
the people that need to sign in.
