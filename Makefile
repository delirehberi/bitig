# Bitig monorepo tasks.
# Every target loads the Node version from .nvmrc when nvm is available
# (local machines); in CI (CI is set), Node is provisioned by the workflow instead.
# nvm must be skipped there: runner images ship nvm without Node 26, so `nvm use` exits 3.

SHELL := /bin/bash
.SHELLFLAGS := -e -o pipefail -c
.DEFAULT_GOAL := help

NVM_SCRIPT := $(HOME)/.nvm/nvm.sh

# D1 database name from apps/worker/wrangler.jsonc (d1_databases[].database_name).
D1_DATABASE := bitig-db

NODE_ENV_SETUP := if [ -z "$$CI" ] && [ -s "$(NVM_SCRIPT)" ]; then source "$(NVM_SCRIPT)" && nvm use --silent; fi;

# Local Worker credentials; the browser tests sign in with them.
WORKER_DEV_VARS := apps/worker/.dev.vars

.PHONY: help install lockfile version bump-major bump-minor bump-patch release-major release-minor release-patch docs-snapshot dev migrate-local migrate-remote build test e2e format lint lint-prune knip typecheck check deploy clean

help: ## List available targets
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-18s %s\n", $$1, $$2}'

install: ## Install workspace dependencies from the lockfile
	@$(NODE_ENV_SETUP) pnpm install --frozen-lockfile

lockfile: ## Refresh pnpm-lock.yaml after package.json changes (no node_modules install)
	@$(NODE_ENV_SETUP) pnpm install --lockfile-only

version: ## Print the current semantic version from the root package.json
	@$(NODE_ENV_SETUP) node scripts/release/bump.mjs current

bump-major: ## Bump the major version (X+1.0.0); refuses uncommitted tracked changes
	@$(NODE_ENV_SETUP) node scripts/release/bump.mjs major

bump-minor: ## Bump the minor version (X.Y+1.0); refuses uncommitted tracked changes
	@$(NODE_ENV_SETUP) node scripts/release/bump.mjs minor

bump-patch: ## Bump the patch version (X.Y.Z+1); refuses uncommitted tracked changes
	@$(NODE_ENV_SETUP) node scripts/release/bump.mjs patch

# DRY_RUN=1 previews a release (version, tag and CHANGELOG section) without writing anything.
RELEASE_FLAGS = $(if $(filter 1,$(DRY_RUN)),--dry-run)

release-major: ## Cut a major release: bump, CHANGELOG section, release commit and vX.Y.Z tag (nothing pushed; DRY_RUN=1 previews)
	@$(NODE_ENV_SETUP) node scripts/release/release.mjs major $(RELEASE_FLAGS)

release-minor: ## Cut a minor release: bump, CHANGELOG section, release commit and vX.Y.Z tag (nothing pushed; DRY_RUN=1 previews)
	@$(NODE_ENV_SETUP) node scripts/release/release.mjs minor $(RELEASE_FLAGS)

release-patch: ## Cut a patch release: bump, CHANGELOG section, release commit and vX.Y.Z tag (nothing pushed; DRY_RUN=1 previews)
	@$(NODE_ENV_SETUP) node scripts/release/release.mjs patch $(RELEASE_FLAGS)

DOCS_SNAPSHOT_FLAGS = $(if $(NEXT),--next $(NEXT)) $(if $(filter 1,$(DRY_RUN)),--dry-run)

docs-snapshot: ## Freeze docs/site/current into docs/site/archive/<prev> and advance versions.json (NEXT=vN, DRY_RUN=1)
	@$(NODE_ENV_SETUP) node scripts/docs/snapshot.mjs $(DOCS_SNAPSHOT_FLAGS)

dev: migrate-local ## Run the worker (wrangler dev) and web app (vite) together
	@$(NODE_ENV_SETUP) pnpm run dev

migrate-local: ## Apply pending D1 migrations to the local (miniflare) database
	@$(NODE_ENV_SETUP) pnpm --filter @bitig/worker exec wrangler d1 migrations apply $(D1_DATABASE) --local

build: ## Build every package and app
	@$(NODE_ENV_SETUP) pnpm run build

test: ## Run all tests, or one package with TEST_FILTER=@bitig/package
	@$(NODE_ENV_SETUP) $(if $(TEST_FILTER),pnpm --filter '$(TEST_FILTER)' run test $(TEST_ARGS),pnpm run test)

# Not part of `check`/CI: drives Chromium against `make dev` (Playwright starts it,
# or reuses one already running) and writes to the local D1 database.
e2e: ## Run browser lifecycle tests against the local dev stack
	@if [ ! -f "$(WORKER_DEV_VARS)" ]; then echo "$(WORKER_DEV_VARS) is missing; it provides BASIC_AUTH_USER/BASIC_AUTH_PASS and SESSION_SECRET." >&2; exit 1; fi
	@$(NODE_ENV_SETUP) set -a && source "$(WORKER_DEV_VARS)" && set +a && \
	pnpm --filter @bitig/web exec playwright install chromium && \
	pnpm --filter @bitig/web exec playwright test

format: ## Format the whole workspace with Prettier
	@$(NODE_ENV_SETUP) pnpm run format

lint: ## Lint the whole workspace
	@$(NODE_ENV_SETUP) pnpm run lint

lint-prune: ## Remove eslint-suppressions.json entries for violations that were fixed
	@$(NODE_ENV_SETUP) pnpm exec eslint . --prune-suppressions

knip: ## Find dead code, unused exports and unused dependencies
	@$(NODE_ENV_SETUP) pnpm run knip

typecheck: ## Typecheck the whole workspace (tsc -b)
	@$(NODE_ENV_SETUP) pnpm run typecheck

check: lint knip typecheck build test ## Run everything CI runs, building before tests like CI (the CLI and worker tests need the bundles)

cli: ## Run local CLI (e.g. make cli ARGS="tasks list")
	@$(NODE_ENV_SETUP) node apps/cli/dist/bitig.js $(ARGS)

mcp: ## Run STDIO MCP server
	@$(NODE_ENV_SETUP) node apps/cli/dist/bitig.js mcp

migrate-remote: ## Apply pending D1 migrations to the production database
	@$(NODE_ENV_SETUP) pnpm --filter @bitig/worker exec wrangler d1 migrations apply $(D1_DATABASE) --remote

# DRY_RUN=1 previews the automatic version bump without deploying; LEVEL=major|minor|patch overrides detection.
DEPLOY_FLAGS = $(if $(filter 1,$(DRY_RUN)),--dry-run) $(if $(LEVEL),--level $(LEVEL))

# Auto-bumps root version from commits since .deploy, builds web, runs remote D1 migrations, and deploys the worker.
deploy: ## Auto-bump version from .deploy, build web, migrate remote D1 and deploy worker (DRY_RUN=1 previews)
	@$(NODE_ENV_SETUP) node scripts/release/deploy.mjs --d1-database $(D1_DATABASE) $(DEPLOY_FLAGS)

clean: ## Remove build output and caches
	@rm -rf apps/*/dist packages/*/dist apps/*/.tsbuild packages/*/.tsbuild apps/*/.wrangler

