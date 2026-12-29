// The probe guard: a plain 404 at the Worker entry for paths no Launch site
// serves (`/.env`, `/wp-login.php`, `/cgi-bin/…`), so the framework's router,
// its not-found page and any CMS read never run for them. This module has no
// dependencies, so a site can import it without evlog.

/** Anything with a Workers `fetch` handler, such as vinext's worker entry. */
export interface ProbeGuardEntry {
  fetch: (request: Request, ...rest: never[]) => Promise<Response> | Response;
}

/** The end of a path: a file ending such as `.zip`, or `/config.json`. */
export type ProbeEnding = `.${string}` | `/${string}`;

export interface ProbeGuardOptions {
  /**
   * Paths the site does serve. A path equal to one of these, or under one
   * that ends in `/`, is never treated as a probe. Compared without case.
   */
  allow?: string[];
  /**
   * Endings to answer with a 404, at any depth: `.zip` for a kind of file,
   * `/config.json` for a file name. Paths where sites keep real files, such
   * as `/wp-content/uploads/` and `/api/`, are left alone. Start from
   * {@link PROBE_FILE_ENDINGS}. Compared without case.
   */
  endings?: readonly ProbeEnding[];
  /**
   * More paths to answer with a 404. A path equal to one of these, or under
   * one that ends in `/`, is a probe. Compared without case.
   */
  extra?: string[];
}

/**
 * The names starting with a dot that sites do serve: well-known files, and
 * `/.rsc`, the home page's React payload in some vinext versions. Any other
 * segment starting with a dot (`.env`, `.git`, `.aws`) only comes from
 * scanners.
 */
const SERVED_DOT_SEGMENTS = new Set([".rsc", ".well-known"]);

/** Other path segments, anywhere in the path, that only come from scanners. */
const PROBE_SEGMENTS = new Set([
  "__vite_rsc_findsourcemapurl",
  "_debugbar",
  "_ignition",
  "_profiler",
  "authorized_keys",
  "cgi-bin",
  "id_ed25519",
  "id_rsa",
  "server-status",
]);

/**
 * Server-side script extensions no Launch site serves (Launch's front ends
 * are Workers, and the CMS sits on its own hostname behind Access), bare Git
 * repositories and editor backups such as `index.html~`.
 */
const PROBE_SEGMENT_ENDING = /(?:\.(?:asp|aspx|cgi|git|jsp|php\d?|phtml)|~)$/u;

/**
 * Names that could also be a page's slug, so they match only where a scanner
 * looks: Spring's `/actuator` at the root, and a CVS folder's own files.
 */
const PROBE_LOCATION =
  /^\/actuator(?:\/|$)|\/cvs\/(?:entries|repository|root)$/u;

/** Database dumps, plain or compressed, backups and Terraform variables. */
const PROBE_FILE =
  /\.(?:bak|sql(?:\.(?:7z|bz2|gz|rar|tar|tgz|xz|zip|zst))*|tfvars)$/u;

/**
 * Where sites keep real files of any type, so no file ending is a probe
 * there: WordPress uploads, media routes, APIs, admin screens, build assets
 * and well-known files.
 */
const FILE_LOCATION =
  /^\/(?:_emdash|_next|admin|api|media)\/|\/(?:\.well-known|wp-content\/uploads)\//u;

/**
 * Endings scanners ask for that some sites do serve, so they are not on the
 * default list. A site that serves none of them passes the whole list as
 * `endings`. General `.json`, `.js`, `.xml` and `.txt` are left out, because
 * manifests, sitemaps and `robots.txt` use them.
 */
export const PROBE_FILE_ENDINGS = [
  ".7z",
  ".conf",
  ".gz",
  ".ini",
  ".log",
  ".pem",
  ".rar",
  ".tar",
  ".tgz",
  ".yaml",
  ".yml",
  ".zip",
  "/auth.json",
  "/config.json",
  "/credentials.json",
  "/firebase-config.json",
  "/mcp.json",
  "/secrets.json",
] as const satisfies readonly ProbeEnding[];

const decode = (pathname: string): string => {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
};

const normalize = (pathname: string): string => decode(pathname).toLowerCase();

const covers = (list: string[], path: string): boolean =>
  list.some((entry) => {
    const prefix = entry.toLowerCase();

    return prefix.endsWith("/")
      ? path === prefix.slice(0, -1) || path.startsWith(prefix)
      : path === prefix;
  });

const isProbeSegment = (segment: string): boolean =>
  (segment.startsWith(".") && !SERVED_DOT_SEGMENTS.has(segment)) ||
  PROBE_SEGMENTS.has(segment) ||
  PROBE_SEGMENT_ENDING.test(segment);

const isProbeFile = (
  path: string,
  endings: readonly ProbeEnding[] = []
): boolean =>
  !FILE_LOCATION.test(path) &&
  (PROBE_FILE.test(path) ||
    endings.some((ending) => path.endsWith(ending.toLowerCase())));

/**
 * True when `pathname` is on Launch's shared list of scanner paths, on
 * `options.extra` or has one of `options.endings`, and is not on
 * `options.allow`. Percent-encoding and case are ignored, so `/%2Eenv` and
 * `/WP-LOGIN.PHP` match too.
 */
export const isProbePath = (
  pathname: string,
  options: ProbeGuardOptions = {}
): boolean => {
  const path = normalize(pathname);

  if (options.allow && covers(options.allow, path)) {
    return false;
  }

  return (
    // Any segment, so `/index.php/wp-json` style path info matches too.
    path.split("/").some(isProbeSegment) ||
    PROBE_LOCATION.test(path) ||
    isProbeFile(path, options.endings) ||
    (options.extra ? covers(options.extra, path) : false)
  );
};

// Responses the guard made, so withRequestLog can mark the event without a
// header going out to the client.
const guarded = new WeakSet<Response>();

/** True for a response that {@link withProbeGuard} answered. */
export const isProbeResponse = (response: Response): boolean =>
  guarded.has(response);

const probeResponse = (): Response => {
  const response = new Response(null, {
    headers: { "cache-control": "public, max-age=3600" },
    status: 404,
  });

  guarded.add(response);

  return response;
};

/**
 * Wrap a Worker's fetch entry so a request for a probe path gets an empty 404
 * without calling the entry. Put it inside `withRequestLog`, so a guarded
 * request is still one event, marked `probe: true`. Other handlers on the
 * entry, such as scheduled or queue, are kept.
 */
export const withProbeGuard = <TEntry extends ProbeGuardEntry>(
  entry: TEntry,
  options: ProbeGuardOptions = {}
): TEntry => {
  const fetch = (request: Request, ...rest: never[]) =>
    isProbePath(new URL(request.url).pathname, options)
      ? probeResponse()
      : entry.fetch(request, ...rest);

  return { ...entry, fetch };
};
