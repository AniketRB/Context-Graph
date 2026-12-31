import { Db } from '@contextgraph/database';
import { Engine } from '@contextgraph/core';
import { buildApp } from '../server/src/app.ts';

const host = '127.0.0.1';
const port = Number(process.env.CONTEXTGRAPH_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid desktop service port');
const db = new Db(process.env.CONTEXTGRAPH_DB);
const engine = new Engine(db, { defaultSource: 'user' });
const { app } = await buildApp({ engine, host, port, logger: false });
await app.listen({ host, port });
process.send?.({ type: 'ready', port });
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  const timeout = setTimeout(() => process.exit(0), 3000);
  timeout.unref();
  await app.close();
  db.close();
  process.exit(0);
}
process.on('message', (message: any) => { if (message?.type === 'shutdown') void stop(); });
process.on('disconnect', () => void stop());
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
