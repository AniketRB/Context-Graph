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

## Intelligence

Providers are tried in order: optional OpenAI-compatible LLM (local or external), then the **deterministic fallback** (always on). The deterministic provider is a lexicon/rule engine: it splits prompts into intent segments, scores mode keywords (evidence = matched keywords), detects declared modes ("we are now in X mode"), tasks (imperative verbs), decisions, blockers, completion claims and file paths. It is **not semantic understanding** and is labelled `deterministic` on every record. Results are cached by content hash (`analysis_cache`); only unanalyzed events are processed. User corrections (`mode_links.corrected=1`) always win over re-analysis.

Divergence detection: when a prompt creates new tasks while the session's previous focus tasks are still open and unmentioned, the old tasks become `paused` (next action set), and—if there is subject overlap or a pivot phrase—a `derived-from` relationship, a checkpoint and a *natural* branch are created. Pure continuations match an existing open task by similarity instead and create nothing.

## Security model

Loopback bind by default (warning otherwise); `Host` header allowlist (DNS-rebinding defence); `Origin` allowlist for mutating requests; no auth because the surface is localhost-only (anything running as your user on this machine can reach it — see limitations). Imported text is data: it is stored, classified and quoted, never executed. The Codex adapter has no write APIs (enforced by `scripts/lint.mjs`). No Git writes anywhere. Secrets are redacted in server errors/logs.

## Deviations from the recommended stack (and why)

- **`node:sqlite` instead of Drizzle + better-sqlite3**: zero native build step makes installation reliable; migrations are plain versioned SQL. Requires Node ≥ 22.13 (experimental warning suppressed).
- **Fewer packages** than the suggested layout (no separate `graph`, `checkpoints`, `context` packages): they are cohesive parts of the engine and splitting them would add indirection without benefit at MVP size.
- **Playwright E2E is a Node script**, not `@playwright/test`, to keep dependencies small.
- **Tauri packaging** not done (optional in spec).
