---
"@patronage/mcp-payload": patch
---

A JSON-RPC error from Payload's MCP endpoint is logged as a failed upstream request (`errorCode` `jsonrpc_<code>`) instead of a success. "Method not found", which Payload answers when it signed the gateway's request in as no one, now says to check the editor's Payload user and the gateway's Access audience and proof secret.
