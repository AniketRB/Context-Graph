# Release readiness

Current positioning: **local alpha for Codex conversation workflows**. Do not label this build production-ready or claim automatic transcript support for every coding agent.

## Working product scope

- Local database, web graph, evidence panels, unfinished objectives, checkpoints, branches and context packages.
- Read-only Codex transcript import, including compressed JSONL; bounded streaming records and saved byte cursors for appended uncompressed files.
- Project discovery by recorded directory/remote, Windows path normalization, per-session graph selection and paginated transcripts.
- Local MCP tools usable by compatible clients, including Claude Code after user setup.
- Optional managed Codex App Server integration, with explicit capabilities and limitations.

## Before a public alpha

- Keep the owner's selected UNLICENSED status explicit. Source publication is permitted by the owner, but it does not grant an open-source reuse license.
- Finish and record real-machine smoke checks. Keep protocol-stub tests clearly labelled.
- Publish only the clean source snapshot. Private imported data belongs outside the published tree.
- Add contribution and security-reporting instructions with real maintainer contacts.
- Exercise the documented clean installation on a second machine and record the supported Node/OS versions.
- Run the full checks from AGENTS.md, and establish CI before relying on contributions.

## Before a production claim

- Validate extraction quality against a diverse, consented set of conversations. Measure missed objectives, false tasks/branches, incorrect merges and how often users need to correct them.
- Validate the complete managed-chat prompt, streaming, approval, resume, fork and cancellation flows against supported real Codex versions.
- Validate large-history browser responsiveness, background import progress, cancellation, failure recovery and database backup/restore.
- Review all HTTP validation, localhost trust boundaries, rendering and dependency security. Markdown sanitization addresses a specific issue; it is not a complete security audit.
- Expand transcript adapters only with representative real-format fixtures and target-agent validation. Claude MCP access alone is not Claude session capture.
- Improve automated semantic analysis and retrieval with measured quality and explicit data-sharing controls. The current default remains a deterministic classifier.

The useful promise to test with early users is: **recover unfinished work and its decisions from agent conversations, then resume with traceable context**. Measure repeat usage and successful resumes, alongside requests for prettier graphs.
