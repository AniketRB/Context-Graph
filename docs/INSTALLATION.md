# Installation

Requirements: Node.js ≥ 22.13, pnpm 10. Verified on Linux (Node 22.23, pnpm 10.28). macOS/Windows are expected to work but are **untested**.

```bash
git clone <your private repository> contextgraph && cd contextgraph
corepack enable            # or: npm i -g pnpm@10
pnpm install
pnpm build
pnpm start                 # http://127.0.0.1:4317
```

Development: `pnpm dev`. Tests: `pnpm test` (unit + integration), `pnpm test:e2e` (needs `pnpm exec playwright install chromium` once, and `pnpm build`), `pnpm typecheck`, `pnpm lint`, `pnpm perf`.
Optional: `pnpm demo:seed` loads the labelled demo project. `pnpm db:path` prints the database location.

pnpm may print "Ignored build scripts"; that is expected — nothing here needs install scripts.

Configuration: see `.env.example`. Database default `~/.contextgraph/contextgraph.db`; migrations apply automatically.
