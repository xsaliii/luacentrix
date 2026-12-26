<div align="center">

# LuaCentrix

**Luau obfuscator, script hosting, and whitelist / key-management platform for Roblox creators.**

[![TypeScript](https://img.shields.io/badge/TypeScript-7.x-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vite.dev/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1%20%2B%20KV-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Node.js](https://img.shields.io/badge/Node.js-22-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

**Whitelist by Discord: `x.saliii`**

</div>

> **Author / contact:** LuaCentrix (including its whitelist and key system) is maintained by **`x.saliii`** on Discord. For support, setup questions, licensing, or permission to run it as a hosted or paid service, reach out on Discord first. See [NOTICE.md](NOTICE.md).

---

## Table of contents

- [Overview](#overview)
- [Feature highlights](#feature-highlights)
- [Architecture](#architecture)
- [How the whitelist and loader flow works](#how-the-whitelist-and-loader-flow-works)
- [Obfuscation engine](#obfuscation-engine)
- [Dashboard pages and routes](#dashboard-pages-and-routes)
- [Repository layout](#repository-layout)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Configuration and environment variables](#configuration-and-environment-variables)
- [Commands and scripts](#commands-and-scripts)
- [Obfuscator CLI and API client CLI](#obfuscator-cli-and-api-client-cli)
- [Service API overview](#service-api-overview)
- [Creator setup: keys, checkpoints, monetization, PlaceId lock](#creator-setup-keys-checkpoints-monetization-placeid-lock)
- [Deployment](#deployment)
- [End-user whitelist guide](#end-user-whitelist-guide)
- [Testing and benchmarks](#testing-and-benchmarks)
- [Security notes and secrets policy](#security-notes-and-secrets-policy)
- [License and credits](#license-and-credits)

---

## Overview

**LuaCentrix** is a full-stack platform for protecting, hosting, and controlling access to Roblox **Luau** scripts. It combines four pieces in one repository:

1. **Obfuscation engine** — a TypeScript Luau lexer, parser, AST obfuscator, bytecode compilers, and several VM / protection-code generators (`Centrix-Obfuscator/` plus `src/lib/engine*.ts`).
2. **Web dashboard** — a React 19 + Vite single-page application (`src/`) for projects, scripts, keys, obfuscation, stores, support, documentation, and owner tools.
3. **Service backend** — a multi-tenant Cloudflare Worker (`worker/`) with D1 (SQLite), KV, a Durable Object rate limiter, and the built SPA served from the same deployment.
4. **Self-hosted server** — an optional Node.js server (`server/`) that runs the same Worker fetch handler on a VPS with SQLite (`better-sqlite3`), local ticket storage, and helpers for systemd, Caddy, releases, and backups.

Creators use it to **obfuscate Luau scripts**, **host protected loaders**, **issue keys** (`lc_key_...`) with **HWID binding** and expiry, gate access behind **checkpoints** (for example LootLabs or Linkvertise reward links), lock scripts to specific **Roblox PlaceIds**, and optionally sell products through a built-in **storefront** with bank-transfer slip verification.

> Obfuscation raises the cost of reading or copying a script; it is **not encryption** and should not be treated as a secrecy guarantee.

---

## Feature highlights

### Script protection

- Scope-aware local renaming, string encoding, control-flow scrambling, constant encoding, and statement-level transformations.
- Stack-based and register-based bytecode compilers with multiple VM generators, including polymorphic register VM, VM2, nested VM2 layers, and a native layer.
- Protection profiles (`low`, `fast`, `medium`, `max`, plus `hybrid` support in engine types/tests) and legacy level presets (`Compact`, `Encoded`, `Hardened`, `Layered`, `Maximum`).
- Deterministic or freshly seeded builds with external SHA-256 build manifests (`src/lib/build-integrity.ts`), verifiable with the CLI or `npm run verify-build`.
- Optional **Behavior check** in the Obfuscator: compares two fresh original runs with two fresh protected runs in isolated in-browser Luau sandboxes, supports a plain-data test harness, locates the first difference, and exports an unsigned local report. It covers pure Luau only; Roblox APIs and executors are not simulated.
- Luau coverage tested for evaluation order, numeric precision, closures/upvalues, interpolation, language-coverage matrices, and Roblox execution via `luau-web`.

### Script hosting and loaders

- Per-script loader: `GET /l/:scriptId`.
- Per-project loader: `GET /l/:projectId/all` — runs every enabled script in the project with the same key.
- Protected source endpoint: `GET /p/:scriptId?token=...` — requires a valid signed, KV-stored token; otherwise returns `You don't have access to view source code.`
- **PlaceId lock**: comma-separated PlaceIds in project settings; loaders kick players in other games with `Kick("Game not supported")`.
- Project settings for custom key UI branding/assets, provider credentials, checkpoints, and webhooks.

### Whitelist and key system

- License keys in the `lc_key_...` format, tied to a project and optionally a script.
- **HWID binding** on first use, plus expiry, key freezing/unfreezing (for users who need more time), execution counting, and key status checks.
- Key checking for loaders via `GET /api/key/check` (JSON) or `GET /api/key/verify` (plain text for loaders), with `--hwid` and `--place-id` context.
- Reward/checkpoint sessions with ordered steps, provider callbacks, proof-of-work verification, and replay protection.
- Key sessions and key-check event history stored in D1; active session inspection and revocation tools.
- Short-lived payload tokens: signed, stored in KV, bound to request context, 10-minute lifetime, revocable.
- Public key portal (`/getkey`, `/api/key/status`, `/api/key/freeze`, `/api/key/unfreeze`) where buyers can inspect a key, freeze it, and copy loader snippets.

### Monetization and stores

- Per-creator provider credentials for **LootLabs** and **Linkvertise**, saved per project under **Scripts → Settings → Monetization**.
- Provider tokens are encrypted with **AES-GCM** using `INTEGRATION_ENCRYPTION_KEY` before being stored in D1; they are never returned to the browser.
- Multiple providers can be selected per checkpoint so buyers choose which reward step to complete.
- Each checkpoint exposes a generated reward target URL (`/go/<checkpointToken>`) to paste into the provider dashboard.
- Storefronts with products, stock, orders, receipts, coupons, wallet keys, manual purchase requests, and optional Thai bank-slip verification through **SlipOK** (`SLIPOK_API_KEY` + `PLATFORM_BANK_INFO`).
- Community hub and verified buyer reviews for projects.

### Accounts, dashboard, and administration

- Email/password registration and login, Discord OAuth sign-in/linking, QR device approval, passkeys, and 2FA-related owner controls.
- Multi-tenant workspace with per-plan limits for projects, scripts, and monthly obfuscations.
- Owner panel: plan assignment, key generation/extension/test keys, API key management, user administration, audit and moderation logs, bans, purchase approvals, feature flags, maintenance banner, and update posts.
- Request inbox and support tickets with attachments, messages, bug reports, and notification centre.
- PWA-ready frontend: manifest, service worker, install prompt, and light/dark/system themes (plus `crimson` and `graphite` theme options).
- Responsive public pages: landing, docs, status, changelog, compare, privacy, terms, and storefront.

### Service hardening

- CORS restricted to `ALLOWED_ORIGIN`; CSP, `X-Frame-Options`, `X-Content-Type-Options`, and `Referrer-Policy` on responses.
- Rate limiting at the edge using KV and a Durable Object (`RateLimiter` class) for login, registration, verification, key checks, and the request inbox.
- Constant-time password and signature comparisons, sanitized server errors, payload size limits, and proof-of-work verification.
- No operator-side Linkvertise or LootLabs credentials are needed: creators bring their own.

---

## Architecture

```text
                         ┌──────────────────────────────────────────────┐
                         │  React + Vite dashboard  (src/, public/)     │
                         │  Landing, Docs, Status, Storefront, /app/*   │
                         └───────────────────────┬──────────────────────┘
                                                 │  /api/*, /l/*, /p/*, /reward/*,
                                                 │  /getkey, /go/*, /keyui/*
                         ┌───────────────────────▼──────────────────────┐
                         │  Cloudflare Worker  (worker/src/index.ts)    │
                         │  • Auth, workspace, projects, scripts, keys  │
                         │  • Hosted loaders + protected source         │
                         │  • Reward sessions & provider callbacks      │
                         │  • Store, support tickets, owner controls    │
                         │  • Serves the built SPA from ../dist         │
                         └───────┬───────────────────┬──────────────────┘
                                 │                   │
                     ┌───────────▼──────┐   ┌────────▼─────────────────────┐
                     │  D1 (SQLite)     │   │  KV namespace                │
                     │  worker/schema.sql│   │  sessions, tokens, rate      │
                     │  users, projects,│   │  limits, cached data         │
                     │  keys, rewards,  │   └──────────────────────────────┘
                     │  stores, tickets │   ┌──────────────────────────────┐
                     └──────────────────┘   │  Durable Object RateLimiter  │
                                            └──────────────────────────────┘

   Optional self-hosting (same Worker fetch handler, no Cloudflare required):

                 ┌──────────────────────────────────────────────┐
                 │  Node.js server  (server/main.ts)            │
                 │  node:http + better-sqlite3 + local files    │
                 └──────────────────────────────────────────────┘

   Obfuscation engine shared by dashboard, CLI, and worker-side usage limits:

        Centrix-Obfuscator/  ◀──  src/lib/engine-core.ts  ◀──  src/lib/engine.ts
        lexer → parser → AST passes → bytecode compilers → VM / VM2 / native layer
```

**Data and request flow**

- The SPA calls the Worker (or the self-hosted Node server) over JSON `/api/*` endpoints. In development, Vite proxies `/api`, `/l/`, `/p/`, `/reward/`, `/get/`, `/getkey`, and `/go/` to `http://127.0.0.1:3000` by default.
- The Worker uses **D1** for durable records, **KV** for sessions/tokens/rate counters, and the **`RateLimiter` Durable Object** for strict rate limiting. D1 schema lives in `worker/schema.sql`.
- The self-hosted server bundles the Worker code with `esbuild`, swaps Cloudflare bindings for SQLite and filesystem adapters, and exposes the same HTTP surface on `PORT` (default `3000`).
- The obfuscation engine runs in the browser/dashboard and CLI; it is also reused by tests and benchmarks in the repository.

---

## How the whitelist and loader flow works

### For script buyers (end users)

```lua
getgenv().LuaCentrixKey = "lc_key_YOUR_KEY_HERE"
loadstring(game:HttpGet("https://YOUR_API/l/<scriptId>"))()
```

1. Complete the seller's checkpoints (if configured) to receive a key starting with `lc_key_`.
2. Copy the loader URL from the seller (single script `/l/<scriptId>` or project `/l/<projectId>/all`).
3. Paste the key line first, then the loader line, into the executor.
4. Join an allowed game. The key binds to the device (HWID) on first use; other games are blocked when PlaceId lock is enabled.

If the seller provided the project loader, it runs every enabled script in that project using the same key.

### For script creators

1. Sign in to the dashboard workspace (`/app`).
2. Create a project and add scripts under **Scripts**.
3. Obfuscate and host scripts; configure project settings (loader options, PlaceId lock, checkpoints, webhook).
4. Optionally connect LootLabs or Linkvertise in **Scripts → Settings → Monetization** and publish a key portal/hub.
5. Distribute the loader URL together with key-delivery instructions (reward steps or direct key sales from your store).

### Key-check lifecycle

1. The loader calls the key-check endpoint with the key, script/project context, HWID, and PlaceId.
2. The backend validates the key record, project ownership, expiry/freeze state, device binding, and PlaceId rules.
3. On success it mints a short-lived **payload token** (signed, KV-stored, bound to context).
4. The loader requests `/p/:scriptId?token=...`; the protected source is returned only for a valid token, and the token is consumed/expired according to policy.
5. Key sessions, check events, and execution counters are recorded for creator visibility and abuse detection.

### Reward / checkpoint flow

1. `POST /api/reward/start` creates a reward session and its ordered steps.
2. `GET /api/reward/steps` shows the required providers/steps for that session.
3. The buyer completes the provider link; the provider callback (`/api/lootlabs/postback` or `/api/linkvertise/callback`) records verified completion.
4. `GET /go/:checkpointToken` validates the provider hash and redirects to `/getkey/:session`.
5. `POST /api/reward/complete` verifies proof-of-work and issues the key when all checkpoints pass.

---

## Obfuscation engine

The engine lives in [`Centrix-Obfuscator/`](Centrix-Obfuscator/README.md) with orchestration in `src/lib/engine.ts`, `src/lib/engine-core.ts`, and `src/lib/engine-presets.ts`.

### Pipeline

```text
Luau source
  └─ lex ─▶ parseWithErrors ─▶ AST
        └─ AST passes (renaming, string encoding, control-flow scrambling,
           │           constant encoding, dead code, statement packing)
        ├─ printChunk / printChunkOneLine
        └─ bytecode compiler
              ├─ compile (stack VM) ─▶ generateVM
              └─ regCompile (register VM) ─▶ generateRegVM / VM2 / nestedVM2
```

### Protection profiles

| Profile | Label | What it does | Highlights |
| --- | --- | --- | --- |
| `low` | Low | Local renaming and per-literal reversible constant encoding; no generated VM. | Scope-aware renaming, reversible strings, no VM runtime cost. |
| `fast` | Fast | Virtualized protection with fewer integrity probes per instruction budget and no nesting. | Single VM layer, reduced probe cadence, same constant/layout encoding. |
| `medium` | Medium | Balanced protection with evaluation-preserving constants, generated checks, source-layout variation, and external SHA-256 integrity. | Reversible constants, layout variation, generated checks, artifact hash. |
| `max` | Max | Additional per-build layout and generated-check variation with external SHA-256 integrity. | Extra variation, seeded output, stronger runtime checks, artifact hash. |
| `hybrid` | Hybrid | Recognized in engine types and covered by generated-output tests. | Hybrid native/threshold path used internally by the engine ladder. |

### Level presets

`LEVELS` in `src/lib/engine-presets.ts` describes five dashboard presets:

| Value | Label | Description |
| --- | --- | --- |
| 1 | Compact | Renaming and compact output. |
| 2 | Encoded | String encoding with compact output. |
| 3 | Hardened | Stackable VM virtualization with configurable shuffle passes. |
| 4 | Layered | Multiple stacked VM layers with control-flow shuffling. |
| 5 | Maximum | Deep stackable VM and shuffle passes within executable safety limits. |

### Build integrity

- `obfuscateSource` returns the protected source.
- `obfuscateSourceWithManifest` returns both output and a **build manifest** containing hashes, seed/randomization mode, compiler/build metadata, and transformation configuration.
- Verify a build with:

  ```bash
  npm run verify-build -- <artifact> <artifact.manifest.json> [source]
  ```

For engine internals — VM options, feature flags, bytecode formats, SemanticIR, CLI flags, tests — see [`Centrix-Obfuscator/README.md`](Centrix-Obfuscator/README.md).

---

## Dashboard pages and routes

| Route | Page | Notes |
| --- | --- | --- |
| `/` | Landing | Public marketing page. |
| `/login`, `/qr-login`, `/auth/discord/complete` | Sign in / QR approval / Discord callback | Auth flows. |
| `/status` | Status | Public service health view. |
| `/docs`, `/docs/:page` | Docs | Public documentation and setup guides. |
| `/getkey` | Get key | Public reward/key portal entry. |
| `/changelog`, `/compare`, `/privacy`, `/terms` | Info pages | Updates, comparison, legal pages. |
| `/store/:slug`, `/store/:slug/product/:id`, `/store/:slug/order/:id`, `/store/:slug/order/:id/receipt` | Storefront | Public creator storefronts, checkout, orders, receipts. |
| `/app` | Overview | Workspace dashboard (authenticated). |
| `/app/scripts` | Scripts | Projects, scripts, settings, loaders, monetization. |
| `/app/keys` | Keys | Generate and manage license keys. |
| `/app/obfuscator` | Obfuscator | Obfuscate Luau source with engine profiles and run the optional Behavior check. |
| `/app/store` | Store | Creator store management. |
| `/app/account` | Account | Account and profile settings. |
| `/app/support` | Support | Tickets and messages. |
| `/app/library` | My Library | Saved/personal library items. |
| `/app/owner` | Owner | Owner-only administration panel. |

The docs sidebar slugs are: `overview`, `quickstart`, `scripts`, `plans`, `auth`, `keys`, `external`, `loader`, `obfuscator`, `api`, `bots`, `monetization`, `faq`.

---

## Repository layout

| Path | Description |
| --- | --- |
| `src/` | React 19 + Vite + Zustand SPA: pages, components, API client, store, obfuscation engine glue, build integrity, passkeys, verification helpers, and the management CLI. |
| `Centrix-Obfuscator/` | Luau lexer, parser, AST obfuscator, stack/register bytecode compilers, VM generators (stack, polymorphic register, VM2, VM3), SemanticIR, serializer, standalone CLI/Express UI, tests, and its own README. |
| `worker/` | Cloudflare Worker backend: `src/index.ts` (API, loaders, keys, rewards, store, owner, hub), `src/keypage.ts`, `src/keyui-template.ts`, `schema.sql`, `wrangler.toml`, tests, and `README.md`. |
| `server/` | Self-hosted Node server: `main.ts`, `main.test.ts`, `.env.example`, `BACKUP.md`, `backup.sh`, systemd units, `Caddyfile`, `build-release.ps1`. |
| `public/` | PWA assets: icons, `manifest.webmanifest`, `sw.js`, `robots.txt`, `sitemap.xml`, fonts, provider logos, `_headers`, `_redirects`. |
| `docs/` | `whitelist/` end-user guide plus engineering notes (compiler rewrite, VM profiles, scorecards, launch checklist, UI/UX audit). |
| `bench/` | Benchmark harnesses, fixtures, scorecards, attack/literal audits, and stored baselines (`baseline.json`, `literal-baseline.json`). |
| `scripts/` | Build helpers: `check-bundle.mjs`, `bake-keyui-assets.mjs`. |
| `Deploy.ps1` | One-command Cloudflare deployment script (provisioning, schema, secrets, build, deploy). |
| `vite.config.ts`, `index.html` | Frontend dev server/build config and HTML shell. |
| `tsconfig.json`, `tsconfig.server.json` | TypeScript configs for the app and the Node server. |
| `.env.example`, `server/.env.example` | Empty environment templates (never store real secrets here). |
| `NOTICE.md`, `LICENSE` | Service-use request and MIT license. |

### Inside `src/lib/`

- `engine.ts`, `engine-core.ts`, `engine-presets.ts` — obfuscation orchestration, profiles, manifests.
- `api.ts`, `api-core.ts`, `apiAvailability.ts` — API client and availability checks.
- `store.ts`, `device.ts`, `ownerQueue.ts` — workspace state, device/HWID identity, owner action queue.
- `build-integrity.ts`, `configuration-manager.ts` — canonical hashing, manifests, configuration normalization.
- `runtime-parity.ts`, `runtime-parity.worker.ts`, `runtime-parity-client.ts` — sandbox snapshots, parity classification, worker lifecycle, and unsigned local parity reports.
- `antiBypass.ts`, `passkeys.ts`, `qrPayload.ts`, `verify.ts`, `verify.worker.ts` — anti-bypass, WebAuthn/passkeys, QR payloads, human verification.
- `projectLogo.ts`, `siteContent.ts`, `motion.ts` — branding, static content, animation helpers.
- Accompanying `*.test.ts` suites for determinism, differential matrices, fuzzing, semantic diffs, size budgets, compatibility, and more.

### Inside `worker/schema.sql`

Tables cover: `users`, `projects`, `project_keyuis`, `scripts`, `keys`, `key_sessions`, `key_check_events`, `reward_sessions`, `reward_session_steps`, `project_integrations`, `creator_integrations`, `project_webhooks`, `owner_webhooks`, `webhook_deliveries`, `api_keys`, `admin_grants`, `owner_audit_log`, `login_events`, `bug_reports`, `project_members`, `stores`, `store_products`, `store_stock`, `store_orders`, `coupons`, `coupon_redemptions`, `purchase_requests`, `wallet_keys`, `web_sessions`, `free_claims`, `support_tickets`, `support_messages`, `support_attachments`, `ticket_reads`, `bans`, `feature_flags`, `moderation_log`, `agencies`, `agency_clients`, `lifecycle_journeys`, `journey_sends`, `used_slips`, `slip_attempts`, `hub_reviews`, `used_link_hashes`, `lootlabs_clicks`, and `messages`.

---

## Requirements

- **Node.js 22** (recommended; the root README and server release script target Node 22, and `build:server` bundles for `node22`).
- **npm** (lockfile included; `npm ci` is used by deployment scripts).
- **Cloudflare account** with Wrangler authenticated (`npx wrangler login` or `CLOUDFLARE_API_TOKEN`) for Worker deployment.
- **Git** for cloning/versioning.
- Optional for self-hosting: a Linux VPS with systemd, Caddy (or another reverse proxy), and Node 22. `better-sqlite3` requires a compatible native build.

---

## Quick start

### 1. Install and run the dashboard locally

```bash
git clone <your-repository-url> luacentrix
cd luacentrix
npm ci
cp .env.example .env      # Windows: copy .env.example .env
npm run dev               # Vite dev server at http://localhost:5173
```

Set `VITE_API_BASE` in `.env` to the backend URL you want the SPA to call. For local full-stack development, run the self-hosted Node server on port `3000` and leave the Vite proxy target at its default (`http://127.0.0.1:3000`).

### 2. Run the self-hosted Node server

```bash
npm run build:server      # bundles release/server.mjs and builds server TS output
# create server/.env from server/.env.example and fill in secrets (see below)
npm run start:server      # serves API + built frontend assets
```

Useful local checks:

```bash
npm run lint
npm test
npm run test:server
```

### 3. Build the obfuscator package on its own

```bash
cd Centrix-Obfuscator
npm ci
npm run build
node dist/cli/obfuscate.js input.luau -o output.lua --vm --max
```

A standalone Express UI for the obfuscator is available after building:

```bash
node dist/server.js       # http://localhost:3000
```

### 4. Deploy to Cloudflare

```powershell
.\Deploy.ps1
```

See [Deployment](#deployment) for flags and the full sequence.

---

## Configuration and environment variables

> **Never commit real `.env` files, `.dev.vars`, API keys, tokens, signing secrets, provider tokens, or local D1/KV state.** Only the empty `.env.example` templates belong in the repository. `.gitignore` already excludes `.env`, `.env.*` (except `.env.example`), `.dev.vars`, `dist/`, `.wrangler/`, and `release/`.

### Root `.env.example`

| Variable | Used by | Purpose |
| --- | --- | --- |
| `VITE_API_BASE` | Vite frontend | Base URL of the backend API. Leave empty for local preview/same-origin setups where applicable. |
| `VITE_WORKSPACE_MODE` | Vite frontend | Workspace data mode. Default example value: `remote`. `local-preview` enables the local preview store in development. |
| `SLIPOK_API_KEY` | Worker / Node server | SlipOK API key for Thai bank-transfer slip verification. Optional; slip verification returns `503` when not configured. |
| `PLATFORM_BANK_INFO` | Worker / Node server | Bank account information used to match transfer slips (account numbers are extracted from this text). Optional. |

Additional frontend build-time variables:

- `VITE_API_PROXY_TARGET` — overrides the Vite dev proxy target (default `http://127.0.0.1:3000`). It is not needed in `.env.example`; set it in your shell or local env if your server runs elsewhere.

### Worker configuration (`worker/wrangler.toml`)

| Setting | Purpose |
| --- | --- |
| `name`, `main` | Worker name (`luacentrix-api`) and entry (`src/index.ts`). |
| `[assets]` | Serves the built SPA from `../dist` with SPA fallback. `run_worker_first` sends `/api/*`, `/l/*`, `/p/*`, `/reward/*`, `/get/*`, `/getkey*`, `/go/*`, `/keyui*`, and `/lib/*` to the Worker first. |
| `[[d1_databases]]` | D1 binding `DB`, database name `luacentrix`; replace `database_id` with your own ID (provisioned by `Deploy.ps1`). |
| `[[kv_namespaces]]` | KV binding `KV`; replace `id` with your namespace ID. |
| `[[durable_objects.bindings]]` + `[[migrations]]` | Rate limiter Durable Object binding `RATE_LIMITER` (`RateLimiter` class, SQLite-backed migration `v1`). Required — `Deploy.ps1` refuses to deploy without it. |
| `[vars] OWNER_DISCORD_ID` | Comma-separated Discord user IDs treated as owners. Replace with your own ID(s). |
| `[vars] ALLOWED_ORIGIN` | Comma-separated allowed origins for CORS. `Deploy.ps1` updates this to the deployed URL. |
| `[vars] REQUIRE_VERIFY` | `true` enables the human verification challenge on registration and the request inbox. |
| `[[routes]]` | Custom domains for the apex, `www`, and `lua` subdomain (the example file targets `getcentrix.online`; change for your domain or pass `-NoCustomDomain`). |

Optional Discord OAuth vars may also be present in `wrangler.toml`: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_REDIRECT_URI` (preserved by `Deploy.ps1` when rewriting the config).

**Operator secrets** (set with `wrangler secret put`, entered once by `Deploy.ps1`):

| Secret | Purpose |
| --- | --- |
| `SIGNING_SECRET` | Signs key tokens, verification tokens, session payloads, and callbacks. **Rotating it invalidates all active sessions.** Use at least 16 characters; `Deploy.ps1` generates a random 64-character value if none is set. |
| `INTEGRATION_ENCRYPTION_KEY` | AES-GCM key that encrypts creators' stored provider credentials at rest. Treat as permanent — changing it makes existing saved credentials unreadable. |

You do **not** enter Linkvertise or LootLabs credentials as the operator. Each creator saves their own tokens in their dashboard.

### Self-hosted server (`server/.env.example`)

| Variable | Example / default | Purpose |
| --- | --- | --- |
| `SIGNING_SECRET` | *(empty)* | Same role as the Worker secret. |
| `INTEGRATION_ENCRYPTION_KEY` | *(empty)* | Encrypts creator provider credentials. |
| `OWNER_DISCORD_ID` | *(empty)* | Owner Discord ID(s). |
| `ALLOWED_ORIGIN` | `https://getcentrix.online,...` | Allowed CORS origins (comma-separated). |
| `REQUIRE_VERIFY` | `true` | Require human verification challenge. |
| `DISCORD_CLIENT_ID` | *(empty)* | Discord OAuth client ID (optional). |
| `DISCORD_CLIENT_SECRET` | *(empty)* | Discord OAuth client secret (optional). |
| `DISCORD_REDIRECT_URI` | `https://.../api/auth/discord/callback` | Discord OAuth redirect URL. |
| `DATABASE_PATH` | `/var/www/luacentrix/data/luacentrix.db` | SQLite database file path. |
| `PORT` | `3000` | HTTP listen port. |
| `NODE_ENV` | `production` | Runtime mode. |

Additional optional variables read by `server/main.ts`:

- `TICKET_UPLOAD_DIR` — where support-ticket attachments are stored (defaults to a `ticket-files` directory beside the database).
- `SLIPOK_API_KEY`, `PLATFORM_BANK_INFO` — slip verification settings, as above.

---

## Commands and scripts

All scripts run from the repository root.

### Core development

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts Vite dev server (port 5173, host enabled). |
| `npm run lint` | TypeScript check (`tsc --noEmit`). |
| `npm run build` | Type-check and build the frontend into `dist/`. |
| `npm run check:bundle` | Checks bundle constraints with `scripts/check-bundle.mjs`. |
| `npm run cli -- <args>` | Runs the LuaCentrix API client CLI (`src/cli/luacentrix.ts`). |
| `npm run verify-build -- <artifact> <manifest> [source]` | Verifies an obfuscated artifact against its build manifest. |

### Testing

| Command | What it covers |
| --- | --- |
| `npm test` | Full suite: `src/lib/*.test.ts`, `src/cli/*.test.ts`, `Centrix-Obfuscator/tests/*.test.ts`, `Centrix-Obfuscator/tests/*.test.mjs`, `worker/tests/*.test.ts`. |
| `npm run test:engine` | Engine tests (`src/lib/engine.test.ts`). |
| `npm run test:determinism` | Determinism tests. |
| `npm run test:ci` | Type-check plus a fast CI subset: semantic diff, differential matrix, fuzz smoke, size budget, determinism, runtime parity, number encoder, dead code, patch resistance, leak resistance, VM parity. |
| `npm run test:server` | Self-hosted Node server tests (`server/main.test.ts`). |
| `npm run typecheck:worker` | Worker TypeScript check. |
| `npm run typecheck:server` | Server TypeScript check. |

The Worker test suites include hardening checks (rate limiter behavior, secret strength, payload-token binding/replay, proof-of-work, key binding, reward target validation, purchase-request flow, update posts). Server tests exercise the SQLite/file-backed Worker adapter.

### Server build and run

| Command | What it does |
| --- | --- |
| `npm run build:server` | Bundles `server/main.ts` to `release/server.mjs` (Node 22, ESM, `better-sqlite3` external) and compiles server types. |
| `npm run start:server` | Runs `release/server.mjs`. |

### Deployment

| Command | What it does |
| --- | --- |
| `npm run deploy` | `npm run build && wrangler deploy --config worker/wrangler.toml`. |
| `.\Deploy.ps1` | Full guided Cloudflare deployment (see [Deployment](#deployment)). |

### Benchmarks and scorecards

| Command | What it does |
| --- | --- |
| `npm run bench` | Runs `bench/sample-benchmark.ts`. |
| `npm run test:bench` | Runs `bench/obfuscate-bench.ts`. |
| `npm run bench:luable` | Runs benchmarks against the Luable fixture. |
| `npm run bench:micro` | Runs VM micro-benchmarks. |
| `npm run bench:arith-hot-300` | Runs the arithmetic hot-loop benchmark. |
| `npm run score` | Generates the protection scorecard. |
| `npm run score:attack` | Runs the attack scorecard. |
| `npm run score:literal` | Audits literal/string leakage. |
| `npm run baseline` | Compares against stored baselines in `bench/baseline.json` and `bench/literal-baseline.json`. |

---

## Obfuscator CLI and API client CLI

### LuaCentrix management CLI

`src/cli/luacentrix.ts` is a lightweight client for the service API. It stores its config in `~/.luacentrix/config.json` (created with mode `0600`).

```bash
npm run cli -- help
npm run cli -- login <api-key> [--base=<url>]
npm run cli -- whoami
npm run cli -- usage
npm run cli -- key-check <key> <scriptId> [--hwid=…] [--place-id=…]
npm run cli -- lookup <licenseKey>
npm run cli -- test-key <projectId> [--amount=1] [--hours=24]
npm run cli -- verify <artifact> <manifest.json> [source]
npm run cli -- logout
```

| Option | Meaning |
| --- | --- |
| `--api-key=<key>` | Override the saved API key for this call. |
| `--base=<url>` | Override the API base URL (default `https://getcentrix.online`). |
| `LUACENTRIX_API_KEY` | Environment fallback for the API key. |
| `LUACENTRIX_API_BASE` | Environment fallback for the API base URL. |

### Standalone obfuscator CLI (`Centrix-Obfuscator/`)

```bash
cd Centrix-Obfuscator
npm ci
npm run build

# AST obfuscation
node dist/cli/obfuscate.js input.luau -o output.lua --encode-strings --scramble

# Stack VM at max level
node dist/cli/obfuscate.js input.luau -o output.lua --vm --max --encode-strings --scramble

# Polymorphic register VM
node dist/cli/reg-vm-obfuscate.js --max -o output.lua input.luau
```

Also available: `dist/cli/lex.js`, `dist/cli/parse.js`, `dist/cli/vm-test.js`, and the standalone Express UI (`node dist/server.js` on port 3000 with `/api/validate` and `/api/obfuscate`). Full flag list, VM options, and API shapes are documented in [`Centrix-Obfuscator/README.md`](Centrix-Obfuscator/README.md).

---

## Service API overview

The Worker exposes the following public and workspace endpoints (see `worker/README.md` for the maintained summary):

| Method and path | Purpose |
| --- | --- |
| `GET /api/status` | Public up/down health of API, D1, and KV. |
| `POST /api/auth/register`, `POST /api/auth/login` | Account creation and login. |
| `GET /api/workspace` | Signed-in workspace data. |
| `GET /api/key/check` | JSON key check for a script/project. |
| `GET /api/key/verify` | Plain-text key verification for loaders. |
| `GET /l/:scriptId`, `GET /l/:projectId/all` | Hosted script and project loaders. |
| `GET /p/:scriptId?token=...` | Protected source, gated by a valid signed/KV-stored token. |
| `POST /api/project/settings` | Project-scoped provider credentials, checkpoints, webhook, PlaceId lock. |
| `POST /api/reward/start` | Creates a reward session and its steps. |
| `GET /api/reward/steps`, `POST /api/reward/complete` | Checkpoint progress and verified completion. |
| `GET /api/key/checkpoints` | Reward step progress for a key. |
| `GET`/`POST /api/lootlabs/postback`, `GET /api/linkvertise/callback` | Public provider callbacks. |
| `GET /go/:checkpointToken` | Generated reward target; verifies provider hash and redirects to `/getkey/:session`. |
| `GET /getkey/:session`, `GET /get/:session` | Public key-retrieval pages. |
| `POST /api/request` | External program base URL routed to the owner's Messages inbox. |
| `POST /api/verify/challenge`, `POST /api/verify/submit` | Browser proof-of-work verification. |
| `/api/owner/*` | Owner plan assignment, key generation/extension, messages, Discord linking, user administration, audit logs, flags, bans, and approvals. |

Additional public/key-portal routes used by the built-in pages include `/api/key/status`, `/api/key/freeze`, `/api/key/unfreeze`, and hub/review endpoints under `/api/hub/...`. See `worker/src/index.ts` for the full route table, permissions, and rate limits.

**API error behavior**

- Validation failures return JSON errors with appropriate `4xx` status codes (for example `Invalid 'code' parameter` style validation on JSON bodies and `400`/`401`/`403`/`429` responses from service handlers).
- Server errors are sanitized and do not leak stack traces.
- Rate limits are applied per action and client; sensitive auth and key-check paths use both KV and the Durable Object limiter.

---

## Creator setup: keys, checkpoints, monetization, PlaceId lock

### Project and script settings

- **PlaceId lock:** enter comma-separated PlaceIds (for example `123456,7891011`) in project settings. When set, hosted loaders kick players in other games with `Kick("Game not supported")`. Leave empty to allow any game.
- **Checkpoints:** each project can require reward steps before a key is issued. Steps can be multi-provider and are surfaced through the key portal and hub.
- **Webhooks and messages:** project webhooks and the owner request inbox receive external events.

### Provider credentials (per creator)

1. Open **Scripts → Settings → Monetization**.
2. Save your **LootLabs API token** and/or **Linkvertise anti-bypass token** per project.
3. Values are encrypted with AES-GCM using `INTEGRATION_ENCRYPTION_KEY`, stored in D1, never returned to the browser, and not persisted in browser storage.
4. Select providers per checkpoint; buyers choose which provider to complete.
5. Copy the generated reward target URL (`.../go/<checkpointToken>`) into the provider dashboard.

### Stores and payments

- Create a store, add products and stock, and publish a storefront at `/store/:slug`.
- Buyers place orders and receive receipts at `/store/:slug/order/:id/receipt`.
- Manual purchase requests can be approved by the owner with an expiry.
- Optional bank-transfer slip verification uses SlipOK (`SLIPOK_API_KEY`) and matches account numbers from `PLATFORM_BANK_INFO`; used slips are tracked to prevent reuse.
- Coupons, wallet keys, free claims, and buyer reviews are supported by the schema and dashboard.

### Plans and limits

Plan limits are enforced in the Worker for projects, scripts, and monthly obfuscations. The visible plan ladder in the schema/worker includes `Free`, `Starter`, `Intermediate`, and `Advance` (with higher limits for paid plans), and owners can assign plans, extend keys, and generate test keys.

---

## Deployment

### Option A — Cloudflare Worker + D1 + KV + Durable Object (recommended)

Prerequisites: Node 22, npm, a Cloudflare account, and Wrangler authentication (`npx wrangler login` or `CLOUDFLARE_API_TOKEN`).

```powershell
.\Deploy.ps1
```

The script:

1. Checks installed tools and Cloudflare authentication.
2. Installs dependencies (`npm ci` when a lockfile exists).
3. Runs lint, type checks, and the test suite (skippable with `-SkipTests`).
4. Writes/provisions Worker configuration, preserving Discord OAuth vars when rewriting `worker/wrangler.toml`.
5. Creates or reuses the D1 database and KV namespace, writes their IDs into `worker/wrangler.toml`, applies `worker/schema.sql`, and runs the inline migration step.
6. Sets `SIGNING_SECRET` and `INTEGRATION_ENCRYPTION_KEY` (interactive prompt, environment value, or generated random 64-character secret; existing secrets can be kept or rotated). Skips with `-SkipSecrets`.
7. Builds the frontend (`npm run build`).
8. Runs `wrangler deploy --dry-run`, then `wrangler deploy`, and sets `ALLOWED_ORIGIN` to the deployed URL.

Useful flags:

| Flag | Effect |
| --- | --- |
| `-SkipSecrets` | Redeploy without re-entering/rotating secrets. |
| `-SkipTests` / `-SkipInstall` | Skip the test run / dependency install. |
| `-DryRun` | Validate and configure without provisioning, schema, or secret uploads. |
| `-ConfigOnly` | Write config and stop before deployment work. |
| `-NonInteractive` | Use defaults without prompting (for automation). |
| `-AllowDirty` | Allow deployment from a dirty working tree. |
| `-NoCustomDomain` | Skip custom-domain route configuration. |
| `-WorkerName`, `-DbName`, `-KvName`, `-ApexDomain`, `-OwnerDiscordId` | Override deployment names/domain/owner. |

Manual alternative:

```bash
npm run build
npx wrangler deploy --config worker/wrangler.toml
```

> Custom-domain deploys require the Cloudflare zone to be active. If the first deployment fails on a route/zone error, activate the zone and redeploy, or use `-NoCustomDomain`.

### Option B — Self-hosted Node server

1. Build the server bundle:

   ```bash
   npm run build:server
   ```

2. Provision the server directory (for example `/opt/luacentrix` with `release/`, `server/`, and a data directory).
3. Copy `server/.env.example` to `server/.env` and set real values (`SIGNING_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, `DATABASE_PATH`, `PORT`, origins, optional Discord OAuth and SlipOK settings).
4. Run with systemd using `server/luacentrix.service` (adjust paths/user), behind `server/Caddyfile` for TLS.
5. Health check: `curl -s http://127.0.0.1:3000/api/health`.

`server/build-release.ps1` builds a release folder, requires Node 22, and refuses a dirty git tree unless `-AllowDirty` is passed.

### Backups (self-hosted)

`server/backup.sh` performs a SQLite online backup and archives ticket attachments. `server/BACKUP.md` (written in Thai) documents:

- installing `server/luacentrix-backup.service` and `server/luacentrix-backup.timer` as a daily systemd timer (or the equivalent cron entry);
- environment variables `DATABASE_PATH`, `BACKUP_DIR`, `TICKET_UPLOAD_DIR`, and `RETENTION_DAYS` (default 14 days);
- restore steps (stop service, copy DB/tar files back, start service, verify `/api/health`);
- verifying timer status and testing restores at least monthly.

---

## End-user whitelist guide

Buyer-facing documentation lives in [`docs/whitelist/`](docs/whitelist/README.md) and is also rendered in the dashboard docs area. It explains that buyers only need a key (`lc_key_...`) and do not need a dashboard account.

| Guide | Contents |
| --- | --- |
| [`README.md`](docs/whitelist/README.md) | Quickstart snippet, four steps, key/device/obfuscation reminders. |
| [`getting-a-key.md`](docs/whitelist/getting-a-key.md) | How checkpoints and key delivery work. |
| [`using-your-key.md`](docs/whitelist/using-your-key.md) | Setting `getgenv().LuaCentrixKey` and running loaders. |
| [`hwid.md`](docs/whitelist/hwid.md) | Device binding and HWID resets explained. |
| [`errors.md`](docs/whitelist/errors.md) | Common loader and key error messages. |
| [`faq.md`](docs/whitelist/faq.md) | Frequently asked questions. |
| [`rules.md`](docs/whitelist/rules.md), [`privacy.md`](docs/whitelist/privacy.md), [`support.md`](docs/whitelist/support.md) | Rules, privacy notes, and where to get help. |
| [`glossary.md`](docs/whitelist/glossary.md) | Terms used across the platform. |

Quick reminder from the guide:

- Keep your key private.
- Your key binds to your device on first use.
- Join only allowed games when PlaceId lock is configured.
- Obfuscation protects scripts but does not make them secret.

For engineering documentation, see the other files in `docs/` (compiler rewrite notes, VM profile and dispatch design notes, scorecards, launch checklist, UI/UX audit report).

---

## Testing and benchmarks

- **Test runner:** Node's built-in `node:test` via `tsx` (`tsx --test ...`), with `luau-web` executing generated Luau for conformance and parity checks.
- **Frontend/engine tests** (`src/lib/*.test.ts`): engine behavior, determinism, evaluation order, numeric precision, language coverage, Roblox matrices, generated outputs, semantic diffs, differential matrices, fuzz smoke tests, size budgets, build integrity, anti-bypass, API core, availability, configuration manager, passkeys, PWA, owner queue, checkpoints, compatibility matrix, credentials, and more.
- **Engine package tests** (`Centrix-Obfuscator/tests/`): VM conformance/parity, nested VMs, VM2 conformance/shuffle, LUA51 mode, bytecode serializer round-trips, SemanticIR, instruction/operand contracts, register base/reference remapping, number encoder, dead code, constant/leak resistance, patch resistance, decoy router, native table integrity, lexer errors, string interpolation, renamer seed, source reader, and VM backend compilation.
- **Worker tests** (`worker/tests/`): rate limiter Durable Object behavior, weak-secret rejection, payload-token IP binding/replay, stateless tokens, proof-of-work challenge/submission, key HWID rules, get-key page serving, reward target validation, owner update posts, manual purchase request flow, and hardening checks.
- **Server tests** (`server/main.test.ts`): self-hosted adapter behavior.
- **CLI tests** (`src/cli/cli.test.ts`): argument parsing, config handling, API client flows.

Benchmarks and scorecards live in `bench/` with fixtures and baselines. Use `npm run baseline` and the scorecard scripts to compare protection strength, artifact size, literal leakage, and runtime overhead across engine changes.

---

## Security notes and secrets policy

- **Secrets stay out of git.** Only `.env.example` and `server/.env.example` templates are committed. Use `wrangler secret put` or your host's secret manager for `SIGNING_SECRET`, `INTEGRATION_ENCRYPTION_KEY`, `SLIPOK_API_KEY`, Discord OAuth secrets, and API tokens.
- **Rotating `SIGNING_SECRET` signs everyone out** and invalidates outstanding tokens/callbacks. **Replacing `INTEGRATION_ENCRYPTION_KEY` makes existing creator provider credentials undecryptable.**
- **Provider credentials are per creator.** Operator credentials for LootLabs/Linkvertise are not required or stored; creator tokens are AES-GCM encrypted at rest and never returned to the browser.
- **Payload tokens are short-lived and revocable.** They are signed, stored in KV, and expire after 10 minutes.
- **Do not expose development surfaces publicly.** The standalone obfuscator Express UI (`Centrix-Obfuscator/src/server.ts`) has no authentication and is intended for local development/testing.
- **Obfuscation is a deterrent, not encryption.** Never embed long-lived secrets or credentials in obfuscated Luau code.
- **Report security issues** privately to **`x.saliii`** on Discord rather than opening a public issue with exploit details.

---

## License and credits

LuaCentrix is released under the [MIT License](LICENSE) — free to use, modify, publish, and distribute under the MIT terms.

- **Author / maintainer:** `x.saliii` on Discord — *Whitelist by Discord: `x.saliii`*.
- **Service-use request:** before offering this project, or a substantial part of it (including the obfuscator or the whitelist/key system), as a hosted, managed, or paid service, please contact **`x.saliii`** on Discord and ask for permission first. See [`NOTICE.md`](NOTICE.md), which records this request separately from the MIT license.
- **Upstream notice:** `Centrix-Obfuscator/` retains its upstream MIT license and copyright notice: **Copyright (c) 2025 Clyde** (Clyde-Luau-Obfuscator). See [`Centrix-Obfuscator/LICENSE`](Centrix-Obfuscator/LICENSE) and [`Centrix-Obfuscator/README.md`](Centrix-Obfuscator/README.md).
- **Built with:** TypeScript, React, Vite, Zustand, React Router, Express (standalone obfuscator UI), Cloudflare Workers/D1/KV/Durable Objects, `luau-web`, `better-sqlite3`, and `esbuild`.

<div align="center">

**LuaCentrix — whitelist by Discord: `x.saliii`**

</div>
