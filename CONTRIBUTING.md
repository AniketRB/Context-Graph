# Contributing

ContextGraph is a local alpha. Start with README.md and use synthetic data for development.

Open an issue describing the problem and expected behavior before a large change. Useful areas include extraction quality, additional agent adapters, Windows/macOS compatibility, and setup reliability.

## Checks

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

Use the pinned package manager and lockfile. Report the environment and checks actually run. Distinguish real-agent verification from protocol-stub and fixture tests. Follow AGENTS.md for architecture and integrity rules.

Never include real conversation logs, credentials, databases, personal exports, or screenshots in a PR or public issue. Use a minimal synthetic reproduction.

The Engine owns domain mutations. Adapters remain read-only with respect to agent history. Preserve original evidence, user corrections, project boundaries, and completion-verification rules.

## License status

The owner has kept this repository UNLICENSED. No open-source reuse rights are granted. Discuss contributions and their licensing with the owner before submitting code.
