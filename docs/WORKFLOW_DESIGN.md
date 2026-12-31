# Workflow tracking design

This document records the intended behavior behind the workflow and desktop update. The changelog and test report identify what has actually shipped and been exercised; this design is not a claim that every integration can control an independently running agent.

## Product promise

Preserve what the user requested, organize connected areas of work, show the evidence for completion, and make unfinished work recoverable after a conversational detour.

The primary audience is people using coding agents across long conversations. Their first questions are: what did I ask for, what remains, and where can I continue?

## Modes and branches

- A mode names an area of work, such as UI, Backend or Business. Its definition can be reused within a project.
- A session workstream connects a conversation to a mode and a workflow branch. Focus belongs to that session, not every conversation in the project.
- Clear detected work reuses a matching mode. A mention of a technology is evidence, not proof that a new objective exists.
- One prompt can contain requirements in multiple modes. Shared origin and dependencies connect those workstreams.
- Explicit user assignments take precedence over inference. Keep detection method and source references visible.
- A topic change does not complete, abandon or pause earlier requests automatically.
- A workflow branch does not itself create a native agent thread, Git branch or isolated source directory. Agent routing and its delivery state must be explicit.

## Request fulfillment

Preserve the original prompt as an immutable source event. Derived requirements have stable identities, editable descriptions, statuses and evidence. Assistant suggestions are not new user commitments merely because they appear in a response.

For equally weighted requirements, the displayed percentage is verified requirements divided by requirements still in scope. Show cancelled requirements separately; cancellation changes scope rather than completing work. Deferred, blocked, unstarted and claimed-implemented requirements remain outstanding. Display implementation claims separately from verification. The percentage measures tracked request coverage, not software quality or an independently audited assessment.

Splitting a task into implementation subtasks must not inflate the original request's completion. A broad passing test or a generic "done" message does not verify every requirement. Manual verification records user-supplied evidence and is identified as such.

## First-use experience

Offer connection setup and a labelled example. Teach one concept at a time through UI work, a backend dependency, a business detour and an outstanding-request checklist. Provide Back, Skip and replay from Help. Persist tour dismissal locally so ordinary launches return to work.

Keep setup separate from learning the workflow. Do not require mode terminology or an agent configuration change merely to explore the example.

## Interface contract

- A primary request overview shows the original objective, verified versus claimed completion, and outstanding items.
- Project and conversation selection are visible. Graph, checklist and timeline are perspectives on the same state.
- Selecting an item reveals original text, evidence, associated modes and continuation actions.
- Graph navigation remains available: focus, collapse, minimap, fit and relationship filters.
- Use restrained surfaces, readable type, stable mode colors, labelled status icons and transitions that clarify state changes.
- Target viewports: 1440x900 and 390x844. Long prompts wrap; forms remain operable without hover.
- Keyboard focus, labelled controls, reduced-motion preferences and contrast must be checked on rendered screens. These checks do not constitute a formal accessibility certification.

Content states need useful next actions: loading keeps a stable layout; empty explains how work appears; errors offer retry; partial data distinguishes known from unreviewed work; success updates the checklist; agent access remains an explicit integration action.

## Architecture and delivery

Retain the shared Engine as the only domain mutation boundary. Add schema changes through append-only migrations. Imported conversation text remains untrusted data and never becomes executable application instructions. Preserve raw events and user corrections.

Read-only capture and managed agent control are different capabilities. MCP makes tools available when the agent calls them. Watching files does not inject mode instructions into a separate running chat.

Desktop packaging should include the runtime, built web assets, documentation and required dependencies, and exclude personal databases, environment files and imported conversations. Store desktop data outside the application installation directory. Publish executable assets through GitHub Releases; track packaging source and build instructions in Git.

## References

- [GetLayers library and documentation](https://www.getlayers.ai/docs): layout and interaction inspiration; no proprietary template assets are included.
- [Nielsen Norman Group: progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/): introduce advanced detail in context.
- [WCAG 2.2 quick reference](https://www.w3.org/WAI/WCAG22/quickref/): accessibility requirements and techniques.
- [Codex App Server](https://learn.chatgpt.com/docs/app-server): supported managed-client integration.
