# 31ch Cloudflare Worker

This is an isolated Worker package named `mhn-31ch`. It serves the repository
root as static assets and includes a health endpoint. It does not replace the
existing production `mhn` Worker.

The current board's realtime notifications use Supabase Realtime private
Broadcast channels directly. This avoids an extra Worker WebSocket proxy hop.
The Durable Object/WebSocket code in this package is a separate scaffold for
future Worker-native realtime features; it is not used by the current board
client and must not be considered the production notification path yet.

## Security model

- Supabase remains authoritative for sign-in, RLS, guest posting, reports,
  moderation, edits and deletes.
- Broadcast payloads contain only a thread UUID and the fixed `refresh` event.
- Clients fetch post rows through the existing Supabase RLS-protected queries.
- Do not put service-role keys, Supabase secret keys, or Worker notify secrets
  in browser code.

## Deploy

Use the pinned/local Wrangler version after validating the config:

```sh
npm install
npx wrangler types
npx tsc --noEmit
npx wrangler deploy --dry-run
```

Deploy this package as a separate Worker only after reviewing its bindings
and static asset path. The production `mhn` Worker is deliberately untouched.
