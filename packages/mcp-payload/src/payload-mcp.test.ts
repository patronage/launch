import { createUpstreamTelemetry } from "@patronage/mcp-core";
import type { JsonObject } from "@patronage/mcp-core";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PayloadEnv } from "./env";
import { createPayloadClient, payloadMcpRequest } from "./payload";

const env: PayloadEnv = {
  PAYLOAD_ACCESS_PROOF_SECRET: "proof-secret",
  PAYLOAD_ADMIN_URL: "https://cms.example",
  PAYLOAD_API_URL: "https://payload.example",
};

const client = () =>
  createPayloadClient(env, {
    subjectOpaque: "editor0000000000",
    token: "editor-jwt",
  });

// Payload's MCP endpoint answers every call with HTTP 200, errors included.
const answer = (body: JsonObject) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(Response.json(body, { status: 200 })))
  );
};

describe(payloadMcpRequest, () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the result of a call Payload answered", async () => {
    answer({ id: 1, jsonrpc: "2.0", result: { tools: [] } });
    const telemetry = createUpstreamTelemetry();

    await expect(
      payloadMcpRequest(client(), "tools/list", {}, telemetry)
    ).resolves.toStrictEqual({ tools: [] });
    expect(telemetry.requests[0]?.outcome).toBe("ok");
  });

  it("explains a call Payload signed in as no one, and logs it as failed", async () => {
    answer({
      error: { code: -32_601, message: "Method not found" },
      id: 1,
      jsonrpc: "2.0",
    });
    const telemetry = createUpstreamTelemetry();

    await expect(
      payloadMcpRequest(client(), "tools/list", {}, telemetry)
    ).rejects.toThrow(/did not sign this request in/u);
    expect(telemetry.requests[0]).toMatchObject({
      errorCode: "jsonrpc_-32601",
      outcome: "error",
      status: 200,
    });
    expect(telemetry.upstream?.requests[0]).toMatchObject({
      errorCode: "jsonrpc_-32601",
      outcome: "error",
    });
  });

  it("passes any other JSON-RPC error on, logged as failed", async () => {
    answer({
      error: { code: -32_602, message: "Invalid params" },
      id: 1,
      jsonrpc: "2.0",
    });
    const telemetry = createUpstreamTelemetry();

    await expect(
      payloadMcpRequest(client(), "tools/call", { name: "x" }, telemetry)
    ).rejects.toThrow("Payload: Invalid params");
    expect(telemetry.upstream?.requests[0]?.outcome).toBe("error");
  });
});
