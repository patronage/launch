import {
  readBoundedBody,
  recordConnectorRequest,
  UpstreamRequestError,
} from "@patronage/mcp-core";
import type {
  ConnectorRequestRecord,
  JsonObject,
  UpstreamTelemetry,
} from "@patronage/mcp-core";
import { z } from "zod";

import type { LogsEnv } from "./env";

// One SQL query against one Log catalog, through Cloudflare Basin SQL
// (formerly R2 SQL). The request is the one Cloudflare documents at
// https://developers.cloudflare.com/basin-sql/query-data/ :
//
//   POST https://api.sql.cloudflarestorage.com/api/v1/accounts/{ACCOUNT_ID}/basin-sql/query/{BUCKET_NAME}
//   Authorization: Bearer <token>
//   { "query": "SELECT * FROM namespace.table_name limit 10;" }
//
// The docs do not show the response. Wrangler's own client (`wrangler basin
// sql query`, wrangler 4.164) also sends `warehouse`, `<account id>_<bucket>`,
// and reads `{ success, errors: [{ code, message }], result: { schema:
// [{ name }], rows: [{ column: value }], metrics: { bytes_scanned,
// files_scanned } } }`, which is what this module parses.
//
// Limits, from https://developers.cloudflare.com/basin-sql/reference/limitations-best-practices/
// and https://developers.cloudflare.com/basin-sql/sql-reference/ : read-only
// (INSERT, UPDATE, DELETE and DDL are refused), one bucket per query, LIMIT
// 500 when a query has none, and no LIMIT above 10,000.

export const BASIN_SQL_ORIGIN = "https://api.sql.cloudflarestorage.com";

// Basin's own ceiling. A query is never answered with more; the connector
// cuts anything past it and says so rather than trust that.
export const MAX_ROWS = 10_000;

// What Basin applies to a query without a LIMIT.
export const DEFAULT_LIMIT = 500;

// A response larger than this is refused rather than handed to the script:
// ten thousand rows of `raw` wide events would not fit a run anyway.
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export const MAX_QUERY_LENGTH = 20_000;

const TIMEOUT_MS = 30_000;

const MAX_ERROR_LENGTH = 300;

const ACCOUNT_ID = /^[a-f0-9]{32}$/u;
const BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u;
const NAMESPACE = /^[a-z][a-z0-9_]{0,62}$/u;

export interface LogsCatalog {
  accountId: string;
  bucket: string;
  namespace: string;
  token: string;
}

const setting = (value: string | undefined): string => value?.trim() ?? "";

export const logsConfigured = (env: LogsEnv): boolean =>
  Boolean(
    setting(env.LOGS_CATALOG_ACCOUNT_ID) &&
    setting(env.LOGS_CATALOG_BUCKET) &&
    setting(env.LOGS_CATALOG_NAMESPACE) &&
    setting(env.LOGS_READ_TOKEN)
  );

// The settings, checked before any request is made, so a typo reads as the
// setting it is and never as a Basin error. The token's value is never named.
export const logsCatalog = (env: LogsEnv): LogsCatalog => {
  const accountId = setting(env.LOGS_CATALOG_ACCOUNT_ID);
  const bucket = setting(env.LOGS_CATALOG_BUCKET);
  const namespace = setting(env.LOGS_CATALOG_NAMESPACE);
  const token = setting(env.LOGS_READ_TOKEN);

  if (!token) {
    throw new UpstreamRequestError("LOGS_READ_TOKEN is not configured");
  }

  if (!ACCOUNT_ID.test(accountId)) {
    throw new UpstreamRequestError(
      "LOGS_CATALOG_ACCOUNT_ID must be a 32-character Cloudflare account id"
    );
  }

  if (!BUCKET.test(bucket)) {
    throw new UpstreamRequestError(
      "LOGS_CATALOG_BUCKET must be an R2 bucket name"
    );
  }

  if (!NAMESPACE.test(namespace)) {
    throw new UpstreamRequestError(
      "LOGS_CATALOG_NAMESPACE must be lowercase letters, digits and underscores"
    );
  }

  return { accountId, bucket, namespace, token };
};

export const basinQueryUrl = (catalog: LogsCatalog): URL =>
  new URL(
    `/api/v1/accounts/${catalog.accountId}/basin-sql/query/${catalog.bucket}`,
    BASIN_SQL_ORIGIN
  );

const cellSchema = z.json();

const successSchema = z.object({
  result: z
    .object({
      metrics: z
        .object({
          bytes_scanned: z.number().optional(),
          files_scanned: z.number().optional(),
        })
        .loose()
        .optional(),
      rows: z.array(z.record(z.string(), cellSchema)).default([]),
      schema: z.array(z.object({ name: z.string() }).loose()).default([]),
    })
    .loose(),
  success: z.literal(true),
});

const failureSchema = z.object({
  errors: z
    .array(
      z
        .object({
          code: z.union([z.number(), z.string()]).optional(),
          message: z.string().optional(),
        })
        .loose()
    )
    .default([]),
  success: z.literal(false),
});

const answerSchema = z.discriminatedUnion("success", [
  successSchema,
  failureSchema,
]);

type BasinAnswer = z.infer<typeof answerSchema>;

type BasinSuccess = z.infer<typeof successSchema>["result"];

type BasinError = z.infer<typeof failureSchema>["errors"][number];

export interface LogsQueryResult {
  // Column names in the order Basin returned them.
  columns: string[];
  // How many rows came back, after the cap.
  rowCount: number;
  rows: JsonObject[];
  // True when the rows were cut at `MAX_ROWS`. A query without a LIMIT is
  // answered with at most `DEFAULT_LIMIT` rows and is not flagged: ask with
  // COUNT(*) to know a total.
  truncated: boolean;
  bytesScanned?: number;
  filesScanned?: number;
}

interface Refusal {
  code?: string;
  message: string;
}

const bounded = (text: string): string =>
  text.length > MAX_ERROR_LENGTH ? `${text.slice(0, MAX_ERROR_LENGTH)}…` : text;

const refusal = (errors: BasinError[]): Refusal => {
  if (errors.length === 0) {
    return { message: "Basin SQL refused the query" };
  }

  const text = errors
    .map((error) =>
      [error.code, error.message]
        .filter((part) => part !== undefined)
        .join(": ")
    )
    .join("; ");

  const result: Refusal = {
    message: `Basin SQL refused the query: ${bounded(text)}`,
  };

  const code = errors[0]?.code;

  if (code !== undefined) {
    result.code = String(code);
  }

  return result;
};

const statusMessage = (status: number): string | undefined => {
  if (status === 401 || status === 403) {
    return "Basin SQL refused LOGS_READ_TOKEN: it needs Basin SQL read and catalog read on this bucket";
  }

  if (status === 429) {
    return "Basin SQL is rate limiting this account; try again shortly";
  }

  if (status >= 500) {
    return `Basin SQL failed (HTTP ${status}); a large scan can time out, so narrow the time range`;
  }

  return undefined;
};

// Basin's answer, or nothing for a body that is not JSON in Basin's shape.
const readAnswer = (body: Uint8Array): BasinAnswer | undefined => {
  try {
    const parsed = answerSchema.safeParse(
      JSON.parse(new TextDecoder().decode(body))
    );

    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};

const toResult = ({ metrics, rows, schema }: BasinSuccess): LogsQueryResult => {
  const kept = rows.slice(0, MAX_ROWS);

  const result: LogsQueryResult = {
    columns: schema.map((column) => column.name),
    rowCount: kept.length,
    rows: kept,
    truncated: rows.length > MAX_ROWS,
  };

  if (metrics?.bytes_scanned !== undefined) {
    result.bytesScanned = metrics.bytes_scanned;
  }

  if (metrics?.files_scanned !== undefined) {
    result.filesScanned = metrics.files_scanned;
  }

  return result;
};

const sendQuery = (catalog: LogsCatalog, url: URL, query: string) =>
  fetch(url, {
    body: JSON.stringify({
      query,
      warehouse: `${catalog.accountId}_${catalog.bucket}`,
    }),
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${catalog.token}`,
      "Content-Type": "application/json",
    },
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

const unreadableBody = (error: Error, status: number): UpstreamRequestError => {
  if (error.message.includes("size limit")) {
    return new UpstreamRequestError(
      `Basin SQL's answer is over ${MAX_RESPONSE_BYTES / 1024 / 1024} MiB: select fewer columns (leave out raw) or lower the LIMIT`
    );
  }

  return new UpstreamRequestError(
    statusMessage(status) ?? "Basin SQL request failed"
  );
};

/**
 * Runs one query against the catalog with the read token and returns its
 * rows, at most `MAX_ROWS` of them. The wide event records the request, its
 * status and how many rows came back: never the SQL, never a row.
 */
export const runLogsQuery = async (
  catalog: LogsCatalog,
  query: string,
  telemetry: UpstreamTelemetry
): Promise<LogsQueryResult> => {
  const url = basinQueryUrl(catalog);
  const startedAt = Date.now();
  let status = 0;

  const record = (
    outcome: "error" | "ok",
    detail: Partial<Refusal> & { rows?: number } = {}
  ): void => {
    const request: ConnectorRequestRecord = {
      connector: "logs",
      durationMs: Date.now() - startedAt,
      method: "POST",
      outcome,
      status,
      url,
    };

    if (detail.code !== undefined) {
      request.errorCode = detail.code;
    }

    if (detail.rows !== undefined) {
      request.rows = detail.rows;
    }

    recordConnectorRequest(telemetry, request);
  };

  let response: Response;

  try {
    response = await sendQuery(catalog, url, query);
  } catch {
    record("error");
    throw new UpstreamRequestError("Basin SQL request failed");
  }

  ({ status } = response);

  let body: Uint8Array;

  try {
    body = await readBoundedBody(response, {
      label: "Basin SQL",
      maxBytes: MAX_RESPONSE_BYTES,
    });
  } catch (error) {
    record("error");
    throw unreadableBody(
      error instanceof Error ? error : new Error("unreadable"),
      status
    );
  }

  const answer = readAnswer(body);

  if (answer?.success && response.ok) {
    const result = toResult(answer.result);
    record("ok", { rows: result.rowCount });

    return result;
  }

  const refused =
    answer && !answer.success ? refusal(answer.errors) : undefined;

  record("error", refused ?? {});

  throw new UpstreamRequestError(
    statusMessage(status) ??
      refused?.message ??
      (response.ok
        ? "Basin SQL returned an unexpected response"
        : `Basin SQL refused the query (HTTP ${status})`)
  );
};
