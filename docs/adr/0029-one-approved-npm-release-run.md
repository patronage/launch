# ADR 0029: One approved run publishes every pending npm version

## Status

Accepted, 2026-12-11. Supersedes [ADR 0025](0025-npm-trusted-publishing.md).

## Context

ADR 0025 moved every `@patronage/*` npm package to npm Trusted Publishing through one GitHub Actions workflow, dispatched by hand for one package and one exact version. A release that touched several packages then needed one dispatch, one environment approval and one hand-pushed tag per package, in dependency order. The tags had to come from a maintainer's machine, because the workflow could not push them. The maintainers found that too many manual steps for a routine release.

## Decision

- Run `pnpm verify` locally before opening a pull request. Workers Builds handles deploys and branch Previews where enabled.
- Allow one GitHub Actions workflow, `.github/workflows/npm-publish.yml`, for every published `@patronage/*` package. A merge to `main` that changes a package's `package.json` starts it, and a maintainer can start it by hand.
- One run verifies once and packs every public package whose version on `main` is not on npm yet, in dependency order. It refuses a package whose `@patronage/*` dependencies are neither on npm nor in the same run. It holds back a version that still has pending changesets, since `main`'s code no longer matches it, and leaves out a package npm has never seen.
- Use GitHub-hosted runners. Verification and packing run without access to an OIDC token. The publish job uses the `npm-release` environment, restricted to `main` with a required reviewer, and receives `id-token: write` to publish the verified tarballs with the npm CLI. One approval covers the whole run, and the run summary lists what it publishes.
- A separate job with `contents: write` pushes each release's annotated `<package>@<version>` tag once npm serves that version, so the job that can publish cannot write to the repository. It also runs after a failed publish, to tag what did reach npm.
- Keep Changesets for versioning. Keep the interactive publish path only for a package's first publish, since npm needs the package to exist before it can bind a Trusted Publisher.

## Consequences

- GitHub Actions does not run PR checks or deploy Workers. The npm workflow uses no npm token or Cloudflare credentials.
- A routine release is a version PR, its merge and one approval. Nothing is tagged by hand.
- Each package has its own npm Trusted Publisher binding. Set it up just before its first intended OIDC release. npm expires a new binding after two days unless it completes a successful OIDC publish. See the [release guide](https://launch.patronage.com/references/mcp#releasing-the-npm-packages).
- After a partial failure, use **Re-run failed jobs**, not **Re-run all jobs**: a fresh plan finds nothing left to publish and skips tagging.
