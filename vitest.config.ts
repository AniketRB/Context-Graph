import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
const p = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
export default defineConfig({
  resolve: {
    alias: {
      '@contextgraph/shared': p('./packages/shared/src/index.ts'),
      '@contextgraph/database': p('./packages/database/src/index.ts'),
      '@contextgraph/events': p('./packages/events/src/index.ts'),
      '@contextgraph/intelligence': p('./packages/intelligence/src/index.ts'),
      '@contextgraph/core': p('./packages/core/src/index.ts'),
      '@contextgraph/mcp': p('./packages/mcp/src/index.ts'),
      '@contextgraph/adapter-codex': p('./packages/adapters/codex/src/index.ts'),
    },
  },
  test: { include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'], testTimeout: 60000, hookTimeout: 60000, pool: 'forks' },
});
