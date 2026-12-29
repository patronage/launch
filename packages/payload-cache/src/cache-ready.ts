/** What a Worker's event handler returns: a response, or nothing for a job. */
export type HandlerResult =
  | Promise<Response | undefined>
  | Response
  | undefined;

/** What the framework offers to make its cache usable outside its own handler. */
export interface CacheReadyOptions<Env, Context> {
  /**
   * Sets up the framework's cache from the Worker's bindings, once per
   * isolate: `registerConfiguredCacheAdapters` in vinext.
   */
  registerCache: (env: Env) => void;
  /**
   * Runs a function with the event's `ctx`, whose `waitUntil` keeps a clear
   * running after the handler returns: `runWithExecutionContext` in vinext.
   */
  runWithContext: (ctx: Context, run: () => HandlerResult) => HandlerResult;
}

type Handler<Event, Env, Context> = (
  event: Event,
  env: Env,
  ctx: Context
) => HandlerResult;

/** The handlers the Workers runtime calls with an event, `env` and `ctx`. */
const HANDLERS = new Set([
  "email",
  "fetch",
  "queue",
  "scheduled",
  "tail",
  "tailStream",
  "trace",
]);

/**
 * Makes the cache work in every handler of a Worker, not only in the pages the
 * framework serves. vinext sets up its cache when it handles its first
 * request. Until then a cron job's clear goes to a cache in memory, and the
 * page it changed stays cached. A clear also needs the event's `ctx`, or
 * Workers may stop it when the job returns.
 *
 * Put it outermost, so a wrapper that reads the cache before the framework
 * runs is covered too. The entry's other properties are kept.
 */
export const withCacheReady = <Entry extends object, Env, Context>(
  entry: Entry,
  { registerCache, runWithContext }: CacheReadyOptions<Env, Context>
): Entry => {
  const ready =
    <Event>(
      handler: Handler<Event, Env, Context>
    ): Handler<Event, Env, Context> =>
    (event, env, ctx) => {
      registerCache(env);

      return runWithContext(ctx, () => handler.call(entry, event, env, ctx));
    };

  const wrapped = Object.entries(entry)
    .filter(([name, handler]) => HANDLERS.has(name) && handler)
    .map(([name, handler]) => [name, ready(handler)]);

  return { ...entry, ...Object.fromEntries(wrapped) };
};
