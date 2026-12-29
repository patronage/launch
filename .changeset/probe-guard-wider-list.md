---
"@patronage/launch-logging": minor
---

`withProbeGuard` and `isProbePath` answer more scanner paths by default: any path segment starting with a dot (except `/.well-known/` and `/.rsc`), segments ending in `.git` or `~`, SSH key names, `/actuator`, `_debugbar`, `_ignition`, `_profiler`, `server-status`, CVS files, and files ending in `.sql` (also compressed), `.bak` or `.tfvars`. If your site serves one of these, add it to `allow`.

New `endings` option for kinds of file that some sites do serve, with `PROBE_FILE_ENDINGS` as the shared list (`.zip`, `.gz`, `.log`, `.yml`, `/config.json` and others). File endings are never matched under `/wp-content/uploads/`, `/media/`, `/api/`, `/admin/`, `/_next/` or `/_emdash/`.
