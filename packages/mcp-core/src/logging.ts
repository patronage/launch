import type { AuditableLogger, DrainContext, RedactConfig } from "evlog";
import { initWorkersLogger, withEvlog } from "evlog/workers";
import type {
  EvlogWorkersOptions,
  WorkerExecutionContext,
} from "evlog/workers";
import { z } from "zod";

import type { BatchReceipt, OperationReceipt } from "./apply";
import type { GatewayEnv } from "./env";
import type { ExecuteResult } from "./run";

const MAX_PATH = 128;

// The version the MCP server reports in its handshake and every wide event
// carries. Kept equal to this package's version; a test checks it.
export const SERVICE_VERSION = "0.3.1";

const REDACTION: RedactConfig = {
  paths: [
    "**.authorization",
    "**.body",
    "**.content",
    "**.cookie",
    "**.headers",
    "**.password",
    "**.query",
    "**.secret",
    "**.token",
  ],
};

export type AuthenticationOutcome =
  | "allowed"
  | "challenged"
  | "denied"
  | "pending";

// `challenged` and `denied` mirror the Access result for a request that never
// reached the MCP handler, so `error` is left for failures of signed-in calls.
export type McpOutcome =
  | "challenged"
  | "denied"
  | "error"
  | "not_found"
  | "pending"
  | "success";

export type StreamOutcome =
  | "cancelled"
  | "completed"
  | "errored"
  | "not_started"
  | "not_streamed"
  | "pending";

export interface UpstreamRequestEvent {
  // The connector that made the request (`wp`, `payload`, `logs`).
  connector?: string;
  durationMs: number;
  errorCode?: string;
  method: "DELETE" | "GET" | "HEAD" | "PATCH" | "POST" | "PUT" | "OTHER";
  outcome: "error" | "success";
  path: string;
  // How many rows a query answered with, for a connector that reads rows
  // (`logs`). A count only: the rows themselves never reach the wide event.
  rows?: number;
  status: number;
}

export const upstreamActorSchema = z.object({
  id: z.number().int().positive(),
  slug: z
    .string()
    .min(1)
    .max(60)
    .refine((value) =>
      [...value].every((character) => {
        const point = character.codePointAt(0) ?? 0;

        return point > 31 && point !== 127;
      })
    ),
});

export type UpstreamActor = z.infer<typeof upstreamActorSchema>;

// The wide event's whole record of one request's CMS traffic. It is also
// what the Durable Object hands back over RPC, because the Worker is no longer
// the side that makes the requests: nothing here is a body, a token, or a
// query string, and `truncated` counts the records a busy run dropped rather
// than growing the event without bound.
export interface UpstreamRequestLog {
  actor?: UpstreamActor;
  // How the first request was signed: the editor's forwarded Access JWT for a
  // CMS, or the deployment's own API token for a read-only connector such as
  // `logs`.
  auth: "access-jwt" | "api-token";
  requests: UpstreamRequestEvent[];
  target: string;
  truncated?: number;
}

export interface McpWideEvent {
  // The Worker's name, so the event's own field agrees with Workers Logs'
  // `$metadata.service`. Set from `WORKER_NAME`; `launch-mcp` without it.
  service?: string;
  // The deployment the event came from (`production`, `preview`), from
  // `DEPLOYMENT_ENVIRONMENT`. Overrides evlog's own default, which knows only
  // that it runs on Workers.
  environment?: string;
  approval?: {
    actor?: string;
    approverOpaque?: string;
    decision?: "approve" | "reject";
    executionId?: string;
    outcome: "approved" | "denied" | "not_required";
    source?: string;
    targets?: string[];
    upstreamActor?: UpstreamActor;
  };
  authentication: {
    actor: string;
    outcome: AuthenticationOutcome;
    reason?: string;
  };
  deployment: {
    environment: string;
  };
  // The agent feedback channel. Ids, enums and statuses only: the report's own
  // text never reaches the wide event.
  feedback?: {
    action: "list" | "queue" | "read" | "submit" | "update";
    category?: string;
    id?: string;
    status?: string;
    tool?: string;
  };
  http: {
    outcome: "client_error" | "server_error" | "success";
    status: number;
    stream: {
      outcome: StreamOutcome;
    };
  };
  // Absent on a request that never reached `/mcp` (a scanner probe).
  mcp?: {
    // The connector or connectors the call used, by sandbox global (`wp`,
    // `payload`, `emdash`, `logs`): sorted, de-duplicated and comma-joined
    // when there are several, as in `logs,wp`. Absent on a call that reached
    // no connector. Read from `worker_events_v1.raw` (ADR 0028).
    connector?: string;
    durationMs?: number;
    // The class name of a failure whose message the caller was not given. It
    // is the only trace of what went wrong, and a class name carries no
    // upstream text.
    errorName?: string;
    // The JSON-RPC method of the message, or of each message in a batch, so
    // `initialize`, `tools/list` and `resources/read` can be told apart.
    method?: string;
    methods?: string[];
    outcome: McpOutcome;
    // The resource a `resources/read` asked for: a `ui://` identifier, never
    // user data.
    resource?: string;
    tool?: string;
    // Set only once a request reaches the MCP handler.
    transport?: "streamable-http";
  };
  plugin?: {
    download?: {
      durationMs: number;
      outcome: "error" | "success";
      package: string;
      version: string;
    };
  };
  response?: {
    complete: boolean;
    payloadBytes: number;
    returnedItems: number;
  };
  run?: {
    // How a paused run was offered to a person: what the client said it can
    // render, and whether the inline card was armed with a one-time token. The
    // approval URL is named on every paused result, so it is not recorded.
    approval?: {
      card: "armed" | "not_armed" | "not_offered";
      clientApps: "absent" | "advertised" | "unknown";
    };
    executionId?: string;
    pausedOn?: string;
    status: "complete" | "error" | "paused";
    toolCalls: number;
  };
  upstream?: UpstreamRequestLog;
  write?: {
    action: string;
    changed?: number;
    conflict?: number;
    durationMs?: number;
    failed?: number;
    normalized?: number;
    outcome: "denied" | "error" | "success";
    target: string;
    targets?: string[];
    unchanged?: number;
  };
}

export type McpRequestLogger<TConsumer extends object = Record<never, never>> =
  AuditableLogger<McpWideEvent & { consumer?: TConsumer }>;

export interface ConsumerWriteEvent {
  approval: NonNullable<McpWideEvent["approval"]>;
  write: NonNullable<McpWideEvent["write"]>;
}

export type PluginDownloadEvent = NonNullable<
  NonNullable<McpWideEvent["plugin"]>["download"]
>;

type McpRequestHandler<TConsumer extends object, E extends GatewayEnv> = (
  request: Request,
  env: E,
  ctx: WorkerExecutionContext,
  log: McpRequestLogger<TConsumer>
) => Promise<Response> | Response;

export interface McpLoggingOptions {
  drain?: (context: DrainContext) => Promise<void> | void;
}

initWorkersLogger({
  env: {
    environment: "cloudflare-workers",
    service: "launch-mcp",
    version: SERVICE_VERSION,
  },
  redact: REDACTION,
});

const httpOutcome = (status: number): McpWideEvent["http"]["outcome"] => {
  if (status >= 500) {
    return "server_error";
  }

  return status >= 400 ? "client_error" : "success";
};

const boundedTarget = (value: string): string => {
  let target = value;

  if (/^https?:\/\//iu.test(value)) {
    try {
      target = new URL(value).pathname;
    } catch {
      return "unknown";
    }
  }

  const withoutQuery = target.split(/[?#]/u, 1)[0] || "unknown";

  return withoutQuery.length > MAX_PATH
    ? `${withoutQuery.slice(0, MAX_PATH)}…`
    : withoutQuery;
};

export const recordPluginDownload = <TConsumer extends object>(
  log: McpRequestLogger<TConsumer>,
  download: PluginDownloadEvent
): void => {
  log.set({ plugin: { download } });
};

export const recordConsumerWrite = <TConsumer extends object>(
  log: McpRequestLogger<TConsumer>,
  event: ConsumerWriteEvent
): void => {
  const target = boundedTarget(event.write.target);

  const actor =
    event.approval.actor ?? log.getContext().authentication?.actor ?? "unknown";

  log.set({
    approval: event.approval,
    write: { ...event.write, target },
  });

  const audit = {
    action: event.write.action,
    actor: { id: actor, type: "user" as const },
    target: { id: target, type: "cms" },
  };

  if (event.write.outcome === "denied") {
    log.audit.deny("write_denied", audit);

    return;
  }

  log.audit({
    ...audit,
    outcome: event.write.outcome === "success" ? "success" : "failure",
  });
};

const MAX_CONNECTOR_NAME = 32;
const CONNECTOR_NAME = /^[a-z][a-z0-9_]*$/u;

// The names already on the event and the ones given, as one sorted,
// comma-joined string. A name that is not a plain sandbox global is dropped,
// so nothing but a connector's own name reaches the column.
export const joinConnectors = (
  current: string | undefined,
  names: Iterable<string>
): string | undefined => {
  const all = new Set(current ? current.split(",") : []);

  for (const name of names) {
    if (name.length <= MAX_CONNECTOR_NAME && CONNECTOR_NAME.test(name)) {
      all.add(name);
    }
  }

  return all.size > 0 ? [...all].toSorted().join(",") : undefined;
};

// Adds to `mcp.connector` rather than replacing it: one request can run code
// against two connectors, and evlog would otherwise keep only the last set.
export const recordConnectors = <TConsumer extends object>(
  log: McpRequestLogger<TConsumer>,
  names: Iterable<string>
): void => {
  const connector = joinConnectors(log.getContext().mcp?.connector, names);

  if (connector) {
    log.set({ mcp: { connector } });
  }
};

// The Durable Object makes every CMS request now, so the records reach
// the wide event over RPC rather than from `wpFetch` in this process. Evlog
// merges arrays, so two RPCs in one HTTP request contribute both their records.
export const recordUpstreamRequests = <TConsumer extends object>(
  log: McpRequestLogger<TConsumer>,
  upstream: UpstreamRequestLog | undefined
): void => {
  if (upstream) {
    log.set({ upstream });
    recordConnectors(
      log,
      upstream.requests.flatMap((request) =>
        request.connector ? [request.connector] : []
      )
    );
  }
};

export const recordRun = <TConsumer extends object>(
  log: McpRequestLogger<TConsumer>,
  result: ExecuteResult
): void => {
  recordConnectors(
    log,
    (result.status === "paused" ? result.pending : result.calls).map(
      (call) => call.connector
    )
  );

  if (result.status === "paused") {
    const [first] = result.pending;

    const run: NonNullable<McpWideEvent["run"]> = {
      executionId: result.executionId,
      status: "paused",
      toolCalls: result.pending.length,
    };

    if (first) {
      run.pausedOn = `${first.connector}.${first.method}`;
    }

    log.set({ run });

    return;
  }

  const run: NonNullable<McpWideEvent["run"]> = {
    status: result.status,
    toolCalls: result.calls.length,
  };

  if (result.executionId) {
    run.executionId = result.executionId;
  }

  log.set({ run });

  // The tool call answered, but the script failed: count it as a failed call,
  // so a report that groups by mcp.outcome sees it. run.status keeps the
  // detail.
  if (result.status === "error") {
    log.set({ mcp: { outcome: "error" } });
  }
};

export const recordApprovalSurface = <TConsumer extends object>(
  log: McpRequestLogger<TConsumer>,
  clientApps: "absent" | "advertised" | "unknown",
  state: { status: string } | undefined
): void => {
  let card: "armed" | "not_armed" | "not_offered" = "not_offered";

  if (state) {
    card = state.status === "pending" ? "armed" : "not_armed";
  }

  log.set({ run: { approval: { card, clientApps } } });
};

export const recordApprovalDecision = <TConsumer extends object>(
  log: McpRequestLogger<TConsumer>,
  event: {
    approverOpaque: string;
    decision: "approve" | "reject";
    executionId: string;
    source?: "approval_page" | "mcp_app";
  }
): void => {
  log.set({
    approval: {
      actor: event.approverOpaque,
      approverOpaque: event.approverOpaque,
      decision: event.decision,
      executionId: event.executionId,
      outcome: event.decision === "approve" ? "approved" : "denied",
      source: event.source ?? "approval_page",
    },
  });
};

// A write on a deployment that does not hold writes for Approval: nobody was
// asked, so there is no decision and no surface to name, only who wrote.
export const recordApprovalNotRequired = <TConsumer extends object>(
  log: McpRequestLogger<TConsumer>,
  event: { actorOpaque: string; executionId: string }
): void => {
  log.set({
    approval: {
      actor: event.actorOpaque,
      executionId: event.executionId,
      outcome: "not_required",
    },
  });
};

// A receipt never carries field values on the wide event, only the counts a
// dashboard needs: how many operations landed, were no-ops, failed, hit a
// conflict, or landed with a CMS-normalised value.
export const recordWriteReceipt = <TConsumer extends object>(
  log: McpRequestLogger<TConsumer>,
  receipt: BatchReceipt
): void => {
  const count = (status: OperationReceipt["status"]): number =>
    receipt.operations.filter((operation) => operation.status === status)
      .length;

  const normalized = receipt.operations.filter(
    (operation) => operation.normalized_paths.length > 0
  ).length;

  const targets = receipt.operations.map((operation) =>
    boundedTarget(operation.target)
  );

  const target = targets[0] ?? "unknown";
  const context = log.getContext();
  const parsedActor = upstreamActorSchema.safeParse(context.upstream?.actor);
  const upstreamActor = parsedActor.success ? parsedActor.data : undefined;
  const { approval } = context;

  if (approval) {
    const actor = upstreamActor?.slug ?? approval.actor;

    const approvalEvent: NonNullable<McpWideEvent["approval"]> = {
      outcome: approval.outcome ?? "approved",
      targets,
    };

    if (actor) {
      approvalEvent.actor = actor;
    }

    if (upstreamActor) {
      approvalEvent.upstreamActor = upstreamActor;
    }

    if (approval.approverOpaque) {
      approvalEvent.approverOpaque = approval.approverOpaque;
    }

    if (approval.decision) {
      approvalEvent.decision = approval.decision;
    }

    if (approval.executionId) {
      approvalEvent.executionId = approval.executionId;
    }

    if (approval.source) {
      approvalEvent.source = approval.source;
    }

    log.set({ approval: approvalEvent });
  }

  log.set({
    write: {
      action: "wp.apply",
      changed: count("changed"),
      conflict: count("conflict"),
      failed: count("failed"),
      normalized,
      outcome: receipt.status === "succeeded" ? "success" : "error",
      target,
      targets,
      unchanged: count("unchanged"),
    },
  });

  const auditActor = upstreamActor
    ? {
        displayName: upstreamActor.slug,
        id: receipt.approverOpaque,
        type: "user" as const,
      }
    : { id: receipt.approverOpaque, type: "user" as const };

  log.audit({
    action: "wp.apply",
    actor: auditActor,
    correlationId: receipt.executionId,
    outcome: receipt.status === "succeeded" ? "success" : "failure",
    target: {
      id: target,
      targets,
      type: "cms",
    },
  });
};

const isStreamingResponse = (response: Response): boolean => {
  if (!response.body) {
    return false;
  }

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";

  return (
    contentType.includes("text/event-stream") ||
    contentType.includes("application/x-ndjson") ||
    response.headers.has("x-vercel-ai-ui-message-stream") ||
    response.headers
      .get("transfer-encoding")
      ?.toLowerCase()
      .includes("chunked") === true
  );
};

const setResponseFields = <TConsumer extends object>(
  response: Response,
  log: McpRequestLogger<TConsumer>
): void => {
  log.set({
    http: {
      outcome: httpOutcome(response.status),
      status: response.status,
      stream: {
        outcome: isStreamingResponse(response) ? "pending" : "not_streamed",
      },
    },
  });
};

const monitorResponseStream = <TConsumer extends object>(
  response: Response,
  log: McpRequestLogger<TConsumer>
): Response => {
  if (!isStreamingResponse(response) || !response.body) {
    return response;
  }

  if (response.body.locked) {
    log.setLevel("error");
    log.set({ http: { stream: { outcome: "errored" } } });

    return response;
  }

  const reader = response.body.getReader();
  let settled = false;

  const settle = (outcome: StreamOutcome): void => {
    if (settled) {
      return;
    }

    settled = true;
    log.set({ http: { stream: { outcome } } });
  };

  const body = new ReadableStream<Uint8Array>({
    async cancel(reason) {
      settle("cancelled");

      try {
        await reader.cancel(reason);
      } catch {
        log.set({ http: { stream: { outcome: "errored" } } });
        throw new Error("Response stream cancellation failed");
      }
    },
    async pull(controller) {
      try {
        const chunk = await reader.read();

        if (chunk.done) {
          settle("completed");
          controller.close();

          return;
        }

        controller.enqueue(chunk.value);
      } catch {
        settle("errored");
        controller.error(new Error("Response stream failed"));
      }
    },
  });

  return new Response(body, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });
};

export const withMcpRequestLog = <
  TConsumer extends object = Record<never, never>,
  E extends GatewayEnv = GatewayEnv,
>(
  handler: McpRequestHandler<TConsumer, E>,
  options: McpLoggingOptions = {}
) => {
  const evlogOptions: EvlogWorkersOptions = { redact: REDACTION };

  if (options.drain) {
    evlogOptions.drain = options.drain;
  }

  return withEvlog<E>(async (request, env, ctx, logger) => {
    const untypedLogger: unknown = logger;
    // SAFETY: Evlog creates this request logger without runtime field metadata;
    // this wrapper owns every base field and the consumer type exists only at compile time.
    const log = untypedLogger as McpRequestLogger<TConsumer>;

    if (env.WORKER_NAME) {
      log.set({ service: env.WORKER_NAME });
    }

    // The event's top-level `environment` and `deployment.environment` say
    // the same thing; without the setting evlog's default stands.
    if (env.DEPLOYMENT_ENVIRONMENT) {
      log.set({ environment: env.DEPLOYMENT_ENVIRONMENT });
    }

    log.set({
      authentication: {
        actor: "unknown",
        outcome: "pending",
      },
      deployment: {
        environment: env.DEPLOYMENT_ENVIRONMENT ?? "unknown",
      },
      http: {
        outcome: "server_error",
        status: 500,
        stream: { outcome: "not_started" },
      },
    });

    try {
      const response = await handler(request, env, ctx, log);
      setResponseFields(response, log);

      return monitorResponseStream(response, log);
    } catch {
      log.set({
        http: {
          outcome: "server_error",
          status: 500,
          stream: { outcome: "not_started" },
        },
        mcp: { outcome: "error" },
      });
      throw new Error("Unhandled request failure");
    }
  }, evlogOptions);
};

export const opaqueSubject = async (value: string): Promise<string> => {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  const hex = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return hex.slice(0, 16);
};

export const boundedPath = (input: string | URL): string => {
  try {
    const url =
      input instanceof URL
        ? input
        : new URL(input, "https://wordpress.example");

    const path = url.pathname || "/";

    return path.length > MAX_PATH ? `${path.slice(0, MAX_PATH)}…` : path;
  } catch {
    return "/";
  }
};
