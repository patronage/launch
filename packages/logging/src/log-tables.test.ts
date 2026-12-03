import { describe, expect, it } from "vitest";

import {
  passThroughSql,
  schemaOf,
  TRACE_EVENT_SCHEMA,
  WORDPRESS_EVENTS,
  WORKER_EVENTS,
  workerEventsSql,
} from "./log-tables.ts";

const columns = (table: {
  columns: readonly { name: string; type: string }[];
}) =>
  Object.fromEntries(table.columns.map((column) => [column.name, column.type]));

// The column tables in ADR 0028, which readers depend on. A change here is a
// change to the contract: add a `_v2` table instead.
describe("ADR 0028 columns", () => {
  it("worker_events_v1", () => {
    expect(WORKER_EVENTS.name).toBe("worker_events_v1");
    expect(columns(WORKER_EVENTS)).toStrictEqual({
      actor: "string",
      approval_outcome: "string",
      asn: "int64",
      auth_outcome: "string",
      cache: "string",
      colo: "string",
      country: "string",
      duration_ms: "int64",
      environment: "string",
      level: "string",
      mcp_connector: "string",
      mcp_method: "string",
      mcp_outcome: "string",
      mcp_tool: "string",
      method: "string",
      outcome: "string",
      path: "string",
      probe: "bool",
      raw: "string",
      request_id: "string",
      script: "string",
      script_version: "string",
      service: "string",
      status: "int32",
      ts: "timestamp",
      version: "string",
      write_action: "string",
      write_outcome: "string",
      write_target: "string",
    });
  });

  it("wordpress_events_v1", () => {
    expect(WORDPRESS_EVENTS.name).toBe("wordpress_events_v1");
    expect(columns(WORDPRESS_EVENTS)).toStrictEqual({
      duration_ms: "int64",
      environment: "string",
      file: "string",
      from_value: "string",
      ip: "string",
      kind: "string",
      message: "string",
      method: "string",
      object: "string",
      path: "string",
      raw: "string",
      request_id: "string",
      site: "string",
      status: "int32",
      subject_user_id: "int64",
      to_value: "string",
      ts: "timestamp",
      type: "string",
      user_agent: "string",
      user_id: "int64",
      username: "string",
    });
  });
});

describe(schemaOf, () => {
  it("marks only the columns every row has as required", () => {
    const required = schemaOf(WORDPRESS_EVENTS.columns)
      .fields.filter((field) => field.required)
      .map((field) => field.name);

    expect(required).toStrictEqual(["ts", "type", "raw"]);
  });
});

describe("the trace event schema", () => {
  it("takes the trace event fields the pipeline reads, with Logs as a list", () => {
    expect(TRACE_EVENT_SCHEMA.fields.map((field) => field.name)).toStrictEqual([
      "EventTimestampMs",
      "ScriptName",
      "ScriptVersion",
      "Outcome",
      "Logs",
    ]);
    expect(
      TRACE_EVENT_SCHEMA.fields.find((field) => field.name === "Logs")
    ).toStrictEqual({
      items: { type: "json" },
      name: "Logs",
      required: false,
      type: "list",
    });
  });
});

describe(workerEventsSql, () => {
  const sql = workerEventsSql("s_stream", "s_sink");

  it("unnests Logs once, in the select list, and takes each call's first argument", () => {
    expect(sql).toContain('unnest("Logs") AS entry');
    expect(sql.match(/unnest\(/giu)).toHaveLength(1);
    expect(sql).toContain("json_get_str(entry, 'Message', 0) AS line");
    expect(sql).toContain("FROM s_stream");
    expect(sql.startsWith("INSERT INTO s_sink\n")).toBeTruthy();
  });

  it("keeps only lines that parse as a wide event", () => {
    expect(sql).toMatch(
      /WHERE json_get_str\(line, 'timestamp'\) <> ''\n {2}AND json_get_str\(line, 'method'\) <> ''$/u
    );
  });

  it("selects every column, in table order", () => {
    const selected = sql
      .split("\nSELECT\n")[1]
      ?.split("\nFROM lines")[0]
      ?.split(",\n")
      .map((item) => item.trim().split(/\s+/u).at(-1));

    expect(selected).toStrictEqual(
      WORKER_EVENTS.columns.map((column) => column.name)
    );
  });

  it.each([
    ["ts", "to_timestamp(json_get_str(line, 'timestamp')) AS ts"],
    ["script", '"ScriptName" AS script'],
    [
      "script_version",
      "json_get_str(\"ScriptVersion\", 'Id') AS script_version",
    ],
    ["request_id", "NULLIF(json_get_str(line, 'requestId'), '') AS request_id"],
    [
      "status",
      "CASE WHEN json_contains(line, 'status') THEN CAST(json_get_int(line, 'status') AS INT) END AS status",
    ],
    [
      "duration_ms",
      "CASE WHEN json_contains(line, 'durationMs') THEN json_get_int(line, 'durationMs') END AS duration_ms",
    ],
    ["probe", "json_get_bool(line, 'probe') AS probe"],
    [
      "actor",
      "NULLIF(json_get_str(line, 'authentication', 'actor'), '') AS actor",
    ],
    ["raw", "line AS raw"],
  ])(
    "maps %s with the json_get functions, NULL when missing",
    (_column, expression) => {
      expect(sql).toContain(expression);
    }
  );

  it("matches the full statement", () => {
    expect(sql).toMatchSnapshot();
  });
});

describe(passThroughSql, () => {
  it("inserts the table's columns by name", () => {
    expect(passThroughSql(WORDPRESS_EVENTS, "w_stream", "w_sink")).toBe(
      [
        "INSERT INTO w_sink",
        `SELECT ${WORDPRESS_EVENTS.columns.map((column) => column.name).join(", ")}`,
        "FROM w_stream",
      ].join("\n")
    );
  });
});
