# MCP gateway

The Worker a site's team installs as its one MCP server ([ADR 0014](../../docs/adr/0014-mcp-gateway-worker.md)). People sign in through Cloudflare Access, and read and change the CMS as themselves. A site that needs it holds every change for a person to approve ([ADR 0023](../../docs/adr/0023-approval-is-opt-in.md)).

It serves `/mcp` on its custom domain only, with no `workers.dev` or preview URLs.

This app is only the deployment. The gateway lives in packages, so another site can install the same server from npm and list its own connectors:

| Package | What it holds |
| --- | --- |
| [`@patronage/mcp-core`](../../packages/mcp-core) | The Worker, Access sign-in, the code-mode runtime, the approval card and page, and logging. It names no CMS. |
| [`@patronage/mcp-wordpress`](../../packages/mcp-wordpress) | The `wp` connector. |
| [`@patronage/mcp-payload`](../../packages/mcp-payload) | The `payload` connector. |
| [`@patronage/mcp-emdash`](../../packages/mcp-emdash) | The `emdash` connector: reads, draft saves, new drafts and publishes. |
| [`@patronage/mcp-logs`](../../packages/mcp-logs) | The read-only `logs` connector: one SQL query against the site's Log catalog through Basin SQL. |

`src/worker.ts` is the whole app: it passes `[wordpressConnector, payloadConnector, emdashConnector, logsConnector]` to `createWorker` and to its `GatewayRuntime` Durable Object.

## Tools

| Tool | What it does |
| --- | --- |
| `execute` | Runs JavaScript the model writes against the site's connectors (`wp`, `payload`, `emdash`, `logs`), in a Dynamic Worker with no network of its own. Reads return at once. Writes are applied and returned as receipts, or, on a site that requires approval, staged and returned as a plan to approve. |
| `describe_site` | Summarizes the site's content types and REST routes, so the model knows what to ask for. On a site with Payload it also lists the collections the editor can read, which keep drafts, and which fields take Markdown. |
| `get_run` | Reports a run's status after an approval. |
| `submit_feedback` | Files a report when a tool got in the agent's way. It writes to the gateway's own queue and never reaches a CMS. |
| `get_feedback` | Shows the caller's own reports, with the maintainer's answer and the version that shipped the fix. |

The `wp` connector reads WordPress REST and WPGraphQL as the signed-in person, and stages `update_post` operations (core fields, ACF fields and registered post meta, with an optional `expected_modified_gmt` check) and `upsert_redirect` operations for the Redirection plugin. `wp.graphql` runs queries only, and `wp.get` refuses method overrides. On a site that requires approval, nothing is written until someone approves.

On a site with Payload, the `payload` connector sits beside it:

- `payload.tools()` and `payload.call({ tool, arguments })` run Payload's own read tools at `/api/mcp` as the signed-in editor. Only the read tools are allowed, whatever Payload's config says.
- `payload.apply({ intent, operations })` stages `update_draft` operations (top-level fields of one document, with an optional `expected_updated_at` check) and `create_draft` operations (a new document). Each one is saved through Payload's REST API with `?draft=true`, so it stays a draft until someone publishes it. An operation can instead set `publish: true`. The approval card then shows `_status` changing to `published`, the write is saved as published, and Payload's own access control decides whether that editor may publish. An update with `publish: true` and no fields publishes the current draft. Collections without drafts are refused, and so are `_status` in `fields`, `id` and the timestamps.
- A `patch_rows` operation changes, inserts, removes or moves single rows of an array or blocks field (page sections, cards, links) by row id, with a required `expected_updated_at`. Only the top-level fields its changes touch are sent, with every other row as it was read, and the approval labels each change by where its row sits. See [`@patronage/mcp-payload`](../../packages/mcp-payload/README.md#rows).
- An `update_global` operation changes a global's top-level fields and rows, with a required `expected_updated_at`. A global without drafts (the demo's `site-settings`) is live as soon as it is saved, so the operation must set `publish: true` and the approval carries a warning. A global another editor has open in the admin is refused (`locked`). See [`@patronage/mcp-payload`](../../packages/mcp-payload/README.md#globals).
- An `unpublish` operation takes a published document off the public site and keeps its content as a draft, with a required `expected_updated_at`. Its approval warns that the public page goes away as soon as it is approved, and names the page's path. See [`@patronage/mcp-payload`](../../packages/mcp-payload/README.md#unpublishing).
- `restore_version` and `restore_global_version` operations bring back an earlier version of a document or a global, with a required `expected_updated_at`. The version comes back whole as a new draft, published only with `publish: true`, and the approval names the version and shows each field it changes. See [`@patronage/mcp-payload`](../../packages/mcp-payload/README.md#versions).
- `trash` and `restore_from_trash` operations move a document to the trash and take it back out, with a required `expected_updated_at`, on collections that keep a trash (the demo's pages and posts). Nothing is deleted for good. The approval warns that a public page goes away as soon as it is approved and lists documents that point at it; a restore lands as a draft unless it says `publish: true`. See [`@patronage/mcp-payload`](../../packages/mcp-payload/README.md#trash).
- On a Payload with locales, `update_draft`, `create_draft`, `patch_rows`, `update_global`, `unpublish` and the two upload operations take a `locale`. The approval marks each field for that locale alone or for every locale, `publish: true` publishes that locale only (`publish_all_locales: true` publishes them all), and a locale the site does not have is refused. The deployed demo has one language; `launch mcp --locales` in the `launch-verify` skill runs a local one with two. See [`@patronage/mcp-payload`](../../packages/mcp-payload/README.md#locales).
- `payload.stageUpload({ collection, source })` keeps a file in the gateway, from a URL on the collection's `upload.pasteURL.allowList` or from a small base64 string, and `payload.apply` saves it with an `upload_media` operation (a new file) or a `replace_media_file` operation (a new file on an existing document, which shows at once wherever it is used). The approval shows a thumbnail made with the `IMAGES` binding, and the file goes to Payload's own upload route as the approver. See [`@patronage/mcp-payload`](../../packages/mcp-payload/README.md#files).
- Rich text fields can be written as Markdown, in an operation's `markdown` instead of `fields`. Payload converts it with that field's own editor features, through the read-only `markdownToRichText` and `richTextToMarkdown` tools that `apps/payload` adds, and the approval preview shows Markdown on both sides. A field whose Markdown is unchanged is not rewritten, and a Markdown edit is refused when the stored value holds nodes Markdown cannot carry (rich text blocks, uploads), since writing it back would delete them.

On a site with EmDash, the `emdash` connector reads EmDash's REST API as the signed-in editor: `emdash.get({ path, query? })` takes a path under `/_emdash/api/` from an allowlist of content, revision, schema, media, menu, taxonomy and search routes, and returns the response's `data`. `describe_site` lists the editor's collections with their fields, the taxonomies and the editor's role. `emdash.apply` saves drafts (`update_draft`), adds draft entries (`create_draft`) and publishes (`publish`), each built on the `_rev` the model read and held for approval like the other connectors' writes ([ADR 0027](../../docs/adr/0027-emdash-connector.md)).

## Approvals

By default there are none: a write is applied as soon as the model's code calls `apply`, as the signed-in person, and `execute` returns a receipt for each write. One run may make at most 10 writes.

Build with `APPROVAL_REQUIRED=true` and this deployment holds every write for a person. The rest of this section is about such a deployment. Any value other than unset, empty or `false` asks for approval.

Every staged write pauses with a before-and-after. The person approves it in one of two places:

- an MCP Apps card inside the client, for clients that advertise MCP Apps support;
- the browser page at `/mcp/approvals/:id`, which works everywhere.

The card is offered to a client that advertises MCP Apps support, either on each request or once in `initialize`; the gateway carries the `initialize` answer on the `Mcp-Session-Id` it hands back. Any other client gets the approval link alone.

The approval runs as the approver, through the same Access sign-in. `APPROVAL_CSRF_SECRET` signs the approval tokens; without it every approval fails closed. The card's script is bundled at build time from `@modelcontextprotocol/ext-apps` (`pnpm generate` in `packages/mcp-core`), so no vendor code is committed.

## Agent feedback

For a read-only queue, put `/mcp/feedback/queue` behind a separate Access application on the same hostname. Admit only the reader service token there and keep it out of the gateway application. Build with that path application's audience tag in `FEEDBACK_READER_AUD`. The reader can fetch open and acknowledged reports with one GET and no maintainer secret. See [Agent feedback](../docs-site/docs/references/mcp.mdx#agent-feedback).

Build with `FEEDBACK_MAINTAINER=true` and set the `FEEDBACK_MAINTAINER_TOKEN` secret to read and answer reports over `/mcp/feedback`. Without it those routes answer 404, and agents can still submit. The routes are described in the docs site's MCP reference, under Agent feedback.

## Signing in

The Access application in front of this Worker must cover the whole MCP hostname, not just `/mcp*`. The approval page under `/mcp/approvals/` is then protected too, and scanner probes for paths like `/.env` are stopped at the edge, so they never invoke the Worker or reach its logs. Give the gateway a hostname of its own (other services, such as a docs site, go on their own hostnames). As a backstop, the Worker answers any path outside `/mcp*` with a plain 404 before it checks Access, and logs it without MCP fields. The Worker checks the `Cf-Access-Jwt-Assertion` header itself with `@patronage/access`, against `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`.

Calls to WordPress and Payload forward that JWT. WordPress's `patronage-access` mu-plugin (`wordpress-shared/patronage-access`) maps it to a WordPress user, and checks the gateway proof signed with `WORDPRESS_ACCESS_PROOF_SECRET`. When WordPress is itself behind Access, `WORDPRESS_ACCESS_CLIENT_ID` and `WORDPRESS_ACCESS_CLIENT_SECRET` hold the service token that gets requests through. `WORDPRESS_API_URL` turns the `wp` connector on; with it unset, the connector and its three secrets are left out, so a Payload-only site doesn't list a WordPress connector. Local development sets it in `.dev.vars` (for example `http://localhost:8080`).

Payload is reached one of two ways. With `PAYLOAD_WORKER` set at build time, a Service binding calls the Payload Worker directly. With `PAYLOAD_API_URL` instead, requests go through Payload's Access application with the service token in `PAYLOAD_ACCESS_CLIENT_ID` and `PAYLOAD_ACCESS_CLIENT_SECRET`. Either way Payload checks the proof signed with `PAYLOAD_ACCESS_PROOF_SECRET`, which must match `ACCESS_GATEWAY_PROOF_SECRET` on the Payload Worker. `PAYLOAD_ADMIN_URL` gives the approval page its "open in Payload admin" link. With neither set, the `payload` connector is left out.

The `logs` connector reads the site's Log catalog ([ADR 0028](../../docs/adr/0028-logs-as-tables-in-a-log-catalog.md)) with the catalog's read token, not the caller's sign-in. Set `LOGS_CATALOG_ACCOUNT_ID`, `LOGS_CATALOG_BUCKET` and `LOGS_CATALOG_NAMESPACE` at build time to what `logging:provision` printed, and the `LOGS_READ_TOKEN` secret to its read token. With any of them unset, the connector and the secret are left out. Any signed-in person can query the logs, so put the catalog behind a gateway only where everyone in its Access policy may read them.

EmDash is reached the same two ways: `EMDASH_WORKER` for a Service binding, or `EMDASH_API_URL` through EmDash's Access application with `EMDASH_ACCESS_CLIENT_ID` and `EMDASH_ACCESS_CLIENT_SECRET`. EmDash's gateway auth provider (`apps/emdash/src/auth/gateway-access.ts`) checks the proof signed with `EMDASH_ACCESS_PROOF_SECRET`, which must match `ACCESS_GATEWAY_PROOF_SECRET` on the EmDash Worker. `EMDASH_ADMIN_URL` gives links into the EmDash admin. With neither set, the `emdash` connector is left out.

## Logging

Each request writes one evlog wide event to Workers Logs: the opaque actor (a hash, never the email or subject), the tool, the connectors it used (`mcp.connector`), the outcome and any write receipts. The event's `environment` is `DEPLOYMENT_ENVIRONMENT`, which `cloudflare.config.ts` sets to `production` for a deploy and `preview` for a build marked `CLOUDFLARE_PREVIEW_BUILD=true` (the gateway has no Previews today) unless the environment sets it. For `vite dev`, put `DEPLOYMENT_ENVIRONMENT=development` in `.dev.vars`. A request with no Access JWT is logged as `challenged`, not `denied`, because a client that has not signed in yet sends one first. Workers Logs keep events for seven days. A weekly usage report is future work (see the docs site's MCP reference).

## Commands

```sh
pnpm dev        # vite dev with the Cloudflare plugin
pnpm build      # generate the approval card in mcp-core, then vite build
pnpm typecheck
pnpm deploy     # build and cf deploy; pass --dry-run to check without uploading
pnpm builds:configure   # deploy from main through Workers Builds, with the build-time variables below
```

The tests live with the packages: `pnpm --filter "@patronage/mcp-*" test`. The packages and `@patronage/access` are versioned with Changesets and published to npm from `main` with `pnpm release`. A change to a package needs a changeset (`pnpm changeset`); the steps are in the docs site's MCP reference, under Releasing the npm packages.

Text bindings come from the environment at build time (`WORKER_NAME`, `WORKER_DOMAIN`, `ACCESS_AUD`, `ACCESS_TEAM_DOMAIN`, `WORDPRESS_API_URL`, `DEPLOYMENT_ENVIRONMENT`, `APPROVAL_REQUIRED`, `FEEDBACK_MAINTAINER`, `FEEDBACK_READER_AUD`, for Payload `PAYLOAD_WORKER` or `PAYLOAD_API_URL`, plus `PAYLOAD_ADMIN_URL`, and for EmDash `EMDASH_WORKER` or `EMDASH_API_URL`, plus `EMDASH_ADMIN_URL`, and for the logs connector `LOGS_CATALOG_ACCOUNT_ID`, `LOGS_CATALOG_BUCKET` and `LOGS_CATALOG_NAMESPACE`). For `vite dev` and `vite preview`, put them in `.dev.vars` as well. The first deploy needs every secret in the environment; later deploys keep the stored values. `LOADER` needs the Workers paid plan (Dynamic Workers are in open beta).

## Still to come

- Logging Payload's requests under their own name rather than beside WordPress's.
- Typed tool packs for named workflows.
