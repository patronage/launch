import { ApplyValidationError } from "@patronage/mcp-core";
import type { GatewayConnector } from "@patronage/mcp-core";

import { DEFAULT_LIMIT, MAX_ROWS, logsCatalog, logsConfigured } from "./basin";
import type { LogsEnv } from "./env";
import {
  createLogsTools,
  LOG_TABLES,
  LOGS_CONNECTOR_INSTRUCTIONS,
  LOGS_EXECUTE_DESCRIPTION,
} from "./logs-tools";

const readOnly = (): never => {
  throw new ApplyValidationError(
    "read_only",
    "The logs connector is read-only and has no apply"
  );
};

// The logs connector: one SQL query against one Log catalog through Basin
// SQL, with the deployment's read token (ADR 0028). It has no `apply`, ships
// no saved queries, and is left out wherever its settings are not all set.
export const logsConnector: GatewayConnector<LogsEnv> = {
  configured: logsConfigured,
  // Static: describing the catalog costs no query. `SHOW TABLES IN
  // <namespace>` and `DESCRIBE` read the live list and columns.
  describe: (env) => {
    const { namespace } = logsCatalog(env);

    return Promise.resolve({
      engine: "Cloudflare Basin SQL (read-only)",
      limits: { defaultLimit: DEFAULT_LIMIT, maxRows: MAX_ROWS },
      namespace,
      tables: LOG_TABLES.map((table) => `${namespace}.${table}`),
    });
  },
  executeDescription: LOGS_EXECUTE_DESCRIPTION,
  instructions: LOGS_CONNECTOR_INSTRUCTIONS,
  name: "logs",
  parseApply: readOnly,
  preflight: readOnly,
  tools: createLogsTools,
};
