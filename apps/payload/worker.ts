// The Worker entry: vinext's own handler, wrapped so every request emits one
// evlog wide event as a JSON console line (packages/logging). Workers Logs keep
// it for seven days; with WORKER_LOGPUSH=true at deploy, Workers Trace Events
// Logpush also copies it to R2. Without that, nothing else changes.
import { withRequestLog } from "@patronage/launch-logging";
import { accessIdentity } from "@patronage/launch-logging/access";
import entry from "vinext/server/fetch-handler";

export * from "vinext/server/fetch-handler";

// identify records who signed in to /admin and /api through Access, or whose
// call the MCP gateway forwarded, as an opaque id beside each request.
export default withRequestLog(entry, {
  identify: accessIdentity(),
  service: "payload",
});
