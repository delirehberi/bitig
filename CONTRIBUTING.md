# Contributing to Bitig

Thank you for your interest in contributing to Bitig! This document outlines the setup, architecture constraints, and verification workflow for contributors.

## Prerequisites

- **Node.js** `>= 26` (see `.nvmrc`)
- **pnpm** `>= 11` (`corepack enable` or `npm install -g pnpm`)

## Getting Started

1. Clone the repository and install dependencies:

   ```bash
   git clone https://github.com/delirehberi/bitig.git
   cd bitig
   make install
   ```

2. Run the full verification suite (lint, typecheck, tests, and build):

   ```bash
   make check
   ```

3. Start the local Cloudflare Worker + React web dashboard development stack:
   ```bash
   make dev
   ```

## Architecture & Coding Standards

Before opening a pull request, please review [`docs/architecture.md`](./docs/architecture.md):

- **Strict TypeScript:** Zero `any`, `exactOptionalPropertyTypes: true`, and `noUncheckedIndexedAccess: true` are enforced across the entire workspace.
- **Runtime Isolation:** `@bitig/core` must remain 100% environment-neutral (no Node `fs`/`path`, DOM, or Cloudflare Worker globals).
- **Storage Provider Contract:** Any change to `StorageProvider` or domain entities must update and pass the shared contract suite in `@bitig/core/testing` across all adapters (`InMemoryStorage`, `MarkdownStorage`, `D1Storage`, and `ApiStorage`).
- **Validation at Boundaries:** All inputs crossing storage, CLI, MCP, or HTTP boundaries must be validated with `@bitig/core` Zod schemas.

## Quality Gate

Every pull request must pass `make check` with zero warnings or errors:

- `make lint` — Runs ESLint across all packages and apps (`--max-warnings=0`).
- `make typecheck` — Runs `tsc -b` across the TypeScript project references.
- `make test` — Runs Vitest unit and contract test suites across all workspace packages.
- `make build` — Builds all packages and apps.

## Releasing

The version is the `version` field of the root `package.json`. The Worker, the web app and the CLI all read it, and the sidebar shows it. Versions follow [SemVer](https://semver.org): `MAJOR.MINOR.PATCH`.

Choose the bump from the changes being released:

- `major`: a breaking change to a public contract: REST routes, MCP tools, CLI commands, the storage format or configuration.
- `minor`: a backwards-compatible feature.
- `patch`: a backwards-compatible fix, performance work or internal change.

The changelog is generated from commit subjects. Use Conventional Commits so each change lands in the right section:

- Types `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci` and `chore` each have a section. Add an optional scope, for example `fix(worker): ...`.
- Mark a breaking change with `!` (`feat(api)!: ...`) or a `BREAKING CHANGE:` footer. These are listed first.
- For the public deploy changelog (`GET /changelog` / `CHANGELOG.public.md`), use `deprecate:` / `deprecated:` or a `DEPRECATED:` footer so the item lands under Deprecated; `feat` commits land under Features.
- Any other subject is listed under "Other changes". Release commits (`chore(release): vX.Y.Z`) are left out.

```sh
make version                   # print the current version
make release-patch DRY_RUN=1   # preview the version, tag and CHANGELOG section; writes nothing
make release-minor             # bump, write CHANGELOG.md, commit chore(release): vX.Y.Z, tag vX.Y.Z
git push origin master vX.Y.Z  # run by hand: releases are never pushed automatically
```

A release needs a clean tracked tree (commit or stash first) and a tag that does not exist yet. Each release covers the commits since the previous `vX.Y.Z` tag. Rerunning a version replaces its own `CHANGELOG.md` section, so edit commit messages rather than the generated text.

### Automatic Version Bumps on Deploy

`make deploy` automatically increases the version in the root `package.json` on every deployment by comparing `HEAD` against the commit hash stored in `.deploy` (falling back to the nearest `vX.Y.Z` tag before the first tracked deploy):

- Any breaking change (`!` after type/scope or a `BREAKING CHANGE:` / `BREAKING-CHANGE:` footer) bumps `major`.
- Any `feat` commit bumps `minor`.
- Fixes, internal changes, or redeploying with no new commits bump `patch`.

Before building and deploying, `make deploy` commits `package.json`, `.deploy` and `CHANGELOG.public.md` locally as `chore(deploy): vX.Y.Z` (nothing is pushed), so the deployed Worker and web bundle carry the new version and the public changelog (`GET /changelog`) with a clean Git tree. The public changelog lists Features and Deprecated items since the previous deploy. If any deploy step fails, the local deploy commit and file changes are rolled back automatically.

```sh
make deploy DRY_RUN=1      # preview the detected version bump and change summary without deploying
make deploy                # auto-bump version, update .deploy, build web, migrate D1 and deploy worker
make deploy LEVEL=major    # override automatic detection for this deployment
```

## Submitting Changes

1. Create a focused branch from `master`.
2. Add or update unit/contract tests covering your changes.
3. Run `make check` locally and verify everything passes.
4. Open a pull request with a clear description of the problem and solution.
