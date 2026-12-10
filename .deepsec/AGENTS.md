# DeepSec workspace

Read [README.md](README.md) before changing the scanner or running candidate discovery or an Astra review. Read [Handling security findings](../docs/agents/security-findings.md) before sharing results or publishing remediation. Run model-backed review only through the verified Linux executor. Keep Codex credentials and existing chat state outside the guest, and leave batches blocked by the provider for manual review.

Keep configuration and INFO.md credential-free. Keep runs, findings, source snapshots and provider state ignored. Candidate counts are not vulnerabilities or evidence of a clean review. Run `pnpm security:test` after boundary changes.
