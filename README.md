# ContextGraph

**Track what you asked your coding agent to do—and what remains.** ContextGraph organizes conversations into connected modes, source-linked requirements, checkpoints and branches.

Keep using Codex normally. ContextGraph reads its local conversation files and organizes each session into modes, tasks, checkpoints, decisions, and conversation branches. Select an item to inspect its original messages and evidence.

**Status: alpha.** Real Codex history import and a basic App Server connection have been exercised on Windows. The default classifier uses keywords and rules, so classifications need human review. See [validation results](docs/TEST_REPORT.md) and [known limitations](docs/KNOWN_LIMITATIONS.md).

## Windows application

Download the Windows executable from [GitHub Releases](https://github.com/AniketRB/Context-Graph/releases). The packaged application includes its runtime; the source-development commands below are not required to run it. Your coding agent is installed and authenticated separately.

Packaging source and build instructions are in this repository. Generated `.exe` files stay out of Git history. See [desktop setup and rebuilding](docs/DESKTOP.md).

## What changed in 0.2.0

- **Requests & outcomes:** inspect the original prompt, review each detected requirement, and distinguish verified completion from an agent's implementation claim.
- **Automatic conversation workstreams:** detected UI, Backend, Business and other modes get connected organizational branches. Earlier work stays outstanding through detours.
- **Interactive introduction:** explore labelled sample data, skip the tour, and replay it from Help.
- **Evidence-backed review:** correct requirement text or status, record verification notes, and keep the original source intact.

Seven verified requirements out of ten display **70% verified**, even if another item was reported implemented. This measures tracked request coverage, not overall code quality. Mode organization alone does not change the destination agent thread.

The [changelog](CHANGELOG.md) compares this update with the previous published commit.

![Requests, evidence and connected workstreams using synthetic demo data](docs/screenshots/workflow/requests-desktop.png)

The overview aggregates tracked requests; each original prompt also keeps its own completion percentage. The screenshots contain labelled synthetic examples.

## Run locally alongside Codex

**Start with read-only history watching.** It captures conversations without requiring agents to call tools or changing how you use Codex. MCP and managed chat are optional.

Requirements: Git, **Node.js 22.19 or newer**, **pnpm 10.28.0**, and an existing local Codex installation with session history. ContextGraph uses `CODEX_HOME`, or defaults to `~/.codex`.

If pnpm is missing, install the pinned version:

```sh
npm install --global pnpm@10.28.0
```

Then run:

```sh
git clone https://github.com/AniketRB/Context-Graph.git
cd Context-Graph
pnpm install --frozen-lockfile
pnpm build
pnpm local:connect
pnpm local:start
```

Open **http://127.0.0.1:4318**. Keep the terminal running; press **Ctrl+C** to stop it.

- `local:connect` explicitly opts in to read your local Codex history. The first import can take several minutes. It discovers projects by recorded working directory or Git remote, analyzes conversations locally, and enables watching every five seconds. Re-running it resumes from saved progress and deduplicates messages. Internal approval-review sessions are excluded.
- `local:start` starts the viewer with the private `.local-data/contextgraph.db` database and disables external LLM analysis for this launcher. It does not register MCP or modify Codex configuration. Your database persists between runs and is ignored by Git.
- Continue chatting in Codex desktop, CLI, or IDE. New locally recorded activity appears after a polling delay. Watching history does not give ContextGraph control of a separately running Codex session.

**Windows:** after initial setup, double-click [Start Local.cmd](Start%20Local.cmd) for later launches. If PowerShell blocks the `pnpm.ps1` shim, use `pnpm.cmd` in the commands above; changing your execution policy is unnecessary.

## Explore a conversation

1. Choose a project from the top bar. Start with **Requests & outcomes** to inspect requested work and evidence.
2. Select a conversation in that view, or open **Sessions**, then click **View workflow** for its graph.
3. Use **Project**, **By mode**, **Sessions**, **Timeline**, or **Unfinished**. The **Filter by session** control selects one chat or all project sessions.
4. Set depth to **3** for tasks, checkpoints, decisions, and branches; depth **4** adds originating prompts.
5. Select a node for source messages, evidence, status history, relationships, and actions. Correct inaccurate mode assignments in the details panel.
6. Use **Unfinished work → Get context to resume**, review the package, and copy it into Codex to continue.

Branches represent conversation divergence or alternatives; they do not create Git branches or modify source files. A conversation only shows decisions and branches when there is recorded or inferred evidence. Agent completion claims stay separate from user-confirmed completion.

![Graph and details panel with synthetic demo data](docs/screenshots/e2e-graph-panel.png)

## Optional agent connections

| Connection | What it provides | Current scope |
|---|---|---|
| Codex history watching | Automatic capture and workflow analysis | Recommended first setup; source session files stay read-only |
| ContextGraph MCP server | 17 tools to retrieve context and record tasks, decisions, checkpoints, and progress | Compatible MCP clients; agents choose when to call tools |
| Codex managed chat | ContextGraph-owned App Server client for managed threads | Basic real connection validated; full real prompt/approval/resume/fork flows still need validation |
| Claude Code or other coding agents | Access to ContextGraph through MCP | Automatic Claude transcript capture is not implemented |

**Codex MCP:** open **Integrations → Register with Codex now**. The app shows the exact command for your checkout and database. Registration changes Codex configuration only when you explicitly choose it. Start a new Codex session afterward and check its tools.

**Claude Code:** **Integrations → Claude Code and other MCP clients** provides JSON server configuration for your local database. Follow [Claude Code's MCP setup instructions](https://code.claude.com/docs/en/mcp). MCP provides tools; it does not automatically import every Claude chat.

The full [local setup guide](docs/LOCAL_SETUP.md) covers capture controls, storage, MCP, and managed chat.

## Try sample data

```sh
pnpm demo:seed
pnpm start
```

Open **http://127.0.0.1:4317** and select the labelled demo project. On Windows, **Start Demo.cmd** uses its own `.demo-data` database. Demo screenshots use synthetic data.

## Privacy and storage

- The recommended local launcher keeps analysis on your computer and serves on loopback.
- Never publish `.local-data`, `.demo-data`, `.env` files, backups, personal exports, or real-conversation screenshots. They can contain private code or credentials.
- Stop ContextGraph before backing up its database directory. Keep that directory when updating the source; migrations run automatically.
- The general server supports an optional OpenAI-compatible LLM provider. Configuring an external provider sends prompt text to it. The recommended local launcher disables that integration.
- This alpha has no server authentication. Run it on localhost; it is not a public hosted service.

## Development and checks

```sh
pnpm dev
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

Development uses API port **4317** and Vite port **5173**. Stop another server using 4317 first. The recommended real-history viewer uses **4318**.

See [TEST_REPORT.md](docs/TEST_REPORT.md) for executed checks, packaged runtime validation, and remaining gaps. The original alpha's results are retained there as historical evidence.

Architecture: React + XYFlow, Fastify HTTP/SSE, SQLite, a shared TypeScript Engine, and an MCP server. Read [ARCHITECTURE.md](docs/ARCHITECTURE.md), [DATA_MODEL.md](docs/DATA_MODEL.md), and [AGENTS.md](AGENTS.md).

## Contributing and license

Useful next work includes extraction-quality evaluation, complete real Codex managed-chat validation, a Claude transcript adapter, and large-history improvements. See [CONTRIBUTING.md](CONTRIBUTING.md) and [RELEASE_READINESS.md](docs/RELEASE_READINESS.md).

**UNLICENSED.** Source is published for inspection; an open-source license has not been granted. All rights reserved unless the owner separately grants permission. This repository should not be described as open source until a license is selected.
