# LuaCentrix service

Multi-tenant Cloudflare Worker + D1 + KV backend for script hosting, key verification, monetization, owner controls, and the request inbox. The Worker also serves the built SPA, so one deployment serves the whole service.

## Deploy

From the project root:

```powershell
.\Deploy.ps1
```

The script installs dependencies, runs checks, provisions D1 and KV (reusing them if they exist), applies the schema, prompts for the two operator secrets, builds the frontend, deploys the Worker, and sets `ALLOWED_ORIGIN` to the deployed URL.

Run `.\Deploy.ps1 -SkipSecrets` to redeploy without re-entering secrets.

## Operator secrets (entered once, via Deploy.ps1)

- `SIGNING_SECRET` — signs key tokens, verification tokens and callbacks. Changing it invalidates all active sessions.
- `INTEGRATION_ENCRYPTION_KEY` — encrypts each creator's stored provider credentials at rest.

You do **not** enter any Linkvertise or LootLabs credentials as the operator. Each creator enters their own in their dashboard.

## Config in `wrangler.toml`

- `OWNER_DISCORD_ID` — Discord ID treated as owner (`849513829527453746`).
- `ALLOWED_ORIGIN` — set by Deploy.ps1 to the Worker URL.
- `REQUIRE_VERIFY` — `true` enables the human check on registration and the request inbox.

## Endpoints

- `GET /api/status` — public up/down health of API, D1 and KV
- `POST /api/auth/register`, `POST /api/auth/login`
- `GET /api/workspace`
- `GET /api/key/check` (JSON), `GET /api/key/verify` (plain text for loaders)
- `GET /l/:scriptId`, `GET /l/:projectId/all` — hosted loaders
- `GET /p/:scriptId?token=...` — protected source; returns "You don't have access to view source code." without a valid signed + KV-stored token
- `POST /api/project/settings` — project-scoped provider credentials, checkpoints, webhook
- `POST /api/reward/start` — creates a reward session and its steps
- `GET /api/reward/steps`, `POST /api/reward/complete` — checkpoint progress and verified completion
- `GET /api/key/checkpoints` — reward step progress for a key
- `GET or POST /api/lootlabs/postback`, `GET /api/linkvertise/callback` — public provider callbacks
- `GET /go/:checkpointToken` — generated reward target; verifies provider hash and redirects to `/getkey/:session`
- `GET /getkey/:session`, `GET /get/:session` — public get key pages
- `POST /api/request` — external program base URL → owner's Messages inbox
- `POST /api/verify/challenge`, `/api/verify/submit` — browser proof-of-work
- `/api/owner/*` — owner plan assignment, key generation, extension, messages, Discord link

## Per-creator monetization

Each creator saves their LootLabs API token and/or Linkvertise anti-bypass token in **Scripts → Settings → Monetization** for each project. Values are AES-GCM encrypted with `INTEGRATION_ENCRYPTION_KEY` before being stored in D1, are never returned to the browser, and are not persisted in browser storage. Providers are multi-selected per checkpoint; users choose which provider to complete when getting a key. Each checkpoint exposes a generated reward target URL at `https://lua.getcentrix.online/go/<checkpointToken>` to paste into the provider dashboard.

## PlaceId lock

Project settings accept comma-separated PlaceIds (e.g. `123456,7891011`). When set, hosted loaders kick players in other games with `Kick("Game not supported")`. When empty, the script runs anywhere.

## Security

- CORS restricted to `ALLOWED_ORIGIN`; CSP, X-Frame-Options, X-Content-Type-Options and Referrer-Policy on all responses.
- KV rate limiting on login, registration, verification, key checks and the request inbox.
- Constant-time password and signature comparisons.
- Sanitized server errors.
- Signed, KV-stored, 10-minute payload tokens (revocable).
