import type {
  CollectionConfig,
  Config,
  GlobalConfig,
  PayloadRequest,
  Plugin,
} from "payload";

import { recordRead, tagFor } from "./reads.ts";

export interface PayloadCacheOptions {
  /** Expires every cached read that carries one of these tags. */
  clearTags: (tags: string[]) => Promise<void> | void;
  /**
   * Collections and globals whose changes clear nothing, such as form
   * submissions, which visitors create and no page shows. A cached read that
   * does touch one only refreshes hourly.
   */
  exclude?: readonly string[];
}

type Database = Config["db"];

type TransactionID = number | string;

/**
 * Payload runs its afterChange and afterDelete hooks inside the transaction
 * that makes the change. Clearing there is too early: a visitor's read between
 * the clear and the commit would store the old content again, with nothing left
 * to clear it. So a change made in a transaction waits here for its commit.
 */
const commitQueue = (clearTags: PayloadCacheOptions["clearTags"]) => {
  const waiting = new Map<TransactionID, Set<string>>();

  // The change is saved by now, so a failed clear must not fail the request.
  const clear = async (
    tags: string[],
    logger: PayloadRequest["payload"]["logger"]
  ): Promise<void> => {
    try {
      await clearTags(tags);
    } catch (error) {
      logger.error({
        err: error,
        msg: `Could not clear cached content (${tags.join(", ")}). It refreshes within the hour.`,
      });
    }
  };

  const changed = async (tag: string, req: PayloadRequest): Promise<void> => {
    const transactionID = await req.transactionID;

    // D1 has no transactions: the change is already visible.
    if (!transactionID) {
      await clear([tag], req.payload.logger);

      return;
    }

    const tags = waiting.get(transactionID) ?? new Set();

    waiting.set(transactionID, tags.add(tag));
  };

  const watch = (database: Database): Database => ({
    ...database,
    init: (args) => {
      const adapter = database.init(args);
      const commit = adapter.commitTransaction.bind(adapter);
      const rollback = adapter.rollbackTransaction.bind(adapter);

      const take = async (
        id: Parameters<typeof commit>[0]
      ): Promise<string[]> => {
        const transactionID = await id;
        const tags = waiting.get(transactionID);

        waiting.delete(transactionID);

        return [...(tags ?? [])];
      };

      adapter.commitTransaction = async (id) => {
        const tags = await take(id);

        await commit(id);

        if (tags.length > 0) {
          await clear(tags, args.payload.logger);
        }
      };

      adapter.rollbackTransaction = async (id) => {
        await take(id);
        await rollback(id);
      };

      return adapter;
    },
  });

  return { changed, watch };
};

/**
 * Clears cached content when it changes. Every collection and global records
 * the cached reads that touch it (see `trackReads`), and clears their tag when
 * one of its documents is published, edited, unpublished, moved to the trash,
 * restored or deleted. Saving a draft or an autosave clears nothing.
 *
 * Put it last in `plugins`, so it also covers what other plugins add.
 */
export const payloadCache =
  ({ clearTags, exclude = [] }: PayloadCacheOptions): Plugin =>
  (config) => {
    const { changed, watch } = commitQueue(clearTags);

    const collection = (entry: CollectionConfig): CollectionConfig => {
      const tag = tagFor("collection", entry.slug);
      const clears = !exclude.includes(entry.slug);

      return {
        ...entry,
        hooks: {
          ...entry.hooks,
          afterChange: [
            ...(entry.hooks?.afterChange ?? []),
            async ({ draft, req }) => {
              if (clears && !draft) {
                await changed(tag, req);
              }
            },
          ],
          afterDelete: [
            ...(entry.hooks?.afterDelete ?? []),
            async ({ req }) => {
              if (clears) {
                await changed(tag, req);
              }
            },
          ],
          beforeOperation: [
            ...(entry.hooks?.beforeOperation ?? []),
            ({ context }) => {
              recordRead(context, tag);
            },
          ],
        },
      };
    };

    const global = (entry: GlobalConfig): GlobalConfig => {
      const tag = tagFor("global", entry.slug);

      return {
        ...entry,
        hooks: {
          ...entry.hooks,
          afterChange: [
            ...(entry.hooks?.afterChange ?? []),
            async ({ draft, req }) => {
              if (!(draft || exclude.includes(entry.slug))) {
                await changed(tag, req);
              }
            },
          ],
          beforeOperation: [
            ...(entry.hooks?.beforeOperation ?? []),
            ({ context }) => {
              recordRead(context, tag);
            },
          ],
        },
      };
    };

    return {
      ...config,
      collections: (config.collections ?? []).map(collection),
      db: watch(config.db),
      globals: (config.globals ?? []).map(global),
    };
  };
