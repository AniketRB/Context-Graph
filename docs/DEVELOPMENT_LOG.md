# Development log

## Local Windows integration revision

- Connected real local Codex history using a separate ignored database and a dedicated local launcher on port 4318.
- Replaced whole-file import with bounded streaming and saved append offsets, added compressed header discovery, and preserved incomplete records across polls.
- Identified guardian permission-review transcripts in real data; excluded them from future imports and hid older derived review work without deleting raw events.
- Added per-session workflow selection, transcript pagination, opt-in project discovery, and a Claude MCP configuration preview with explicit capture limitations.
- Added DOMPurify rendering protection, Windows repository-path handling, pinned MCP loader invocation, a missing dev launcher, and .env loading for the server.
- Fixed Windows test execution and database cleanup; added import, isolation and rendering regressions. See the current TEST_REPORT.md section for executed results.
- Kept first-run onboarding open until the user finishes it, avoiding live project updates interrupting setup. MCP browser tests now close their process even when an assertion fails.
- Added LOCAL_SETUP.md and RELEASE_READINESS.md. Publishing, licensing choice, complete real managed-chat validation and automatic Claude capture remain separate work.

## 2026-12-11 – 2026-12-15
- **Phase 0 – integration validation.** Cloned openai/codex; verified rollout format, App Server JSON-RPC schema, MCP CLI. Codex binary unavailable in the sandbox → validation limited to source inspection (recorded in INTEGRATION.md).
- **Phase 1–2 – foundation + intelligence.** Monorepo, SQLite migrations, engine, event log, deterministic analyzer. Bugs found by smoke tests: single-sentence splitting on "so/which means"; FTS porter stemmer (switched to unicode61 + prefix match); claim attribution across focus tasks.
- **Phase 3–4 – UI, MCP, Codex adapter.** Graph (5 views), panels, pages, onboarding, managed chat, 17 MCP tools, rollout importer, App Server client.
- **Phase 5–6 – verification.** 38 unit/integration tests + 11 E2E steps. Defects found and fixed during testing: trailing-slash Git remote normalization; server shutdown hanging on open SSE streams (forceCloseConnections + timeout); UI requesting `/api/projects/null/graph` on first render.
- **Decisions:** `node:sqlite` over Drizzle; deterministic fallback as default; agents cannot complete tasks; MCP registration only on explicit user click.
- **Unfinished / next:** validate against real Codex; LLM provider live test; Windows/macOS runs; semantic similarity (embeddings) for relationship inference; Tauri packaging.
