import path from "node:path";

// Helpers shared by the scripts. The Worker's name and settings live only in
// cloudflare.config.ts, so they are read from there and never repeated here.
import { ConfigValidationError, loadAndParseConfig } from "@cloudflare/config";

export const root = path.resolve(import.meta.dirname, "..");

// Evaluate cloudflare.config.ts the way the cf CLI does. An invalid config
// throws a ConfigValidationError whose message already names the file and
// each problem.
export const loadWorkerConfig = async (ctx) => {
  try {
    const { config } = await loadAndParseConfig(
      path.join(root, "cloudflare.config.ts"),
      ctx
    );

    return config;
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      console.error(error.message);
      process.exit(1);
    }

    throw error;
  }
};
