/** vinext generates this module from the `cache` option in vite.config.ts. */
declare module "virtual:vinext-cache-adapters" {
  /** Sets up the configured cache once per isolate; later calls do nothing. */
  export const registerConfiguredCacheAdapters: (env: Cloudflare.Env) => void;
}
