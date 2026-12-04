// The settings the logs connector reads. All four set turns it on; any one
// missing leaves `logs` out of the sandbox and of `describe_site`.
export interface LogsEnv {
  // The Cloudflare account that holds the Log catalog's bucket.
  LOGS_CATALOG_ACCOUNT_ID?: string;
  // The R2 bucket with R2 Data Catalog on that `logging:provision` built.
  LOGS_CATALOG_BUCKET?: string;
  // The catalog's namespace: the provision name with hyphens as underscores.
  LOGS_CATALOG_NAMESPACE?: string;
  // The read token scoped to the bucket (Basin SQL and catalog reads only).
  // A secret.
  LOGS_READ_TOKEN?: string;
}
