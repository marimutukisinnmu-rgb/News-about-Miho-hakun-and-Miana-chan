# 31ch Cloudflare Worker

This is an isolated Worker package for the 31ch board. It serves the repository as static assets and adds:
- `/ws/<thread UUID>`: thread-scoped WebSocket events through a Durable Object using the Hibernation API.
- `/api/threads/notify`: authenticated server-to-server notification ingress.
- `/healthz`: health check.

## Security model

- The browser WebSocket is read-only. Clients can only send `ping`; they cannot publish events or change Supabase data.
- Notification events contain only a thread UUID and a fixed event type. Do not broadcast post bodies, author IDs, emails, IPs, or report details.
- Set `NOTIFY_SECRET` as a Worker secret before exposing notification ingress. Keep it server-side only.
- Do not call this endpoint from browser JavaScript.
- Supabase remains authoritative for authentication, RLS, guest posting, reporting, edits, and deletes.

## Deploy

From this directory, use the pinned/local Wrangler version after validating the config:
`npx wrangler types`, then `npx wrangler deploy --dry-run`.

This package deliberately has a separate name (`mhn-31ch`) and does not overwrite the existing `mhn` Worker. The asset directory is the repository root, preserving relative links from `31ch/index.html` to `../auth.html`, `../index.html`, and related files.
