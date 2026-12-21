#!/usr/bin/env node
// pnpm run builds:configure [--dry-run]. The steps and required ids are in
// packages/worker-scripts/src/workers-builds.ts.
//
// Production builds only: the D1 database and R2 bucket are shared, so a
// Preview would edit production (see scripts/deploy.mjs).
import path from "node:path";

import { main, run } from "@launch/worker-scripts/script";
import {
  readBuiltWorkerConfig,
  summarize,
} from "@launch/worker-scripts/worker-config";
import { configureWorkersBuilds } from "@launch/worker-scripts/workers-builds";

const root = path.resolve(import.meta.dirname, "..");

await main(root, (ctx) =>
  configureWorkersBuilds(ctx, {
    // Read when the Worker is built. Without the ACCESS_* values a Builds
    // deploy would blank them, and scripts/deploy.mjs refuses to run.
    buildVariables: [
      "WORKER_NAME",
      "WORKER_DOMAIN",
      "EMAIL_FROM",
      "ACCESS_TEAM_DOMAIN",
      "ACCESS_AUD",
      "ACCESS_GATEWAY_AUD",
      "WORKER_LOGPUSH",
    ],
    previews: false,
    // Astro writes the Build Output, not `vite build`.
    resolveWorker: () => {
      run(ctx, "pnpm", ["run", "build"]);

      return Promise.resolve(summarize(readBuiltWorkerConfig(ctx.root)));
    },
  })
);
