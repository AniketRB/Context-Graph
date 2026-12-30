# Known limitations

**Integration**
- The original release used source-verified fixtures/stubs. A subsequent Windows run validated real Codex transcript import, watching, and App Server initialize/thread-start. Full real managed-chat prompt/stream/approval/resume/fork flows and MCP calls from inside Codex remain unvalidated. See the current section of TEST_REPORT.md.
- No supported way exists to inject prompts into, or observe in real time, Codex sessions started in the CLI/IDE/desktop app. Companion capture is by polling rollout files (delay = poll interval; default 5 s).
- Only Codex has an adapter. Other agents (Claude Code, Cursor) are future work, though the MCP server works with any MCP client.
- If a Codex update changes the rollout format, affected files are reported in the import summary and skipped rather than guessed.

**Intelligence**
- Default classification is a keyword/rule engine, English-centric, with no semantic understanding: expect misclassifications on vague prompts, and over-splitting on long compound sentences. Corrections are supported and sticky.
- The optional LLM provider (OpenAI-compatible) is implemented and unit-isolated but was **not tested against a live model** here.
- Task completion cannot be verified automatically; only agent-reported evidence is recorded.
- Divergence detection relies on lexical overlap and pivot phrases; it can miss or over-trigger.
- Summaries are extractive (selected source sentences), not abstractive.

**Product**
- No authentication on the local server: any process running as your user can use it. Do not expose it beyond loopback.
- Managed chat: file-change/command approvals are surfaced, but other server requests (user-input prompts, MCP elicitations) are declined with an explanatory error.
- Branch comparison compares recorded tasks/decisions/responses; it does not diff code.
- Graph rendering is capped at 600 nodes per view (use filters). Layout is automatic; manual positions are not saved.
- The original release was tested on Linux. This local revision was tested on Windows with Node 22.19; macOS remains untested. No desktop installer or Tauri packaging yet.
- Existing internal review records imported by older builds are retained, with their derived work hidden from normal views. Historical task state affected by earlier misclassification may still require user correction. Automatically discovered projects with no visible sessions may remain in the project selector.
- Accessibility: icons+labels+keyboard focus are provided, but no formal audit was performed.
- Not implemented by design: payments, subscriptions, licensing enforcement, teams, sync.
