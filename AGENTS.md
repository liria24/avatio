# AGENTS.md — Avatio

## Hard Rules

- Never edit `README.md` (user-maintained) or create `docs/` without explicit owner approval. Put reports in the PR description.
- Never merge `main`, enable delivery gates (`AVATIO_*_DELIVERY_ENABLED`), or change remote Cloudflare/GitHub settings without explicit owner approval.
- Never pass dotenv private keys or plaintext secrets to installation or builds. Run CI installs with `--ignore-scripts --no-env-file` (`node scripts/installDependencies.ts`) because Bun can load `.env.production` despite `bunfig.toml`.
- Keep the 3-package workspace boundary (`@avatio/core`, `@avatio/nuxt`, `@avatio/cloudflare`) and `layers/admin/`; do not add a fourth package or restore root `types.d.ts` or Nitro Storage mounts.
- Remove superseded implementations and unused callers when replacing features, but preserve intentional compatibility contracts (`/setup/<id>` 308 redirects, `useSetupPath`/`getSetupPath`, existing links/sessions).
- **Verified dependency hold:** `typescript@6.0.3` (`vue-tsc` cannot load TypeScript 7's compiler entry). Reproduce/resolve before lifting.

## Runtime, Tooling & Verification

- Node 26 + Vite+ (`vp`) run scripts, lint, format, tests, and Nuxt; Bun 1.4.5 installs dependencies only.
- `vp run dev` requires port `3000` (fails if occupied), applies local D1 migrations + local-only first-user admin trigger via Wrangler into `.wrangler/state` (shared with Nitro v3 dev Miniflare), and reuses `.data/local-auth-secret`.
- Before finishing changes, run `vp run typecheck`, `vp run lint`, and `vp run check:doctor`. For build/deployment changes, also run `vp run build` (treat exit code as truth despite non-fatal Rolldown warnings).
- UI primitives use `@ui-sdk/vue` (`Ui*` prefix) alongside `@nuxt/ui`; consult `node_modules/@ui-sdk/vue/docs/llms.txt` when adding or editing UI SDK components.
- `vite-doctor` enforces `nuxt/imports/no-explicit-auto-import`; do not explicitly import auto-imported Nuxt/Vue/VueUse symbols.
- Keep lazy client entries in `vite.optimizeDeps.include` so cold compose/overlay/navigation flows never trigger dev dependency reloads.

## Domain & Infrastructure Invariants

- **Database (D1 / Drizzle):** Never edit generated SQL in `drizzle/` by hand; regenerate via `vp run db:generate` (or `--custom --name=<name>` for custom/data/FTS5 migrations). Keep historical migrations unchanged and foreign keys enabled. Use `EmptyFilter` for absent relational conditions, `searchText` for short literal text filters (D1 LIKE 50-byte limit), and `catalog_items_fts` for `>= 3`-char catalog search.
- **Catalog & Queue v2:** CatalogItem IDs are Avatio-owned (`UNIQUE(provider_key, external_id)`). Source availability and sync state are independent; transient errors never mean withdrawal. Effective category order: `SetupEntry override > CatalogItem override > primary source mapping > other`. Queue v2 messages require `(sourceId, leaseToken)` and fence every write/release by token; local dev runs the same fenced sync inline.
- **Classification & AI:** URL resolution classifies synchronously with `typesafe/jev` (2s deadline; only `>= 0.85` replaces unset/AI-owned category). Concrete model IDs live only in typed stage composition.
- **Auth & Legal:** `server/auth.config.ts` is the runtime Better Auth config; root `auth.config.ts` is CLI schema generation only. Protect APIs explicitly with `requireUserSession()`/`requireAdminSession()`; keep banned-user policy independent from admin role. Deployed client IP trusts only `cf-connecting-ip`. `legal_acceptances` is append-only per user/document/version; never fabricate rows from `lastAgreedToTerms`.
- **Caching & Content:** Public responses use `applyPublicEdgeCache` with resource tags (`Cloudflare-CDN-Cache-Control`); viewer/private responses default to `private, no-store`. Deployed content reads commit-pinned GitHub raw URLs (commit via Git smart HTTP, tree via ungh) cached in `CONTENT_CACHE` KV.
- **Secrets:** `.env.<stage>` holds committed dotenvx ciphertext (never commit `.env.keys`). Verify with `vp run config:check:<stage>` (runs dotenvx `--strict`). Clear `runtimeConfig.betterAuthSecret` for deployed builds in `nitro:config`; `nuxt-og-image` resolves `NUXT_APP_SECRET` at runtime and never inlines secrets into builds.

## Release & Renovate Workflow

- Renovate targets `development` (keep identical `renovate.json` on both branches with `useBaseBranchConfig: merge`); regenerate `bun.lock` with pinned Bun 1.4.5 without deleting it.
- `.github/workflows/release-pr.yml` (`scripts/releasePr.ts`) automatically maintains a Draft `development -> main` release PR. Merge it with a **merge commit** (never squash/rebase) so histories stay aligned; `quality.yml` runs automatically once marked ready for review.
