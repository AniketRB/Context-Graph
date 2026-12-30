#!/usr/bin/env -S npx tsx
// Stdio entry point for MCP clients (Codex, Claude Code, Cursor, ...).
// IMPORTANT: stdout is the protocol channel. Never console.log here; diagnostics go to stderr.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Db, defaultDbPath } from '@contextgraph/database';
import { Engine } from '@contextgraph/core';
import { createMcpServer } from './index.ts';

const dbPath = process.env.CONTEXTGRAPH_DB || defaultDbPath();
const db = new Db(dbPath);
const engine = new Engine(db, { defaultSource: 'mcp' });
const server = createMcpServer(engine, { defaultProjectId: process.env.CONTEXTGRAPH_PROJECT_ID || null, cwd: process.env.CONTEXTGRAPH_CWD || process.cwd() });
await server.connect(new StdioServerTransport());
process.stderr.write(`[contextgraph-mcp] ready (db: ${dbPath})\n`);
const shutdown = () => {
  try {
    db.close();
  } catch {}
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.stdin.on('end', shutdown);
