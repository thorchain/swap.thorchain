# AGENTS.md — working on this codebase

Instructions for AI coding agents contributing to swap.thorchain.org. (The runtime guidance served to browsing agents lives at `/AGENTS.md` on the
site, generated from `src/lib/agent/discovery.ts` — this file is about the code.)

## What this is

Next.js (App Router, TypeScript, Tailwind) web UI for native cross-chain swaps, powered by THORChain and Maya Protocol, with the swap aggregator's
other providers behind them. Users sign in their own wallets, or pay a deposit address with no wallet connection (THORChain's memoless rail, NEAR,
Houdini).

- **UI** — this repo.
- **Swap backend** — the aggregator's `/v3` API (`NEXT_PUBLIC_USWAP_API_URL`, `x-api-key` gated; source in
  [thorchain/client/aggregator](https://gitlab.com/thorchain/client/aggregator/-/tree/master)). It is the only swap backend. Protocol metadata (pools,
  mimir, THORNames, balances) comes from THORNode/Midgard gateways — `src/lib/api.ts`, `src/lib/thorchain-api.ts`.
- **SDK** — `@tcswap/*` (source in [TCSwap](https://github.com/thorchain/TCSwap)). Do not bump these to the latest published major (v3): production
  stays on 4.x, so fix SDK bugs on the 4.x line or app-side.

## Commands

- `npm run dev` — dev server (Turbopack). Check whether one is already running before starting another.
- `npx tsc --noEmit -p tsconfig.json` — typecheck, the main check. Errors from `.next/types/validator.ts` are stale generated types, not your change;
  ignore them.
- `npm run test:agent-contracts` — discovery/MCP/OpenAPI contract tests. Run after touching anything in `src/lib/agent/`, `src/proxy.ts` or
  `public/robots.txt`.
- `npm run test:colors` — fails if a retired green (`#31FD9D`, `#00FFA3`, `#00A76B`, `#009C52`) reappears; the brand green is `#33FF99`
  (`--green-100`). Run it manually after touching colors.
- `npm run test:i18n` — localization protocol tests; `npm run i18n:check` — report translation drift without calling a translation API.
- `npm run build` — production build (standalone output, single instance — in-memory rate limiting and idempotency stores rely on this).
- There is no working lint: Next 16 removed `next lint` (the `lint` script), and `eslint.config.mjs` does not load with the current
  `eslint-config-next`.
- Never run `scripts/deploy*.sh` — they are the production server's release scripts (pm2 `swap.thorchain.org`).
- `deploy/deploy.sh <dev|prod> [ref]` — builds a commit in Docker on a laptop, uploads it and releases it on the server (pm2 `swap-web`); its
  header explains the steps. It changes a live server: run it only when asked to deploy.

## Key areas

- `src/lib/aggregator.ts` + `src/lib/execute-route.ts` — the `/v3` client (rate → preview → commit) and paying a committed route. **Read
  `docs/aggregator.md` before changing either**: no `providers` list is ever sent, slippage, memoless, pricing and tracking rules live there.
- `src/components/swap/` — swap flow UI; `src/hooks/use-quote.ts` (`pickRoute`), `src/hooks/use-assets.ts`.
- `src/lib/wallets.ts` — wallet registry and TCSwap SDK config; `src/lib/tronlink.ts` is the one connector the SDK does not ship. **Read
  `docs/wallets.md` before touching a connector.** Disconnect with core's `disconnectWallet`, never `disconnectChain` per chain.
- `isPrivateSwap` in `src/store/limit-swap-store.ts` — the PRIVATE tab, routed through Houdini's private rail (`PRIVATE_PROVIDER` in
  `src/lib/aggregator.ts`, i.e. `HOUDINI_PRIVATE`, asked for as `privacy: ["basic"]`). Each tab has its own asset list (`useModeAssets`). See
  `docs/private-swaps.md` before touching any Houdini branch (`isHoudiniProvider`).
- `public/widget.js` + `src/app/widget/` — the embeddable swap iframe; it mirrors the host page's dark/light mode (contract and pre-paint script in
  `src/app/widget/theme.ts`). Keep `widget.js` plain unbundled ES5-style script — it runs as-is on third-party sites.
- `src/lib/banner.ts`, `src/app/api/banner/`, `src/hooks/use-banner.ts` — the announcement banner. Its content is owned by the affiliate admin
  ([swap.thorchain-affiliate](https://github.com/horizontalsystems/swap.thorchain-affiliate)), proxied through this origin and polled; nothing is
  bundled and its copy is not in `src/i18n/messages`. See `docs/banner.md`.
- `src/components/chatwoot-widget.tsx` — live chat, rendered only when `NEXT_PUBLIC_CHATWOOT_WEBSITE_TOKEN` is set. There is no bug-report form or
  `/api/report-bug` endpoint — support is live chat and email.
- `src/app/api/` — support endpoints (`/api/v1/*` canonical, unversioned aliases kept); JSON errors via `src/lib/api-error.ts`, idempotency via
  `src/lib/agent/idempotency.ts`.
- `src/lib/rate-limit.ts` — per-client limiter for the support endpoints. Key on `cf-connecting-ip` (or the _last_ forwarded hop), never the first
  `x-forwarded-for` entry: the edge appends to whatever the caller sent, so the leftmost value is forgeable.

### Agent and developer surfaces (`src/lib/agent/`)

Read `docs/agent-readiness/` before changing any of these.

- `discovery-files.ts` — single registry of every static discovery file (`/llms.txt`, `/AGENTS.md`, `/openapi.json`, `/.well-known/*`, …), served by
  `src/proxy.ts` before filesystem routes. Add new agent/developer surfaces here, not as route folders.
- `discovery.ts` — markdown for `/AGENTS.md`, `/llms.txt`, `/llms-full.md`, `/auth.md` and the agent skill; `openapi.ts` — the OpenAPI document;
  `pricing.ts` — `/pricing.md`; `skills.ts` — published agent skills (`AGENT_SKILLS` generates routes and index); `markdown-pages.ts` — `.md` twins
  and `Accept: text/markdown` negotiation; `agent-mode.ts` — the `/?mode=agent` view.
- `developer-portal.ts` — `/developers.md`; `src/app/developers/page.tsx` is a hand-built HTML mirror — keep the two in sync. `developer-docs.ts` —
  `/developers/<topic>`: one markdown source feeds both the HTML page and the `.md` twin. Topic metadata lives in `developer-topics.ts` to avoid an
  import cycle.
- `core-mcp.ts`, `mcp-tools.ts`, `mcp-server.ts` — the MCP server is the canonical core one (`org.thorchain/thorchain-mcp`,
  `https://mcp.thorchain.org/mcp`, source `gitlab.com/thorchain/thorchain-mcp`). This site only mirrors its live server card and 308-redirects `/mcp`
  and `/.well-known/mcp` to it. Do not restore local quote tools, local MCP quotas, or the retired quote UI resource. The tool descriptors here are
  documentation examples; the live card and `tools/list` own schemas. `server.json` is a reference copy of the core registry record, not a second
  publication.
- The MCP server is anonymous and must stay that way: publish no `/.well-known/oauth-*` metadata and no registration endpoint, and never _link_ one
  from a discovery document. MCP connectors read protected-resource metadata as "OAuth required" and then fail a sign-in flow against a site with no
  accounts. Enforced by `testNoAuthorizationSurfaceBlocksConnectors` and `testDiscoveryDocsAreTruthful` in `test/agent-contracts.test.mjs`.
- `sdks.ts` — the single SDK list the docs render from. `sdk/python` and `sdk/go` are dependency-free clients; the TypeScript SDK is the published
  `@tcswap/sdk` — do not add a second npm client.
- `public/robots.txt` carries AI Content-Signal lines whose ordering matters.

## Conventions

- Match the surrounding code's idiom; prefer `String` methods (`includes`, `startsWith`) over regex for simple literal checks.
- i18n is cookie-based (next-intl, `NEXT_LOCALE`); do not introduce a `[lang]` URL segment — the root `[pair]` route forbids it.
- Only edit `src/i18n/messages/en.json` by hand; every other locale is generated by `tools/i18n-translate.mjs`. Translations edited by native speakers
  are detected automatically and never overwritten — see `docs/localization.md` before touching the translator, the state files, or the workflow.
- `libsodium-wrappers-sumo` is pinned via `overrides` in package.json; do not bump it without checking Turbopack compatibility.
- Amounts use 1e8 base units. THORChain response amounts are generally strings; canonical core MCP quote inputs are integers.
- The `nextjs-agent-rules` block below is managed by `next dev`; leave it as is and commit it when it changes.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
