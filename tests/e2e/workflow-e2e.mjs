// Real SQLite + server + browser, using explicitly synthetic conversations only.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Db } from '../../packages/database/src/index.ts';
import { Engine } from '../../packages/core/src/index.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const data = mkdtempSync(join(tmpdir(), 'cg-workflow-ui-'));
const out = join(root, 'test-results', 'workflow');
mkdirSync(out, { recursive: true });
const dbPath = join(data, 'synthetic.db');
const db = new Db(dbPath);
const engine = new Engine(db);
const project = engine.createProject({ name: 'DEMO — Settings redesign', isDemo: true });
const empty = engine.createProject({ name: 'DEMO — Empty workspace', isDemo: true });
const session = engine.upsertSession({ agent: 'codex', externalId: 'synthetic-workflow-ui', title: 'DEMO — Settings implementation', projectId: project.id, sourceKind: 'imported' }).session;
const source = [
  '1. Add settings navigation.', '2. Add profile editing.', '3. Add avatar upload.',
  '4. Add email preferences.', '5. Add notification toggles.', '6. Add keyboard navigation.',
  '7. Add loading feedback.', '8. Add API validation.', '9. Add backend service integration.',
  '10. Add JSON export.'
].join('\n');
const event = engine.addEvent(session.id, { role: 'user', content: source, source: 'imported' });
await engine.analyzeEvent(event.id);
const request = engine.listRequests(project.id)[0];
if (request.requirements.length !== 10) throw new Error(`Expected 10 synthetic requirements; got ${request.requirements.length}`);
for (const requirement of request.requirements.slice(0, 7)) engine.updateRequirement(requirement.id, { status: 'verified', evidence: ['SYNTHETIC browser fixture: user confirmation for this example only.'] });
engine.updateRequirement(request.requirements[7].id, { status: 'implemented', evidence: ['SYNTHETIC agent claim; not verification.'] });
engine.updateRequirement(request.requirements[8].id, { status: 'blocked', evidence: ['SYNTHETIC external service unavailable.'] });
engine.updateRequirement(request.requirements[9].id, { status: 'requested' });
const detour = engine.addEvent(session.id, { role: 'user', content: 'Analyze the business impact and pricing strategy for this settings feature.', source: 'imported' });
await engine.analyzeEvent(detour.id);
db.close();

const port = 45500 + Math.floor(Math.random() * 400);
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, CONTEXTGRAPH_DB: dbPath, CONTEXTGRAPH_DATA_DIR: data, CONTEXTGRAPH_PORT: String(port), CONTEXTGRAPH_LLM_BASE_URL: '', CONTEXTGRAPH_LLM_MODEL: '', CODEX_HOME: join(data, 'no-codex'), CODEX_BIN: join(data, 'no-codex.exe'), PATH: dirname(process.execPath) + delimiter + join(data, 'no-bin') };
const server = spawn(process.execPath, ['--import', 'tsx', join(root, 'apps/server/src/main.ts')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let serverErrors = '';
server.stderr.on('data', (b) => { serverErrors += b; });
let browser;
const results = [];
const screenshots = [];
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const step = async (name, fn) => { try { await fn(); results.push({ name, ok: true }); console.log(`  PASS ${name}`); } catch (error) { results.push({ name, ok: false, error: String(error.stack ?? error) }); console.error(`  FAIL ${name}: ${error.message}`); } };
const shot = async (page, name, viewport) => { const artifact = `${name}.png`; await page.screenshot({ path: join(out, artifact), fullPage: true }); screenshots.push({ viewport, artifact, observation: name.replaceAll('-', ' ') }); };
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch {} if (i === 99) throw new Error(`Server failed: ${serverErrors.slice(-1500)}`); await new Promise((resolve) => setTimeout(resolve, 100)); }
  browser = await chromium.launch({ executablePath: process.env.CONTEXTGRAPH_BROWSER_EXECUTABLE || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await step('first-use interactive guide is labelled, keyboard operable and demonstrates 70 to 80 percent', async () => {
    await page.goto(base);
    const tour = page.getByTestId('guided-tour');
    await tour.waitFor();
    await tour.getByText('INTERACTIVE DEMO · SAMPLE DATA').waitFor();
    for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); assert(await tour.evaluate((el) => el.contains(document.activeElement)), 'Keyboard focus escaped guide'); }
    for (let i = 0; i < 3; i++) await tour.getByRole('button', { name: 'Next', exact: true }).click();
    await tour.getByText('70%', { exact: true }).waitFor();
    await tour.getByLabel('I checked the example validation behavior').check();
    await tour.getByText('80%', { exact: true }).waitFor();
    await shot(page, 'guide-desktop', '1440x900');
    await tour.getByRole('button', { name: 'Skip tour' }).click();
    await page.getByTestId('requests-page').waitFor();
    await page.getByLabel('Project', { exact: true }).selectOption(project.id);
  });
  const card = page.getByTestId('request-card').filter({ hasText: 'Add settings navigation.' });
  await step('original ten-item request stays 70 percent verified through a business detour', async () => {
    await card.getByText('70%', { exact: true }).waitFor();
    assert(await card.getByTestId('requirement-row').count() === 10, 'Requirement count changed');
    await card.getByText('7/10 verified · 3 remaining').waitFor();
    await card.getByText('Reported implemented', { exact: true }).waitFor();
    await card.getByText('Blocked', { exact: true }).waitFor();
    await page.getByLabel('Requests conversation').selectOption(session.id);
    await page.getByRole('region', { name: 'Conversation workstreams' }).waitFor();
    await shot(page, 'requests-desktop', '1440x900');
    await card.screenshot({ path: join(out, 'original-request-checklist.png') });
  });
  await step('source evidence is inspectable and verification requires a note', async () => {
    await card.locator('summary').filter({ hasText: 'Original request' }).click();
    assert((await card.innerText()).includes('10. Add JSON export.'), 'Original prompt missing');
    const row = card.getByTestId('requirement-row').nth(7);
    await row.getByRole('button', { name: 'Review requirement 8' }).click();
    await row.getByLabel('Requirement 8 status').selectOption('verified');
    await row.getByLabel('Requirement 8 evidence').fill('');
    assert(await row.getByRole('button', { name: 'Save review' }).isDisabled(), 'Empty evidence must prevent verification');
    await row.getByLabel('Requirement 8 evidence').fill('SYNTHETIC user review: validated requested API behavior in this test fixture.');
    await row.getByRole('button', { name: 'Save review' }).click();
    await card.getByText('80%', { exact: true }).waitFor();
    await card.getByText('8/10 verified · 2 remaining').waitFor();
  });
  await step('narrow layout preserves request actions without horizontal overflow', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('requests-page').waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Document overflows horizontally');
    assert(await card.getByRole('button', { name: /Review context to continue/ }).isVisible(), 'Continuation action missing');
    await page.locator('#workspace-main').evaluate((el) => { el.scrollTop = 0; });
    await shot(page, 'requests-mobile', '390x844');
    await page.getByRole('button', { name: /Take the guided tour/ }).click();
    await shot(page, 'guide-mobile', '390x844');
    await page.keyboard.press('Escape');
    assert(await page.getByTestId('guided-tour').count() === 0, 'Escape did not close tutorial');
  });
  await step('guide dismissal persists and empty state offers a connection path', async () => {
    await page.reload();
    await page.getByTestId('requests-page').waitFor();
    assert(await page.getByTestId('guided-tour').count() === 0, 'Guide reopened after dismissal');
    await page.getByLabel('Project', { exact: true }).selectOption(empty.id);
    await page.getByText('Your next request starts the story.').waitFor();
    await page.getByRole('button', { name: 'Connect an agent', exact: true }).waitFor();
    await shot(page, 'empty-mobile', '390x844');
  });
  await step('loading and recoverable API failure have visible feedback', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const url = '**/api/projects/*/requests*';
    await page.route(url, async (route) => { await gate; try { await route.continue(); } catch (error) { if (!/already handled|Target.*closed/i.test(error.message)) throw error; } });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Loading tracked requests…').waitFor();
    await shot(page, 'loading-desktop', '1440x900');
    release();
    await page.getByText('Your next request starts the story.').waitFor();
    await page.unrouteAll({ behavior: 'wait' });
    await page.route(url, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'test_unavailable', message: 'Synthetic test: request service temporarily unavailable.' }) }));
    await page.reload();
    await page.getByText('Synthetic test: request service temporarily unavailable.').waitFor();
    await shot(page, 'error-desktop', '1440x900');
    await page.unroute(url);
    await page.getByRole('button', { name: /Retry/ }).click();
    await page.getByText('Your next request starts the story.').waitFor();
  });
  await step('no unexpected page errors', async () => assert(!errors.length, errors.join('\n')));
  const passed = results.every((r) => r.ok);
  const report = { contract: 'docs/WORKFLOW_DESIGN.md and apps/web/design-contract.json', targetViewports: ['1440x900', '390x844'], accessibility: { status: passed ? 'pass' : 'fail', evidence: 'Guide focus remained in dialog, Escape closed it, controls have accessible labels, verified state includes text and icon; reduced motion preference enabled. No formal audit.' }, responsive: { status: passed ? 'pass' : 'fail', evidence: 'Rendered at 1440x900 and 390x844; narrow document checked for horizontal overflow and continuation action availability.' }, contentStates: { loading: { status: passed ? 'pass' : 'fail', evidence: 'Delayed request response displayed stable loading feedback.' }, empty: { status: passed ? 'pass' : 'fail', evidence: 'Empty synthetic project offered Connect an agent and labelled example.' }, error: { status: passed ? 'pass' : 'fail', evidence: 'Synthetic 503 showed specific error and recovered through Retry.' }, partial: { status: passed ? 'pass' : 'fail', evidence: 'Seven verified, one claimed, one blocked and one unstarted remained distinct.' }, success: { status: passed ? 'pass' : 'fail', evidence: 'Evidence-backed manual review changed original request from70 to80 percent.' }, permission: { status: passed ? 'pass' : 'fail', evidence: 'Empty state directs user to explicit agent integration; no configuration writes performed.' } }, renderedEvidence: screenshots, results };
  writeFileSync(join(out, 'evidence.json'), JSON.stringify(report, null, 2));
  console.log(`Workflow UI: ${results.filter((r) => r.ok).length}/${results.length} passed`);
  if (!passed) process.exitCode = 1;
} finally {
  await browser?.close();
  if (server.exitCode === null) await new Promise((resolve) => { server.once('exit', resolve); server.kill(); });
  rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
