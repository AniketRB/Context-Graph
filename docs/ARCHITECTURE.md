# Architecture

```
Official Codex ──► history importer (read-only rollout files) ─┐
Official Codex ──► local MCP server (stdio, separate process) ─┼─► Engine ──► SQLite (WAL) ──► workflow_events
Web UI ◄─► Fastify HTTP/SSE ◄─► Codex App Server adapter ──────┘      ▲                            │
                                                                       └──── EventTailer (polls) ◄──┘  → SSE → browser
```

One **Engine** (`packages/core`) owns all behaviour; the HTTP server, the MCP server and importers are thin shells around it. Every mutation appends a row to `workflow_events`. The HTTP server tails that table and pushes new rows over **SSE**, so a change made by the *separate* MCP process appears in an open browser without refresh. Events have persistent integer ids; `EventSource` reconnects with `Last-Event-ID` and the server replays the gap (tested). Ephemeral streaming deltas from managed chats bypass the table.

## Packages

| Path | Responsibility |
|---|---|
| `packages/shared` | Types, enums (statuses, relationship kinds, event types). Browser-safe. |
| `packages/database` | `node:sqlite` wrapper, transactions, append-only migrations, FTS5 index. |
| `packages/events` | Event append, replay, tailer. |
| `packages/intelligence` | Provider interface; deterministic classifier; optional OpenAI-compatible LLM provider. |
| `packages/core` | Engine (projects, sessions, modes, tasks, relationships, checkpoints, branches, search), graph builder, context packages. (Checkpoint, context and graph logic live here rather than separate `checkpoints`/`context`/`graph` packages; see Deviations.) |
| `packages/mcp` | 17-tool MCP server (official SDK) + stdio entry point. |
| `packages/adapters/codex` | Rollout parser/importer, App Server JSON-RPC client, detection and capability registry. |
| `apps/server` | Fastify REST + SSE + static UI, Codex manager, demo seeder. |
| `apps/web` | React + XYFlow (React Flow) + Tailwind UI. |
| `apps/desktop` | Electron window and lifecycle, isolated loopback backend, packaged runtime and release configuration. |

## Intelligence

Providers are tried in order: optional OpenAI-compatible LLM (local or external), then the **deterministic fallback** (always on). The deterministic provider is a lexicon/rule engine: it splits prompts into intent segments, scores mode keywords (evidence = matched keywords), detects declared modes ("we are now in X mode"), tasks (imperative verbs), decisions, blockers, completion claims and file paths. It is **not semantic understanding** and is labelled `deterministic` on every record. Results are cached by content hash (`analysis_cache`); only unanalyzed events are processed. User corrections (`mode_links.corrected=1`) always win over re-analysis.

Divergence detection preserves earlier unfinished tasks without inferring an explicit pause from a topic change. Subject overlap or pivot language can produce a suggested relationship and a natural branch. Session-scoped mode workstreams reuse project mode definitions while keeping conversation focus separate. Organization alone does not change native agent threads or source-code workspaces.

## Requests and evidence

`prompt_requests` references immutable user events. `request_requirements` stores stable derived outcomes independently of implementation subtasks; `requirement_history` records review changes and evidence. Verified completion uses in-scope requirements as its denominator, keeps cancellations visible, and treats reported implementation as outstanding verification. User corrections are retained through re-analysis.

Checkpoint snapshots and session/mode/request-scoped context prevent unrelated current work from silently entering continuations. Older checkpoints without a complete snapshot remain distinguishable. Explicit mode delivery uses a supported managed Codex turn and records submission or failure; submission does not establish model compliance or control over a separate agent application.

The desktop build bundles application entry points and web assets with a runtime, using isolated application data. It does not bundle personal history. The renderer has no Node integration, has context isolation and sandboxing enabled, and cannot navigate to arbitrary external pages. Read [DESKTOP.md](DESKTOP.md) and the test report for build and validation details.

## Security model

Loopback bind by default (warning otherwise); `Host` header allowlist (DNS-rebinding defence); `Origin` allowlist for mutating requests; no auth because the surface is localhost-only (anything running as your user on this machine can reach it — see limitations). Imported text is data: it is stored, classified and quoted, never executed. The Codex adapter has no write APIs (enforced by `scripts/lint.mjs`). No Git writes anywhere. Secrets are redacted in server errors/logs.

## Deviations from the recommended stack (and why)

- **`node:sqlite` instead of Drizzle + better-sqlite3**: zero native build step makes installation reliable; migrations are plain versioned SQL. Requires Node ≥ 22.13 (experimental warning suppressed).
- **Fewer packages** than the suggested layout (no separate `graph`, `checkpoints`, `context` packages): they are cohesive parts of the engine and splitting them would add indirection without benefit at MVP size.
- **Playwright E2E is a Node script**, not `@playwright/test`, to keep dependencies small.
- **Electron desktop packaging** supplies the existing web application and a bundled backend/runtime, rather than rewriting the UI in a second framework.
