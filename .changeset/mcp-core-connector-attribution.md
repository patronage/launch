---
"@patronage/mcp-core": minor
---

Each wide event names the connector or connectors a call used in `mcp.connector` (sorted and comma-joined, as in `logs,wp`), and its top-level `environment` comes from `DEPLOYMENT_ENVIRONMENT` when set. `recordConnectorRequest` lets a connector that signs with the deployment's own token, such as `logs`, record its request beside CMS traffic.
