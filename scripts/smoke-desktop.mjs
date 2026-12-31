import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir, cp, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const executable = process.argv[2] ? resolve(process.argv[2]) : join(root, 'release', 'win-unpacked', 'ContextGraph.exe');
const launchOnly = process.argv.includes('--launch-only');
const outputLabel = process.argv.find((argument) => argument.startsWith('--output='))?.slice('--output='.length);
if (outputLabel && !/^[a-z0-9-]+$/.test(outputLabel)) throw new Error('Smoke output label must use lowercase letters, digits, and hyphens.');
const profile = await mkdtemp(join(tmpdir(), 'contextgraph-desktop-smoke-'));
const report = join(profile, 'smoke.json');
const child = spawn(executable, ['--desktop-smoke'], { env: { ...process.env, CONTEXTGRAPH_DESKTOP_DATA_DIR: profile, CONTEXTGRAPH_DESKTOP_SMOKE_REPORT: report }, windowsHide: true, stdio: 'ignore' });
const timeout = setTimeout(() => { child.kill(); }, 45000);
let mcp;
try {
  await new Promise((accept, reject) => { child.once('error', reject); child.once('exit', accept); });
  const result = JSON.parse(await readFile(report, 'utf8'));
  if (result.ok && !launchOnly) {
    const runtime = join(dirname(executable), 'resources', 'runtime');
    mcp = spawn(join(runtime, 'node', 'node.exe'), [join(runtime, 'mcp.mjs')], { env: { ...process.env, CONTEXTGRAPH_DB: join(profile, 'contextgraph.db') }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let serverInfo;
    const response = await new Promise((accept, reject) => {
      let buffer = '';
      const timer = setTimeout(() => { mcp.kill(); reject(new Error('Packaged MCP initialization timed out')); }, 15000);
      mcp.once('error', reject);
      mcp.stdout.on('data', (data) => {
        buffer += data.toString();
        while (buffer.includes('\n')) {
          const end = buffer.indexOf('\n');
          const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
          if (!line.trim()) continue;
          const message = JSON.parse(line);
          if (message.id === 1) {
            if (message.error) { clearTimeout(timer); mcp.kill(); reject(new Error(JSON.stringify(message.error))); return; }
            serverInfo = message.result?.serverInfo;
            mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
            mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
          }
          if (message.id === 2) { clearTimeout(timer); mcp.stdin.end(); accept(message); }
        }
      });
      mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'contextgraph-desktop-smoke', version: '0.2.0' } } }) + '\n');
    });
    result.mcp = { ok: !response.error && response.result?.tools?.length === 17 && serverInfo?.version === '0.2.0', toolCount: response.result?.tools?.length ?? 0, serverInfo };
    result.ok = result.ok && result.mcp.ok;
  }
  result.validationScope = launchOnly ? 'Executable launch, rendered UI, local service and renderer isolation. Bundled MCP is tested separately from the unpacked application.' : 'Packaged UI, local service, renderer isolation and bundled MCP initialization/tool discovery.';
  const output = join(root, 'test-results', 'desktop');
  await mkdir(output, { recursive: true });
  const reportName = launchOnly ? `${outputLabel || 'portable'}-smoke` : 'smoke';
  await writeFile(join(output, `${reportName}.json`), JSON.stringify(result, null, 2));
  try { await access(join(profile, 'desktop.png')); await cp(join(profile, 'desktop.png'), join(output, `${reportName}.png`)); } catch {}
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
} finally {
  clearTimeout(timeout);
  if (mcp && mcp.exitCode === null) mcp.kill();
}
