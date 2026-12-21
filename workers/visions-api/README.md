# visions-api Worker

Source of the deployed Cloudflare Worker `visions-api` (https://visions-api.fabiansalas1233.workers.dev/).
It reads article markdown from the `fsalas07/visions` GitHub repo and returns parsed JSON.

Pushing to `main` does **not** deploy this Worker. Deploy it separately (dashboard, `wrangler deploy`, or the Cloudflare API).

Settings that live only in Cloudflare (not in this repo):
- Secret `GITHUB_TOKEN` (keep it when redeploying; with the API, pass `keep_bindings: ["secret_text"]`)
- `compatibility_date`: 2026-05-05, no compatibility flags
- Observability logs enabled

Endpoints: `?section=X` (every article in a section) and `?section=X&slug=Y` (one article).
Listing options: `&fields=list` leaves out each article's body (the homepage, section
fronts, feed and sitemap use it), and `&limit=N` returns only the N newest (strict integer `1`–`100`; invalid values return `400`).
Article links (`url`) point to `/${section}/${slug}`.
Responses include `X-Content-Type-Options: nosniff`. Missing `GITHUB_TOKEN` returns `503`.
Health check: `GET /health` returns `{ ok, bindings: { GITHUB_TOKEN } }` (booleans only, `no-store`, no upstream calls; `200` when configured, `503` otherwise).
The old `?all=1` mode was removed: nothing used it, and it failed with error 1101 once
the site passed the per-request subrequest cap (50 on the free plan).

A section listing is one GitHub GraphQL request that returns every file's text, so it
stays under the subrequest cap no matter how many articles a section has. Upstream fetches
time out after 5 seconds. Successful section listings, single articles, and 404 results
are kept in separate in-memory caches for 60 seconds so nonexistent slugs cannot evict
hot listings.
The `GITHUB_TOKEN` secret must be able to read the repo's contents (GraphQL needs a token).

Successful GET responses also go into Cloudflare's edge cache (Cache API) for 60 seconds,
keyed on normalized `{section, slug, fields, limit}` parameters so extra query parameters
cannot bypass caching.
That only works when the Worker is served from a custom domain or route on the
site's zone; on `*.workers.dev` the Cache API does nothing.
