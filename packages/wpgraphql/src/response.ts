/**
 * Why a WordPress request failed. HTTP errors carry the status. `timeout` and
 * `network` come from the transport: its own time limit ended the request, or
 * the fetch failed before WordPress answered.
 */
export type WordPressQueryErrorCode =
  | "empty"
  | "graphql"
  | "http"
  | "network"
  | "timeout";

/**
 * A failed WordPress request. `readGraphQLData` throws it for an HTTP error, a
 * response with GraphQL errors, or one without data, so a caller that caches
 * reads never caches a failure; `createWordPressFetch` throws it for a timeout
 * or a network failure. The message names the code, status or GraphQL error
 * messages, never the URL, the query, its variables or credentials.
 */
export class WordPressQueryError extends Error {
  readonly code: WordPressQueryErrorCode;
  readonly status: number | undefined;

  constructor(code: WordPressQueryErrorCode, message: string, status?: number) {
    super(message);
    this.name = "WordPressQueryError";
    this.code = code;
    this.status = status;
  }
}

interface GraphQLResponse<Result> {
  data?: Result | null;
  errors?: { message?: string }[];
}

/**
 * Reads a WPGraphQL response's `data`, or throws a WordPressQueryError for an
 * HTTP error, GraphQL errors or a missing `data`.
 */
export const readGraphQLData = async <Result>(
  response: Response
): Promise<Result> => {
  if (!response.ok) {
    await response.body?.cancel();

    throw new WordPressQueryError(
      "http",
      `WPGraphQL answered ${response.status} ${response.statusText}`.trim(),
      response.status
    );
  }

  // SAFETY: WPGraphQL always answers {data, errors}; the caller's typed
  // document says what data holds.
  const body = (await response.json()) as GraphQLResponse<Result>;

  if (body.errors?.length) {
    throw new WordPressQueryError(
      "graphql",
      `WPGraphQL: ${body.errors.map((error) => error.message ?? "error").join("; ")}`
    );
  }

  if (body.data === undefined || body.data === null) {
    throw new WordPressQueryError("empty", "WPGraphQL returned no data");
  }

  return body.data;
};
