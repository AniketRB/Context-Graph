# Changelog
## 0.2.0 — request fulfillment and desktop workspace

Comparison baseline: `68df033` (published local Codex workflow alpha).

| Before | After |
|---|---|
| The graph was the default opening page. | Requests & outcomes opens first, with original requests, requirement checklists and verified completion. Graph, timeline and existing inspection controls remain available. |
| Tasks were tracked, but a multi-item prompt had no independent fulfillment ledger. | Each detected requested outcome has a source-linked requirement, status, evidence and review history. Agent suggestions do not automatically become user commitments. |
| A broad assistant completion claim could be applied to several focused tasks. | Completion attribution is narrower; reported implementation remains separate from verified fulfillment. |
| Active mode state was project-wide. | Conversation workstreams give detected modes separate workflow branches and session focus. A branch is organizational unless an explicit agent action is performed. |
| Opening a session workflow could briefly request a graph with a stale session filter. | Session selection now waits for the matching project session list, and changing projects clears the previous session filter. |
| A conversational detour could pause previous work automatically. | Detours preserve outstanding work without treating the topic change as an explicit pause. |
| Selecting a preferred branch silently archived siblings from its checkpoint. | Preference and archiving are separate choices, so parallel workstreams remain available. |
| First-use guidance concentrated on connection setup. | A skippable, replayable interactive sample teaches modes, connected branches, detours, verification and continuation. |
| Running required a source checkout and local development runtime. | Windows desktop packaging and reproducible build instructions are tracked; executable assets belong in GitHub Releases, outside Git history. |
| Verification was recorded from one local run. | New regression checks cover requirement evidence, session scope and rendered workflow states; CI checks source on Windows and Linux. |

The database migration is additive. Existing raw conversation events are preserved. Existing tasks seed a conservative request ledger; users can review the extracted requirements and request analysis of existing history.

The default detector remains deterministic and English-centric. Completion percentages describe the tracked requirements and recorded evidence, not independently certified software quality. Automatic organization does not promise control of a separately running Codex/Claude chat. See [known limitations](docs/KNOWN_LIMITATIONS.md), [workflow design](docs/WORKFLOW_DESIGN.md), [desktop instructions](docs/DESKTOP.md), and [executed checks](docs/TEST_REPORT.md).

## Local alpha revision
Real Codex history setup and local launcher; streaming/incremental import; internal guardian review exclusion; per-session workflow filter; paginated transcripts; Windows path/process/test fixes; sanitized Markdown; Claude MCP configuration preview; first-run onboarding race fix. Published as `68df033`. The owner chose to keep UNLICENSED.

## 0.1.0 – first product draft
Local server and web UI; projects, sessions, modes, tasks, intents, checkpoints, decisions, branches, relationships; graph (project/mode/session/timeline/unfinished); history search; context packages; 17-tool MCP server; Codex history importer and App Server client; capability registry; user manual in-app.
