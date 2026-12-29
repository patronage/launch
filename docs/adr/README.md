# Architecture decision records

One file per decision that the rest of the repo must follow, numbered in order: `NNNN-short-title.md` with Status, Context, Decision and Consequences sections. Spike notes in [`../spikes/`](../spikes/) hold the evidence; a record here holds the rule.

To change a decision, add a new record that supersedes the old one and set the old one's status to `Superseded by ADR NNNN`. Don't edit an accepted decision in place beyond small corrections.

## Catalog

| Record | Decision an agent should follow |
| --- | --- |
| [0001](0001-public-reference-monorepo.md) | One public monorepo: no vendor code, no client references |
| [0002](0002-plain-pnpm-workspaces.md) | Plain pnpm workspaces, exact pins, `minimumReleaseAge` 3h now and 72h as the goal |
| [0003](0003-cloudflare-config-through-cf-cli.md) | No Wrangler files; `cloudflare.config.ts` plus cf CLI and API scripts |
| [0004](0004-local-verification-and-workers-builds.md) | Superseded by 0025 |
| [0005](0005-vinext-front-ends-on-workers.md) | vinext 1.4.x Front-ends on Workers; KV caching (Payload: see 0030); WPGraphQL, no REST Front-end |
| [0006](0006-separate-wordpress-installs.md) | Separate headless and Timber WordPress installs |
| [0007](0007-payload-single-app-on-d1.md) | Payload 4 as one app on the Local API, D1 by default, Postgres via Hyperdrive as an option |
| [0008](0008-cms-neutral-content-model.md) | CMS-neutral Content model, one Adapter per CMS, rich text stays CMS-specific |
| [0009](0009-shadcn-ui-package.md) | `packages/ui` on shadcn/ui and Tailwind 4 with Section, Container and Typography |
| [0010](0010-wordpress-fields-in-php.md) | WordPress fields with vinkla/extended-acf on Secure Custom Fields, post types with extended-cpts |
| [0011](0011-cms-behind-cloudflare-access.md) | Every CMS behind Cloudflare Access; read-only Service tokens |
| [0012](0012-one-mcp-worker.md) | Superseded by 0014 |
| [0013](0013-wordpress-deploy-kit.md) | The WordPress deploy kit lives in `wordpress-shared/wp-deploy` |
| [0014](0014-mcp-gateway-worker.md) | One MCP gateway Worker per site: Access sign-in, code mode, published to npm (Approval: see 0023) |
| [0015](0015-shared-wordpress-fields.md) | Field groups, post types and seed in `wordpress-shared/patronage-fields`, shared by both WordPress installs |
| [0016](0016-logs-to-r2-through-logpush.md) | Superseded by 0028 |
| [0017](0017-wordpress-plugins-through-composer.md) | Patronage mu-plugins ship as `patronage/launch-*` from Launch's Composer repository: `pnpm wp:release` in the PR, `--publish` after merge |
| [0018](0018-payload-connector-writes.md) | Payload connector writes through REST as the approver; staged uploads, row patches, globals, unpublish, version restore, trash, locales; no permanent delete |
| [0019](0019-local-pulls-copy-content-only.md) | `pnpm db:pull` copies a PlanetScale Postgres branch's content tables only, through a temporary read-only role, into a local Postgres; users never leave PlanetScale |
| [0020](0020-payload-production-on-planetscale.md) | Payload production on Postgres through Hyperdrive and PlanetScale, moved from D1 with `pnpm d1:copy`; replaces 0007's database choice |
| [0021](0021-payload-previews-on-one-preview-database.md) | Payload Previews share one PlanetScale `preview` branch: the shared copy in `public`, or the branch's own schema when it adds migrations; committed migrations name no schema |
| [0022](0022-emdash-renders-the-site-in-astro.md) | EmDash renders its own site in Astro with `@launch/ui`'s sections, on one Worker; seed as code, native previews, Access for the admin, a cron for scheduled publishing |
| [0023](0023-approval-is-opt-in.md) | The MCP gateway applies writes by default; `APPROVAL_REQUIRED=true` makes one deployment hold them for Approval |
| [0024](0024-emdash-seo-redirects-and-forms.md) | EmDash uses its built-in redirects and SEO (`<EmDashHead>`, sitemaps, robots.txt) and `@emdash-cms/plugin-forms` through a `form` section |
| [0025](0025-npm-trusted-publishing.md) | Superseded by 0029 |
| [0026](0026-emdash-news.md) | EmDash news: a `news` collection with `category` and `tag` taxonomies, one category per story, category images in `category_details`, and listing pages that load more through a public HTML fragment |
| [0027](0027-emdash-connector.md) | The EmDash connector reads EmDash's REST API from an allowlist, as the editor, through a gateway auth provider that trusts the forwarded Access JWT only with the gateway proof; writes save drafts, create drafts and publish, on the `_rev` read |
| [0028](0028-logs-as-tables-in-a-log-catalog.md) | Logs land as versioned Iceberg tables in one Log catalog per provision name, through Basin Pipelines; Workers keep no binding; Launch ships the tables and a read-only `logs` connector, not what they mean |
| [0029](0029-one-approved-npm-release-run.md) | Local verification and Workers Builds; one GitHub Actions workflow, started by a version PR's merge, publishes every pending npm version through Trusted Publishing after one approval and tags each release |
| [0030](0030-payload-caches-published-content.md) | The Payload site caches published content in KV by default, clears it from Payload hooks after commit, and guards scanner paths; editors skip the cache |
