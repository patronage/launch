// Node module hook: resolve `cloudflare:workers` to the Miniflare stand-in.
const target = new URL("cloudflare-workers-node.mjs", import.meta.url).href;

// The config clears cached content through src/lib/clear-tags.ts, which imports
// `next/cache`. Only that import gets the stand-in.
const nextCache = new URL("next-cache-node.mjs", import.meta.url).href;
const CLEAR_TAGS = /\/src\/lib\/clear-tags\.ts(?:\?|$)/u;

// Since 4.0.0-beta.15 the Payload CLI maps `cloudflare:workers` itself, to a
// shim built on wrangler's getPlatformProxy(). That reads a wrangler config,
// which this repo never has, so it finds no D1 or R2. Its resolve hook runs
// before this one, so swap the shim's source for the stand-in at load time.
const PAYLOAD_SHIM =
  /\/payload\/dist\/cli\/runtime\/cloudflareWorkers\/shim\.js$/u;

export const resolve = (specifier, context, next) => {
  if (specifier === "cloudflare:workers") {
    return { shortCircuit: true, url: target };
  }

  return specifier === "next/cache" && CLEAR_TAGS.test(context.parentURL ?? "")
    ? { shortCircuit: true, url: nextCache }
    : next(specifier, context);
};

export const load = (url, context, next) =>
  PAYLOAD_SHIM.test(url)
    ? {
        format: "module",
        shortCircuit: true,
        source: `export * from ${JSON.stringify(target)};`,
      }
    : next(url, context);
