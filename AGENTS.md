# Project agent memory

Launch is Patronage's public, open-source monorepo of reference sites on Cloudflare Workers, powered by WordPress (headless over WPGraphQL behind a vinext front-end, and a separate Timber install), Payload (on vinext) and EmDash (on Astro), each with the CMS locked behind Cloudflare Access. Everything committed, and every issue, PR and commit message, must be fit to publish.

## Rules

- **No third-party plugin or vendor code.** WordPress plugins and themes come in through Composer, and `composer-libs/`, `vendor/` and third-party `wp-content` folders are gitignored. Only Patronage's own `patronage-*` plugins, mu-plugins and themes are committed. The same applies to npm packages: depend on them, never copy them in.
- **No client references.** No client names, hostnames, ids, content, screenshots or credentials in code, fixtures, docs, commit messages, issues or PRs. Demo content is invented.
- **Security findings stay private until approved.** Report suspected or confirmed vulnerabilities to Cameron in this chat and keep evidence in ignored local storage. Read [Handling security findings](docs/agents/security-findings.md) before publishing a finding or remediation.
- **No Wrangler config files.** Do not add `wrangler.json`, `wrangler.jsonc` or `wrangler.toml` (they are gitignored). Workers, bindings, secrets, Access applications and service tokens are created through the Cloudflare CLI and API by scripts in the repo.
- **GitHub Actions only for npm publishing.** `.github/workflows/npm-publish.yml` is the sole workflow. It publishes every `@patronage/*` npm package (access, launch-_, mcp-_) through npm Trusted Publishing. Deploys and Previews use Workers Builds.
- **Shared UI takes plain props.** `packages/ui` knows nothing about WordPress, Payload or EmDash. Each CMS has an adapter that maps its data to `packages/content-model`. Rich text and editor field definitions stay CMS-specific: adapters render rich text and pass it in as children. The Timber install shares design tokens only, not components.
- **Front-end UI is shadcn/ui on Tailwind 4, in `packages/ui`.** Build pages from its `Section`, `Container` and `Typography` primitives and shadcn components rather than app-local CSS; add new shadcn components to the package (see `packages/ui/README.md`).
- **Published packages need a changeset.** A PR that changes `src/` or `package.json` in `@patronage/access`, an `@patronage/mcp-*` package or an `@patronage/launch-*` package adds one with `pnpm changeset`; `pnpm verify` fails without it. See [.changeset/README.md](.changeset/README.md).
- **Update the public docs in the same PR.** If a PR changes what a reader of the docs site (`apps/docs-site`, live at launch.patronage.com) would run, deploy, configure or decide, such as a new app, package, command, deploy step or decision, update the affected pages under `apps/docs-site/docs` in that PR. Spike notes publish themselves; ADRs and READMEs don't, so summarize a new decision on the site's Decisions page. Run `pnpm --filter docs-site test` to check links.

## Layout

- `apps/*`: deployable apps (CMS installs, vinext front-ends, the MCP Worker, the docs-site).
- `packages/*`: shared libraries (content model, UI, Access helpers, MCP core and backends).
- `wordpress-shared/*`: Patronage WordPress code both installs load, and the `wp-deploy` kit.
- `docs/`: engineering docs for contributors and agents. Decisions go in `docs/adr/`, spike findings in `docs/spikes/` (which the public docs site, `apps/docs-site`, publishes as written; ADRs stay in the repo), and agent skill config in `docs/agents/`.
- `GLOSSARY.md`: the domain vocabulary. Use its terms in code, issues and PRs.

## Agent skills

### Issue tracker

GitHub issues in `patronage/launch`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Local verification

Use [launch-verify](.agents/skills/launch-verify/SKILL.md) for UI or MCP changes. Prove the changed visitor, editor or approval flow locally and inspect the evidence before opening a PR. Report any uncovered path. Timber needs separate verification.

### Domain docs

Single-context: root `GLOSSARY.md` plus `docs/adr/`. Read both before domain work, and flag any conflict with an ADR. See `docs/agents/domain.md`.

### Security review

DeepSec setup, containment and review limits are in [.deepsec/README.md](.deepsec/README.md). `pnpm security:scan` scans a committed snapshot without model access.

## Commands

Run `pnpm verify` locally from the repo root before opening a PR. This covers frozen install, lint, release checks, typechecking and tests. UI and MCP changes also need the local evidence above.

Use the `deps:*` scripts for dependency updates. [pnpm-workspace.yaml](pnpm-workspace.yaml) owns the release-age window shared with taze, exact pins and the catalog. Use `"catalog:"` for shared versions.

The weekly minor/patch update of npm and Composer dependencies, with its holds and checks, is in [Dependency updates](docs/agents/dependency-updates.md).

## Maintaining this file

Keep this file for knowledge useful to almost every future agent session in this project. Do not repeat what the codebase already shows; point to the authoritative file or command instead. Prefer rewriting or pruning existing entries over appending new ones.
