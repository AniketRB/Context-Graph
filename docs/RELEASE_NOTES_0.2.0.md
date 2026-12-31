## ContextGraph 0.2.0 Windows preview

Track requested work, conversation modes, branches, checkpoints, and unfinished requirements alongside your coding agent.

### Install and connect

1. Download **ContextGraph-0.2.0-Setup-x64.exe** and run it, or use **ContextGraph-0.2.0-Portable-x64.exe** without installing.
2. Open ContextGraph and follow the interactive introduction.
3. Open **Integrations**, detect your installed Codex CLI, and import/watch your existing conversations.
4. Optionally register ContextGraph's MCP tools with Codex. Start a new Codex conversation after registration.
5. Open **Requests & outcomes** to review the original prompt, outstanding items, detected modes, and evidence. Use **Graph** to inspect branches and checkpoints.

The application runs locally. Node is bundled; Codex itself must be installed and signed in separately. The executables are unsigned, so Windows may show an unknown-publisher notice. SHA256SUMS.txt contains download checksums.

### Changes

- Original requests and separate requirement checklists, with recorded evidence and verified completion percentages.
- Automatic conversation modes and session workstream branches; unfinished work persists through topic changes.
- A guided introduction, responsive interface, source details, and context-based continuation.
- Windows installer and portable executable, with reproducible packaging and launch checks.
- Session graph filters stay scoped to the selected project.

See CHANGELOG.md for the comparison with the previous source version and docs/TEST_REPORT.md for executed checks.

### Preview limits

Automatic classification is rule based and may need correction. Completion reflects tracked requirements and user-recorded evidence, not an independent code audit. Automatic Claude transcript capture and full real Codex managed-chat flows remain unvalidated. This release retains UNLICENSED at the owner's request.
