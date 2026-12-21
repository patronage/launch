import { bindings, defineConfig, defineWorker, exports } from "cf/config";

const name = process.env.WORKER_NAME ?? "launch-mcp";

// The MCP endpoint's hostname, used for nothing else. The Access application
// must cover the whole hostname: that protects the approval page under
// `/mcp/approvals/` and stops scanner probes before they reach the Worker.
const domain = process.env.WORKER_DOMAIN;

// The Payload Worker to reach over a Service binding, when this site has one.
const payloadWorker = process.env.PAYLOAD_WORKER;

// Or Payload's public origin, reached through its Access application with a
// service token. One of the two turns the `payload` connector on.
const payloadUrl = process.env.PAYLOAD_API_URL ?? "";
const payloadOn = Boolean(payloadWorker || payloadUrl);

// The EmDash Worker to reach over a Service binding, or EmDash's public
// origin reached through its Access application with a service token. One of
// the two turns the `emdash` connector on (ADR 0027).
const emdashWorker = process.env.EMDASH_WORKER;
const emdashUrl = process.env.EMDASH_API_URL ?? "";
const emdashOn = Boolean(emdashWorker || emdashUrl);

// The WordPress origin, without /wp-json. Set, it turns the `wp` connector
// on; unset, a Payload-only site has no WordPress connector to describe.
const wordpressUrl = process.env.WORDPRESS_API_URL ?? "";
const wordpressOn = Boolean(wordpressUrl);

// APPROVAL_REQUIRED=true at build time makes this site hold every write for a
// person to approve, on the card or the approval page. Without it a write is
// applied as soon as the model's code calls apply, as the signed-in person
// (ADR 0023). Anything but unset, empty or "false" asks for approval.
const approvalRequired = !["", "false"].includes(
  process.env.APPROVAL_REQUIRED ?? ""
);

// The Log catalog the read-only `logs` connector queries through Basin SQL
// (ADR 0028): the account, bucket and namespace `logging:provision` printed.
// All three set turn the connector on, with the LOGS_READ_TOKEN secret.
const logsAccountId = process.env.LOGS_CATALOG_ACCOUNT_ID ?? "";
const logsBucket = process.env.LOGS_CATALOG_BUCKET ?? "";
const logsNamespace = process.env.LOGS_CATALOG_NAMESPACE ?? "";
const logsOn = Boolean(logsAccountId && logsBucket && logsNamespace);

// What each wide event logs as its `environment`: `production` for a deploy,
// `preview` for a build the shared deploy script marks as a Preview
// (CLOUDFLARE_PREVIEW_BUILD), or DEPLOYMENT_ENVIRONMENT when it is set. Set
// DEPLOYMENT_ENVIRONMENT=development in .dev.vars for `vite dev`, which
// otherwise logs as production.
const deploymentEnvironment =
  process.env.DEPLOYMENT_ENVIRONMENT ||
  (process.env.CLOUDFLARE_PREVIEW_BUILD === "true" ? "preview" : "production");

// Turns on the maintainer's /mcp/feedback routes, and with them the
// FEEDBACK_MAINTAINER_TOKEN secret. Agents can submit feedback either way.
const feedbackMaintainerOn = process.env.FEEDBACK_MAINTAINER === "true";

// The cf CLI's typed Worker config, in place of wrangler.jsonc (ADR 0003).
// The account comes from CLOUDFLARE_ACCOUNT_ID.
export default defineConfig({
  worker: defineWorker({
    compatibilityDate: "2026-10-29",
    compatibilityFlags: ["nodejs_compat"],
    domains: domain
      ? [{ hostname: domain, previews: false, production: true }]
      : [],
    entrypoint: "./src/worker.ts",
    env: {
      // Access application in front of this Worker.
      ACCESS_AUD: bindings.text(process.env.ACCESS_AUD ?? ""),
      ACCESS_TEAM_DOMAIN: bindings.text(process.env.ACCESS_TEAM_DOMAIN ?? ""),
      // Off everywhere: on, it offers the approval card and its token to
      // clients that never advertised MCP Apps support (see README).
      APPROVAL_CARD_FOR_UNKNOWN_CLIENTS: bindings.text("false"),
      // EmDash, when this site has it: a Service binding to its Worker, or
      // its URL reached through Access with a service token.
      EMDASH:
        Boolean(emdashWorker) &&
        bindings.worker({ worker: emdashWorker ?? "" }),
      // Only needed when EmDash is reached by URL through Access.
      EMDASH_ACCESS_CLIENT_ID: Boolean(emdashUrl) && bindings.secret(),
      EMDASH_ACCESS_CLIENT_SECRET: Boolean(emdashUrl) && bindings.secret(),
      // The secret EmDash checks before it trusts a forwarded Access JWT
      // (ACCESS_GATEWAY_PROOF_SECRET on the EmDash Worker).
      EMDASH_ACCESS_PROOF_SECRET: emdashOn && bindings.secret(),
      // EmDash's public origin, for links to an entry in its admin.
      EMDASH_ADMIN_URL: bindings.text(process.env.EMDASH_ADMIN_URL ?? ""),
      EMDASH_API_URL: bindings.text(emdashUrl),
      // Signs the approval tokens; every approval fails closed without it.
      // Only a site that holds writes for approval has any to sign.
      APPROVAL_CSRF_SECRET: approvalRequired && bindings.secret(),
      APPROVAL_REQUIRED: bindings.text(approvalRequired ? "true" : "false"),
      // The wide event's `environment` and `deployment.environment`.
      DEPLOYMENT_ENVIRONMENT: bindings.text(deploymentEnvironment),
      // Sent as X-Feedback-Maintainer-Token on the /mcp/feedback routes.
      FEEDBACK_MAINTAINER_TOKEN: feedbackMaintainerOn && bindings.secret(),
      // Only GET /mcp/feedback/queue uses this Access application.
      FEEDBACK_READER_AUD: bindings.text(process.env.FEEDBACK_READER_AUD ?? ""),
      // Runs the model's code in a Dynamic Worker (paid plan, open beta).
      GATEWAY_RUNTIME: bindings.durableObject({
        exportName: "GatewayRuntime",
        worker: name,
      }),
      // Measures an uploaded picture and makes the small thumbnail an
      // approval shows beside it. Only the Payload connector uploads files.
      IMAGES: payloadOn && bindings.images(),
      LOADER: bindings.workerLoader(),
      // The Log catalog, when this site has one, and the bucket-scoped read
      // token Basin SQL accepts (the catalog's read token, never its write
      // or send token).
      LOGS_CATALOG_ACCOUNT_ID: bindings.text(logsAccountId),
      LOGS_CATALOG_BUCKET: bindings.text(logsBucket),
      LOGS_CATALOG_NAMESPACE: bindings.text(logsNamespace),
      LOGS_READ_TOKEN: logsOn && bindings.secret(),
      MCP_ALLOWED_HOSTNAMES: bindings.text(domain ?? ""),
      // Payload, when this site has it: a Service binding to its Worker, or
      // its URL reached through Access with a service token.
      PAYLOAD:
        Boolean(payloadWorker) &&
        bindings.worker({ worker: payloadWorker ?? "" }),
      // Only needed when Payload is reached by URL through Access.
      PAYLOAD_ACCESS_CLIENT_ID: Boolean(payloadUrl) && bindings.secret(),
      PAYLOAD_ACCESS_CLIENT_SECRET: Boolean(payloadUrl) && bindings.secret(),
      // The secret Payload checks before it trusts a forwarded Access JWT
      // (ACCESS_GATEWAY_PROOF_SECRET on the Payload Worker).
      PAYLOAD_ACCESS_PROOF_SECRET: payloadOn && bindings.secret(),
      // Payload's admin origin, for the approval page's "open in admin" link.
      PAYLOAD_ADMIN_URL: bindings.text(process.env.PAYLOAD_ADMIN_URL ?? ""),
      PAYLOAD_API_URL: bindings.text(payloadUrl),
      // The Access service token that gets requests through the Access
      // application in front of WordPress, and the gateway proof secret that
      // WordPress's patronage-access mu-plugin checks.
      WORDPRESS_ACCESS_CLIENT_ID: wordpressOn && bindings.secret(),
      WORDPRESS_ACCESS_CLIENT_SECRET: wordpressOn && bindings.secret(),
      WORDPRESS_ACCESS_PROOF_SECRET: wordpressOn && bindings.secret(),
      // The WordPress origin, without /wp-json. HTTPS outside localhost.
      WORDPRESS_API_URL: bindings.text(wordpressUrl),
      // Logged as each wide event's `service`, to match Workers Logs.
      WORKER_NAME: bindings.text(name),
    },
    exports: {
      GatewayRuntime: exports.durableObject({ storage: "sqlite" }),
    },
    // WORKER_LOGPUSH=true sends this Worker's logs, its evlog wide events
    // included, to the account's workers_trace_events Logpush job.
    logpush: process.env.WORKER_LOGPUSH === "true",
    name,
    observability: {
      enabled: true,
      // Group exceptions and 5xx responses into Issues in the dashboard.
      issues: { enabled: true },
      logs: { enabled: true, headSamplingRate: 1 },
      // Query strings can carry preview tokens; keep them out of logs and traces.
      redactQueryString: true,
      // Automatic tracing: a span for each subrequest and binding call, kept
      // seven days. WORKER_TRACE_SAMPLING (0 to 1) lowers it for busy sites.
      traces: {
        enabled: true,
        headSamplingRate: Number(process.env.WORKER_TRACE_SAMPLING || 1),
      },
    },
    // Serve only on the Access-protected custom domain.
    previewUrls: false,
    workersDev: false,
  }),
});
