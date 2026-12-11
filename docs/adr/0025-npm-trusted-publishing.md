# ADR 0025: npm Trusted Publishing for Launch's npm packages

## Status

Accepted, 2026-11-19. Supersedes [ADR 0004](0004-local-verification-and-workers-builds.md). Amended 2026-11-24 to publish every npm package through the workflow, not only the three `@patronage/launch-*` packages. Amended 2026-12-11: one run publishes every pending version after one approval.

## Context

Launch verifies changes locally and deploys through Cloudflare Workers Builds. npm Trusted Publishing lets a specific GitHub Actions workflow publish with short-lived OpenID Connect (OIDC) credentials. Launch can use it for its npm packages without provisioning a publish token.

The first version of this decision covered only `@patronage/launch-images`, `@patronage/launch-logging` and `@patronage/launch-wpgraphql`, and kept Access and the MCP packages on interactive publishing from a maintainer's machine. A release that touched both groups then needed two routes and a hand-ordered sequence, and interactive publishing depends on one person's npm session and machine. The maintainers agreed to move every package to the workflow.

## Decision

- Run `pnpm verify` locally before opening a pull request. Workers Builds handles deploys and branch Previews where enabled.
- Allow one GitHub Actions workflow, `.github/workflows/npm-publish.yml`, for every published `@patronage/*` package. A merge to `main` that changes a package's `package.json` starts it, and a maintainer can start it by hand. One run publishes every public package whose version on `main` is not on npm yet, in dependency order, and refuses a package whose `@patronage/*` dependencies are neither on npm nor in the same run.
- Use GitHub-hosted runners. Verification and packing run without access to an OIDC token. The publish job uses the `npm-release` environment, restricted to `main` with a required reviewer, and receives `id-token: write` to publish the verified tarballs with the npm CLI. One approval covers the whole run, and the summary lists what it publishes. A separate job with `contents: write` pushes the tags, so the job that can publish cannot write to the repository.
- Keep Changesets for versioning all npm packages. Keep the interactive publish path only for a package's first publish, since npm needs the package to exist before it can bind a Trusted Publisher. The workflow pushes each release’s annotated Git tag once npm serves the exact version.

## Consequences

- GitHub Actions does not run PR checks or deploy Workers. The npm workflow uses no npm token or Cloudflare credentials.
- Each package has its own npm Trusted Publisher binding. Set it up just before its first intended OIDC release. npm expires a new binding after two days unless it completes a successful OIDC publish. See the [release guide](https://launch.patronage.com/references/mcp#releasing-the-npm-packages).
