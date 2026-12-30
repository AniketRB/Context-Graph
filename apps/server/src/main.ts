import { Db, defaultDbPath } from '@contextgraph/database';
import { Engine } from '@contextgraph/core';
import { providerFromEnv } from '@contextgraph/intelligence';
import { buildApp } from './app.ts';
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');

const host = process.env.CONTEXTGRAPH_HOST || '127.0.0.1';
const port = Number(process.env.CONTEXTGRAPH_PORT || 4317);
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.warn(`WARNING: binding to ${host} exposes ContextGraph (and your conversation history) beyond this machine. Use 127.0.0.1 unless you know what you are doing.`);
}
const db = new Db(process.env.CONTEXTGRAPH_DB || defaultDbPath());
const engine = new Engine(db, { providers: providerFromEnv(), defaultSource: 'user' });
const { app } = await buildApp({ engine, host, port, logger: false });
await app.listen({ host, port });
console.log(`ContextGraph running at http://${host === '::1' ? '[::1]' : host}:${port}  (database: ${db.path})`);
const stop = async () => {
  setTimeout(() => process.exit(0), 3000).unref(); // never hang on shutdown (e.g. open SSE streams)
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
