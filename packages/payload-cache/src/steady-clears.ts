import { setTimeout as sleep } from "node:timers/promises";

/** The part of a framework's data cache handler that clears tags. */
export interface TagClearer {
  revalidateTag: (
    tags: string | string[],
    durations?: { expire?: number }
  ) => Promise<void>;
}

export interface SteadyClearsOptions {
  /** The least time between two clears of one tag. Defaults to 1.1 seconds. */
  intervalMs?: number;
  /** Told once when every retry of a clear has failed. */
  onError: (error: Error, tags: string[]) => void;
  /** How many times a failed clear is tried again. Defaults to 4. */
  retries?: number;
  /** Keeps the Worker running for a clear that waits, as `ctx.waitUntil` does. */
  waitUntil: (work: Promise<void>) => void;
}

/**
 * Keeps clears within what Workers KV takes: one write per second to a key.
 * vinext's KV adapter writes one key per cleared tag, so a second publish
 * within the second is refused, and the page it changed would stay cached.
 *
 * The first clear of a tag runs at once. One that follows too soon, or that KV
 * refuses, runs in the background a moment later. Several waiting for the same
 * tag share one write. The handler is changed in place and returned.
 */
export const withSteadyClears = <Handler extends TagClearer>(
  handler: Handler,
  { intervalMs = 1100, onError, retries = 4, waitUntil }: SteadyClearsOptions
): Handler => {
  const clear = handler.revalidateTag.bind(handler);

  // When this isolate last tried to clear each tag. A failed try always leads
  // to a later one, so a newer time also covers a change waiting here.
  const tried = new Map<string, number>();

  const attempt = async (tags: string[]): Promise<void> => {
    const now = Date.now();

    for (const tag of tags) {
      tried.set(tag, now);
    }

    await clear(tags, { expire: 0 });
  };

  const later = async (tags: string[], retriesLeft: number): Promise<void> => {
    const since = Date.now();

    await sleep(intervalMs);

    const uncovered = tags.filter((tag) => (tried.get(tag) ?? 0) <= since);

    if (uncovered.length === 0) {
      return;
    }

    try {
      await attempt(uncovered);
    } catch (error) {
      if (retriesLeft > 0) {
        await later(uncovered, retriesLeft - 1);
      } else {
        onError(
          error instanceof Error ? error : new Error(String(error)),
          uncovered
        );
      }
    }
  };

  handler.revalidateTag = async (tags, durations) => {
    // A cacheLife profile marks a tag stale, not cleared. Leave it alone.
    if (durations?.expire !== 0) {
      await clear(tags, durations);

      return;
    }

    const all = [...new Set([tags].flat())];
    const now = Date.now();

    const ready = all.filter(
      (tag) => now - (tried.get(tag) ?? Number.NEGATIVE_INFINITY) >= intervalMs
    );

    let waiting = all.filter((tag) => !ready.includes(tag));

    if (ready.length > 0) {
      try {
        await attempt(ready);
      } catch {
        waiting = all;
      }
    }

    if (waiting.length > 0) {
      waitUntil(later(waiting, retries));
    }
  };

  return handler;
};
