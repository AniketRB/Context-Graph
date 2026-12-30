// Explicit opt-in command. Reads local Codex transcripts; writes only ContextGraph's separate DB.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Db } from '@contextgraph/database';
import { Engine } from '@contextgraph/core';
import { codexHome, importCodexHistory } from '@contextgraph/adapter-codex';

const root = fileURLToPath(new URL('..', import.meta.url));
const path = process.env.CONTEXTGRAPH_DB || join(root, '.local-data', 'contextgraph.db');
const db = new Db(path);
try {
  const engine = new Engine(db); // Local deterministic analysis; no external model.
  console.log('Reading local Codex sessions. Large histories can take a few minutes.');
  let reported = 0;
  const report = await importCodexHistory(engine, codexHome(), { autoCreateProjects: true, onProgress: (progress) => {
    if (progress.scannedFiles - reported >= 10) {
      reported = progress.scannedFiles;
      console.log(`Scanned ${progress.scannedFiles} files; ${progress.eventsAdded} new conversation events.`);
    }
  } });
  engine.setPref('codex', { historyOptIn: true, watch: true, autoCreateProjects: true, disconnected: false, projectId: null, pollMs: 5000 });
  console.log(JSON.stringify({ ...report, errors: report.errors.map((e) => ({ error: e.error })), projects: engine.listProjects().length, sessions: db.get('SELECT COUNT(*) AS n FROM sessions')!.n, database: path }, null, 2));
  if (report.errors.length) process.exitCode = 1;
} finally { db.close(); }
