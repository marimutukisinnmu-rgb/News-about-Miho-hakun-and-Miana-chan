# 31ch Cloudflare Worker

This separate `mhn-31ch` Worker stores thread, post and report data in D1.
Durable Objects provide per-thread WebSocket refresh notifications. The
existing `mhn` Worker continues serving the main site; the board page on
GitHub Pages calls this API Worker.

## Security model

- Supabase remains the sign-in and profile service.
- Authenticated requests are verified through Supabase Auth. The Worker reads
  the caller's profile role with that user's token before allowing moderation.
- D1 is authoritative for 31ch threads, posts and reports.
- Anonymous posting and reporting have rate limits; request bodies and text
  lengths are checked by the Worker.
- WebSocket events contain only a thread ID and refresh event. Clients fetch
  board data from the Worker API.
- The publishable Supabase key is public; do not add a service-role key to the
  Worker or browser.

## Deploy

From this directory:

```sh
npm install
npx wrangler types
npx tsc --noEmit
npx wrangler deploy --dry-run
npx wrangler deploy
```

The D1 schema is in `migrations/0001_init.sql`. The database is provisioned
separately and bound in `wrangler.jsonc`.
