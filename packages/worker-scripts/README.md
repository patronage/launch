# @launch/worker-scripts

The deploy, secrets, Workers Builds and cache warm-up steps every Launch Worker shares. Each app keeps a thin `scripts/deploy.mjs`, `scripts/secrets.mjs` and `scripts/workers-builds.mjs` that passes only what differs, such as its build variables or whether it has Previews. Run them through the app's `pnpm run deploy`, `pnpm run secrets` and `pnpm run builds:configure`.

| Module | What it does |
| --- | --- |
| `deploy` | Builds, then `cf deploy --prebuilt` (or `cf previews deploy --prebuilt` with `--preview`). On a production deploy it sends the Worker's declared secrets from the environment through stdin, all or none. A Worker without Previews refuses `--preview` rather than deploying production. |
| `secrets` | Sets the declared secrets that are in the environment with `cf workers secrets bulk-edit`, or in the Previews Base with `--preview-base`. |
| `workers-builds` | Creates the Workers Builds configuration with `cf builds workers create`, after checking the Worker exists and, where an app asks, that its Previews Base has every secret. |
| `warm-cache` | Requests the home page, any key pages and every page in the sitemap once, so a new deploy's page cache isn't empty for the first visitors. See below. |
| `worker-config` | Reads the Worker's name and declared secrets from the Build Output `vite build` writes, so nothing repeats `cloudflare.config.ts`. |
| `script` | The context the scripts run on (arguments, environment, commands, `fetch`), and `main`, which prints a failure in one line and exits with its code. |

Secret values only ever go to a command's stdin or a Cloudflare API body. When either fails, the error names the step, the exit status or HTTP status and Cloudflare's error codes, never the output or response body, which can echo the values. Every Cloudflare API call checks both the HTTP status and the response's `success` flag.

## Warming the page cache after a deploy

vinext keys its page cache by build, so every deploy starts with no cached pages, and the first visitor to each page waits for a full render. Run the warm-up once the deploy has finished:

```sh
pnpm --filter web-wordpress run warm-cache https://preview.example.com /about /news
```

- It reads `/sitemap.xml` on the origin you name (`--sitemap=/path.xml` for another path, `--no-sitemap` to skip it) and follows a sitemap index. The sitemap may list the production host, so only each URL's path and query are requested, on that origin.
- The home page and the key pages after the origin go first.
- It runs 6 requests at a time. For a slow or small WordPress origin, lower it with `--concurrency=2`; a request that takes longer than `--timeout=60` seconds counts as a failure.
- It never follows a redirect. Any answer other than 200, and a sitemap that fails or lists no pages, is a failure: the script still warms everything else, lists the failures, and exits 1.
- It then asks for the first 3 pages again (`--recheck=N`) and prints the cache header each came back with (`X-Vinext-Cache`, `x-nextjs-cache` or `cf-cache-status`), to show the warm-up stuck.
- It ends with the number of pages, the failures, and the median and slowest render.

For a Preview behind Cloudflare Access, set `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` to an Access service token the application allows. They are sent only to the origin you name, only over HTTPS; with an `http:` origin the script refuses to start.

When to run it: after a production deploy, or before showing someone a fresh Preview. It's a manual step, not part of `deploy`, because Workers Builds deploys finish on Cloudflare's side. Pages in the KV page cache are shared by every location, so one run warms them everywhere; anything held only in a location's own cache is warmed just where the script runs. If the data cache survives the deploy, only the render is cold, and warming the key pages with `--no-sitemap` may be enough. The WordPress front end serves no sitemap yet, so pass `--no-sitemap` and its key pages there until it does.

The scripts take their environment, commands and `fetch` as a parameter, so `pnpm --filter @launch/worker-scripts test` runs them with no shell, network or Cloudflare account.
