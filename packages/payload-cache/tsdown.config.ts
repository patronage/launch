import { defineConfig } from "tsdown";

// The npm build: ES modules and type declarations in dist/. In the workspace
// the package exports its TypeScript source; publishConfig swaps in dist/.
// Payload is used for its types only and stays a peer.
export default defineConfig({
  deps: { neverBundle: ["payload"] },
  dts: true,
  entry: ["src/index.ts"],
  format: "esm",
  platform: "neutral",
});
