# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Bitig is a task/project manager for humans and AI agents. A pnpm monorepo (`packages/*`, `apps/*`) where all business logic and UI talk to storage only through the `StorageProvider` interface (`packages/core/src/storage/provider.ts`). Two backends: local Markdown files and Cloudflare D1. (Nostr is used only for NIP-07 sign-in, not storage.)

## Commands

Always go through the Makefile (it loads Node from `.nvmrc` — Node 26, pnpm 11). Do not prepend `nvm use` to `make`.

- `make install` — `pnpm install --frozen-lockfile`
- `make check` — lint + typecheck + build + test (same order as CI; tests need the built bundles)
- `make lint` — `eslint . --max-warnings=0` (strictTypeChecked; warnings fail)
- `make lint-prune` — `eslint . --prune-suppressions` (drop resolved entries from `eslint-suppressions.json`)
- `make typecheck` — `tsc -b` over the root project references
- `make build` — builds all packages, then the worker last
- `make test` — `pnpm -r run test` (Vitest in every package)
- `make dev` — `wrangler dev` (worker) + `vite` (web) in parallel
- `make cli ARGS="tasks list"` / `make mcp` — run the built CLI / STDIO MCP server from `apps/cli/dist/bitig.js`
- `make deploy` — auto-bumps root version from `.deploy`, builds web, applies remote D1 migrations, and deploys the worker (`DRY_RUN=1` previews)

Single package / single test (run outside make, so load nvm in the same command):

    source ~/.nvm/nvm.sh && nvm use && pnpm --filter @bitig/storage-markdown exec vitest run src/layout.test.ts
    source ~/.nvm/nvm.sh && nvm use && pnpm --filter @bitig/core exec vitest run -t "test name"

Build before testing the worker: its Vitest runtime (`@cloudflare/vitest-plugin`) loads `apps/web/dist` as static assets via `apps/worker/wrangler.jsonc`. CI runs build before test for this reason.

D1 schema changes: edit the table's file in `packages/storage-d1/src/schema/` (one per table, re-exported from `schema/index.ts`), then `pnpm --filter @bitig/storage-d1 run generate` (drizzle-kit) to add a migration in `packages/storage-d1/migrations/` (the worker's `migrations_dir` points there). After changing worker bindings, regenerate types with `pnpm --filter @bitig/worker run types`.

## Architecture

Dependency direction: `core` ← storage adapters / `api-client` / `mcp-tools` / `cli` ← apps.

- `packages/core` — domain types, Zod schemas (`src/domain/`, including `domain/t3/*` and `domain/feedback/*`), errors (`NotFoundError`, `ValidationError`), canonical sorting (`compareProjects`, `compareTasks`), an in-memory provider, and `@bitig/core/testing` (`src/testing/contract/*`). Must stay environment-neutral: no Node APIs, DOM, or Workers globals, because it is bundled into browser, Worker, and CLI.
- Storage adapters each implement `StorageProvider`:
  - `storage-markdown` — filesystem behind `FileSystemPort`; Node implementation lives only under `src/node` (exported as `@bitig/storage-markdown/node`, typechecked by the separate `tsconfig.node.json`). Paths are identity: `<dataDir>/<projectId>/_project.yaml`, `_webhooks/<webhookId>.yaml`, `<projectId>/<taskId>.md`, `<taskId>.comments/`, `<taskId>.checkpoints/`, and `<taskId>.files/`; IDs are never written inside files. Uses file locking.
  - `storage-d1` — Drizzle ORM over D1 (plus optional R2 `ATTACHMENTS`), with modular Cloudflare-only stores under `src/t3/*`, `src/feedback/*`, auth/tenancy, MCP tokens, failover, and work queues; timestamps stored as integers, ISO strings in the domain.
  - `api-client` — `ApiStorage`, a `StorageProvider` over the worker's REST API.
- `packages/mcp-tools` — single MCP tool registration (`src/register.ts` delegating to `src/tools/*`, `src/plan-tools.ts`, and `src/run-tools.ts`) shared by both MCP transports, plus `.bitig` workspace-link discovery. When adding or changing MCP tools, update the snapshot and regenerate docs via `pnpm --filter @bitig/mcp-tools run generate-docs` (`scripts/generate-mcp-docs.mjs`; verified by `src/tools/tool-list.test.ts`).
- `packages/cli` — `@bitig/cli` remote MCP & agent skill provisioner (`connect`, `status`, `disconnect`), bundled into `packages/cli/dist/index.js`.
- `apps/cli` — `@bitig/cli-local` commander CLI + STDIO MCP server on `MarkdownStorage`; bundled by esbuild (`build.mjs`) into `dist/bitig.js`. Follows XDG dirs (data/config/runtime lock); see `docs/site/current/reference/cli.md` for override precedence.
- `apps/worker` — Hono app built by `createApp()` in `src/index.ts`; injects `config` and `storage` per request (tests pass a `storageFactory`). Routes in `src/routes/` (including `routes/t3/*` and `routes/feedback/*`), backed by `src/t3/{service,client,router}/*`, `src/failover/*`, and `src/work-queue/*`: REST under `/api/*` (`__Host-bitig_session` cookie from email verification codes or NIP-07 `LoginChallenge` DO, or `btg_...` personal access tokens with `X-Bitig-Org`; CORS allowlist, CSRF, rate limiting), Streamable HTTP MCP at `/mcp` (`btg_...` tokens, managed MCP tokens, or legacy `MCP_AUTH_TOKEN` / `MCP_URL_TOKEN`), and public feedback forms under `/f/*` and `/embed.js`. Bindings validated by Zod in `src/config.ts` (`SESSION_SECRET`, `ALLOWED_ORIGINS`, `MCP_AUTH_TOKEN`, `MAIL_FROM`, `T3_TOKEN_ENCRYPTION_KEY`, etc.; local values in `.dev.vars`). Also serves the web SPA from `../web/dist`.
- `apps/web` — React 19 + Vite + Tailwind 4 dashboard using Hallmark design tokens; URL routing via a small History API router in `src/routing/` (`/`, `/app`, `/projects`, `/tasks?project=`, `/queue`, `/conversations`, `/login`, `/register`, `/f/:slug`); uses `ApiStorage` (Cloudflare mode) or `InMemoryStorage`.

### Contract tests

Every adapter must pass `runStorageContractSuite(name, factory)` from `@bitig/core/testing` (see `*.contract.test.ts` / `*.contract.spec.ts`). The factory receives a `TestRuntime` (deterministic clock + ID generator) that the adapter must use. Adapter-specific behavior goes in `*.extra.test.ts`. A change to `StorageProvider` semantics means updating the contract suite and all adapters (memory, markdown, d1, api-client).

## TypeScript conventions

`tsconfig.base.json` enables `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, and `allowImportingTsExtensions`. Use `import type` for types (lint-enforced). Library packages export `src/*.ts` directly (no build step); only `apps/cli`, `packages/cli`, `apps/web`, and `apps/worker` produce bundles.

## Code size and structure

`make lint` enforces hard size and complexity limits on TypeScript sources (`**/*.{ts,tsx}`):

- **300 lines per file** (`max-lines`, blank lines and comments excluded; applies to test files too)
- **50 lines per function** (`max-lines-per-function`, blank lines and comments excluded; `describe()` blocks in test files are exempt)
- **Nesting depth 3** (`max-depth`)
- **Cyclomatic complexity 10** (`complexity`)
- **4 parameters per function** (`max-params`)

Follow these rules whenever adding or editing code:

- When a file nears 300 lines, split it into a folder module (`feature/index.ts` re-exporting `feature/*.ts`) instead of appending. Split large test files by concern (`feature.foo.test.ts`, `feature.bar.test.ts`) rather than growing a single spec file.
- Use an options object instead of a 5th parameter; use early returns and helpers instead of deep nesting.
- Never add `eslint-disable` for these rules and never re-run `--suppress-rule` or `--suppress-all`. After fixing a suppressed file, run `make lint-prune` to drop resolved entries from `eslint-suppressions.json`.
- A task is not done until `make check` passes.

## Documentation

Further docs: `docs/architecture.md`, `docs/security.md`, `docs/interop-and-backup.md`, `docs/run-orchestration.md`, `docs/t3-hosts.md`, `docs/feedback-forms.md`, `docs/stuck-runs.md`. MCP tool lists in `docs/architecture.md` and `docs/site/current/reference/mcp-tools.md` are generated from `packages/mcp-tools` (`node scripts/generate-mcp-docs.mjs`) and enforced in tests. The roadmap and open work live in Bitig itself (project linked via `.bitig`), not in Markdown files.
