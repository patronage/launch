# Patronage Fleet

A WordPress mu-plugin for sites Patronage runs. Once a day, and again a few minutes after any core, plugin or theme update, it sends the site's WordPress, PHP, plugin and theme versions to Patronage Fleet, which checks them for known vulnerabilities. It also answers Fleet's uptime checks at `GET /wp-json/patronage-fleet/v1/health`, which needs no configuration, takes no input and returns only `{"status":"ok"}` (200) or `{"status":"database unavailable"}` (503), never cached. It is of no use outside Patronage's fleet, and is published here so Patronage sites can install it with Composer.

**The report does nothing outside production, or until production's `wp-config.php` defines all four constants:**

| Constant | Value |
| --- | --- |
| `PATRONAGE_FLEET_SITE` | The site's slug in Fleet |
| `PATRONAGE_FLEET_KEY` | The site's Ed25519 seed, base64, from Fleet's `inventory keygen <slug>` |
| `PATRONAGE_FLEET_ACCESS_ID`, `PATRONAGE_FLEET_ACCESS_SECRET` | The shared site-report Cloudflare Access service token |

Put them in the `production` entry of the site's environment block, so staging copies never report. `PATRONAGE_FLEET_URL` overrides the report URL. Reports need PHP's sodium extension.

## Security

Two layers. The Access service token, shared by all sites, gets a request to Fleet's report path and nowhere else; anything without it stops at Cloudflare. Each site also has its own Ed25519 key, and Fleet stores only the public half, so the key in `wp-config.php` can sign reports for this one site and nothing else. Each report signs `<site>\n<timestamp>\n<body>`, and Fleet rejects one that is unsigned, older than five minutes, a replay, or from a home URL that isn't one of the site's domains.

## Uptime checks

The health route is public by design: it proves PHP ran, WordPress loaded and the database answered, and reports no versions or settings. It answers outside production too. Where Cloudflare Access protects only `wp-login.php` and `wp-admin`, monitors reach it on the public hostname.

Where Access covers the whole hostname, as on Launch's headless CMS, the lockdown lists `HEADLESS_WORDPRESS_PUBLIC_PATHS` from `@patronage/access/cloudflare` (the provision script's `--headless-wordpress`): `/wp-json/patronage-fleet/v1/health` and `/wp-json/patronage-fleet/v1/health/`. A matching request skips Access, so a monitor does not send a service token. WordPress serves both URLs; Access treats them as different paths, which is why both are listed, and nothing under that path is public. The origin guard allows GET and HEAD of those two paths through without a JWT and still rejects every other web request. `wp-cron.php` and Site Health stay behind Access; set `DISABLE_WP_CRON` and run cron from the system scheduler. The paths stay closed until that config is applied to the Access application, in the dashboard or with the script. The report's service token is unchanged: it authenticates the outbound report to Fleet, not this health check.

## Commands

- `wp patronage-fleet report` sends the report now and prints Fleet's reply (`HTTP 202` when it's accepted).
- `wp patronage-fleet status` shows the configuration, the next scheduled report and the last result.
- `wp patronage-fleet inventory` prints the report without sending it.

WordPress cron runs only when someone visits, so on a low-traffic site turn on the host's server cron (WP Engine's Alternate Cron, or a Cloudways or Kinsta cron job running `wp cron event run --due-now`). Fleet lists a site that hasn't reported for 48 hours as stale.

## Install

See [Installing with Composer](../README.md#installing-with-composer).
