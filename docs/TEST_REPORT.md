# Test report

## Workflow and desktop update 0.2.0 — 2026-12-31

Executed locally on Windows with Node 22.19.0, TypeScript 5.9.3, Vitest 3.2.7, Playwright 1.63.0 and installed Chrome. Test conversations were synthetic and stored in isolated temporary databases. Network sandbox restrictions initially prevented localhost connections; HTTP/browser checks were rerun with authorized local process access. They did not use the personal conversation database.

| Check | Observed result |
|---|---|
| Server/packages/tests TypeScript | PASS, `tsc -p tsconfig.json --noEmit` |
| Web TypeScript | PASS, `tsc -p apps/web/tsconfig.json --noEmit` |
| Source lint | PASS |
| Unit and integration tests | PASS, **55/55** in 6 files |
| Pinned production web build | PASS, Vite **8.4.2**; JavaScript 649.72 kB, gzip 200.36 kB |
| Existing browser regression suite | PASS, **13/13** |
| New rendered workflow suite | PASS, **7/7**, viewports 1440x900 and 390x844 |
| UI evidence record validator | PASS; rendered screenshots also inspected locally |
| `git diff --check` | PASS |
| Packaged Windows application | PASS, isolated-profile launch of `release/win-unpacked/ContextGraph.exe`; real welcome UI and health version 0.2.0 |
| Packaged MCP | PASS, initialization reports 0.2.0 and exactly 17 tools |
| Desktop renderer settings | PASS, Node integration disabled, context isolation and sandbox enabled; no renderer `require`/`process` |
| NSIS installer and portable launcher | PASS on a clean GitHub Windows runner: build, unpacked app smoke, silent install and installed-app smoke, portable-app smoke, and checksum generation. The local managed Windows environment returned “Illegal System DLL Relocation” before the smoke report; this did not reproduce on the hosted runner. [Release workflow](https://github.com/AniketRB/Context-Graph/actions/runs/52936387331) |
| GitHub Actions source checks for `31a01b4` | Historical FAIL: typecheck, lint, unit tests, build and browser install passed on Ubuntu and Windows; browser tests failed on session filter readiness and a stale session/project request (HTTP 403). Logs were subsequently retrieved using the owner's stored credentials. The follow-up fix clears session filters with project changes, checks session membership before requesting the graph, and waits for selector readiness in the browser test. Hosted confirmation of this fix is pending its push. [Failed run](https://github.com/AniketRB/Context-Graph/actions/runs/52935977657) |

Follow-up session filter fix: both TypeScript checks, lint, production build, the existing browser suite (**13/13**) and workflow browser suite (**7/7**) passed locally. This follow-up used the installed root Vite **7.3.8** executable rather than the pinned web package Vite 8.4.2, so the hosted frozen-lockfile build remains the authoritative release build. The Windows release workflow now waits for successful source CI, then builds and smoke-tests both download formats before publishing the preview.

The new integration tests cover additive upgrade from a version-2 database, immutable source prompts, ten independent requested outcomes, seven verified outcomes retaining 70% through a business detour and re-analysis, evidence requirements, visible cancellation counts, generic completion claims, assistant suggestions, numbered/modal requests, session-specific workstreams, scoped historical context, alternative-group archiving and API validation. A separate protocol-stub regression exercises explicit managed-mode submission, persisted failure, and the distinction between submission and acknowledgement.

The new browser checks cover labelled interactive demo data, tutorial keyboard focus and dismissal, a 70% to 80% example, the real synthetic ten-item request and evidence review, responsive reflow, visible continuation actions, empty/loading/error/retry states and unexpected page errors. Evidence is generated under ignored `test-results/workflow/`; selected synthetic screenshots are retained under `docs/screenshots/workflow/`.

Desktop smoke used Electron 45.8.3 and a separate bundled Node 22.19.0 runtime verified against the official archive checksum. It loaded the actual packaged web UI, used a temporary database and deterministic analysis, and exercised the bundled MCP entry point. No personal history was imported. Selected smoke evidence and screenshot are in `docs/screenshots/workflow/`; raw output is in ignored `test-results/desktop/`. Runtime staging was checked for database files, environment files, transcripts and private data directories; none were included. Bundled dependency notices are retained.

**Limits:** semantic extraction quality has not been measured against human-labelled real conversations. Verification notes are user-supplied evidence, not an independent code audit. Real Codex mode-delivery/prompt/approval/resume/fork behavior and Claude transcript capture are not established by protocol-stub and browser tests. The Windows downloads are unsigned; a separate user-machine installation, Windows publisher signing, macOS packaging and a formal accessibility/security audit were not performed. Hosted confirmation of the session filter fix is pending. Coverage was not measured.

---

## Current local Windows revision — 2026-12-30

Executed on Windows with Node 22.19.0, pnpm 10.28.0, Playwright 1.63.0 and the installed Chrome browser. These results apply to the local integration changes and supersede the original release's Windows/integration caveats below.

| Check | Observed result |
|---|---|
| `pnpm typecheck` | PASS, server/packages/tests and web |
| `pnpm lint` | PASS, including Windows-normalized paths |
| `pnpm test` | PASS, **45/45** tests in 5 files |
| `pnpm build` | PASS |
| `pnpm test:e2e` | PASS, **13/13** browser checks, separate synthetic test database/profile |
| Real Codex CLI detection/auth status | PASS, installed `0.180.0-alpha.5.1`, authenticated |
| Real App Server smoke check | PASS, `initialize` and `thread/start`; no model prompt sent |
| Real history import | Completed a 372-file scan without reported parse/import errors; excluded 334 internal guardian review files |
| Local real-data instance | HTTP/SSE server on loopback port 4318; watching enabled at 5 seconds; 36 visible user-facing sessions at verification |

New regressions cover Windows path matching; UTF-8/CRLF and incomplete-record continuation; response-item-only histories; project discovery; session branch/prompt isolation; exclusion of analysis records and guardian review data; browser session selection; and active-HTML/unsafe-link/remote-image removal in context previews. Existing tests exercise all 17 MCP tools through a real SDK client. The onboarding/live-update race and MCP test cleanup were fixed during browser verification.

Source conversations remained read-only. Private imported data is stored separately in the Git-ignored `.local-data` directory and is excluded from the source archive. Existing internal review records from earlier imports are retained and hidden from normal workflow views.

**Limits:** extraction accuracy on this history has not been scored; generated tasks and branches are inferences, not verified facts. No full real Codex coding turn, real approval execution, real resume/fork flow, or MCP tool call from inside Codex was exercised. Claude transcript import is not implemented. No live external LLM, macOS run, coverage measurement, comprehensive security audit or new performance benchmark was performed.

Overall: usable local alpha; **not a production-readiness certification**. See RELEASE_READINESS.md.

---

## Original archive report (historical)

Environment: Linux 6.18, Node 22.23.5, pnpm 10.28, Chromium via Playwright 1.63. Run 2026-12-12 → 2026-12-15, including a **clean copy installed from the lockfile** (`pnpm install --frozen-lockfile && pnpm build && pnpm typecheck && pnpm lint && pnpm test`, then `pnpm serve` and the E2E suite).

## Results (actually executed)

| Suite | Result |
|---|---|
| `pnpm typecheck` (server/packages/tests + web) | pass, 0 errors |
| `pnpm lint` (custom: read-only Codex adapter, no stdout in MCP, no TLS bypass, no focused tests…) | pass |
| `pnpm test` – 4 files | **38/38 passed** (unit: 11; acceptance: 14; MCP+API+security: 8; Codex adapter: 5) |
| `pnpm test:e2e` – real server + Chromium + real MCP client | **11/11 passed** (also in the clean copy) |
| `pnpm build` | pass (UI bundle ≈ 588 kB, 180 kB gzip) |

## Acceptance tests (spec §24)

| # | Result | Evidence / caveat |
|---|---|---|
| 1 | ✅ | acceptance + E2E: modes created in UI, graph nodes, persist after restart |
| 2 | ✅ (deterministic) | Multi-intent prompt split into UI + Backend intents, shared-origin `related-to` relationship, original prompt stored once. **Method is the deterministic classifier, not an LLM**; no fixture is presented as LLM output. |
| 3 | ✅ | dashboard → navigation → permissions: dashboard stays *paused* and visible in Unfinished; natural branches + checkpoints created |
| 4 | ✅ | three alternatives from one checkpoint, compare, select; 2 archived, none deleted (API test + E2E) |
| 5 | ✅ | multi-date filter, mode filter, keyword; context package with all required sections, out-of-range instructions excluded |
| 6 | ✅ with caveat | A **real MCP SDK client** called the real stdio server; event arrived over SSE; the open browser page showed the new task with no reload (E2E, marker proves no navigation). **Not exercised from inside Codex** (not installed). |
| 7 | ✅ | related sessions suggested with evidence, unrelated kept separate, accept/reject honoured, fork metadata linked, no name-based merging |
| 8 | ✅ | server restart (E2E) and DB reopen (tests) preserve all entities |
| 9 | ✅ | paused task retrievable from Unfinished view with context |
| 10 | ⚠️ **Not validated against real Codex** | Create/resume/fork/prompt/stream/approval flow verified only against a **protocol stub** (`tests/helpers/fake-codex.mjs`) built from the schema in the official source. Requires Codex + `codex login` on the user's machine: Integrations → Validate App Server connection. |
| 11 | ✅ | disconnect keeps data and state; reconnect with a lost cursor re-imports 0 new events (duplicates skipped) — using rollout fixtures |
| 12 | ✅ | correction survives forced re-analysis and DB reopen; explicit clear allowed |
| 13 | ✅ | historical branch + context package leave HEAD, status, branches and uncommitted file contents unchanged (real temporary Git repo) |
| 14 | ✅ | Host/Origin rejection tested over raw HTTP; loopback default asserted; repo scanned for secret patterns (none) |
| 15 | ✅ Linux only | clean install from lockfile with documented commands; macOS/Windows untested |

## Performance (SYNTHETIC data; this machine only)

5 projects, 50 sessions, 1,000 events, 107 tasks (87 from analysis + 20 created directly), 50 modes, 23 branches, 261 relationships, 88 checkpoints.

```
SYNTHETIC dataset: 1000 events ingested+analyzed in 1752 ms (571 events/s)
tasks from analysis: 87; plus 20 directly-created synthetic tasks
projects=5 sessions=50 events=1000 tasks=107 modes=50 branches=23 relationships=261 checkpoints=88
graph build (view=project, depth 3)                3.7 ms
   → 56 nodes, 112 edges
graph build (view=unfinished, depth 3)             1.9 ms
   → 67 nodes, 117 edges
graph build (view=timeline, depth 3)               1.6 ms
   → 45 nodes, 8 edges
graph build (view=session, depth 3)                3.0 ms
   → 129 nodes, 173 edges
graph build (depth 4, project)                     1.9 ms
full-text search "dashboard"                       1.8 ms
search with date + mode filter                     1.8 ms
context package (whole project)                    2.5 ms
unfinished work list                               2.8 ms
re-ingest 1000 duplicates (idempotent)            29.1 ms
database size: 4232 KiB
```

Browser rendering performance with large graphs was **not measured**; the server caps graphs at 600 nodes.

## Defects found and fixed during testing

1. Git remote normalization left `.git` when a trailing slash followed it (unit test).
2. Sentence splitting missed "…, so implement …" intents (smoke test).
3. Server shutdown hung while a browser held an SSE stream (E2E) → `forceCloseConnections` + 3 s exit guard.
4. UI requested `/api/projects/null/graph` on first render (E2E console check) → gated on resolved project.
5. FTS stemming made partial-word queries miss (smoke test) → unicode61 tokenizer with prefix match.

## Not tested / environmental limits

Real Codex (CLI, auth, App Server, MCP inside Codex); optional LLM provider against a live model; Windows/macOS; screen readers; very large histories (>1,000 events per project) in the browser; concurrent multi-user access.
