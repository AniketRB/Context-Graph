# Use ContextGraph with local coding agents

This build is an alpha. A working demo is different from validated integration with a real agent. See TEST_REPORT.md for the checks actually run.

## First setup

Install Node.js 22.19 or newer and pnpm 10. From the source directory:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm local:connect
pnpm local:start
```

`local:connect` is an explicit opt-in to read your local Codex session files. It discovers projects by working directory or Git remote, imports conversations, runs the local deterministic classifier, and enables watching in ContextGraph's separate database. It does not modify Codex transcripts. Large first imports can take several minutes. Re-running it resumes from saved file cursors and deduplicates messages.

Codex's internal `guardian` approval-review sessions are excluded. These contain quoted transcripts for permission review rather than new developer requests. Older imported review records remain stored, but normal session/task/branch/checkpoint/search views hide their derived work.

`local:start` opens the server at http://127.0.0.1:4318 and disables external LLM analysis for this launcher. On Windows, double-click **Start Local.cmd** after setup. Keep its terminal open; Ctrl+C stops it. The sample-data launcher uses a separate database and port 4317.

The local launcher stores private history in `.local-data/contextgraph.db`, which is ignored by Git. This directory must never be included in a public archive, repository, screenshot or bug report. Back it up while ContextGraph is stopped. A source update should keep the directory; migrations run automatically. Do not delete the database to update the app.

## Explore each conversation

1. Choose a project in the top bar.
2. Open **Sessions** to see its conversations and original messages. Expand a session title and use Previous/Next messages for longer transcripts.
3. Click **View workflow** for the session. The graph's **Filter by session** control scopes modes, tasks, checkpoints, decisions and branches to that conversation. Choose all sessions to return to the project overview.
4. Use **Project** or **By mode** with depth 3 for the work breakdown; depth 4 adds originating prompts. **Sessions** shows the chronological prompt chain. **Timeline** and **Unfinished** provide other views of the same selected session.
5. Click a task, prompt, decision, checkpoint or branch for its detailed evidence. Correct mistaken mode assignments in the panel.
6. Open **Unfinished work** and use **Get context to resume** for a task. Review the package before copying it into an agent.

Modes and natural branches are inferred suggestions from a keyword/rule classifier. They do not reconstruct an agent's internal reasoning, and they are not Git branches. An apparently completed task still needs your verification. Not every conversation will contain a branch or decision.

## Watching and managed Codex chat

In **Integrations**, opt-in history import and watching control capture. New activity appears after a polling delay. You can enable project discovery for unmatched working directories. Disable watching to stop capture while preserving the imported database.

**Validate App Server connection** performs initialization and creates an empty Codex thread without sending a prompt. **Managed chat** uses an App Server process owned by ContextGraph. It can create/resume/fork managed threads and surface approvals. Observing transcript files does not attach this UI to the live execution of a separately running Codex chat.

## Optional MCP connection

History watching captures conversations even when agents do not call MCP tools. MCP additionally lets an agent retrieve context and explicitly record tasks, decisions and progress.

**Integrations → Register with Codex now** shows and registers the exact command for this checkout and database, using the installed pinned TypeScript loader. That action changes Codex configuration and is left to the user. Start a new Codex session after registration and verify the tool list.

For **Claude Code**, Integrations provides a JSON MCP server configuration for this same local database. Follow [Claude Code's MCP instructions](https://code.claude.com/docs/en/mcp) to add it. Other MCP clients can use the same server entry. This version has no automatic Claude transcript importer or Claude managed-chat adapter; using its MCP tools does not automatically capture every Claude message.

## Before sharing the source

Only publish source and synthetic fixtures. Exclude `.local-data`, `.demo-data`, databases/WAL files, `.env` files, personal exports, logs and screenshots of real conversations. The current repository metadata is `UNLICENSED`; choose and add an open-source license before describing a public repository as open source. See RELEASE_READINESS.md.
