const { app, BrowserWindow, dialog, Menu } = require('electron');
const { fork } = require('node:child_process');
const { join, resolve } = require('node:path');
const { mkdirSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:net');

let window;
let server;
let stopping = false;
let serverReady = false;
let failure = '';
const smoke = process.argv.includes('--desktop-smoke');
const smokeReport = process.env.CONTEXTGRAPH_DESKTOP_SMOKE_REPORT;
const dataOverride = process.env.CONTEXTGRAPH_DESKTOP_DATA_DIR;
if (dataOverride) app.setPath('userData', resolve(dataOverride));
app.setName('ContextGraph');

function report(data) {
  if (!smokeReport) return;
  mkdirSync(require('node:path').dirname(smokeReport), { recursive: true });
  writeFileSync(smokeReport, JSON.stringify(data, null, 2));
}

function availablePort() {
  return new Promise((accept, reject) => {
    const socket = createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const port = socket.address().port;
      socket.close(() => accept(port));
    });
  });
}

async function start() {
  const runtime = app.isPackaged ? join(process.resourcesPath, 'runtime') : join(__dirname, 'stage', 'runtime');
  const port = await availablePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const node = join(runtime, 'node', 'node.exe');
  const data = app.getPath('userData');
  mkdirSync(data, { recursive: true });
  server = fork(join(runtime, 'server.mjs'), [], {
    execPath: node,
    cwd: data,
    silent: true,
    windowsHide: true,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '',
      CONTEXTGRAPH_HOST: '127.0.0.1',
      CONTEXTGRAPH_PORT: String(port),
      CONTEXTGRAPH_DB: join(data, 'contextgraph.db'),
      CONTEXTGRAPH_DATA_DIR: data,
      CONTEXTGRAPH_REPO_ROOT: runtime,
      CONTEXTGRAPH_NODE_BINARY: node,
      CONTEXTGRAPH_MCP_ENTRY: join(runtime, 'mcp.mjs'),
      CONTEXTGRAPH_LLM_BASE_URL: '',
      CONTEXTGRAPH_LLM_MODEL: '',
      CONTEXTGRAPH_LLM_API_KEY: '',
      // A developer environment must never widen the packaged server's origin boundary.
      CONTEXTGRAPH_DEV_ORIGIN: '',
    },
  });
  server.stdout.on('data', () => {});
  server.stderr.on('data', (data) => {
    // Keep a short startup diagnostic in memory; never log conversation content.
    if (!serverReady) failure = String(data).slice(-2500);
  });
  server.on('exit', (code) => {
    if (!stopping && serverReady) {
      report({ ok: false, error: `Backend exited (${code})` });
      dialog.showErrorBox('ContextGraph stopped', 'The local service stopped. Close and reopen ContextGraph. Your saved data remains on this computer.');
      app.quit();
    }
  });
  await new Promise((accept, reject) => {
    const timer = setTimeout(() => reject(new Error('The local service did not start within 30 seconds.')), 30000);
    server.once('error', (error) => { clearTimeout(timer); reject(error); });
    server.once('exit', (code) => { if (!serverReady) { clearTimeout(timer); reject(new Error(`The local service exited (${code}). ${failure}`)); } });
    server.on('message', (message) => {
      if (message?.type === 'ready') { clearTimeout(timer); serverReady = true; accept(); }
    });
  });

  window = new BrowserWindow({
    title: 'ContextGraph', width: 1440, height: 960, minWidth: 720, minHeight: 540,
    backgroundColor: '#10151e', show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, spellcheck: false },
  });
  Menu.setApplicationMenu(null);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => {
    try { if (new URL(target).origin !== baseUrl) event.preventDefault(); }
    catch { event.preventDefault(); }
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.once('ready-to-show', () => { if (!smoke) window.show(); });
  await window.loadURL(baseUrl);
  if (smoke) {
    const response = await fetch(`${baseUrl}/api/health`);
    const health = await response.json();
    let rendered;
    for (let attempt = 0; attempt < 100; attempt++) {
      rendered = await window.webContents.executeJavaScript("({title:document.title,text:document.body.innerText.slice(0,4000),ready:document.readyState,nodeAvailable:typeof window.require!=='undefined'||typeof window.process!=='undefined'})");
      if (/Get started|Requests & outcomes/.test(rendered.text)) break;
      await new Promise((accept) => setTimeout(accept, 100));
    }
    if (smokeReport) writeFileSync(join(require('node:path').dirname(smokeReport), 'desktop.png'), (await window.webContents.capturePage()).toPNG());
    const preferences = window.webContents.getLastWebPreferences();
    const security = { nodeIntegration: preferences.nodeIntegration, contextIsolation: preferences.contextIsolation, sandbox: preferences.sandbox };
    const result = { ok: response.ok && health.ok && health.version === '0.2.0' && /Get started|Requests & outcomes/.test(rendered.text) && !rendered.nodeAvailable && !security.nodeIntegration && security.contextIsolation && security.sandbox, health, rendered, security, baseUrl, dataDir: data, serverPid: server.pid, packaged: app.isPackaged, versions: process.versions };
    report(result);
    app.exitCode = result.ok ? 0 : 1;
    app.quit();
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
  app.whenReady().then(start).catch((error) => {
    report({ ok: false, error: String(error.message) });
    if (!smoke) dialog.showErrorBox('Unable to start ContextGraph', `${error.message}\n\nYour saved data is in ${app.getPath('userData')}.`);
    app.quit();
  });
}
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (event) => {
  if (!server || stopping) return;
  event.preventDefault();
  stopping = true;
  const timeout = setTimeout(() => { server.kill(); app.exit(app.exitCode || 0); }, 4000);
  server.once('exit', () => { clearTimeout(timeout); app.exit(app.exitCode || 0); });
  if (server.connected) server.send({ type: 'shutdown' });
  else server.kill();
});
