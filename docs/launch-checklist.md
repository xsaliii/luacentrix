# Launch Checklist — live deploy and reference benchmark

Items marked **you** require your Cloudflare account or target machine. Everything else is already automated or verified locally (see git history).

## Live deploy (you)

1. Authenticate: `npx wrangler login` or set `CLOUDFLARE_API_TOKEN` in the environment.
2. Run `.\Deploy.ps1 -NonInteractive` from the repo root.
   - It reuses real D1/KV ids if already present in `worker/wrangler.toml`, otherwise provisions them (D1 database `luacentrix`, KV namespace `LUCENTRIX_KV`).
   - It applies `worker/schema.sql` plus legacy column migrations to remote D1.
   - Secrets: values from `SIGNING_SECRET` / `INTEGRATION_ENCRYPTION_KEY` environment variables win; existing Cloudflare secrets are kept; missing secrets are generated (64 hex chars) and printed once with a save-it-now warning — store them outside the repo immediately.
   - It runs lint, Worker typecheck, and the full test suite before building and deploying, unless `-SkipTests` is passed.
   - Add the apex domain to Cloudflare first (zone active) or pass `-NoCustomDomain` for a `workers.dev`-only deploy.
3. Post-deploy smoke (script does `/api/health` automatically; verify manually too):
   - `GET https://<apex>/api/health` returns `{"ok":true,...}`.
   - Burst test: 12 login attempts return 401 ten times, then 429 (Durable Object limiter).
   - Key flow on a real script: key check returns `ACTIVE` with a token; payload at `/p/<scriptId>` contains the `_lcwm` watermark line and `Cache-Control: no-store`.
   - Tamper check: change the stored script source in D1, then request the payload again — it must be denied (hash pin). Restore the source afterwards.
4. Point nameservers at Cloudflare in the registrar if the zone is not active yet, then re-run without `-NoCustomDomain`.

## Reference-machine benchmark (you)

1. On the target machine, in the repo root: `npm ci` then `npx tsx bench/sample-benchmark.ts` (protocol: 5 warmup + 30 runs × 3 reps, median/p95, digest check, leak scan).
2. Record: unobfuscated fixture time, obfuscated medium/max times, ratio, artifact bytes.
3. Targets: p95 ≤ 700ms on the 72×32 fixture and ratio ≤ 2.5× vs unobfuscated in the same environment. If the ratio target misses, attach the output and the structured-emission/break-translation work item becomes the next optimization phase.
4. Also re-run your executor harness (Luable.llc style `Finished in … ms` line) on the same script before/after to compare against the 3,041ms baseline.

## Already verified locally (no action needed)

- Full test suite, lint, Worker typecheck, production build.
- Wrangler dry-run bundle with Durable Object binding and migration.
- Local `wrangler dev` end-to-end: health, limiter 10×401→429, token v2 issue/heartbeat rotation, watermarked payload with `no-store`, wrong-HWID/token denial, hash-pin tamper denial.
- Large-file ladder: 100/150-function scripts compile and match at medium/max.
