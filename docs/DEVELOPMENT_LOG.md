# Development log

## 0.2.0 — 2026-12-31

Release follow-up: scoped session graph selection to its project and waited for the session selector to load. Both local browser suites passed (13/13 and 7/7). GitHub Windows packaging also passed installer, portable, unpacked UI and MCP smoke checks for the preceding draft. Added publication after successful source CI and repeat Windows launcher checks, with release notes and download instructions. The final source upload is pending repository write access; the connected GitHub integration returned HTTP 403 and the local credential manager returned access denied.

Baseline: published commit `68df033`. [CHANGELOG.md](../CHANGELOG.md) records before/after behavior; [WORKFLOW_DESIGN.md](WORKFLOW_DESIGN.md) records the design and integration boundaries.

- Added an append-only schema migration for prompt requests, individually reviewed requirements, requirement audit history, session workstreams, alternative groups and checkpoint snapshots. Old raw events remain unchanged; existing tasks seed a conservative historical ledger.
- Added automatic per-conversation mode branches, session-specific focus, explicit local-only versus submitted mode actions, and narrower assistant implementation-claim attribution. Conversational detours retain earlier outstanding objectives without automatically pausing them.
- Added request/session/mode/branch context scope and immutable new checkpoint snapshots. Historical context from a legacy checkpoint without a snapshot is rejected rather than reconstructed from today's state.
- Added Requests & outcomes, requirement evidence/review/history/undo, missing-outcome correction, scoped continuation, and a labelled five-step interactive guide. Existing graph controls remain available, with secondary display options grouped together.
- Added Windows desktop packaging source, a pinned runtime, isolated application data, third-party notices, executable smoke checks and release automation. Generated executable files are ignored by Git and distributed as release assets.
- Added source-check CI and nine workflow regression tests. Updated older tests where the intended behavior changed, preserving assertions for source integrity, persistence and project boundaries.
- Verification found and corrected: numbered requirements collapsing onto one similar task; date-filtered context including out-of-range request requirements; test selection picking the empty demo project; delayed-response test route cleanup. See TEST_REPORT for final executed results.
- Kept the owner's UNLICENSED choice. No Claude transcript adapter, extraction-accuracy certification, code-signing certificate or independently running agent-chat control is claimed.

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
