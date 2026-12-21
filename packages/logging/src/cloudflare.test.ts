import { describe, expect, it, vi } from "vitest";

import {
  apiClient,
  createCatalogReadToken,
  createCatalogWriteToken,
  ensureBucket,
  ensureCatalog,
  ensureLogpushJob,
  ensureLogTable,
  namespaceFor,
  r2Destination,
  scriptFilter,
  schemaOf,
  streamDestination,
  tableResourceNames,
  WORDPRESS_EVENTS,
  wordpressEventsSpec,
  workerEventsSpec,
} from "./cloudflare.ts";

interface Call {
  method: string;
  path: string;
  body?: unknown;
}

type Route = (
  call: Call
) => { status?: number; code?: number; result?: unknown } | undefined;

const fakeApi = (route: Route) => {
  const calls: Call[] = [];

  const fetchImpl: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));

    const call: Call = {
      method: init?.method ?? "GET",
      path: url.pathname.replace("/client/v4", "") + url.search,
    };

    if (init?.body !== undefined && init.body !== null) {
      call.body = JSON.parse(String(init.body));
    }

    calls.push(call);
    const answer = route(call) ?? { result: null };
    const status = answer.status ?? 200;

    return Promise.resolve(
      Response.json(
        status < 400
          ? { errors: [], result: answer.result, success: true }
          : {
              errors: [{ code: answer.code ?? 10_006, message: "refused" }],
              success: false,
            },
        { status }
      )
    );
  };

  return {
    calls,
    client: apiClient({
      accountId: "acct",
      apiToken: "token",
      fetch: fetchImpl,
      log: () => {},
      wait: () => Promise.resolve(),
    }),
  };
};

const credentials = { accessKeyId: "key", secretAccessKey: "secret" };

describe(ensureBucket, () => {
  it("creates the bucket when it is missing", async () => {
    const { calls, client } = fakeApi((call) =>
      call.method === "GET" ? { status: 404 } : { result: {} }
    );

    await expect(ensureBucket(client, "demo-logs")).resolves.toBe("created");
    expect(calls.at(-1)).toStrictEqual({
      body: { name: "demo-logs" },
      method: "POST",
      path: "/accounts/acct/r2/buckets",
    });
  });

  it("leaves an existing bucket alone", async () => {
    const { calls, client } = fakeApi(() => ({
      result: { name: "demo-logs" },
    }));

    await expect(ensureBucket(client, "demo-logs")).resolves.toBe("exists");
    expect(calls).toHaveLength(1);
  });
});

describe(ensureLogpushJob, () => {
  const toBucket = {
    bucket: "demo-logs",
    credentials,
    prefix: "logpush/audit_logs_v2",
  };

  const spec = {
    dataset: "audit_logs_v2",
    name: "demo-audit-logs-v2",
    scope: { account: true } as const,
    to: toBucket,
  };

  it("creates a job with every field, as NDJSON into R2", async () => {
    const { calls, client } = fakeApi((call) => {
      if (call.path.endsWith("/logpush/jobs") && call.method === "GET") {
        return { result: [] };
      }

      if (call.path.endsWith("/fields")) {
        return { result: { ActorEmail: "", When: "" } };
      }

      return { result: {} };
    });

    await expect(ensureLogpushJob(client, spec)).resolves.toBe("created");

    const create = calls.at(-1);

    expect(create?.method).toBe("POST");
    expect(create?.path).toBe("/accounts/acct/logpush/jobs");
    expect(create?.body).toMatchObject({
      dataset: "audit_logs_v2",
      destination_conf: r2Destination(
        "acct",
        "demo-logs",
        toBucket.prefix,
        credentials
      ),
      enabled: true,
      output_options: {
        field_names: ["ActorEmail", "When"],
        output_type: "ndjson",
      },
    });
  });

  it("sends a filter when the spec has one", async () => {
    const { calls, client } = fakeApi((call) =>
      call.method === "GET" && call.path.endsWith("/jobs")
        ? { result: [] }
        : { result: {} }
    );

    await ensureLogpushJob(client, {
      ...spec,
      dataset: "workers_trace_events",
      filter: scriptFilter(["demo-web", "demo-cms"]),
    });

    expect(calls.at(-1)?.body).toMatchObject({
      filter:
        '{"where":{"key":"ScriptName","operator":"in","value":["demo-web","demo-cms"]}}',
    });
  });

  it("skips a job that already exists by name", async () => {
    const { calls, client } = fakeApi(() => ({
      result: [{ id: 1, name: "demo-audit-logs-v2" }],
    }));

    await expect(ensureLogpushJob(client, spec)).resolves.toBe("exists");
    expect(calls).toHaveLength(1);
  });

  it("asks a credentials source only when it creates the job", async () => {
    const existing = fakeApi(() => ({
      result: [{ id: 1, name: "demo-audit-logs-v2" }],
    }));

    const source = vi.fn<() => Promise<typeof credentials>>(() =>
      Promise.resolve(credentials)
    );

    await ensureLogpushJob(existing.client, {
      ...spec,
      to: { ...toBucket, credentials: source },
    });

    expect(source).not.toHaveBeenCalled();

    const empty = fakeApi((call) =>
      call.method === "GET" && call.path.endsWith("/jobs")
        ? { result: [] }
        : { result: {} }
    );

    await ensureLogpushJob(empty.client, {
      ...spec,
      to: { ...toBucket, credentials: source },
    });

    expect(source).toHaveBeenCalledOnce();
  });

  it("posts named fields to a stream as a JSON array, with the token as a header", async () => {
    const { calls, client } = fakeApi((call) =>
      call.method === "GET" && call.path.endsWith("/jobs")
        ? { result: [] }
        : { result: {} }
    );

    await ensureLogpushJob(client, {
      dataset: "workers_trace_events",
      name: "demo-worker-events-v1",
      scope: { account: true },
      to: {
        endpoint: "https://abc.ingest.cloudflare.com",
        fields: ["ScriptName", "Logs"],
        token: () => Promise.resolve("send-token"),
      },
    });

    expect(calls.some((call) => call.path.endsWith("/fields"))).toBeFalsy();
    expect(calls.at(-1)?.body).toMatchObject({
      dataset: "workers_trace_events",
      destination_conf:
        "https://abc.ingest.cloudflare.com?header_Authorization=Bearer%20send-token",
      output_options: {
        batch_prefix: "[",
        batch_suffix: "]",
        field_names: ["Logs", "ScriptName"],
        output_type: "ndjson",
        record_delimiter: ",",
      },
    });
  });

  it("uses the zone path for zone datasets", async () => {
    const { calls, client } = fakeApi((call) =>
      call.method === "GET" && call.path.endsWith("/jobs")
        ? { result: [] }
        : { result: {} }
    );

    await ensureLogpushJob(client, {
      ...spec,
      dataset: "http_requests",
      scope: { zoneId: "zone1" },
    });

    expect(
      calls.every((call) => call.path.startsWith("/zones/zone1/"))
    ).toBeTruthy();
  });
});

describe(r2Destination, () => {
  it("builds a daily R2 destination with the credentials", () => {
    expect(r2Destination("acct", "b", "/logpush/x/", credentials)).toBe(
      "r2://b/logpush/x/{DATE}?access-key-id=key&account-id=acct&secret-access-key=secret"
    );
  });
});

describe(streamDestination, () => {
  it("encodes the bearer token as an Authorization header parameter", () => {
    expect(streamDestination("https://s.example.com", "a b+c")).toBe(
      "https://s.example.com?header_Authorization=Bearer%20a%20b%2Bc"
    );
    expect(streamDestination("https://s.example.com?x=1", "t")).toBe(
      "https://s.example.com?x=1&header_Authorization=Bearer%20t"
    );
  });
});

describe(ensureCatalog, () => {
  it("enables the catalog when the bucket has none", async () => {
    const { calls, client } = fakeApi((call) =>
      call.method === "GET" ? { status: 404 } : { result: {} }
    );

    await expect(ensureCatalog(client, "demo-logs")).resolves.toBe("enabled");
    expect(calls.at(-1)).toMatchObject({
      method: "POST",
      path: "/accounts/acct/r2-catalog/demo-logs/enable",
    });
  });

  it("enables an inactive catalog", async () => {
    const { client } = fakeApi((call) =>
      call.method === "GET" ? { result: { status: "inactive" } } : {}
    );

    await expect(ensureCatalog(client, "demo-logs")).resolves.toBe("enabled");
  });

  it("leaves an active catalog alone", async () => {
    const { calls, client } = fakeApi(() => ({
      result: { name: "acct_demo-logs", status: "active" },
    }));

    await expect(ensureCatalog(client, "demo-logs")).resolves.toBe("exists");
    expect(calls).toHaveLength(1);
  });
});

describe("catalog tokens", () => {
  const groups = [
    { id: "pg-cat-w", name: "Workers R2 Data Catalog Write" },
    { id: "pg-cat-r", name: "Workers R2 Data Catalog Read" },
    { id: "pg-obj-w", name: "Workers R2 Storage Bucket Item Write" },
    { id: "pg-obj-r", name: "Workers R2 Storage Bucket Item Read" },
    { id: "pg-sql-r", name: "Workers R2 SQL Read" },
  ];

  const tokenApi = () =>
    fakeApi((call) =>
      call.method === "GET"
        ? { result: groups }
        : { result: { id: "t1", value: "secret" } }
    );

  it("scopes the catalog write token's object writes to the bucket, and its catalog writes to the account", async () => {
    const { calls, client } = tokenApi();

    await expect(
      createCatalogWriteToken(client, "demo writer", "demo-logs")
    ).resolves.toBe("secret");
    expect(calls.at(-1)?.body).toStrictEqual({
      name: "demo writer",
      policies: [
        {
          effect: "allow",
          permission_groups: [{ id: "pg-cat-w" }],
          resources: { "com.cloudflare.api.account.acct": "*" },
        },
        {
          effect: "allow",
          permission_groups: [{ id: "pg-obj-w" }],
          resources: {
            "com.cloudflare.edge.r2.bucket.acct_default_demo-logs": "*",
          },
        },
      ],
    });
  });

  it("gives the read token reads only, on the bucket", async () => {
    const { calls, client } = tokenApi();

    await createCatalogReadToken(client, "demo reader", "demo-logs");

    expect(calls.at(-1)?.body).toMatchObject({
      policies: [
        {
          permission_groups: [
            { id: "pg-cat-r" },
            { id: "pg-obj-r" },
            { id: "pg-sql-r" },
          ],
          resources: {
            "com.cloudflare.edge.r2.bucket.acct_default_demo-logs": "*",
          },
        },
      ],
    });
  });
});

describe(namespaceFor, () => {
  it("turns hyphens into underscores", () => {
    expect(namespaceFor("demo-site")).toBe("demo_site");
    expect(tableResourceNames("demo_site", "worker_events_v1")).toStrictEqual({
      pipeline: "demo_site_worker_events_v1_pipeline",
      sink: "demo_site_worker_events_v1_sink",
      stream: "demo_site_worker_events_v1_stream",
    });
  });
});

/** Answers like Cloudflare, with `sink` deciding each sink POST's answer. */
const tableApi = (
  sink: () => { status?: number; code?: number } = () => ({})
) =>
  fakeApi((call) => {
    if (call.method === "GET") {
      return { result: [] };
    }

    if (call.path.endsWith("/sinks")) {
      return { result: {}, ...sink() };
    }

    if (call.path.includes("/streams")) {
      return {
        result: {
          endpoint: "https://abc.ingest.cloudflare.com",
          id: "abc",
          name: "demo_worker_events_v1_stream",
        },
      };
    }

    return { result: {} };
  });

describe(ensureLogTable, () => {
  it("creates a typed stream, an Iceberg sink and the pipeline", async () => {
    const { calls, client } = tableApi();

    const result = await ensureLogTable(
      client,
      workerEventsSpec({
        bucket: "demo-logs",
        catalogToken: () => Promise.resolve("catalog-token"),
        namespace: "demo",
      })
    );

    expect(result).toStrictEqual({
      created: ["stream", "sink", "pipeline"],
      endpoint: "https://abc.ingest.cloudflare.com",
      streamId: "abc",
    });

    const posts = calls.filter((call) => call.method === "POST");

    expect(posts.map((call) => call.path)).toStrictEqual([
      "/accounts/acct/pipelines/v1/streams",
      "/accounts/acct/pipelines/v1/sinks",
      "/accounts/acct/pipelines/v1/pipelines",
    ]);
    expect(posts[0]?.body).toMatchObject({
      http: { authentication: true, enabled: true },
      name: "demo_worker_events_v1_stream",
      schema: {
        fields: expect.arrayContaining([
          {
            items: { type: "json" },
            name: "Logs",
            required: false,
            type: "list",
          },
        ]),
      },
    });
    expect(posts[1]?.body).toMatchObject({
      config: {
        account_id: "acct",
        bucket: "demo-logs",
        namespace: "demo",
        table_name: "worker_events_v1",
        token: "catalog-token",
      },
      format: { type: "parquet" },
      name: "demo_worker_events_v1_sink",
      type: "r2_data_catalog",
    });
    expect(posts[2]?.body).toMatchObject({
      name: "demo_worker_events_v1_pipeline",
      sql: expect.stringContaining("INSERT INTO demo_worker_events_v1_sink"),
    });
  });

  it("retries a sink Cloudflare refuses while its new token spreads", async () => {
    const answers = [{ code: 1012, status: 400 }, {}];
    const { calls, client } = tableApi(() => answers.shift() ?? {});

    const result = await ensureLogTable(
      client,
      workerEventsSpec({
        bucket: "demo-logs",
        catalogToken: () => Promise.resolve("catalog-token"),
        namespace: "demo",
      })
    );

    expect(result?.created).toStrictEqual(["stream", "sink", "pipeline"]);
    expect(
      calls.filter(
        (call) => call.method === "POST" && call.path.endsWith("/sinks")
      )
    ).toHaveLength(2);
  });

  it("doesn't retry a sink refused for another reason", async () => {
    const { calls, client } = tableApi(() => ({ code: 1004, status: 400 }));

    await expect(
      ensureLogTable(
        client,
        workerEventsSpec({
          bucket: "demo-logs",
          catalogToken: () => Promise.resolve("catalog-token"),
          namespace: "demo",
        })
      )
    ).rejects.toThrow(/sinks failed: 1004/u);
    expect(
      calls.filter(
        (call) => call.method === "POST" && call.path.endsWith("/sinks")
      )
    ).toHaveLength(1);
  });

  it("gives the WordPress stream the table's own schema", async () => {
    const { calls, client } = tableApi();

    await ensureLogTable(
      client,
      wordpressEventsSpec({
        bucket: "demo-logs",
        catalogToken: () => Promise.resolve("catalog-token"),
        namespace: "demo",
      })
    );

    const [stream, sink] = calls.filter((call) => call.method === "POST");

    expect(stream?.body).toMatchObject({
      name: "demo_wordpress_events_v1_stream",
    });
    expect(stream?.body).toMatchObject({
      schema: schemaOf(WORDPRESS_EVENTS.columns),
    });
    expect(sink?.body).toMatchObject({
      schema: schemaOf(WORDPRESS_EVENTS.columns),
    });
  });

  it("creates nothing and asks for no token when all three exist", async () => {
    const names = tableResourceNames("demo", "worker_events_v1");

    const { calls, client } = fakeApi((call) => ({
      result: [
        { id: "1", name: names.stream },
        { id: "2", name: names.sink },
        { id: "3", name: names.pipeline },
      ].filter((item) => call.path.includes(item.name.split("_").at(-1) ?? "")),
    }));

    const token = vi.fn<() => Promise<string>>(() => Promise.resolve("t"));

    const result = await ensureLogTable(
      client,
      workerEventsSpec({
        bucket: "demo-logs",
        catalogToken: token,
        namespace: "demo",
      })
    );

    expect(result.created).toStrictEqual([]);
    expect(calls.every((call) => call.method === "GET")).toBeTruthy();
    expect(token).not.toHaveBeenCalled();
  });
});

describe("dry run", () => {
  it("sends no writes", async () => {
    const calls: string[] = [];

    const client = apiClient({
      accountId: "acct",
      apiToken: "token",
      dryRun: true,
      fetch: (_input, init) => {
        calls.push(init?.method ?? "GET");

        return Promise.resolve(
          Response.json(
            { errors: [{ code: 1, message: "missing" }], success: false },
            { status: 404 }
          )
        );
      },
      log: () => {},
    });

    await ensureBucket(client, "demo-logs");

    expect(calls).toStrictEqual(["GET"]);
  });
});
