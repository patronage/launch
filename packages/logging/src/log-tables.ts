/**
 * The Log catalog's tables (ADR 0028), defined once. The stream and sink
 * schemas and the pipeline SQL are all built from these definitions, so the
 * column names here are the contract readers depend on: changing or adding a
 * typed column is a new `_v2` table, never an edit to a `_v1` one. A field
 * read from `raw` at query time needs neither.
 */

/** A Basin Pipelines field type, as the streams and sinks API spells it. */
export type ColumnType =
  | "bool"
  | "int32"
  | "int64"
  | "json"
  | "string"
  | "timestamp";

export interface Column {
  name: string;
  type: ColumnType;
  /** A row without it is dropped. Only for columns every row has. */
  required?: boolean;
}

/** Where a `worker_events_v1` column comes from. */
export type WorkerSource =
  /** A field of the Workers trace event, optionally a key inside it. */
  | { trace: string; key?: string }
  /** A path into the wide event that the Worker printed. */
  | { event: readonly string[] }
  /** The wide event line itself. */
  | { raw: true };

export interface WorkerColumn extends Column {
  from: WorkerSource;
}

export interface LogTable<TColumn extends Column = Column> {
  /** The table name in the catalog, versioned: `worker_events_v1`. */
  name: string;
  columns: readonly TColumn[];
}

const event = (
  name: string,
  type: ColumnType,
  path: readonly string[] = [name]
): WorkerColumn => ({ from: { event: path }, name, type });

/**
 * One row per Worker wide event. Only the fields most queries filter or group
 * on are typed. Every other wide event field is read from `raw` at query
 * time, with Basin SQL's `json_get_*` functions, so a new evlog field needs
 * no new table. The trace event's own fields are typed too, since `raw` does
 * not carry them.
 */
export const WORKER_EVENTS: LogTable<WorkerColumn> = {
  columns: [
    { ...event("ts", "timestamp", ["timestamp"]), required: true },
    { from: { trace: "ScriptName" }, name: "script", type: "string" },
    {
      from: { key: "Id", trace: "ScriptVersion" },
      name: "script_version",
      type: "string",
    },
    { from: { trace: "Outcome" }, name: "outcome", type: "string" },
    event("service", "string"),
    event("environment", "string"),
    event("level", "string"),
    event("status", "int32"),
    event("path", "string"),
    event("mcp_tool", "string", ["mcp", "tool"]),
    event("mcp_outcome", "string", ["mcp", "outcome"]),
    event("auth_outcome", "string", ["authentication", "outcome"]),
    { from: { raw: true }, name: "raw", required: true, type: "string" },
  ],
  name: "worker_events_v1",
};

/** One row per WordPress action or host log line, sent as is by the plugin. */
export const WORDPRESS_EVENTS: LogTable = {
  columns: [
    { name: "ts", required: true, type: "timestamp" },
    { name: "site", type: "string" },
    { name: "environment", type: "string" },
    { name: "type", required: true, type: "string" },
    { name: "request_id", type: "string" },
    { name: "method", type: "string" },
    { name: "kind", type: "string" },
    { name: "path", type: "string" },
    { name: "status", type: "int32" },
    { name: "duration_ms", type: "int64" },
    { name: "ip", type: "string" },
    { name: "user_agent", type: "string" },
    { name: "user_id", type: "int64" },
    { name: "subject_user_id", type: "int64" },
    { name: "username", type: "string" },
    { name: "object", type: "string" },
    { name: "from_value", type: "string" },
    { name: "to_value", type: "string" },
    { name: "message", type: "string" },
    { name: "file", type: "string" },
    { name: "raw", required: true, type: "string" },
  ],
  name: "wordpress_events_v1",
};

/** A field in a stream or sink schema. */
export interface SchemaField {
  name: string;
  type: ColumnType | "list";
  required: boolean;
  items?: { type: ColumnType };
}

export interface Schema {
  fields: SchemaField[];
}

/** The schema for a stream or sink whose records are these columns. */
export const schemaOf = (columns: readonly Column[]): Schema => ({
  fields: columns.map((column) => ({
    name: column.name,
    required: column.required ?? false,
    type: column.type,
  })),
});

/**
 * The worker stream's schema: the Workers trace event fields the pipeline
 * reads, as Logpush posts them. `Logs` is a list so the pipeline can unnest
 * it; each entry is one console call, `{ Level, Message: [...], TimestampMs }`,
 * kept as JSON.
 */
export const TRACE_EVENT_SCHEMA: Schema = {
  fields: [
    { name: "EventTimestampMs", required: false, type: "int64" },
    { name: "ScriptName", required: false, type: "string" },
    { name: "ScriptVersion", required: false, type: "json" },
    { name: "Outcome", required: false, type: "string" },
    { items: { type: "json" }, name: "Logs", required: false, type: "list" },
  ],
};

/** A SQL string literal. */
const literal = (value: string): string => `'${value.replaceAll("'", "''")}'`;

/** A quoted SQL identifier, for the trace event's mixed-case field names. */
const identifier = (name: string): string => `"${name.replaceAll('"', '""')}"`;

const keys = (path: readonly string[]): string => path.map(literal).join(", ");

/**
 * The expression that reads one wide event field from `line`. A missing
 * field is NULL rather than the empty string or zero the `json_get_*`
 * functions return for it.
 */
const eventReaders: Record<ColumnType, (args: string) => string> = {
  bool: (args) => `json_get_bool(${args})`,
  int32: (args) =>
    `CASE WHEN json_contains(${args}) THEN CAST(json_get_int(${args}) AS INT) END`,
  int64: (args) =>
    `CASE WHEN json_contains(${args}) THEN json_get_int(${args}) END`,
  json: (args) => `json_get_json(${args})`,
  string: (args) => `NULLIF(json_get_str(${args}), '')`,
  timestamp: (args) => `to_timestamp(json_get_str(${args}))`,
};

const eventExpression = (type: ColumnType, path: readonly string[]): string =>
  eventReaders[type](`line, ${keys(path)}`);

const indent = (items: readonly string[], spaces: number): string =>
  items.map((item) => `${" ".repeat(spaces)}${item}`).join(",\n");

type TraceSource = Extract<WorkerSource, { trace: string }>;

const traceExpression = (source: TraceSource): string =>
  source.key === undefined
    ? identifier(source.trace)
    : `json_get_str(${identifier(source.trace)}, ${literal(source.key)})`;

/**
 * The SQL for the `worker_events_v1` pipeline. Each trace event's `Logs`
 * are unnested one console call per row; the first argument of each call is
 * the printed line, and a line is kept only when it parses as a wide event
 * (it has a `timestamp` and a `method`, which evlog's standalone warning and
 * error lines lack). The typed fields then map to columns, and `raw` keeps
 * the whole line for everything else.
 */
export const workerEventsSql = (stream: string, sink: string): string => {
  const traceColumns = WORKER_EVENTS.columns.flatMap((column) =>
    "trace" in column.from ? [{ from: column.from, name: column.name }] : []
  );

  const carried = traceColumns.map((column) => column.name);

  const entries = [
    ...traceColumns.map(
      (column) => `${traceExpression(column.from)} AS ${column.name}`
    ),
    `unnest(${identifier("Logs")}) AS entry`,
  ];

  const lines = [...carried, "json_get_str(entry, 'Message', 0) AS line"];

  const select = WORKER_EVENTS.columns.map((column) => {
    const { from } = column;

    if ("trace" in from) {
      return column.name;
    }

    if ("raw" in from) {
      return `line AS ${column.name}`;
    }

    return `${eventExpression(column.type, from.event)} AS ${column.name}`;
  });

  return [
    `INSERT INTO ${sink}`,
    "WITH entries AS (",
    "  SELECT",
    indent(entries, 4),
    `  FROM ${stream}`,
    "), lines AS (",
    "  SELECT",
    indent(lines, 4),
    "  FROM entries",
    ")",
    "SELECT",
    indent(select, 2),
    "FROM lines",
    // json_contains, not json_get_str: the same json_get_str call in a column
    // and the filter makes Cloudflare's optimizer reject the pipeline with
    // "duplicate unqualified field name __common_expr_N" (Demo, 4 Dec 2026).
    "WHERE json_contains(line, 'timestamp')",
    "  AND json_contains(line, 'method')",
  ].join("\n");
};

/** The SQL for a pipeline whose stream already holds the table's rows. */
export const passThroughSql = (
  table: LogTable,
  stream: string,
  sink: string
): string =>
  [
    `INSERT INTO ${sink}`,
    `SELECT ${table.columns.map((column) => column.name).join(", ")}`,
    `FROM ${stream}`,
  ].join("\n");
