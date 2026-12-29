import { PROBE_FILE_ENDINGS } from "@patronage/launch-logging/probe";
import type { ProbeGuardOptions } from "@patronage/launch-logging/probe";

/**
 * How worker.ts answers scanner paths. No page or route here ends in .zip,
 * .log and the like (uploads live under /media/ and /api/), so the package's
 * opt-in file endings are on too. An editor can't redirect a path the guard
 * answers, so `fromPathError` checks the same options.
 */
export const PROBE_GUARD = {
  endings: PROBE_FILE_ENDINGS,
} as const satisfies ProbeGuardOptions;
