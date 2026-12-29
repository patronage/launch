# Changesets

A pull request that changes a published package (`@patronage/access`, `@patronage/launch-images`, `@patronage/launch-logging`, `@patronage/launch-payload-cache`, `@patronage/launch-wpgraphql`, `@patronage/mcp-core`, `@patronage/mcp-emdash`, `@patronage/mcp-logs`, `@patronage/mcp-payload` or `@patronage/mcp-wordpress`) adds a changeset here: run `pnpm changeset`, pick the packages and the bump, and write one or two sentences for the changelog. `pnpm verify` runs `pnpm release:check`, which fails when a published package's `src/` or `package.json` changed since `origin/main` and the branch has no changeset. A release-prep branch, where `pnpm changeset version` has consumed the changesets, passes without one.

The release steps are in [Releasing the npm packages](../apps/docs-site/docs/references/mcp.mdx#releasing-the-npm-packages).
