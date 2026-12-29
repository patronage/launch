---
"@patronage/access": patch
"@patronage/launch-images": patch
"@patronage/launch-logging": patch
"@patronage/launch-payload-cache": patch
"@patronage/launch-wpgraphql": patch
"@patronage/mcp-core": patch
"@patronage/mcp-emdash": patch
"@patronage/mcp-logs": patch
"@patronage/mcp-payload": patch
"@patronage/mcp-wordpress": patch
---

Updated dependencies, including `agents` 0.38, the MCP SDK 2.6 and `evlog` 2.41. The gateway now ends its own log event when a streamed answer ends, so an approval keeps its `write` record on evlog 2.40 and later. It also keeps it when the approver closes the page before the write has finished.
