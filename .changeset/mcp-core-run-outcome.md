---
"@patronage/mcp-core": patch
---

An `execute` call whose script failed now sets `mcp.outcome` to `error` (the run's detail stays in `run.status`), so reports that count failed calls by outcome see it. `markLastUpstreamFailed` marks the request just recorded as failed, for an upstream that answers an error inside a 2xx body.
