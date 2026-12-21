#!/usr/bin/env node
// pnpm run builds:configure [--dry-run]. The steps and required ids are in
// packages/worker-scripts/src/workers-builds.ts.
//
// Production builds only: the gateway has no Previews (scripts/deploy.mjs).
import path from "node:path";

import { main, run, ScriptError } from "@launch/worker-scripts/script";
import {
  readBuiltWorkerConfig,
  summarize,
} from "@launch/worker-scripts/worker-config";
import { configureWorkersBuilds } from "@launch/worker-scripts/workers-builds";

const root = path.resolve(import.meta.dirname, "..");

await main(root, (ctx) => {
  // Left unset, every Builds deploy would apply writes with no person
  // approving them. Make the choice explicit.
  if (!["true", "false"].includes(ctx.env.APPROVAL_REQUIRED ?? "")) {
    throw new ScriptError(
      "Set APPROVAL_REQUIRED to true or false: Builds deploys keep only the value set now."
    );
  }

  return configureWorkersBuilds(ctx, {
    // Everything cloudflare.config.ts reads at build time. A value left out
    // here is blanked by the next Builds deploy, which drops that backend.
    buildVariables: [
      "WORKER_NAME",
      "WORKER_DOMAIN",
      "ACCESS_TEAM_DOMAIN",
      "ACCESS_AUD",
      "APPROVAL_REQUIRED",
      "DEPLOYMENT_ENVIRONMENT",
      "FEEDBACK_MAINTAINER",
      "FEEDBACK_READER_AUD",
      "PAYLOAD_WORKER",
      "PAYLOAD_API_URL",
      "PAYLOAD_ADMIN_URL",
      "EMDASH_WORKER",
      "EMDASH_API_URL",
      "EMDASH_ADMIN_URL",
      "WORDPRESS_API_URL",
      "LOGS_CATALOG_ACCOUNT_ID",
      "LOGS_CATALOG_BUCKET",
      "LOGS_CATALOG_NAMESPACE",
      "WORKER_LOGPUSH",
      "WORKER_TRACE_SAMPLING",
    ],
    previews: false,
    // `pnpm run build` generates mcp-core's sources before `vite build`.
    resolveWorker: () => {
      run(ctx, "pnpm", ["run", "build"]);

      return Promise.resolve(summarize(readBuiltWorkerConfig(ctx.root)));
    },
  });
});
