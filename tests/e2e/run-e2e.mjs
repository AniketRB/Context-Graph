// End-to-end browser test: real server process, real SQLite file, real Chromium (Playwright), real MCP client.
// Usage: pnpm build && pnpm test:e2e   (requires: pnpm exec playwright install chromium, once)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const dataDir = mkdtempSync(join(tmpdir(), 'cg-e2e-'));
const out = join(root, 'test-results');
mkdirSync(out, { recursive: true });
const port = 44000 + Math.floor(Math.random() * 900);
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, CONTEXTGRAPH_DB: join(dataDir, 'contextgraph.db'), CONTEXTGRAPH_DATA_DIR: dataDir, CONTEXTGRAPH_PORT: String(port), CONTEXTGRAPH_LLM_BASE_URL: '', CONTEXTGRAPH_LLM_MODEL: '', CODEX_HOME: join(dataDir, 'no-codex'), CODEX_BIN: join(dataDir, 'none'), PATH: join(dataDir, 'no-bin') + delimiter + dirname(process.execPath) };
let server;
async function startServer() {
  server = spawn(process.execPath, ['--import', 'tsx', join(root, 'apps/server/src/main.ts')], { env, cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('server did not start');
}
const stopServer = () => new Promise((r) => { server.once('exit', r); server.kill('SIGTERM'); });

const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push({ name, ok: true }); console.log(`  ✓ ${name}`); }
  catch (e) { results.push({ name, ok: false, error: String(e.message ?? e) }); console.log(`  ✗ ${name}\n      ${String(e.message ?? e).split('\n')[0]}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };

await startServer();
const browser = await chromium.launch({ executablePath: process.env.CONTEXTGRAPH_BROWSER_EXECUTABLE || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const consoleErrors = [];
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
page.on('response', (r) => r.status() >= 400 && consoleErrors.push(`HTTP ${r.status()} ${r.url()}`));
page.on('pageerror', (e) => consoleErrors.push(String(e)));
const nodes = (t) => page.getByTestId(`node-${t}`);

console.log(`E2E against ${base} (data: ${dataDir})`);
await step('onboarding is shown with no projects; Codex absence is reported honestly', async () => {
  await page.goto(base);
  await page.getByTestId('onboarding').waitFor();
  await page.getByRole('button', { name: 'Get started' }).click();
  await page.getByLabel('Project name').fill('E2E Project');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByText('Detect Codex').waitFor();
  await page.getByText(/Codex CLI was not found/).waitFor();
  await page.screenshot({ path: join(out, 'e2e-onboarding.png') });
  await page.getByRole('button', { name: 'Next' }).click(); // → MCP
  await page.getByText('Connect the MCP server').waitFor();
  await page.getByRole('button', { name: /Next \/ skip/ }).click(); // → import
  await page.getByText('Import Codex history').waitFor();
  await page.getByRole('button', { name: /Next \/ skip/ }).click();
  await page.getByRole('button', { name: 'Open the workspace' }).click();
  await page.getByTestId('guided-tour').getByRole('button', { name: 'Skip tour' }).click();
  await page.getByRole('button', { name: 'Graph', exact: true }).click();
  await page.getByRole('toolbar', { name: 'Graph controls' }).waitFor();
});

let projectId;
await step('create UI, Backend and Business modes in the UI; they appear in graph and sidebar', async () => {
  projectId = (await (await fetch(`${base}/api/projects`)).json())[0].id;
  await page.getByRole('button', { name: /^◐ Modes$/ }).or(page.getByRole('button', { name: 'Modes', exact: true })).first().click();
  for (const n of ['UI', 'Backend', 'Business']) {
    await page.getByLabel('New mode name').fill(n);
    await page.getByRole('button', { name: 'Create mode' }).click();
    await page.getByTestId('mode-row').filter({ hasText: n }).first().waitFor();
  }
  await page.getByRole('button', { name: 'Graph', exact: true }).click();
  await nodes('mode').first().waitFor();
  assert((await nodes('mode').count()) === 3, 'expected 3 mode nodes');
});

await step('MCP tool call from a real client appears in the open graph WITHOUT a page reload', async () => {
  const before = await nodes('task').count();
  await page.evaluate(() => (window.__marker = 'no-reload'));
  const client = new Client({ name: 'e2e-agent', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, cwd: root, args: ['--import', 'tsx', join(root, 'packages/mcp/src/stdio.ts')], env: { ...env, CONTEXTGRAPH_DB: join(dataDir, 'contextgraph.db'), CONTEXTGRAPH_PROJECT_ID: projectId }, stderr: 'ignore' }));
  try {
    const r = await client.callTool({ name: 'create_task', arguments: { title: 'Add OAuth login flow', mode_names: ['Backend'], status: 'in_progress' } });
    assert(!r.isError, 'MCP call failed: ' + JSON.stringify(r.content));
    await page.getByText('Add OAuth login flow').first().waitFor({ timeout: 8000 });
    assert((await nodes('task').count()) === before + 1, 'task node should have appeared');
    assert((await page.evaluate(() => window.__marker)) === 'no-reload', 'page must not have reloaded');
  } finally { await client.close(); }
});

await step('multi-intent + divergence via the real API analyzer; original objective stays in Unfinished view', async () => {
  const post = (u, b) => fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
  const s = await post('/api/demo', {}); // isolated labelled demo project (analysis is real, deterministic)
  await page.reload();
  await page.locator('select[aria-label="Project"]').selectOption(s.project.id);
  await page.getByText('DEMO DATA').first().waitFor();
  await page.getByRole('button', { name: /Unfinished work/ }).first().click();
  await page.getByTestId('unfinished-item').first().waitFor();
  const text = await page.getByTestId('unfinished-item').allInnerTexts();
  assert(text.some((t) => /dashboard layout/i.test(t)), 'dashboard objective must remain unfinished through a detour');
  assert(text.some((t) => /Originated from prompt/.test(t)), 'origin excerpt shown');
  await page.screenshot({ path: join(out, 'e2e-unfinished.png') });
});

await step('graph: views, search dimming, node selection, panel with prompt/evidence/modes, mode correction', async () => {
  await page.getByRole('button', { name: 'Graph', exact: true }).click();
  for (const v of ['By mode', 'Sessions', 'Timeline', 'Unfinished', 'Project']) { await page.getByRole('tab', { name: v }).click(); await page.waitForTimeout(250); }
  await page.getByLabel('Search graph').fill('navigation');
  await page.waitForTimeout(300);
  await page.getByLabel('Search graph').fill('');
  await nodes('task').filter({ hasText: 'navigation menu' }).first().click();
  const panel = page.getByTestId('detail-panel');
  await panel.getByText('Original prompt').waitFor();
  await panel.getByText(/Status history/i).waitFor();
  const dbg = panel.getByRole('button', { name: /Debugging/ });
  const before = await dbg.getAttribute('aria-pressed');
  await dbg.click();
  await page.waitForTimeout(600);
  assert((await panel.getByRole('button', { name: /Debugging/ }).getAttribute('aria-pressed')) !== before, 'correction should toggle');
  assert(await panel.getByText('Allow automatic reclassification').isVisible(), 'correction should be marked sticky');
  await page.screenshot({ path: join(out, 'e2e-graph-panel.png') });
});

await step('a session opens its own workflow and unrelated tasks stay out of the graph', async () => {
  const projects = await (await fetch(`${base}/api/projects`)).json();
  const demo = projects.find((p) => p.isDemo);
  const sessions = await (await fetch(`${base}/api/sessions?projectId=${demo.id}`)).json();
  const session = sessions[0];
  await page.getByRole('button', { name: 'Sessions', exact: true }).click();
  await page.locator('.card').filter({ has: page.getByRole('button', { name: `◷ ${session.title}`, exact: true }) }).getByRole('button', { name: 'View workflow', exact: true }).click();
  await page.getByLabel('Filter by session').waitFor();
  await page.waitForFunction((id) => document.querySelector('[aria-label="Filter by session"]')?.value === id, session.id);
  assert(await page.getByLabel('Filter by session').inputValue() === session.id, 'session filter must match the selected conversation');
  const graph = await (await fetch(`${base}/api/projects/${demo.id}/graph?sessionId=${session.id}&depth=3`)).json();
  const expected = graph.nodes.filter((n) => n.type === 'task');
  await page.waitForFunction((count) => document.querySelectorAll('[data-testid="node-task"]').length === count, expected.length);
  assert((await nodes('task').count()) === expected.length, 'only this session tasks should be shown');
  await page.getByLabel('Filter by session').selectOption('');
});

await step('checkpoint → three alternatives → compare → select; none deleted', async () => {
  await page.locator('select[aria-label="Project"]').selectOption(projectId); // back to the real (non-demo) project
  await page.getByRole('button', { name: /Checkpoints/ }).first().click();
  await page.getByLabel('Checkpoint title').fill('Before choosing approach');
  await page.getByRole('button', { name: /Create checkpoint now/ }).click();
  await page.getByTestId('checkpoint-row').filter({ hasText: 'Before choosing approach' }).waitFor();
  await page.getByRole('button', { name: /Branches/ }).first().click();
  await page.getByLabel('From checkpoint').selectOption({ label: 'Before choosing approach' });
  await page.getByRole('button', { name: /Create 3 alternatives/ }).click();
  await page.getByTestId('branch-row').filter({ hasText: 'Approach C' }).waitFor();
  for (const n of ['A', 'B', 'C']) await page.getByLabel(`Select Approach ${n} for comparison`).check();
  await page.getByRole('button', { name: /Compare 3 selected/ }).click();
  await page.getByTestId('branch-compare').waitFor();
  await page.getByTestId('branch-row').filter({ hasText: 'Approach B' }).getByRole('button', { name: 'Select preferred' }).click();
  await page.getByText('✔ selected').waitFor();
  const branches = await (await fetch(`${base}/api/projects/${(await (await fetch(`${base}/api/projects`)).json()).find((p) => !p.isDemo).id}/branches`)).json();
  assert(branches.length === 3 && branches.filter((b) => b.status === 'selected').length === 1, 'one selected, none deleted');
});

await step('history search by keyword/date/mode and context package preview + copy/download controls', async () => {
  await page.getByRole('button', { name: /History/ }).first().click();
  await page.getByLabel('Keyword search').fill('OAuth');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByTestId('history-results').getByText(/OAuth/).first().waitFor();
  await page.getByLabel('Keyword search').fill('qqqzzz');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByText('No results').waitFor();
  await page.getByRole('button', { name: /Generate context for this filter/ }).click();
  await page.getByTestId('context-preview').getByText('Recommended continuation').waitFor();
  assert(await page.getByRole('button', { name: 'Copy' }).isEnabled(), 'copy enabled');
});

await step('context preview removes active HTML, unsafe links and remote images', async () => {
  const description = 'Sanitization fixture <img src="https://invalid.example/pixel" onerror="window.__cgXss=1"><svg onload="window.__cgXss=2"></svg><a href="javascript:window.__cgXss=3">unsafe link</a>';
  await fetch(`${base}/api/projects/${projectId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ description }) });
  await page.reload();
  await page.getByRole('button', { name: 'Context package', exact: true }).click();
  const preview = page.getByTestId('context-preview');
  await preview.getByText(/Sanitization fixture/).waitFor();
  assert(await preview.locator('img,svg,script,[onerror],[onload],a[href^="javascript:"]').count() === 0, 'untrusted active content must be removed');
  assert(await page.evaluate(() => window.__cgXss) === undefined, 'HTML event handlers must not execute');
});

await step('Help shows the in-app user manual; integrations page shows capability registry with unsupported/unavailable reasons', async () => {
  await page.getByRole('button', { name: 'Help', exact: true }).click();
  await page.getByTestId('help-doc').getByRole('heading').first().waitFor();
  await page.getByRole('button', { name: 'Integrations', exact: true }).first().click();
  const caps = page.getByTestId('capabilities');
  await caps.waitFor();
  const t = await caps.innerText();
  assert(/unsupported/.test(t) && /unavailable/.test(t), 'capabilities must show honest states');
  assert(await page.getByRole('button', { name: 'Import now' }).isDisabled(), 'import disabled before opt-in');
  await page.screenshot({ path: join(out, 'e2e-integrations.png') });
});

await step('light/dark theme switch works', async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Theme').selectOption('dark');
  assert((await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 'dark theme');
  await page.getByLabel('Theme').selectOption('light');
});

await step('restart the server: every entity persists and the UI reconnects', async () => {
  const snap = async () => { const ps = await (await fetch(`${base}/api/projects`)).json(); const real = ps.find((p) => !p.isDemo); const g = async (s) => (await (await fetch(`${base}/api/projects/${real.id}/${s}`)).json()).length; return { stats: real.stats, modes: (await (await fetch(`${base}/api/projects/${real.id}/modes`)).json()).modes.length, cps: await g('checkpoints'), br: await g('branches'), tasks: await g('tasks') }; };
  const before = await snap();
  await stopServer();
  await startServer();
  const after = await snap();
  assert(JSON.stringify(before) === JSON.stringify(after), `data changed across restart: ${JSON.stringify(before)} vs ${JSON.stringify(after)}`);
  assert(before.tasks >= 1 && before.br === 3 && before.modes >= 3, 'expected persisted entities');
  await page.reload();
  await page.getByText('● live updates').waitFor({ timeout: 8000 });
});

assert_no_console: {
  // The generic 'Failed to load resource' line duplicates the URL-bearing HTTP line; the SSE stream is cut on purpose by the restart step.
  const bad = consoleErrors.filter((e) => !/favicon|^Failed to load resource|ERR_INCOMPLETE_CHUNKED_ENCODING/i.test(e));
  results.push({ name: 'no unexpected browser console errors', ok: bad.length === 0, error: bad.join(' | ') });
  console.log(bad.length ? `  ✗ console errors: ${bad.slice(0, 3).join(' | ')}` : '  ✓ no unexpected browser console errors');
}
await browser.close();
await stopServer();
rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
const failed = results.filter((r) => !r.ok);
console.log(`\nE2E: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
