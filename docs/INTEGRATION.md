# Codex integration — what was verified and how

## Local revision: Windows verification

After the original release, the actual installed Codex Desktop CLI `0.180.0-alpha.5.1` was detected and authenticated. Real local JSONL and compressed history was imported, and watching was enabled with a 5-second polling interval. The real App Server passed `initialize` and `thread/start` without a model prompt. This updates the original validation table below only for those checks; it does not validate a complete managed coding turn or MCP calls from inside Codex.

The new importer streams file snapshots and compressed metadata, uses byte cursors for appended plain JSONL, handles incomplete final records, excludes assistant analysis records, and skips internal guardian approval-review sessions. Newer histories that use response-item messages without the older user_message/agent_message event stream are supported.

Claude Code and other MCP clients can call ContextGraph tools after user configuration. They do not have automatic transcript capture in this build. See LOCAL_SETUP.md.

Sources inspected (openai/codex, cloned at development time; docs at developers.openai.com/codex and modelcontextprotocol.io):

- **Session history:** `codex-rs/history` (`RolloutLine`, `RolloutItem`), `app-server/tests/common/rollout.rs`. Files: `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<ts>-<uuid>.jsonl` (cold files may be `.jsonl.zst`). Lines: `{timestamp, type, payload}` with types `session_meta` (id, cwd, forked_from_id, git{commit_hash,branch,repository_url}), `response_item`, `event_msg` (`user_message`, `agent_message`), `turn_context`, `compacted`, … Unknown types are tolerated and reported.
- **App Server:** `codex app-server` speaks newline-delimited JSON-RPC (without a `"jsonrpc"` field) over stdio. Methods used: `initialize`/`initialized`, `thread/start`, `thread/resume`, `thread/fork`, `turn/start` (input `[{type:"text",text}]`), `turn/interrupt`; notifications `item/agentMessage/delta`, `item/completed`, `turn/completed`; server requests `item/commandExecution/requestApproval` and `item/fileChange/requestApproval` (reply `{decision: accept|decline|cancel}`). Other server requests get a JSON-RPC error.
- **MCP:** `codex mcp add <name> [--env K=V] -- <command…>`, `codex mcp list`.

## Validation status (honest)

| Item | Status |
|---|---|
| Rollout parsing | Validated against fixtures that follow the source-verified format (unit/integration tests). **Not yet run against a real Codex-produced file** — Codex was not installed in the development environment. |
| App Server client | Validated against a **protocol stub** written from the verified schema (`tests/helpers/fake-codex.mjs`). **Not validated against real `codex app-server`.** Use Integrations → *Validate App Server connection* on your machine; the result is stored and shown in the capability registry. |
| MCP server | Validated with the real MCP SDK client over stdio (all 17 tools). **Not yet exercised from inside Codex.** |
| Authentication | Never read; ContextGraph shells out to `codex login status` only. |
| Control of running CLI/IDE/desktop sessions | Unsupported by Codex; not attempted. |

Because Codex versions change, protocol details were taken from the repository at development time and may drift; the importer is version-tolerant, the App Server client reports errors verbatim.
