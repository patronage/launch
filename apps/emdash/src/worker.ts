// The Worker entry: EmDash's own handler, wrapped so every request emits one
// evlog wide event as a JSON console line (packages/logging). Workers Logs keep
// it for seven days; with WORKER_LOGPUSH=true at deploy, Workers Trace Events
// Logpush also carries it to the Log catalog (ADR 0028). The scheduled
// handler, which publishes scheduled entries, is passed through unchanged.
import handler, { createScheduledHandler } from "@emdash-cms/cloudflare/worker";
import { withRequestLog } from "@patronage/launch-logging";

export { PluginBridge } from "@emdash-cms/cloudflare/worker";

const entry = {
  ...handler,
  scheduled: createScheduledHandler(),
} satisfies ExportedHandler;

export default withRequestLog(entry, { service: "emdash" });
