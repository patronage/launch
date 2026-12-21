// Runs the provisioning script end to end against an in-memory Cloudflare
// API: the global fetch is replaced, so nothing reaches the network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The fields of a request body the fake reads or the tests check. */
interface SentBody {
  config?: { namespace?: string; table_name?: string; token?: string };
  dataset?: string;
  destination_conf?: string;
  filter?: string;
  name?: string;
  sql?: string;
}

interface Job extends SentBody {
  id: number;
}

interface Named extends SentBody {
  endpoint?: string;
  id: string;
  name: string;
}

type BasinKind = "pipelines" | "sinks" | "streams";

interface Write {
  method: string;
  path: string;
}

interface FakeOptions {
  /** Logpush datasets the account's plan refuses. */
  refuse?: string[];
}

const API_PREFIX = "/client/v4";
const ACCOUNT = "/accounts/acct";

const ok = <Result>(result: Result) =>
  Response.json({ errors: [], result, success: true });

const fail = (status: number, code: number, message: string) =>
  Response.json({ errors: [{ code, message }], success: false }, { status });

const isBasinKind = (kind: string | undefined): kind is BasinKind =>
  kind === "pipelines" || kind === "sinks" || kind === "streams";

/** A stateful fake of the R2, token, Logpush and Pipelines endpoints. */
const fakeCloudflare = (options: FakeOptions = {}) => {
  const { refuse = [] } = options;
  const buckets = new Set<string>();
  const catalogs = new Set<string>();
  const jobs = new Map<string, Job[]>();

  const basin = new Map<BasinKind, Named[]>([
    ["pipelines", []],
    ["sinks", []],
    ["streams", []],
  ]);

  const tokens: string[] = [];
  const writes: Write[] = [];

  let nextId = 1;

  const newId = () => {
    const id = nextId;
    nextId += 1;

    return id;
  };

  const r2AndTokens = (method: string, path: string, body: SentBody) => {
    if (method === "GET" && path.startsWith(`${ACCOUNT}/r2/buckets/`)) {
      const name = decodeURIComponent(path.split("/").at(-1) ?? "");

      return buckets.has(name)
        ? ok({ name })
        : fail(404, 10_006, "bucket not found");
    }

    if (method === "POST" && path === `${ACCOUNT}/r2/buckets`) {
      buckets.add(body.name ?? "");

      return ok({});
    }

    const catalog =
      /^\/accounts\/acct\/r2-catalog\/(?<bucket>[^/]+)(?<enable>\/enable)?$/u.exec(
        path
      )?.groups;

    if (catalog?.bucket) {
      if (method === "POST" && catalog.enable) {
        catalogs.add(catalog.bucket);

        return ok({ id: "cat", name: `acct_${catalog.bucket}` });
      }

      return catalogs.has(catalog.bucket)
        ? ok({ status: "active" })
        : fail(404, 40_401, "catalog not found");
    }

    if (path === `${ACCOUNT}/tokens/permission_groups`) {
      return ok([
        { id: "pg-r2", name: "Workers R2 Storage Bucket Item Write" },
        { id: "pg-r2-read", name: "Workers R2 Storage Bucket Item Read" },
        { id: "pg-cat-w", name: "Workers R2 Data Catalog Write" },
        { id: "pg-cat-r", name: "Workers R2 Data Catalog Read" },
        { id: "pg-sql", name: "Workers R2 SQL Read" },
        { id: "pg-send", name: "Pipelines Send" },
      ]);
    }

    if (method === "GET" && path === `${ACCOUNT}/tokens`) {
      return ok(
        tokens.map((tokenName, index) => ({ id: `t${index}`, name: tokenName }))
      );
    }

    if (method === "POST" && path === `${ACCOUNT}/tokens`) {
      tokens.push(body.name ?? "");
      const id = `token-${newId()}`;

      return ok({ id, value: `value-${id}` });
    }

    return null;
  };

  const logpush = (method: string, path: string, body: SentBody) => {
    const match = /^(?<scope>.*)\/logpush\/(?<rest>.*)$/u.exec(path)?.groups;

    if (!match) {
      return null;
    }

    const { rest = "", scope = "" } = match;
    const list = jobs.get(scope) ?? [];
    jobs.set(scope, list);

    if (rest.endsWith("/fields")) {
      return ok({ EventTimestampMs: "int", Outcome: "string" });
    }

    if (method === "GET") {
      return ok(list);
    }

    if (refuse.includes(body.dataset ?? "")) {
      return fail(403, 1004, "dataset not allowed on this plan");
    }

    list.push({ ...body, id: newId() });

    return ok({});
  };

  const pipelines = (method: string, path: string, body: SentBody) => {
    const kind = /^\/accounts\/acct\/pipelines\/v1\/(?<kind>\w+)$/u.exec(path)
      ?.groups?.kind;

    if (!isBasinKind(kind)) {
      return null;
    }

    const items = basin.get(kind) ?? [];

    if (method === "GET") {
      return ok(items);
    }

    const item: Named = {
      ...body,
      id: `${kind}-${newId()}`,
      name: body.name ?? "",
    };

    if (kind === "streams") {
      item.endpoint = `https://${item.id}.ingest.example.com`;
    }

    items.push(item);

    return ok(item);
  };

  const fetchImpl = (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = new URL(String(input)).pathname.replace(API_PREFIX, "");

    // SAFETY: the client only ever sends JSON-encoded request bodies.
    const body: SentBody = init?.body ? JSON.parse(String(init.body)) : {};

    if (method !== "GET") {
      writes.push({ method, path });
    }

    return Promise.resolve(
      r2AndTokens(method, path, body) ??
        logpush(method, path, body) ??
        pipelines(method, path, body) ??
        fail(404, 7003, `no route ${method} ${path}`)
    );
  };

  vi.stubGlobal("fetch", fetchImpl);

  const jobNames = () => [...jobs.values()].flat().map((job) => job.name);

  const names = (kind: BasinKind) =>
    (basin.get(kind) ?? []).map((item) => item.name);

  const items = (kind: BasinKind) => basin.get(kind) ?? [];

  return { buckets, catalogs, items, jobNames, jobs, names, tokens, writes };
};

describe("provision-logging script", () => {
  let printed: string[] = [];
  let errors: string[] = [];
  const originalArgv = process.argv;

  /** Import the script fresh, as `node scripts/provision-logging.ts ...args` would run it. */
  const runScript = async (args: string[]) => {
    printed = [];
    errors = [];
    process.exitCode = undefined;
    process.argv = ["node", "provision-logging.ts", ...args];
    vi.resetModules();

    await import("./provision-logging.ts");

    return {
      errors: errors.join("\n"),
      exitCode: process.exitCode,
      output: printed.join("\n"),
    };
  };

  beforeEach(() => {
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "test-token");
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "acct");
    vi.stubEnv("LOGS_R2_ACCESS_KEY_ID", "");
    vi.stubEnv("LOGS_R2_SECRET_ACCESS_KEY", "");
    vi.stubEnv("LOGS_PIPELINES_SEND_TOKEN", "");
    vi.stubEnv("LOGS_CATALOG_WRITE_TOKEN", "");
    vi.stubEnv("LOGS_READ_TOKEN", "");
    vi.spyOn(console, "log").mockImplementation((line: string) => {
      printed.push(line);
    });
    vi.spyOn(console, "error").mockImplementation((line: string) => {
      errors.push(line);
    });
  });

  afterEach(() => {
    process.argv = originalArgv;
    process.exitCode = undefined;
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("creates the catalog, the worker table and its Logpush job, and the file jobs", async () => {
    const api = fakeCloudflare();

    const result = await runScript(["--name", "demo-site", "--zone", "zone-1"]);

    expect({
      buckets: [...api.buckets],
      catalogs: [...api.catalogs],
      exitCode: result.exitCode,
      pipelines: api.names("pipelines"),
      sinks: api.names("sinks"),
      streams: api.names("streams"),
    }).toStrictEqual({
      buckets: ["demo-site-logs"],
      catalogs: ["demo-site-logs"],
      exitCode: undefined,
      pipelines: ["demo_site_worker_events_v1_pipeline"],
      sinks: ["demo_site_worker_events_v1_sink"],
      streams: ["demo_site_worker_events_v1_stream"],
    });
    expect(api.items("sinks")[0]?.config).toMatchObject({
      namespace: "demo_site",
      table_name: "worker_events_v1",
    });
    expect(api.items("pipelines")[0]?.sql).toContain('unnest("Logs")');
    expect(api.jobNames()).toStrictEqual([
      "demo-site-worker-events-v1",
      "demo-site-audit-logs-v2",
      "demo-site-access-requests",
      "demo-site-http-requests",
      "demo-site-firewall-events",
    ]);
    expect(api.jobs.get("/zones/zone-1")?.[0]).toMatchObject({
      dataset: "http_requests",
    });
  });

  it("points the worker job at the worker stream with the send token", async () => {
    const api = fakeCloudflare();

    const { output } = await runScript(["--name", "demo"]);

    const [workerJob] = api.jobs.get(ACCOUNT) ?? [];
    const endpoint = api.items("streams")[0]?.endpoint;

    const sendToken = /LOGS_PIPELINES_SEND_TOKEN=(?<token>\S+)/u.exec(output)
      ?.groups?.token;

    expect(workerJob?.dataset).toBe("workers_trace_events");
    expect(sendToken).toMatch(/^value-token-/u);
    expect(workerJob?.destination_conf).toBe(
      `${endpoint}?header_Authorization=Bearer%20${sendToken}`
    );
  });

  it("mints each token once, only for what it creates, and prints it", async () => {
    const api = fakeCloudflare();

    const { output } = await runScript(["--name", "demo", "--zone", "zone-1"]);

    expect(api.tokens).toStrictEqual([
      "demo logs catalog writer",
      "demo logs sender",
      "demo logs writer",
      "demo logs reader",
    ]);
    expect(api.items("sinks")[0]?.config?.token).toMatch(/^value-token-/u);
    expect(output).toContain("LOGS_CATALOG_WRITE_TOKEN=value-token-");
    expect(output).toContain("LOGS_R2_ACCESS_KEY_ID=token-");
    expect(output).toMatch(/LOGS_READ_TOKEN=value-token-\d+/u);
  });

  it("prints the settings the logs connector needs", async () => {
    fakeCloudflare();

    const { output } = await runScript(["--name", "demo-site"]);

    expect(output).toContain("LOGS_CATALOG_ACCOUNT_ID=acct");
    expect(output).toContain("LOGS_CATALOG_BUCKET=demo-site-logs");
    expect(output).toContain("LOGS_CATALOG_NAMESPACE=demo_site");
  });

  it("creates nothing and mints no token on a second run", async () => {
    const api = fakeCloudflare();
    const args = ["--name", "demo", "--zone", "zone-1", "--wordpress"];

    await runScript(args);
    api.writes.length = 0;
    const second = await runScript(args);

    expect(api.writes).toStrictEqual([]);
    expect(second.exitCode).toBeUndefined();
    expect(second.output).not.toContain("Created ");

    for (const line of [
      "R2 bucket demo-logs: exists",
      "R2 Data Catalog on demo-logs: exists",
      "Table demo.worker_events_v1: exists",
      "Table demo.wordpress_events_v1: exists",
      "Logpush demo-worker-events-v1: exists",
      "LOGS_READ_TOKEN=<the LOGS_READ_TOKEN printed when it was created>",
    ]) {
      expect(second.output).toContain(line);
    }
  });

  it("mints a new read token on request", async () => {
    const api = fakeCloudflare();

    await runScript(["--name", "demo"]);
    api.tokens.length = 0;
    const { output } = await runScript(["--name", "demo", "--read-token"]);

    expect(api.tokens).toStrictEqual(["demo logs reader"]);
    expect(output).toMatch(/LOGS_READ_TOKEN=value-token-\d+/u);
  });

  it("creates the WordPress table, and asks for each site before minting a token", async () => {
    const api = fakeCloudflare();

    const { output } = await runScript(["--name", "demo-site", "--wordpress"]);

    expect(api.names("streams")).toStrictEqual([
      "demo_site_worker_events_v1_stream",
      "demo_site_wordpress_events_v1_stream",
    ]);
    expect(api.items("pipelines")[1]?.sql).toMatch(
      /^INSERT INTO demo_site_wordpress_events_v1_sink\nSELECT ts, site, .*, raw\nFROM demo_site_wordpress_events_v1_stream$/u
    );

    const wordpressEndpoint = api.items("streams")[1]?.endpoint ?? "";

    expect(output).toContain(`WordPress stream endpoint: ${wordpressEndpoint}`);
    expect(output).toContain("Pass --wordpress-site <host>");
    expect(api.tokens.filter((token) => token.includes(": "))).toStrictEqual(
      []
    );
  });

  it("gives each WordPress site its own send token, apart from the Logpush job's", async () => {
    const api = fakeCloudflare();

    const { output } = await runScript([
      "--name",
      "demo",
      "--wordpress-site",
      "cms.demo.example",
      "--wordpress-site",
      "blog.demo.example",
    ]);

    expect(api.tokens).toStrictEqual(
      expect.arrayContaining([
        "demo logs sender",
        "demo logs sender: cms.demo.example",
        "demo logs sender: blog.demo.example",
      ])
    );

    const wordpressEndpoint = api.items("streams")[1]?.endpoint ?? "";

    expect(output).toContain(`PATRONAGE_LOGGING_ENDPOINT=${wordpressEndpoint}`);
    expect(output).toContain("PATRONAGE_LOGGING_SITE=cms.demo.example");
    expect(output).toContain("PATRONAGE_LOGGING_SITE=blog.demo.example");

    const siteTokens = [
      ...output.matchAll(/PATRONAGE_LOGGING_TOKEN=(?<token>\S+)/gu),
    ].map((match) => match.groups?.token);

    expect(new Set(siteTokens).size).toBe(2);
  });

  it("leaves a site's existing token alone on a rerun", async () => {
    const api = fakeCloudflare();
    const args = ["--name", "demo", "--wordpress-site", "cms.demo.example"];

    await runScript(args);
    const minted = api.tokens.length;
    const { output } = await runScript(args);

    expect(api.tokens).toHaveLength(minted);
    expect(output).toContain(
      'PATRONAGE_LOGGING_TOKEN=<the token "demo logs sender: cms.demo.example" printed when it was created; to rotate it, delete it and run again>'
    );
  });

  it("refuses a site that is not a host name", async () => {
    fakeCloudflare();

    await expect(
      runScript([
        "--name",
        "demo",
        "--wordpress-site",
        "https://cms.demo.example/",
      ])
    ).rejects.toThrow(/pass the site's host/u);
  });

  it("reuses tokens passed in instead of minting them", async () => {
    const api = fakeCloudflare();
    vi.stubEnv("LOGS_R2_ACCESS_KEY_ID", "supplied-key");
    vi.stubEnv("LOGS_R2_SECRET_ACCESS_KEY", "supplied-secret");
    vi.stubEnv("LOGS_PIPELINES_SEND_TOKEN", "supplied-send");
    vi.stubEnv("LOGS_CATALOG_WRITE_TOKEN", "supplied-catalog");
    vi.stubEnv("LOGS_READ_TOKEN", "supplied-read");

    const { output } = await runScript(["--name", "demo", "--wordpress"]);

    const [workerJob, auditJob] = api.jobs.get(ACCOUNT) ?? [];

    expect({
      audit: auditJob?.destination_conf?.includes("access-key-id=supplied-key"),
      sink: api.items("sinks")[0]?.config?.token,
      tokens: api.tokens,
      worker: workerJob?.destination_conf?.endsWith("Bearer%20supplied-send"),
    }).toStrictEqual({
      audit: true,
      sink: "supplied-catalog",
      tokens: [],
      worker: true,
    });
    expect(output).toContain(
      "LOGS_READ_TOKEN=<the LOGS_READ_TOKEN you passed>"
    );
    expect(output).not.toContain("supplied-");
  });

  it("keeps only the named Workers and skips account-wide logs on a shared account", async () => {
    const api = fakeCloudflare();

    await runScript([
      "--name",
      "demo",
      "--no-account-logs",
      "--script",
      "demo-web",
      "--script",
      "demo-cms",
    ]);

    const accountJobs = api.jobs.get(ACCOUNT) ?? [];

    expect(accountJobs.map((job) => job.name)).toStrictEqual([
      "demo-worker-events-v1",
    ]);
    expect(JSON.parse(accountJobs[0]?.filter ?? "null")).toStrictEqual({
      where: {
        key: "ScriptName",
        operator: "in",
        value: ["demo-web", "demo-cms"],
      },
    });
    expect(api.tokens).not.toContain("demo logs writer");
  });

  it("leaves an ADR 0016 job of the same provision name alone", async () => {
    const api = fakeCloudflare();
    api.jobs.set(ACCOUNT, [
      {
        dataset: "workers_trace_events",
        id: 99,
        name: "demo-workers-trace-events",
      },
    ]);

    await runScript(["--name", "demo", "--no-account-logs"]);

    expect(api.jobNames()).toStrictEqual([
      "demo-workers-trace-events",
      "demo-worker-events-v1",
    ]);
  });

  it("reports a job the plan refuses, still runs the rest and exits with an error", async () => {
    const api = fakeCloudflare({ refuse: ["audit_logs_v2"] });

    const result = await runScript(["--name", "demo"]);

    expect(api.jobNames()).toStrictEqual([
      "demo-worker-events-v1",
      "demo-access-requests",
    ]);
    expect(result.errors).toContain("Logpush demo-audit-logs-v2: skipped");
    expect(result.errors).toContain("1 step(s) skipped:");
    expect(result.exitCode).toBe(1);
  });

  it("sends no writes on a dry run", async () => {
    const api = fakeCloudflare();

    await runScript([
      "--name",
      "demo",
      "--wordpress",
      "--zone",
      "z",
      "--dry-run",
    ]);

    expect(api.writes).toStrictEqual([]);
  });

  it("refuses a name that is not lowercase letters, digits and hyphens", async () => {
    const api = fakeCloudflare();

    await expect(runScript(["--name", "Demo Site"])).rejects.toThrow(
      "Pass --name: lowercase letters, digits and hyphens."
    );
    expect(api.writes).toStrictEqual([]);
  });
});
