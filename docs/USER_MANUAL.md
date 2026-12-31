# ContextGraph User Manual

ContextGraph is a local tool that turns your AI coding conversations into a **map of your work**. The conversation is linear, but the work is not: you start a dashboard redesign, get pulled into fixing navigation, then into permissions. ContextGraph keeps the dashboard objective visible, remembers the decisions you made, lets you return to checkpoints and compare alternative approaches.

It is **independent of your agent**. It does not replace Codex; you keep working in Codex and ContextGraph reads (and optionally helps) alongside it.

> This manual only documents commands and behaviour that exist in this version. See **Known limitations** (Help → known limitations) for what is not supported.

## 1. Key concepts

Start on **Requests & outcomes**. Choose a conversation, inspect its original requests and review the extracted requirements. Seven verified requirements out of ten means 70% verified; reported implementation, blocked and deferred work stay outstanding. Evidence supplied during manual review is your recorded confirmation, not an independent audit by ContextGraph.

Use **Take the guided tour**, or **Help → Replay guided tour**, to explore labelled interactive sample data. The guide can be skipped and is not shown on every launch. It demonstrates automatic modes, connected workstreams, a business detour, evidence and continuation without changing real conversations.

| Term | Meaning |
|---|---|
| **Project** | Usually one repository. Sessions join a project by repository path or Git remote (or by you assigning them) — never by similar names. |
| **Session** | One agent conversation (e.g. one Codex thread). |
| **Mode** | A *category* of intent, such as UI, Backend, Debugging, Business. Modes are not a fixed list: they are created automatically or by you. One prompt/task can belong to several modes. |
| **Task** | A specific objective ("Redesign the student profile"). Statuses: identified, planned, in progress, paused, blocked, implemented, verified, completed, abandoned. |
| **Requirement** | One tracked outcome from a user request, with its own status, source and evidence. Implementation subtasks do not replace the original request. |
| **Workstream** | A mode's organizational branch within a conversation. Separate workstreams can share dependencies without sharing active focus across conversations. |
| **Checkpoint** | A saved snapshot of where things stood: decisions, completed and unfinished work, next steps, files, read-only Git state, and references to the source messages. |
| **Decision** | A recorded choice ("we decided to use Tailwind"). |
| **Branch** | A *conversation-level* alternative or divergence. It never creates a Git branch or changes files. |

**Completion rule:** an agent saying "done" moves a task at most to *implemented*. *Verified* needs evidence; *completed* is confirmed by you.

## 2. Requirements and installation

For the source workflow, use **Node.js ≥ 22.19** and **pnpm 10.28.0**. The Windows desktop application includes its runtime; see [DESKTOP.md](DESKTOP.md). Consult TEST_REPORT for executed checks and untested platforms.

```bash
corepack enable              # or: npm i -g pnpm@10
pnpm install
pnpm build                   # builds the web UI
pnpm start                   # builds if needed and starts the server
```

Open **http://127.0.0.1:4317**. The server listens on loopback only.

- **Database:** created automatically on first start at `~/.contextgraph/contextgraph.db` (override with `CONTEXTGRAPH_DATA_DIR`). Migrations run automatically.
- **Configuration:** copy `.env.example` to `.env` or set environment variables (port, data dir, Codex home, optional LLM provider).
- **Shutdown:** press Ctrl+C in the terminal. **Update:** pull the new version, run `pnpm install && pnpm build`, restart; migrations apply automatically and keep your data.
- **Development mode:** `pnpm dev` (server + Vite on http://127.0.0.1:5173).

## 3. First run (onboarding)

1. Read the welcome and choose **Get started** (or **Explore labelled demo data**: a clearly marked sample project, isolated from yours).
2. **Create a project** and optionally enter the repository path.
3. **Detect Codex**: shows whether the CLI and your Codex home were found. You can skip everything Codex-related.
4. **MCP** (optional): a command to register ContextGraph's MCP server with Codex.
5. **Import history** (optional, read-only, opt-in).
6. **Open the workspace**, then explore or skip the interactive guide.

You can correct a requirement from **Review**, record evidence, change its status or remove it from scope. Removing an outcome is a recorded scope change rather than completed work. Add a missed required outcome only when you intend to include it; assistant suggestions do not become commitments automatically.

After selecting a conversation, **Set this conversation's mode** lets you reuse or create a named mode. By default this organizes ContextGraph only. Sending mode instructions is a separate explicit managed Codex action; the result reports whether it was submitted or failed. It does not guarantee the agent followed the instructions.

## 4. Connecting Codex

Open **Integrations**. The **capability registry** lists what works on *your* machine, each as `supported`, `opt-in`, `untested`, `unavailable` or `unsupported`, with the reason. Unsupported actions are disabled and explained.

### 4.1 Companion mode (you keep using Codex as usual)

- **History import** reads Codex's local session files (`$CODEX_HOME/sessions/**/rollout-*.jsonl`, also `.jsonl.zst`) — **read-only**; ContextGraph never modifies them. You must tick the opt-in checkbox first. Imports are incremental and idempotent: running it again never duplicates anything.
- **Watching** (optional) polls those files every few seconds. It is *near-live*, not a push stream. Messages younger than ten minutes seen while watching are labelled **live**; everything else is labelled **imported**. A historical import is never called live.
- Sessions are added to a project automatically only when their working directory is inside the project's repository, or their Git remote matches. Others appear under **Sessions → Unassigned**, where you can add them to a project. **Disconnect** on a session detaches it.
- **MCP tools** (below) let Codex read context and record decisions/tasks.

### 4.2 MCP server

Integrations shows the exact registration command, for example:

```bash
codex mcp add contextgraph --env CONTEXTGRAPH_DB=<db path> -- npx tsx <repo>/packages/mcp/src/stdio.ts
```

You can run it yourself or click **Register with Codex now** (it changes your global Codex configuration, so it asks first). Verify with `codex mcp list` or the status line on the Integrations page.

Tools: `get_project_context`, `list_modes`, `create_mode`, `switch_mode`, `get_active_context`, `register_intent`, `create_task`, `update_task`, `link_entities`, `create_checkpoint`, `get_checkpoint`, `search_history`, `get_unfinished_tasks`, `create_branch`, `compare_branches`, `record_decision`, `report_progress`.

Honest limits: MCP lets Codex *call* these tools; it does **not** force Codex to call them, and it cannot inject prompts into a Codex session you started elsewhere. ContextGraph therefore does not rely on voluntary calls — history import covers capture. The server sends agent instructions (retrieve context before resuming, don't drop unfinished objectives, require evidence for completion).

### 4.3 Unified workspace (managed chat)

Click **Managed chat** in the top bar to talk to Codex through the official **Codex App Server** from inside ContextGraph: create a thread, **Fork** it natively, resume an imported thread, send prompts with optional project context attached, watch streamed responses and answer approval requests (Accept / Decline / Cancel turn). Codex's own login, sandbox and approval policy still apply.

Use **Integrations → Validate App Server connection** to test (it runs `initialize` and `thread/start`; no prompt is sent). If Codex is missing or not logged in (`codex login`), managed chat explains why and is disabled.

Managed chat cannot control Codex CLI/IDE/desktop sessions that you started yourself. For those, use MCP retrieval or **copy a context package** and paste it.

## 5. Modes

- **Automatic:** prompts are classified into modes. Without a configured semantic model this uses a *deterministic keyword and rule classifier*, labelled `deterministic` everywhere; it is explainable (each association shows its evidence) but not true semantic understanding. Optional LLM providers are described in Settings.
- **Declared:** "We are now in UI change mode" activates (and creates) that mode and records a checkpoint.
- **Manual:** Modes page → create, rename, activate, pause, archive/restore. **Merge** only happens when *you* confirm a suggested duplicate; history moves to the target and the merged mode is archived, not deleted.
- **Overlap:** an item can belong to several modes (shown as chips). **Correct** a classification in the detail panel by toggling mode chips; your correction is marked ✎ and **is never overwritten** by later automatic analysis (use "Allow automatic reclassification" to undo).

## 6. The graph

Nodes: ◈ project, ◐ mode, ☐ task, ⚑ checkpoint, ✦ decision, ⑂ branch (dashed), ❝ prompt, ◷ session. Left stripe colour = mode. Status icons: ○ identified ◔ planned ◑ in progress ❚❚ paused ⛔ blocked ◕ implemented ✔ verified ✔✔ completed ✕ abandoned.
Edges: grey = structure; blue = semantic relationship (related-to, depends-on, originated-from, blocks, continues, implements, supersedes, explores, derived-from); dashed/animated = **suggested** (accept or reject in the panel).

Controls: **views** (Project, By mode, Sessions, Timeline, Unfinished), **depth** (1 modes → 4 includes originating prompts), mode filter, status filter, date range, node search (matches stay highlighted), **Focus selection**, show/hide relationships and suggested links, collapse/expand a mode (select it first), zoom/pan/fit controls and a minimap. Raw messages are always stored; the graph shows meaningful entities by default.

Select any node to open the **panel**: original prompt, agent response, intentions detected and their modes with confidence, status history with evidence, relationships, files, sessions, decisions, checkpoint history, and actions (change status, create checkpoint, **Get context to resume**).

## 7. Unfinished work

The **Unfinished work** page lists every objective that is paused, blocked, planned, in progress or only *implemented* (claimed, not verified) — with why it stopped, how long it's been idle, and the prompt it originated from. **Get context to resume** builds a context package for it. When you diverge (dashboard → navigation → permissions), the dashboard task becomes *paused*, a checkpoint is saved and a *natural* branch records the divergence — it never disappears.

## 8. Checkpoints, history and context packages

- Checkpoints are automatic at mode switches, divergences, blockers and completion claims, and manual on the Checkpoints page. Summaries are marked as derived; source messages are always linked.
- **History & search:** full-text search over prompts, responses, tasks, decisions, checkpoints and mode names; filter by date, mode, status and type.
- **Context package:** project, objective, original instructions (quoted verbatim), decisions, completed and unfinished work, dependencies, excerpts, file references, known state, recommended continuation. **Preview, Copy, Download (.md/.json), Save**, or attach to a managed chat message. Nothing is sent anywhere unless *you* do it. Historical text is treated as data, never as instructions.

## 9. Branching

- **Natural:** created automatically when new objectives diverge from an unfinished one (trivial continuations don't branch).
- **Exploratory:** Branches page → choose a checkpoint and create several named alternatives; compare them side by side; **Select preferred** archives the others (never deletes).
- **Historical:** revisit a checkpoint (**Context from here**) or create a historical branch from it.
- Native Codex forks are used only in managed chat; otherwise a branch is a **context-based continuation** and is labelled that way.
- **Conversation branches are not Git branches.** ContextGraph never reverts files, checks out, commits or pushes. Checkpoints record Git state read-only.

## 10. Worked example

1. In Codex, in your repository, say: "We are now in UI change mode. Redesign the student profile and introduce an achievements API."
2. In ContextGraph (history imported, or via managed chat): modes **UI** (active) and **Backend** appear; two tasks, linked *related-to* with "shared origin" evidence.
3. You ask: "Actually, first fix the navigation menu", then "make navigation depend on permissions". The dashboard/profile objective turns *paused*; checkpoints and a natural branch appear; **Unfinished work** still lists it.
4. Create a manual checkpoint. Later, open **Unfinished work → Get context to resume**, copy the package into Codex (or attach it in managed chat) and continue.

**What is live and what is a fallback:** with managed chat, messages are `managed`/live and streamed. With history import, data arrives when files are read (`imported`, or `live` if observed within minutes while watching). Without MCP or managed chat, nothing is injected into a running Codex session — you carry context over by copy/paste.

## 11. Privacy and data

- Everything is stored in the local SQLite database (Settings shows the path). No account, telemetry or cloud upload.
- An optional LLM provider, if you configure one, receives **prompt text**; the Settings page labels external hosts with a warning. A local provider (e.g. Ollama on 127.0.0.1) keeps data on your machine.
- **Export:** Settings → Export project (JSON). **Delete:** Projects → Delete (type the project name; irreversible). **Disconnect:** Integrations → Disconnect keeps all data.
- Secrets are redacted from logs. Never put credentials in prompts you don't want stored.

## 12. Troubleshooting

| Problem | What to do |
|---|---|
| Server won't start: "port in use" | Set `CONTEXTGRAPH_PORT`. |
| `node:sqlite` missing / old Node | Upgrade to Node ≥ 22.13. |
| Codex "unavailable" | Install it (`npm i -g @openai/codex`), set `CODEX_BIN`, click Re-detect. |
| Not logged in | Run `codex login` in a terminal. |
| No sessions imported | Tick the opt-in on Integrations, check the Codex home path, click Import now. Check "unassigned" sessions on the Sessions page. |
| Sessions not joining my project | Set the project's repository path (Projects → Set repo) so paths/remotes can match. |
| MCP tools missing in Codex | Run the registration command, restart Codex, check `codex mcp list`. |
| Graph looks stale | Header shows live status; if "reconnecting", reload. Data is never lost. |
| Duplicates after re-import | Not expected (imports are idempotent). Report with the Integrations import summary. |
| "Unsupported" actions | See the reason text; the capability simply doesn't exist for that agent. |
| Database errors | Stop the server, copy `~/.contextgraph/` somewhere, restart. Do not edit the DB while running. |

Classification is only as good as the configured provider. If a mode looks wrong, **correct it** — corrections stick.
