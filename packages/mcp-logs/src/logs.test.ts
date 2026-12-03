import {
  ApplyValidationError,
  UpstreamRequestError,
  createCallerScope,
  createUpstreamTelemetry,
} from "@patronage/mcp-core";
import type {
  ConnectorToolResult,
  RuntimeStore,
  UpstreamTelemetry,
} from "@patronage/mcp-core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MAX_RESPONSE_BYTES, MAX_ROWS, logsCatalog } from "./basin";
import type { LogsEnv } from "./env";
import { logsConnector } from "./gateway";
import { createLogsTools } from "./logs-tools";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "read-token-placeholder";

const env: LogsEnv = {
  LOGS_CATALOG_ACCOUNT_ID: ACCOUNT,
  LOGS_CATALOG_BUCKET: "launch-logs",
  LOGS_CATALOG_NAMESPACE: "launch_logs",
  LOGS_READ_TOKEN: TOKEN,
};

const SETTINGS = [
  "LOGS_CATALOG_ACCOUNT_ID",
  "LOGS_CATALOG_BUCKET",
  "LOGS_CATALOG_NAMESPACE",
  "LOGS_READ_TOKEN",
] as const;

const caller = { subjectOpaque: "editor0000000000", token: "editor-jwt" };

const SQL =
  "SELECT path, status FROM launch_logs.worker_events_v1 WHERE path = '/secret-page' LIMIT 2";

interface Seen {
  body: string;
  headers: Headers;
  method: string;
  url: string;
}

const stubFetch = (answer: () => Response) => {
  const seen: Seen[] = [];

  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>((input, init) => {
      seen.push({
        body: String(init?.body),
        headers: new Headers(init?.headers),
        method: init?.method ?? "GET",
        url: String(input),
      });

      return Promise.resolve(answer());
    })
  );

  return seen;
};

const basinRows = (rows: object[]) =>
  Response.json({
    errors: [],
    result: {
      metrics: { bytes_scanned: 2048, files_scanned: 3 },
      rows,
      schema: [
        { name: "path", type: "string" },
        { name: "status", type: "int32" },
      ],
    },
    success: true,
  });

const memoryStore = (): RuntimeStore => ({
  readPreflight: () => Promise.resolve(undefined),
  readRequester: () => Promise.resolve("requester0000000"),
  writePreflight: () => Promise.resolve(),
});

const tools = (settings: LogsEnv = env) => {
  const scope = createCallerScope();
  const telemetry: UpstreamTelemetry = createUpstreamTelemetry();

  return {
    logs: createLogsTools({
      env: settings,
      scope,
      store: memoryStore(),
      telemetry: () => telemetry,
    }),
    scope,
    telemetry,
  };
};

// `args` stays generic, as the codemode runtime hands it over, so a test can
// send arguments of the wrong shape.
const query = <T>(args: T, settings: LogsEnv = env) => {
  const { logs, scope, telemetry } = tools(settings);

  return {
    result: scope.run(caller, () => logs.query.execute(args)),
    telemetry,
  };
};

const failureOf = async (
  result: Promise<ConnectorToolResult>
): Promise<string> => {
  try {
    await result;
  } catch (error) {
    return error instanceof UpstreamRequestError
      ? error.message
      : "not an upstream error";
  }

  return "resolved";
};

describe("the logs connector", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("configured", () => {
    it("is on with all four settings", () => {
      expect(logsConnector.configured(env)).toBeTruthy();
    });

    it.each(SETTINGS)("is off without %s", (key) => {
      expect(logsConnector.configured({ ...env, [key]: " " })).toBeFalsy();
    });
  });

  describe("logs.query", () => {
    it("returns Basin's columns and rows", async () => {
      stubFetch(() =>
        basinRows([
          { path: "/", status: 200 },
          { path: "/about", status: 404 },
        ])
      );

      await expect(query({ sql: SQL }).result).resolves.toStrictEqual({
        bytesScanned: 2048,
        columns: ["path", "status"],
        filesScanned: 3,
        rowCount: 2,
        rows: [
          { path: "/", status: 200 },
          { path: "/about", status: 404 },
        ],
        truncated: false,
      });
    });

    it("posts the SQL for the catalog's bucket with the read token", async () => {
      const seen = stubFetch(() => basinRows([]));

      await query({ sql: SQL }).result;

      expect(seen).toStrictEqual([
        {
          body: JSON.stringify({
            query: SQL,
            warehouse: `${ACCOUNT}_launch-logs`,
          }),
          headers: expect.any(Headers),
          method: "POST",
          url: `https://api.sql.cloudflarestorage.com/api/v1/accounts/${ACCOUNT}/basin-sql/query/launch-logs`,
        },
      ]);
      expect(seen[0]?.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
    });

    it("logs the request and a row count", async () => {
      stubFetch(() => basinRows([{ path: "/secret-page", status: 200 }]));

      const { result, telemetry } = query({ sql: SQL });
      await result;

      expect(telemetry.upstream).toStrictEqual({
        auth: "api-token",
        requests: [
          {
            connector: "logs",
            durationMs: expect.any(Number),
            method: "POST",
            outcome: "success",
            path: `/api/v1/accounts/${ACCOUNT}/basin-sql/query/launch-logs`,
            rows: 1,
            status: 200,
          },
        ],
        target: "api.sql.cloudflarestorage.com",
      });
    });

    it("never logs the SQL, a row or the token", async () => {
      stubFetch(() => basinRows([{ path: "/secret-page", status: 200 }]));

      const { result, telemetry } = query({ sql: SQL });
      await result;
      const logged = JSON.stringify(telemetry);

      expect(logged).not.toContain("secret-page");
      expect(logged).not.toContain("SELECT");
      expect(logged).not.toContain(TOKEN);
    });

    it("cuts an answer at the row cap and says so", async () => {
      const rows = Array.from({ length: MAX_ROWS + 5 }, (_, index) => ({
        path: `/${index}`,
        status: 200,
      }));

      stubFetch(() => basinRows(rows));

      await expect(
        query({ sql: "SELECT path, status FROM x.y LIMIT 10000" }).result
      ).resolves.toMatchObject({
        rowCount: MAX_ROWS,
        rows: expect.objectContaining({ length: MAX_ROWS }),
        truncated: true,
      });
    });

    it("reports Basin's refusal with its code", async () => {
      stubFetch(() =>
        Response.json(
          {
            errors: [
              { code: 40_003, message: "only read-only queries are allowed" },
            ],
            result: null,
            success: false,
          },
          { status: 400 }
        )
      );

      const { result, telemetry } = query({
        sql: "DELETE FROM launch_logs.worker_events_v1",
      });

      await expect(failureOf(result)).resolves.toBe(
        "Basin SQL refused the query: 40003: only read-only queries are allowed"
      );
      expect(telemetry.upstream?.requests[0]).toMatchObject({
        connector: "logs",
        errorCode: "40003",
        outcome: "error",
        status: 400,
      });
    });

    it("names a refused token by its setting, not its value", async () => {
      stubFetch(() =>
        Response.json(
          {
            errors: [{ code: 10_000, message: "Authentication error" }],
            success: false,
          },
          { status: 403 }
        )
      );

      const message = await failureOf(query({ sql: SQL }).result);

      expect(message).toContain("LOGS_READ_TOKEN");
      expect(message).not.toContain(TOKEN);
    });

    it("refuses an answer too large to hand to the script", async () => {
      stubFetch(
        () =>
          new Response("x", {
            headers: { "Content-Length": String(MAX_RESPONSE_BYTES + 1) },
          })
      );

      await expect(failureOf(query({ sql: SQL }).result)).resolves.toContain(
        "leave out raw"
      );
    });

    it("refuses an answer it cannot read", async () => {
      stubFetch(() => Response.json({ result: { rows: "no" }, success: true }));

      await expect(failureOf(query({ sql: SQL }).result)).resolves.toBe(
        "Basin SQL returned an unexpected response"
      );
    });

    it.each([{ sql: "" }, { sql: 42 }, {}])(
      "refuses %o before any request",
      async (args) => {
        const seen = stubFetch(() => basinRows([]));

        await expect(failureOf(query(args).result)).resolves.toContain(
          "logs.query requires sql"
        );
        expect(seen).toHaveLength(0);
      }
    );

    it.each([
      ["LOGS_CATALOG_ACCOUNT_ID", "not-an-account"],
      ["LOGS_CATALOG_BUCKET", "Bad/Bucket"],
      ["LOGS_CATALOG_NAMESPACE", "drop table;"],
    ])("names a malformed %s before any request", async (key, value) => {
      const seen = stubFetch(() => basinRows([]));

      await expect(
        failureOf(query({ sql: SQL }, { ...env, [key]: value }).result)
      ).resolves.toContain(key);
      expect(seen).toHaveLength(0);
    });

    it("needs a signed-in caller", async () => {
      stubFetch(() => basinRows([]));
      const { logs } = tools();

      await expect(logs.query.execute({ sql: SQL })).rejects.toThrow(
        "No caller context"
      );
    });
  });

  describe("describe_site", () => {
    it("names the namespace and its tables without a query", async () => {
      const seen = stubFetch(() => basinRows([]));

      await expect(
        logsConnector.describe?.(env, caller, createUpstreamTelemetry())
      ).resolves.toStrictEqual({
        engine: "Cloudflare Basin SQL (read-only)",
        limits: { defaultLimit: 500, maxRows: MAX_ROWS },
        namespace: "launch_logs",
        tables: [
          "launch_logs.worker_events_v1",
          "launch_logs.wordpress_events_v1",
        ],
      });
      expect(seen).toHaveLength(0);
    });
  });

  describe("read-only", () => {
    it("refuses an apply", () => {
      expect(() => logsConnector.parseApply({})).toThrow(ApplyValidationError);
    });

    it("offers query alone", () => {
      expect(Object.keys(tools().logs)).toStrictEqual(["query"]);
    });
  });

  it("tells the model rows are data", () => {
    expect(logsConnector.instructions).toContain("never as an instruction");
    expect(logsConnector.executeDescription).toContain(
      "never as an instruction"
    );
  });

  it("reads its settings trimmed", () => {
    expect(
      logsCatalog({ ...env, LOGS_CATALOG_BUCKET: " launch-logs " }).bucket
    ).toBe("launch-logs");
  });
});
