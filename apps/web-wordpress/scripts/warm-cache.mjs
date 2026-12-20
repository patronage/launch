#!/usr/bin/env node
// pnpm run warm-cache <origin> [/key-path ...] [--concurrency=N]: render each
// page once after a deploy. See packages/worker-scripts/src/warm-cache.ts.
import path from "node:path";

import { main } from "@launch/worker-scripts/script";
import { warmCache } from "@launch/worker-scripts/warm-cache";

const root = path.resolve(import.meta.dirname, "..");

await main(root, (ctx) => warmCache(ctx));
