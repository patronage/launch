// Provision a Log catalog through the Cloudflare API, by name (ADR 0028).
//
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
//   pnpm --filter @patronage/launch-logging logging:provision \
//     --name demo \
//     [--script <worker name>]... [--no-account-logs] \
//     [--zone <zone id>]... \
//     [--wordpress] [--read-token] \
//     [--dry-run]
//
// It creates, only where missing:
//   - the R2 bucket `<name>-logs`, with R2 Data Catalog on; the catalog
//     namespace is `<name>` with hyphens as underscores;
//   - the worker_events_v1 table: a typed stream, an Iceberg sink into the
//     namespace and the pipeline joining them, all named
//     `<namespace>_worker_events_v1_{stream,sink,pipeline}`;
//   - an account Logpush job of workers_trace_events, `<name>-worker-events-v1`,
//     that posts to that stream; with --script (repeatable) it keeps only
//     those Workers, for an account that other sites share;
//   - account Logpush jobs for audit_logs_v2 and access_requests, as NDJSON
//     files under logpush/<dataset>/ (not with --no-account-logs);
//   - with --zone, zone Logpush jobs for http_requests and firewall_events,
//     as files under logpush/<dataset>/zone=<id>/;
//   - with --wordpress, the wordpress_events_v1 table the same way.
//
// A job a plan does not allow is reported and skipped; the rest still run.
// Each Worker turns its own Logpush on at deploy: set WORKER_LOGPUSH=true in
// its build environment (cloudflare.config.ts reads it).
//
// Tokens. Each is created only when something that needs it is created, at
// most once a run, and printed once, because its value is never shown again.
// Pass a stored one back to reuse it:
//   LOGS_PIPELINES_SEND_TOKEN   send-only, for Logpush and WordPress
//   LOGS_CATALOG_WRITE_TOKEN    object writes on the bucket and catalog writes on
//                               the account, for the sinks
//   LOGS_READ_TOKEN             catalog, object and Basin SQL reads on the bucket
//   LOGS_R2_ACCESS_KEY_ID, LOGS_R2_SECRET_ACCESS_KEY
//                               object writes on the bucket, for the file jobs
// The read token is created when the catalog is first enabled, or on any run
// with --read-token.
//
// The API token needs: Account Settings Read, Logs Write (account, and zone
// for --zone), Workers R2 Storage Write, Workers R2 Data Catalog Write,
// Pipelines Write, and Account API Tokens Write unless every token above is
// passed in.
import { parseArgs } from "node:util";

import {
  apiClient,
  createBucketWriteCredentials,
  createCatalogReadToken,
  createCatalogWriteToken,
  createPipelinesSendToken,
  ensureBucket,
  ensureCatalog,
  ensureLogpushJob,
  ensureLogTable,
  namespaceFor,
  scriptFilter,
  TRACE_EVENT_SCHEMA,
  wordpressEventsSpec,
  workerEventsSpec,
} from "../src/cloudflare.ts";
import type {
  LogpushJobSpec,
  LogTableResult,
  S3Credentials,
  S3CredentialsSource,
  SecretSource,
} from "../src/cloudflare.ts";

const { values } = parseArgs({
  options: {
    bucket: { type: "string" },
    "dry-run": { type: "boolean" },
    name: { type: "string" },
    "no-account-logs": { type: "boolean" },
    "read-token": { type: "boolean" },
    script: { multiple: true, type: "string" },
    wordpress: { type: "boolean" },
    zone: { multiple: true, type: "string" },
  },
});

const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;

if (!(apiToken && accountId)) {
  throw new Error("Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.");
}

if (!values.name || !/^[a-z0-9-]+$/u.test(values.name)) {
  throw new Error("Pass --name: lowercase letters, digits and hyphens.");
}

const { name } = values;
const bucket = values.bucket ?? `${name}-logs`;
const namespace = namespaceFor(name);

const client = apiClient({
  accountId,
  apiToken,
  dryRun: values["dry-run"] ?? false,
});

const failures: string[] = [];

const attempt = async (label: string, step: () => Promise<string>) => {
  try {
    console.log(`${label}: ${await step()}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push(`${label}: ${message}`);
    console.error(`${label}: skipped (${message})`);
  }
};

/** An environment variable, or undefined when it is unset or empty. */
const env = (key: string): string | undefined => process.env[key] || undefined;

/**
 * A token from the environment, or one minted the first time something asks
 * for it and printed straight away. `minted()` is its value when this run
 * created it.
 */
const lazyToken = (
  envKey: string,
  label: string,
  mint: () => Promise<string>
) => {
  const supplied = env(envKey);
  let pending: Promise<string> | undefined;
  let value: string | undefined;

  const source: SecretSource = () => {
    if (supplied !== undefined) {
      return Promise.resolve(supplied);
    }

    pending ??= mint().then((token) => {
      value = token;
      console.log(
        [
          `Created ${label}. Store it and pass it next time as ${envKey}:`,
          `  ${envKey}=${token}`,
        ].join("\n")
      );

      return token;
    });

    return pending;
  };

  return {
    /** Mint it now, unless it was passed in or already minted. */
    ensure: async (): Promise<void> => {
      await source();
    },
    /** What to print for it in settings: the value, or where to find it. */
    display: () =>
      supplied === undefined
        ? (value ?? `<the ${envKey} printed when it was created>`)
        : `<the ${envKey} you passed>`,
    source,
    supplied,
  };
};

const sendToken = lazyToken(
  "LOGS_PIPELINES_SEND_TOKEN",
  "a send-only Pipelines token",
  () => createPipelinesSendToken(client, `${name} logs sender`)
);

const catalogWriteToken = lazyToken(
  "LOGS_CATALOG_WRITE_TOKEN",
  "a catalog write token for the sinks",
  () => createCatalogWriteToken(client, `${name} logs catalog writer`, bucket)
);

const readToken = lazyToken(
  "LOGS_READ_TOKEN",
  "a read token for Basin SQL and the catalog",
  () => createCatalogReadToken(client, `${name} logs reader`, bucket)
);

console.log(`R2 bucket ${bucket}: ${await ensureBucket(client, bucket)}`);

let catalogEnabled = false;

await attempt(`R2 Data Catalog on ${bucket}`, async () => {
  const state = await ensureCatalog(client, bucket);
  catalogEnabled = state === "enabled";

  return state;
});

const ensureTable = async (
  label: string,
  build: typeof workerEventsSpec
): Promise<LogTableResult | undefined> => {
  let result: LogTableResult | undefined;

  await attempt(label, async () => {
    result = await ensureLogTable(
      client,
      build({ bucket, catalogToken: catalogWriteToken.source, namespace })
    );

    return result.created.length > 0
      ? `created ${result.created.join(", ")}`
      : "exists";
  });

  return result;
};

const workerTable = await ensureTable(
  `Table ${namespace}.worker_events_v1`,
  workerEventsSpec
);

// A bucket write pair, for the jobs that keep files, is minted only when one
// of them is actually created, and at most once a run.
let minted: Promise<S3Credentials> | undefined;

const mintCredentials = async (): Promise<S3Credentials> => {
  const pair = await createBucketWriteCredentials(
    client,
    `${name} logs writer`,
    bucket
  );

  console.log(
    [
      "Created a bucket write token. Store this pair and pass it next time as",
      "LOGS_R2_ACCESS_KEY_ID and LOGS_R2_SECRET_ACCESS_KEY:",
      `  LOGS_R2_ACCESS_KEY_ID=${pair.accessKeyId}`,
      `  LOGS_R2_SECRET_ACCESS_KEY=${pair.secretAccessKey}`,
    ].join("\n")
  );

  return pair;
};

const r2Key = env("LOGS_R2_ACCESS_KEY_ID");
const r2Secret = env("LOGS_R2_SECRET_ACCESS_KEY");

const credentials: S3CredentialsSource =
  r2Key && r2Secret
    ? { accessKeyId: r2Key, secretAccessKey: r2Secret }
    : () => {
        minted ??= mintCredentials();

        return minted;
      };

const scripts = values.script ?? [];
const jobs: LogpushJobSpec[] = [];

if (workerTable?.endpoint) {
  // Named for the table, so it never collides with ADR 0016's
  // `<name>-workers-trace-events` job, which wrote files.
  const job: LogpushJobSpec = {
    dataset: "workers_trace_events",
    name: `${name}-worker-events-v1`,
    scope: { account: true },
    to: {
      endpoint: workerTable.endpoint,
      fields: TRACE_EVENT_SCHEMA.fields.map((field) => field.name),
      token: sendToken.source,
    },
  };

  if (scripts.length > 0) {
    job.filter = scriptFilter(scripts);
  }

  jobs.push(job);
} else if (workerTable) {
  failures.push(
    `Logpush ${name}-worker-events-v1: the API returned no endpoint for stream ${workerTable.streamId}`
  );
}

const fileDatasets = values["no-account-logs"]
  ? []
  : ["audit_logs_v2", "access_requests"];

for (const dataset of fileDatasets) {
  jobs.push({
    dataset,
    name: `${name}-${dataset.replaceAll("_", "-")}`,
    scope: { account: true },
    to: { bucket, credentials, prefix: `logpush/${dataset}` },
  });
}

for (const zoneId of values.zone ?? []) {
  for (const dataset of ["http_requests", "firewall_events"]) {
    jobs.push({
      dataset,
      name: `${name}-${dataset.replaceAll("_", "-")}`,
      scope: { zoneId },
      to: { bucket, credentials, prefix: `logpush/${dataset}/zone=${zoneId}` },
    });
  }
}

for (const job of jobs) {
  // oxlint-disable-next-line no-await-in-loop -- one job at a time, in order, so a refusal is easy to read.
  await attempt(`Logpush ${job.name}`, () => ensureLogpushJob(client, job));
}

if (values.wordpress) {
  const wordpressTable = await ensureTable(
    `Table ${namespace}.wordpress_events_v1`,
    wordpressEventsSpec
  );

  if (wordpressTable) {
    // WordPress needs the send token. Mint one if this run created any part
    // of the table and none was passed; otherwise point at the stored one. A
    // run that created the stream and then failed further on has minted
    // nothing yet, so the run that finishes the table mints it.
    if (sendToken.supplied === undefined && wordpressTable.created.length > 0) {
      await attempt("Send token for WordPress", async () => {
        await sendToken.ensure();

        return "ready";
      });
    }

    console.log(
      [
        "",
        "Set these in the WordPress install's wp-config (see",
        "wordpress-shared/patronage-logging/README.md):",
        `  PATRONAGE_LOGGING_ENDPOINT=${wordpressTable.endpoint ?? `<HTTP endpoint of stream ${wordpressTable.streamId}>`}`,
        `  PATRONAGE_LOGGING_TOKEN=${sendToken.display()}`,
      ].join("\n")
    );
  }
}

// Readers need the read token. It is created with the catalog, or on
// request; a later run points at the stored one instead of minting more.
if (
  readToken.supplied === undefined &&
  (catalogEnabled || values["read-token"])
) {
  await attempt("Read token", async () => {
    await readToken.ensure();

    return "ready";
  });
}

console.log(
  [
    "",
    "Settings for the MCP gateway's logs connector, and anything else that",
    "queries this catalog with Basin SQL:",
    `  LOGS_CATALOG_ACCOUNT_ID=${accountId}`,
    `  LOGS_CATALOG_BUCKET=${bucket}`,
    `  LOGS_CATALOG_NAMESPACE=${namespace}`,
    `  LOGS_READ_TOKEN=${readToken.display()}`,
  ].join("\n")
);

if (failures.length > 0) {
  console.error(`\n${failures.length} step(s) skipped:`);

  for (const failure of failures) {
    console.error(`  ${failure}`);
  }

  process.exitCode = 1;
}
