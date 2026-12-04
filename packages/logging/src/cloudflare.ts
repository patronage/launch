/**
 * Provision a Log catalog through the Cloudflare API, idempotently by name
 * (ADR 0028): one R2 bucket with R2 Data Catalog on, a Basin Pipelines
 * stream, Iceberg sink and pipeline per table, the Logpush job that feeds
 * Workers' trace events to the worker stream, and Logpush jobs that keep
 * Cloudflare's other logs as files in the same bucket. Nothing here runs
 * unless someone runs the provisioning script, so a site without logging has
 * none of it.
 */
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { z } from "zod";

import {
  passThroughSql,
  schemaOf,
  TRACE_EVENT_SCHEMA,
  WORDPRESS_EVENTS,
  WORKER_EVENTS,
  workerEventsSql,
} from "./log-tables.ts";
import type { LogTable, Schema } from "./log-tables.ts";

export {
  passThroughSql,
  schemaOf,
  TRACE_EVENT_SCHEMA,
  WORDPRESS_EVENTS,
  WORKER_EVENTS,
  workerEventsSql,
} from "./log-tables.ts";

export type {
  Column,
  ColumnType,
  LogTable,
  Schema,
  SchemaField,
  WorkerColumn,
  WorkerSource,
} from "./log-tables.ts";

const API_BASE = "https://api.cloudflare.com/client/v4";

export interface ApiClientOptions {
  accountId: string;
  apiToken: string;
  /** Log writes instead of sending them. Reads still go to the API. */
  dryRun?: boolean;
  fetch?: typeof fetch;
  log?: (line: string) => void;
  /** Wait between retries; tests pass one that doesn't. */
  wait?: (ms: number) => Promise<void>;
}

export type Method = "DELETE" | "GET" | "PATCH" | "POST" | "PUT";

/** A JSON request body. */
export type Json =
  | boolean
  | number
  | string
  | null
  | Json[]
  | { [key: string]: Json };

export interface RequestBody {
  [key: string]: Json;
}

export class CloudflareApiError extends Error {
  readonly status: number;
  readonly codes: number[];

  constructor(message: string, status: number, codes: number[]) {
    super(message);
    this.name = "CloudflareApiError";
    this.status = status;
    this.codes = codes;
  }
}

export interface ApiClient {
  accountId: string;
  dryRun: boolean;
  log: (line: string) => void;
  wait: (ms: number) => Promise<void>;
  /** `path` is relative to `/accounts/{id}` unless it starts with `/zones/`. */
  request: <T>(
    method: Method,
    path: string,
    schema: z.ZodType<T>,
    body?: RequestBody
  ) => Promise<T>;
}

const envelopeSchema = z.object({
  errors: z
    .array(z.object({ code: z.number(), message: z.string() }))
    .catch([]),
  result: z.unknown().optional(),
  success: z.boolean(),
});

/** What a dry-run write pretends the API returned, by resource. */
const dryRunResult = (path: string) => {
  if (path.endsWith("/tokens")) {
    return { id: "dry-run-token", value: "dry-run" };
  }

  if (path.includes("/r2-catalog/")) {
    return { id: "dry-run", name: "dry-run" };
  }

  if (path.includes("/pipelines/")) {
    return {
      endpoint: "https://dry-run.ingest.cloudflare.com",
      id: "dry-run",
      name: "dry-run",
    };
  }

  return { id: 0, name: "dry-run" };
};

export const apiClient = (options: ApiClientOptions): ApiClient => {
  const fetchImpl = options.fetch ?? fetch;
  const log = options.log ?? console.log;
  const dryRun = options.dryRun ?? false;
  const accountPath = `/accounts/${encodeURIComponent(options.accountId)}`;

  return {
    accountId: options.accountId,
    dryRun,
    log,
    wait: options.wait ?? sleep,
    request: async (method, path, schema, body) => {
      const fullPath = path.startsWith("/zones/") ? path : accountPath + path;

      if (dryRun && method !== "GET") {
        log(`[dry run] ${method} ${fullPath}`);

        return schema.parse(dryRunResult(path));
      }

      const response = await fetchImpl(API_BASE + fullPath, {
        body: body === undefined ? null : JSON.stringify(body),
        headers: {
          Authorization: `Bearer ${options.apiToken}`,
          "Content-Type": "application/json",
        },
        method,
      });

      const parsed = envelopeSchema.safeParse(
        await response.json().catch(() => null)
      );

      if (!(parsed.success && parsed.data.success)) {
        const errors = parsed.success ? parsed.data.errors : [];

        const detail =
          errors.map((error) => `${error.code} ${error.message}`).join("; ") ||
          `HTTP ${response.status}`;

        throw new CloudflareApiError(
          `${method} ${fullPath} failed: ${detail}`,
          response.status,
          errors.map((error) => error.code)
        );
      }

      return schema.parse(parsed.data.result ?? null);
    },
  };
};

// R2

const bucketSchema = z.object({ name: z.string() }).loose();

export const ensureBucket = async (
  client: ApiClient,
  name: string
): Promise<"created" | "exists"> => {
  try {
    await client.request(
      "GET",
      `/r2/buckets/${encodeURIComponent(name)}`,
      bucketSchema
    );

    return "exists";
  } catch (error) {
    if (!(error instanceof CloudflareApiError && error.status === 404)) {
      throw error;
    }
  }

  await client.request("POST", "/r2/buckets", z.unknown(), { name });
  client.log(`Created R2 bucket ${name}`);

  return "created";
};

// API tokens

const permissionGroupSchema = z.array(
  z.object({ id: z.string(), name: z.string() }).loose()
);

const createdTokenSchema = z.object({ id: z.string(), value: z.string() });

export interface S3Credentials {
  accessKeyId: string;
  secretAccessKey: string;
}

/**
 * Credentials, or a way to get them that is asked only when something is
 * actually created. Passing a source keeps a run that finds everything in
 * place from minting a token it never uses.
 */
export type S3CredentialsSource =
  | S3Credentials
  | (() => Promise<S3Credentials>);

const resolveCredentials = async (
  source: S3CredentialsSource
): Promise<S3Credentials> =>
  "accessKeyId" in source ? source : await source();

const findPermissionGroup = async (
  client: ApiClient,
  pattern: RegExp
): Promise<string> => {
  const groups = await client.request(
    "GET",
    "/tokens/permission_groups",
    permissionGroupSchema
  );

  const match = groups.find((group) => pattern.test(group.name));

  if (!match) {
    throw new Error(`No API token permission group matches ${pattern}.`);
  }

  return match.id;
};

/** The token resource for one R2 bucket in the default jurisdiction. */
export const bucketResource = (accountId: string, bucket: string): string =>
  `com.cloudflare.edge.r2.bucket.${accountId}_default_${bucket}`;

/** The token resource for the whole account. */
const accountResource = (accountId: string): string =>
  `com.cloudflare.api.account.${accountId}`;

/** Permission groups, by name pattern, granted on one resource. */
interface Grant {
  patterns: readonly RegExp[];
  resource: string;
}

/** Create an account-owned token with one policy per grant. */
const createToken = async (
  client: ApiClient,
  name: string,
  grants: readonly Grant[]
) => {
  const policies = [];

  for (const grant of grants) {
    const ids: string[] = [];

    for (const pattern of grant.patterns) {
      // oxlint-disable-next-line no-await-in-loop -- a handful of reads of the same list; order keeps errors readable.
      ids.push(await findPermissionGroup(client, pattern));
    }

    policies.push({
      effect: "allow",
      permission_groups: ids.map((id) => ({ id })),
      resources: { [grant.resource]: "*" },
    });
  }

  return client.request("POST", "/tokens", createdTokenSchema, {
    name,
    policies,
  });
};

/**
 * Create an account-owned token that can write objects to one bucket, and
 * derive its S3 credentials: the token id is the access key id and the
 * SHA-256 of its value is the secret. The Logpush jobs that keep files use
 * these.
 */
export const createBucketWriteCredentials = async (
  client: ApiClient,
  name: string,
  bucket: string
): Promise<S3Credentials> => {
  const token = await createToken(client, name, [
    {
      patterns: [/^Workers R2 Storage Bucket Item Write$/u],
      resource: bucketResource(client.accountId, bucket),
    },
  ]);

  return {
    accessKeyId: token.id,
    secretAccessKey: createHash("sha256").update(token.value).digest("hex"),
  };
};

const tokenListSchema = z.array(
  z.object({ id: z.string(), name: z.string() }).loose()
);

/**
 * Whether the account has a token with this exact name. The script names each
 * site's send token, so a rerun finds it instead of minting a second one.
 */
export const hasTokenNamed = async (
  client: ApiClient,
  name: string
): Promise<boolean> => {
  const tokens = await client.request(
    "GET",
    "/tokens?per_page=100",
    tokenListSchema
  );

  return tokens.some((token) => token.name === name);
};

/**
 * Create an account-owned token that can only send to Basin Pipelines
 * streams. Logpush and WordPress hold it: they can add rows but never read or
 * delete them. Cloudflare names the permission "Pipelines Send" in some
 * places and "Basin Pipelines Send" in others, so either matches.
 */
export const createPipelinesSendToken = async (
  client: ApiClient,
  name: string
): Promise<string> => {
  const token = await createToken(client, name, [
    {
      patterns: [/pipelines.*send/iu],
      resource: accountResource(client.accountId),
    },
  ]);

  return token.value;
};

/**
 * Create a token the Iceberg sinks write with: object writes on the catalog's
 * bucket only, and catalog writes on the account. Cloudflare accepts a
 * catalog write grant scoped to one bucket, but Pipelines then refuses the
 * token for a sink (error 1012, checked on Demo on 4 December 2026).
 */
export const createCatalogWriteToken = async (
  client: ApiClient,
  name: string,
  bucket: string
): Promise<string> => {
  const token = await createToken(client, name, [
    {
      patterns: [/^Workers R2 Data Catalog Write$/u],
      resource: accountResource(client.accountId),
    },
    {
      patterns: [/^Workers R2 Storage Bucket Item Write$/u],
      resource: bucketResource(client.accountId, bucket),
    },
  ]);

  return token.value;
};

/**
 * Create the token readers query with: catalog reads, object reads and
 * Basin SQL reads, on the catalog's bucket only. It cannot write anything.
 */
export const createCatalogReadToken = async (
  client: ApiClient,
  name: string,
  bucket: string
): Promise<string> => {
  const token = await createToken(client, name, [
    {
      patterns: [
        /^Workers R2 Data Catalog Read$/u,
        /^Workers R2 Storage Bucket Item Read$/u,
        /^(?:Workers )?(?:R2|Basin) SQL Read$/u,
      ],
      resource: bucketResource(client.accountId, bucket),
    },
  ]);

  return token.value;
};

/**
 * A way to get a secret that is asked only when something that needs it is
 * actually created, so a run that finds everything in place mints nothing.
 */
export type SecretSource = () => Promise<string>;

// R2 Data Catalog

const catalogSchema = z
  .object({ name: z.string().optional(), status: z.string().optional() })
  .loose();

/**
 * Turn R2 Data Catalog on for a bucket unless it is already active. This
 * uses the `/r2-catalog/` API, which Cloudflare now lists as deprecated in
 * favour of `/basin-catalog/` but still documents in full.
 */
export const ensureCatalog = async (
  client: ApiClient,
  bucket: string
): Promise<"enabled" | "exists"> => {
  const path = `/r2-catalog/${encodeURIComponent(bucket)}`;

  try {
    const catalog = await client.request("GET", path, catalogSchema);

    if (catalog.status === "active") {
      return "exists";
    }
  } catch (error) {
    if (!(error instanceof CloudflareApiError && error.status === 404)) {
      throw error;
    }
  }

  await client.request("POST", `${path}/enable`, z.unknown());
  client.log(`Enabled R2 Data Catalog on ${bucket}`);

  return "enabled";
};

// Logpush

export type LogpushScope = { account: true } | { zoneId: string };

/** Gzipped NDJSON files under a folder of an R2 bucket. */
export interface R2Target {
  bucket: string;
  /** Folder in the bucket; `{DATE}` is appended for daily folders. */
  prefix: string;
  credentials: S3CredentialsSource;
}

/** A Basin Pipelines stream's HTTP ingest endpoint. */
export interface StreamTarget {
  endpoint: string;
  token: SecretSource;
  /** The fields to send; every field the dataset has when left out. */
  fields?: readonly string[];
}

export interface LogpushJobSpec {
  name: string;
  dataset: string;
  scope: LogpushScope;
  to: R2Target | StreamTarget;
  /** A Logpush filter, as JSON text, such as the one `scriptFilter` builds. */
  filter?: string;
}

/** A Logpush filter that keeps only the named Workers' trace events. */
export const scriptFilter = (scripts: readonly string[]): string =>
  JSON.stringify({
    where: { key: "ScriptName", operator: "in", value: [...scripts] },
  });

const jobSchema = z
  .object({
    dataset: z.string().nullable().optional(),
    enabled: z.boolean().optional(),
    id: z.number(),
    name: z.string().nullable().optional(),
  })
  .loose();

const fieldsSchema = z.record(z.string(), z.unknown());

const scopePath = (scope: LogpushScope): string =>
  "zoneId" in scope ? `/zones/${encodeURIComponent(scope.zoneId)}` : "";

export const r2Destination = (
  accountId: string,
  bucket: string,
  prefix: string,
  credentials: S3Credentials
): string => {
  const query = new URLSearchParams({
    "access-key-id": credentials.accessKeyId,
    "account-id": accountId,
    "secret-access-key": credentials.secretAccessKey,
  });

  const folder = prefix.replaceAll(/^\/+|\/+$/gu, "");

  return `r2://${bucket}/${folder}/{DATE}?${query.toString()}`;
};

/**
 * A Logpush HTTP destination that posts to a stream. Logpush sends every
 * `header_*` parameter as a request header, URL-encoded with `%20` for the
 * space, so the stream sees `Authorization: Bearer <token>`.
 */
export const streamDestination = (endpoint: string, token: string): string => {
  const separator = endpoint.includes("?") ? "&" : "?";

  return `${endpoint}${separator}header_Authorization=${encodeURIComponent(`Bearer ${token}`)}`;
};

export const listLogpushJobs = (client: ApiClient, scope: LogpushScope) =>
  client.request("GET", `${scopePath(scope)}/logpush/jobs`, z.array(jobSchema));

const destinationFor = async (
  client: ApiClient,
  to: R2Target | StreamTarget
): Promise<string> =>
  "endpoint" in to
    ? streamDestination(to.endpoint, await to.token())
    : r2Destination(
        client.accountId,
        to.bucket,
        to.prefix,
        await resolveCredentials(to.credentials)
      );

/**
 * Create a Logpush job unless one with the same name exists. Into R2 it
 * sends every field the dataset has, as NDJSON; into a stream it sends the
 * named fields as one JSON array per batch, the body a stream's HTTP ingest
 * takes. Timestamps are RFC 3339.
 */
export const ensureLogpushJob = async (
  client: ApiClient,
  spec: LogpushJobSpec
): Promise<"created" | "exists"> => {
  const base = scopePath(spec.scope);
  const jobs = await listLogpushJobs(client, spec.scope);

  if (jobs.some((job) => job.name === spec.name)) {
    return "exists";
  }

  const { to } = spec;
  const toStream = "endpoint" in to;
  let fieldNames = "endpoint" in to ? to.fields : undefined;

  if (fieldNames === undefined) {
    const fields = await client.request(
      "GET",
      `${base}/logpush/datasets/${encodeURIComponent(spec.dataset)}/fields`,
      fieldsSchema
    );

    fieldNames = Object.keys(fields);
  }

  const outputOptions: RequestBody = {
    field_names: fieldNames.toSorted(),
    output_type: "ndjson",
    timestamp_format: "rfc3339",
  };

  if (toStream) {
    outputOptions.batch_prefix = "[";
    outputOptions.batch_suffix = "]";
    outputOptions.record_delimiter = ",";
  }

  const body: RequestBody = {
    dataset: spec.dataset,
    destination_conf: await destinationFor(client, to),
    enabled: true,
    name: spec.name,
    output_options: outputOptions,
  };

  if (spec.filter !== undefined) {
    body.filter = spec.filter;
  }

  await whileTokenSpreads(client, () =>
    client.request("POST", `${base}/logpush/jobs`, z.unknown(), body)
  );
  client.log(`Created Logpush job ${spec.name} (${spec.dataset})`);

  return "created";
};

/**
 * Waits between tries of a write that hands Cloudflare a token minted moments
 * before. A new token is refused for up to about a minute while it spreads:
 * on Demo (4 December 2026) a sink and a Logpush job each failed on the first
 * try with a token minted a second earlier, and succeeded a minute later.
 */
const TOKEN_SPREAD_DELAYS_MS = [5000, 10_000, 15_000, 30_000];

/**
 * Whether Cloudflare refused a write because of the token it carries. Only
 * the two refusals seen on Demo count, so a plan refusal or a bad request
 * still fails at once.
 */
const refusedForToken = (error: CloudflareApiError): boolean =>
  // Pipelines: the sink's catalog token was refused.
  error.codes.includes(1012) ||
  // Logpush: its check of the destination got a 401 or 403 back.
  (error.codes.includes(1002) && /status:\s*40[13]/u.test(error.message));

/** Run a write, and retry it while a token it carries may still be spreading. */
const whileTokenSpreads = async <T>(
  client: ApiClient,
  write: () => Promise<T>
): Promise<T> => {
  for (const delay of TOKEN_SPREAD_DELAYS_MS) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- each try waits for the last.
      return await write();
    } catch (error) {
      if (
        client.dryRun ||
        !(error instanceof CloudflareApiError) ||
        !refusedForToken(error)
      ) {
        throw error;
      }

      client.log(
        `Cloudflare refused the token; it may still be spreading. Trying again in ${delay / 1000}s.`
      );
      // oxlint-disable-next-line no-await-in-loop -- the wait is the point.
      await client.wait(delay);
    }
  }

  return write();
};

// Basin Pipelines

const namedSchema = z
  .object({
    endpoint: z.string().optional(),
    http_endpoint: z.string().optional(),
    id: z.string(),
    name: z.string(),
  })
  .loose();

const findByName = async (
  client: ApiClient,
  kind: "pipelines" | "sinks" | "streams",
  name: string
) => {
  const items = await client.request(
    "GET",
    `/pipelines/v1/${kind}?per_page=100`,
    z.array(namedSchema)
  );

  return items.find((item) => item.name === name);
};

/** Turn a provision name into a catalog namespace: hyphens become underscores. */
export const namespaceFor = (name: string): string => name.replaceAll("-", "_");

/** The names of one table's stream, sink and pipeline. */
export const tableResourceNames = (namespace: string, table: string) => ({
  pipeline: `${namespace}_${table}_pipeline`,
  sink: `${namespace}_${table}_sink`,
  stream: `${namespace}_${table}_stream`,
});

/** A stream or sink schema as a request body. */
const schemaBody = (schema: Schema): RequestBody => ({
  fields: schema.fields.map((field) => {
    const body: RequestBody = {
      name: field.name,
      required: field.required,
      type: field.type,
    };

    if (field.items) {
      body.items = { type: field.items.type };
    }

    return body;
  }),
});

export interface LogTableSpec {
  table: LogTable;
  /** The catalog namespace, from `namespaceFor`. */
  namespace: string;
  bucket: string;
  /** The schema of what the stream receives. */
  streamSchema: Schema;
  /** The pipeline SQL, given the stream's and sink's names. */
  sql: (stream: string, sink: string) => string;
  /** The catalog write token the sink uses. */
  catalogToken: SecretSource;
}

export interface LogTableResult {
  streamId: string;
  /** The HTTP ingest URL, when the API returned it. */
  endpoint?: string;
  created: ("pipeline" | "sink" | "stream")[];
}

/**
 * A typed stream that takes authenticated HTTP posts, an Iceberg sink that
 * writes the table into the catalog namespace, and the pipeline joining
 * them. Each is created only when none of its name exists. A stream's schema
 * and a pipeline's SQL cannot change once created, so an existing one is
 * left as it is: a new column is a new `_v2` table.
 */
export const ensureLogTable = async (
  client: ApiClient,
  spec: LogTableSpec
): Promise<LogTableResult> => {
  const names = tableResourceNames(spec.namespace, spec.table.name);
  const created: LogTableResult["created"] = [];

  let stream = await findByName(client, "streams", names.stream);

  if (!stream) {
    stream = await client.request(
      "POST",
      "/pipelines/v1/streams",
      namedSchema,
      {
        format: { type: "json" },
        http: { authentication: true, enabled: true },
        name: names.stream,
        schema: schemaBody(spec.streamSchema),
        worker_binding: { enabled: false },
      }
    );
    created.push("stream");
    client.log(`Created Basin stream ${names.stream}`);
  }

  if (!(await findByName(client, "sinks", names.sink))) {
    const body: RequestBody = {
      config: {
        account_id: client.accountId,
        bucket: spec.bucket,
        namespace: spec.namespace,
        rolling_policy: { interval_seconds: 300 },
        table_name: spec.table.name,
        token: await spec.catalogToken(),
      },
      format: { compression: "zstd", type: "parquet" },
      name: names.sink,
      schema: schemaBody(schemaOf(spec.table.columns)),
      type: "r2_data_catalog",
    };

    await whileTokenSpreads(client, () =>
      client.request("POST", "/pipelines/v1/sinks", z.unknown(), body)
    );
    created.push("sink");
    client.log(`Created Basin sink ${names.sink}`);
  }

  if (!(await findByName(client, "pipelines", names.pipeline))) {
    await client.request("POST", "/pipelines/v1/pipelines", z.unknown(), {
      name: names.pipeline,
      sql: spec.sql(names.stream, names.sink),
    });
    created.push("pipeline");
    client.log(`Created Basin pipeline ${names.pipeline}`);
  }

  const endpoint = stream.endpoint ?? stream.http_endpoint;

  return endpoint
    ? { created, endpoint, streamId: stream.id }
    : { created, streamId: stream.id };
};

/** The `worker_events_v1` spec: trace events in, wide event rows out. */
export const workerEventsSpec = (
  base: Omit<LogTableSpec, "sql" | "streamSchema" | "table">
): LogTableSpec => ({
  ...base,
  sql: workerEventsSql,
  streamSchema: TRACE_EVENT_SCHEMA,
  table: WORKER_EVENTS,
});

/** The `wordpress_events_v1` spec: the plugin posts rows as they land. */
export const wordpressEventsSpec = (
  base: Omit<LogTableSpec, "sql" | "streamSchema" | "table">
): LogTableSpec => ({
  ...base,
  sql: (stream, sink) => passThroughSql(WORDPRESS_EVENTS, stream, sink),
  streamSchema: schemaOf(WORDPRESS_EVENTS.columns),
  table: WORDPRESS_EVENTS,
});
