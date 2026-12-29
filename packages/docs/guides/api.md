# API

Use `/api/v2` to manage your files from scripts and other apps. The API without a version belongs to the dashboard and can
change in any release.

## Access tokens

Open **Access tokens** in the side menu, choose what the token can do, and copy it. It's only shown once.

```bash
export TOKEN="r2e_..."
export URL="https://my-r2-explorer.com/api/v2"

curl -H "Authorization: Bearer $TOKEN" "$URL/buckets"
```

- Changing your password doesn't stop your tokens. Revoke them too if someone else may have used your account.
- A token can be limited to a bucket, a folder and a role: `reader`, `editor` or `admin`.
- It never has more access than the person that created it. When that person loses access, so does the token.
- With `auth.users`, removing a user from the configuration stops their tokens. With Cloudflare Access, revoke them in the
  dashboard: R2 Explorer doesn't know when someone leaves your team.
- Tokens don't work when `public: true` is set, the API is already open to everyone.

:::info
Cloudflare Access blocks requests before they reach R2 Explorer. To use tokens, create another Access application for the
path `/api/v2` with a **Bypass** policy. R2 Explorer still requires a token or an Access login there.
:::

## Files

The path of a file goes in the URL. Encode special characters, but not the slashes.

| Request | Description |
|---|---|
| `GET /buckets` | Buckets you can use |
| `GET /buckets/{bucket}/objects` | List files. Accepts `prefix`, `delimiter`, `limit` (up to 1000) and `cursor` |
| `GET /buckets/{bucket}/objects/{path}` | Download. Supports `Range` and `If-None-Match` |
| `HEAD /buckets/{bucket}/objects/{path}` | Size, type and `ETag` |
| `PUT /buckets/{bucket}/objects/{path}` | Upload, up to the request limit of your Cloudflare plan (100 MB in the free plan) |
| `PATCH /buckets/{bucket}/objects/{path}` | Change `httpMetadata` or `customMetadata`. Fields you don't send are kept, `null` removes one |
| `DELETE /buckets/{bucket}/objects/{path}` | Delete, to the recycle bin when it's on |
| `POST /buckets/{bucket}/copy` | `{ "from", "to", "replace" }` |
| `POST /buckets/{bucket}/move` | `{ "from", "to", "replace" }` |

```bash
# Upload, with metadata
curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/pdf" -H "X-Meta-Author: Anna" \
  -T report.pdf "$URL/buckets/MY_BUCKET/objects/reports/2026/report.pdf"

# Only if it doesn't exist
curl -H "Authorization: Bearer $TOKEN" -H "If-None-Match: *" -T a.txt "$URL/buckets/MY_BUCKET/objects/a.txt"

# List a folder
curl -H "Authorization: Bearer $TOKEN" "$URL/buckets/MY_BUCKET/objects?prefix=reports/&delimiter=/"
```

`If-Match` with an `ETag` works in `GET`, `PUT`, `PATCH` and `DELETE`: the answer is `412` when the file is another version.

When `cursor` isn't `null`, send it back to get the next page. A page can be empty and still have a `cursor`.

## Large files

1. `POST /buckets/{bucket}/uploads` with `{ "key", "httpMetadata", "customMetadata" }` returns an `id`.
2. `PUT /buckets/{bucket}/uploads/{id}/parts/{number}?key={path}` for each part, starting at 1. Every part except the last
   needs the same size, of at least 5 MB. Keep the `partNumber` and `etag` of each answer.
3. `POST /buckets/{bucket}/uploads/{id}/complete` with `{ "key", "parts": [{ "partNumber", "etag" }] }`. Send
   `"replace": false` to keep an existing file.

`DELETE /buckets/{bucket}/uploads/{id}?key={path}` cancels it.

## Share links

These need the `admin` role in the whole bucket.

| Request | Description |
|---|---|
| `GET /buckets/{bucket}/shares` | List, 25 per page. Accepts `cursor` |
| `POST /buckets/{bucket}/shares` | `{ "key", "password", "expiresIn", "maxDownloads" }`, with `expiresIn` in seconds, up to 10 years |
| `DELETE /buckets/{bucket}/shares/{id}` | Revoke |

## Errors

```json
{ "error": { "code": "not_found", "message": "Object Not Found" } }
```

| Status | Code |
|---|---|
| 400 | `invalid_request` |
| 401 | `unauthorized` |
| 403 | `forbidden`, or `read_only` when changes are turned off |
| 404 | `not_found` |
| 409 | `conflict` |
| 411 | `length_required` |
| 412 | `precondition_failed` |
| 415 | `unsupported_media_type` |
| 416 | `range_not_satisfiable` |
| 429 | `too_many_requests` |
| 500 | `internal_error` |
| 503 | `setup_required` |
