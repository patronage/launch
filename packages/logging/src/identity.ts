/**
 * Who a request signed in as, for the wide event's `authentication` field.
 * The same shape the MCP gateway records, so one editor can be followed
 * across the CMS admin and MCP calls.
 */
export interface RequestIdentity {
  /** Opaque id: the first 16 hex characters of SHA-256 of the subject. */
  actor?: string;
  /** Which sign-in the request carried. */
  method: "access" | "gateway";
  outcome: "allowed" | "denied";
  /** Why a sign-in was refused. */
  reason?: string;
}

export type RequestIdentify<TEnv> = (
  request: Request,
  env: TEnv
) => Promise<RequestIdentity | undefined>;
