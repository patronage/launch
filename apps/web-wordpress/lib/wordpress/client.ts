import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { ACCESS_ASSERTION_HEADER } from "@patronage/access";
import {
  cacheLifeFor,
  persistedQueryBody,
  persistedQueryId,
  readGraphQLData,
  smartCacheTags,
  WORDPRESS_CACHE_TAG,
} from "@patronage/launch-wpgraphql";
import type { DocumentNode } from "graphql";
import { cacheLife, cacheTag } from "next/cache";
import { headers as incomingHeaders } from "next/headers";

import { wordpressEnv } from "./env";
import { wordpressFetch } from "./fetch";

interface FetchOptions {
  /**
   * Preview this post: read as the preview user, with WPGraphQL's preview
   * context so the post's latest unsaved changes overlay it. Never cached.
   */
  previewDatabaseId?: number;
  /** Tags for the cached read besides its Smart Cache keys, such as pathTag(). */
  tags?: string[];
}

/**
 * WordPress runs only registered queries (persisted queries in Smart Cache's
 * "only allowed" mode), so requests carry the query ID alone. Codegen puts
 * the SHA-256 of each operation in its document; scripts/documents.ts
 * registers the same IDs with WordPress.
 */
const queryId = (document: DocumentNode): string => persistedQueryId(document);

const previewAuthorization = (): string => {
  const { previewUser, previewPassword } = wordpressEnv();

  if (!(previewUser && previewPassword)) {
    throw new Error(
      "Preview needs WORDPRESS_PREVIEW_USER and WORDPRESS_PREVIEW_PASSWORD."
    );
  }

  return `Basic ${btoa(`${previewUser}:${previewPassword}`)}`;
};

/**
 * A public read, cached in the data cache per query ID and variables (as
 * JSON, so the cache key is a plain string). "use cache: remote" keeps it in
 * the shared (KV) data cache, so every isolate of a build reads the same
 * entry. vinext puts the build ID in the key, so each new build starts with
 * no cached reads. vinext is moving plain "use cache" to each isolate's memory,
 * as Next.js does (1.4.9 still writes it to KV). It is
 * tagged with WORDPRESS_CACHE_TAG, the WPGraphQL Smart Cache keys of the
 * response and any extra tags; a page that renders it carries the same tags,
 * so a purge of one post's key expires every read and page that showed it.
 */
const cachedQuery = async (
  id: string,
  variablesJson: string,
  tags: string[]
): Promise<{ data: unknown }> => {
  "use cache: remote";

  const response = await wordpressFetch(wordpressEnv().graphqlUrl, {
    body: persistedQueryBody(id, variablesJson),
    cache: "no-store",
    headers: { "content-type": "application/json" },
    method: "POST",
  });

  // Throws on an HTTP or GraphQL error, so an error is never cached.
  const data = await readGraphQLData(response);

  const cacheTags = [
    WORDPRESS_CACHE_TAG,
    ...tags,
    ...smartCacheTags(response.headers.get("x-graphql-keys")),
  ];

  cacheTag(...cacheTags);
  // Chosen from the tags, so only after the response: a read an edit expires
  // lives 30 days, a read with only the catch-all tag one day. Both refresh
  // hourly, a safety net for a missed purge. vinext resolves a "use cache"
  // scope's life when the function returns, and the shortest cacheLife call
  // wins, so this must be the only one.
  cacheLife(cacheLifeFor(cacheTags));

  return { data };
};

/**
 * Runs a typed WPGraphQL query. Public reads go through cachedQuery; preview
 * reads authenticate with the application password, send the
 * X-GraphQL-Preview header and skip the cache.
 */
export const wpQuery = async <
  Result,
  Variables extends Record<string, unknown>,
>(
  document: TypedDocumentNode<Result, Variables>,
  variables: Variables,
  { previewDatabaseId, tags = [] }: FetchOptions = {}
): Promise<Result> => {
  if (previewDatabaseId === undefined) {
    const { data } = await cachedQuery(
      queryId(document),
      JSON.stringify(variables),
      tags
    );

    // SAFETY: cachedQuery returns the data of this document's query.
    return data as Result;
  }

  const headers = new Headers({
    authorization: previewAuthorization(),
    "content-type": "application/json",
    // WPGraphQL 2's request-level preview context; it replaces the deprecated asPreview argument.
    "x-graphql-preview": `database_id=${previewDatabaseId}`,
  });

  const requestHeaders = await incomingHeaders();

  const response = await wordpressFetch(
    wordpressEnv().graphqlUrl,
    {
      body: JSON.stringify({ queryId: queryId(document), variables }),
      cache: "no-store",
      headers,
      method: "POST",
    },
    requestHeaders.get(ACCESS_ASSERTION_HEADER)
  );

  return readGraphQLData<Result>(response);
};
