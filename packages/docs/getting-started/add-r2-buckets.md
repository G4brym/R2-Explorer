# Add R2 buckets

The R2 Explorer will only be able to access the buckets you give it access to.

After creating the buckets you want in the [Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/r2/overview).

Add a binding to your `wrangler.toml` file for each bucket you want to access, and keep everything that is already there. In this example I'm
adding 2 buckets to my application called `personal-files` and `server-backups`:

```toml
[[r2_buckets]]
binding = 'personal-files'
bucket_name = 'personal-files'
preview_bucket_name = 'personal-files'

[[r2_buckets]]
binding = 'server-backups'
bucket_name = 'jfk-server-backups'
preview_bucket_name = 'jfk-server-backups'
```

After this, just deploy your application normally with:

```bash
wrangler deploy
```

:::info
Notice that you can customize the `binding` name to be whatever you would like and that name is used inside the
dashboard to access the bucket.
:::
