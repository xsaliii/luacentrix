# LuaCentrix

LuaCentrix is an open-source Luau obfuscator and script whitelist / key-management platform. It combines a TypeScript Luau obfuscation engine with a web dashboard, a Cloudflare Worker backend (D1 + KV), and a self-hosted Node server.

## What is included

| Path | Description |
| --- | --- |
| `src/` | React + Vite dashboard (obfuscator, scripts, key management, store, owner tools) |
| `Centrix-Obfuscator/` | Luau lexer, parser, AST obfuscator, bytecode compilers, and VM generators |
| `worker/` | Cloudflare Worker API, key/whitelist verification, reward checkpoints, D1 schema |
| `server/` | Self-hosted Node backend and deployment helpers |
| `docs/whitelist/` | End-user guide for keys, HWID, checkpoints, errors, and support |
| `bench/` | Benchmark fixtures and harnesses |
| `scripts/` | Build and bundle helper scripts |
| `public/` | Static assets served by the frontend |

## Quick start

Requires Node.js 22 or newer.

```bash
npm ci
cp .env.example .env    # Windows: copy .env.example .env
npm run dev
```

Useful commands:

```bash
npm test              # Full test suite
npm run lint          # TypeScript check
npm run build         # Type-check and build the frontend
npm run typecheck:worker
npm run test:server
```

The obfuscator package can also be built on its own:

```bash
cd Centrix-Obfuscator
npm ci
npm run build
```

## Configuration

- **Frontend:** copy `.env.example` to `.env` and fill in `VITE_API_BASE` and `VITE_WORKSPACE_MODE` as needed.
- **Cloudflare Worker:** edit `worker/wrangler.toml` (replace the D1/KV placeholders, owner Discord ID, and routes for your deployment), then set the operator secrets with Wrangler:

  ```bash
  npx wrangler secret put SIGNING_SECRET
  npx wrangler secret put INTEGRATION_ENCRYPTION_KEY
  ```

- **Self-hosted server:** copy `server/.env.example` to `server/.env` and fill in the values. See `server/BACKUP.md` for the VPS backup runbook.

Never commit real `.env` files, `.dev.vars`, API keys, tokens, signing secrets, or local D1/KV state. Only the empty `.env.example` templates belong in the repository.

## License

LuaCentrix is released under the [MIT License](LICENSE).

- Free to use, modify, publish, and distribute under the MIT terms.
- **Service use:** before offering this project (including the obfuscator or whitelist/key system) as a hosted, managed, or paid service, please contact **`x.saliii`** on Discord and ask for permission first. See [NOTICE.md](NOTICE.md).

## Third-party notice

`Centrix-Obfuscator/` retains its upstream MIT license and copyright notice: Copyright (c) 2025 Clyde. See [`Centrix-Obfuscator/LICENSE`](Centrix-Obfuscator/LICENSE) and [`Centrix-Obfuscator/README.md`](Centrix-Obfuscator/README.md).
