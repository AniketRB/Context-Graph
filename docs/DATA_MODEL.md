# Data model (SQLite, `packages/database/src/migrations.ts`)

IDs are stable prefixed random strings (`prj_`, `ses_`, `evt_`, `mod_`, `tsk_`, `int_`, `chk_`, `dec_`, `brn_`, `rel_`, `ctx_`). Timestamps are ISO-8601 UTC. Migrations are append-only (`schema_migrations`).

| Table | Purpose / key points |
|---|---|
| `projects`, `repositories` | Project identity: path + remote. `is_demo` isolates sample data. |
| `agents` | Reserved for future adapters. |
| `sessions` | `(agent, external_id)` unique → idempotent import. `association_method`: explicit, repository-path, repository-remote, user, user-disconnected. `source_kind`: live, imported, managed, mcp, demo, synthetic. |
| `conversation_events` | Raw messages. Unique `(session_id, hash)`; `analyzed` flag; `raw` blob. Never rewritten by analysis. |
| `modes`, `mode_links` | Many-to-many modes ↔ any entity (`event`, `intent`, `task`, `decision`, `checkpoint`). Link has confidence, method, evidence, `corrected` (sticky user override), `removed`. |
| `intents` | One row per detected intention; the original prompt is stored once in `conversation_events`. |
| `tasks`, `task_sessions`, `task_status_history` | Objectives, with per-transition evidence and source. |
| `checkpoints` | Summary, decisions, completed/unfinished, next steps, files, read-only `git_state`, `source_event_ids`, provenance. |
| `decisions`, `branches` | Branch: kind (natural/exploratory/historical), status (open/selected/archived), continuation (native-fork/context-based/none). |
| `relationships` | Typed edges between any entities; `status` accepted/suggested/rejected; confidence, method, evidence. |
| `workflow_events` | Append-only event log (the live feed). |
| `context_packages`, `integrations`, `import_cursors`, `analysis_cache`, `user_preferences` | Supporting state. |
| `search_index` | FTS5 virtual table over prompts, responses, tasks, decisions, checkpoints, modes. |
