// The Worker entry: vinext's own handler, wrapped three times.
// withProbeGuard answers scanner paths such as /.env or /wp-login.php with an
// empty 404 before vinext's router, its not-found page or Payload runs.
// withRequestLog, outside it, emits one evlog wide event per request as a JSON
// console line, marked `probe: true` for a guarded one. Workers Logs keep it
// for seven days; with WORKER_LOGPUSH=true at deploy, Workers Trace Events
// Logpush also copies it to R2. Without that, nothing else changes.
// withCacheReady (packages/payload-cache), outermost, sets up the KV cache in
// every handler. vinext does it only when it handles a request, so a
// `scheduled` or `queue` handler added to the entry here could otherwise
// publish without clearing the pages it changed.
import { withProbeGuard, withRequestLog } from "@patronage/launch-logging";
import { accessIdentity } from "@patronage/launch-logging/access";
import { withCacheReady } from "@patronage/launch-payload-cache";
import entry from "vinext/server/fetch-handler";
import { runWithExecutionContext } from "vinext/shims/request-context";
import { registerConfiguredCacheAdapters } from "virtual:vinext-cache-adapters";

import { PROBE_GUARD } from "./src/lib/probe-guard";

export * from "vinext/server/fetch-handler";

// identify records who signed in to /admin and /api through Access, or whose
// call the MCP gateway forwarded, as an opaque id beside each request.
export default withCacheReady(
  withRequestLog(withProbeGuard(entry, PROBE_GUARD), {
    identify: accessIdentity(),
    service: "payload",
  }),
  {
    registerCache: registerConfiguredCacheAdapters,
    runWithContext: runWithExecutionContext,
  }
);
