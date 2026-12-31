# Known limitations

**Integration**
- The original release used source-verified fixtures/stubs. A subsequent Windows run validated real Codex transcript import, watching, and App Server initialize/thread-start. Full real managed-chat prompt/stream/approval/resume/fork flows and MCP calls from inside Codex remain unvalidated. See the current section of TEST_REPORT.md.
- This adapter does not attach to and control independently running CLI/IDE/desktop sessions. Companion capture polls rollout files (default 5 seconds). Explicit managed actions use ContextGraph's App Server connection; submitted instructions do not prove agent compliance.
- Only Codex has an adapter. Other agents (Claude Code, Cursor) are future work, though the MCP server works with any MCP client.
- If a Codex update changes the rollout format, affected files are reported in the import summary and skipped rather than guessed.

**Intelligence**
- Default classification is a keyword/rule engine, English-centric, with no semantic understanding: expect misclassifications on vague prompts, and over-splitting on long compound sentences. Corrections are supported and sticky.
- The optional LLM provider (OpenAI-compatible) is implemented and unit-isolated but was **not tested against a live model** here.
- Requirement completion percentages describe the extracted checklist and recorded evidence. Manual verification is user supplied; ContextGraph does not independently establish overall code correctness. Missing or misclassified requirements need review, and optional model analysis remains unvalidated against a live provider.
- Divergence detection relies on lexical overlap and pivot phrases; it can miss or over-trigger.
- Summaries are extractive (selected source sentences), not abstractive.

**Product**
- No authentication on the local server: any process running as your user can use it. Do not expose it beyond loopback.
- Managed chat: file-change/command approvals are surfaced, but other server requests (user-input prompts, MCP elicitations) are declined with an explanatory error.
- Branch comparison compares recorded tasks/decisions/responses; it does not diff code.
- Graph rendering is capped at 600 nodes per view (use filters). Layout is automatic; manual positions are not saved.
- Windows Electron desktop packaging is included. The unpacked app passed its local smoke check, but the distributable NSIS installer and portable launcher returned “Illegal System DLL Relocation” before the smoke report was created in this managed Windows environment. Do not publish or rely on those downloads until a clean Windows launch is verified. See TEST_REPORT.md. Publisher signing, clean second-machine installation and macOS packaging are also unverified.
- Existing internal review records imported by older builds are retained, with their derived work hidden from normal views. Historical task state affected by earlier misclassification may still require user correction. Automatically discovered projects with no visible sessions may remain in the project selector.
- Accessibility: icons+labels+keyboard focus are provided, but no formal audit was performed.
- Not implemented by design: payments, subscriptions, licensing enforcement, teams, sync.

**Workflow interpretation**
- Automatic modes organize detected work; they do not create native agent threads or Git worktrees automatically. Session focus and delivery are separate states.
- The detector is not a guarantee that every item in an arbitrary prompt is captured. Inspect the original prompt and add or correct requirements when necessary.
- An additive migration seeds historical requests from existing derived tasks. It cannot recover requirements the previous detector never recorded without re-analysis; historical inference may still need user correction.
- New checkpoints can preserve scoped snapshots. Older checkpoint records may not contain an exact historical snapshot and cannot be made historically complete by guessing.
- Percentage changes after adding or cancelling a requirement reflect a scope change. They must not be interpreted as additional implemented work.
