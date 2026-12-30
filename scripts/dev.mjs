import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const children = [];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exitCode = code;
}
for (const [args, cwd, env] of [
  [['--import', 'tsx', '--watch', 'apps/server/src/main.ts'], root, { ...process.env, CONTEXTGRAPH_DEV_ORIGIN: 'http://127.0.0.1:5173' }],
  [[join(root, 'apps/web/node_modules/vite/bin/vite.js')], join(root, 'apps/web'), process.env],
]) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'inherit', windowsHide: true });
  children.push(child);
  child.on('error', (error) => { console.error(error.message); stop(1); });
  child.on('exit', (code) => { if (!stopping) stop(code ?? 1); });
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
