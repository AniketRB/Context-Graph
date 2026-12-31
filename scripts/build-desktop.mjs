import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, basename } from 'node:path';
import { cp, mkdir, readFile, readdir, rm, writeFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('..', import.meta.url));
const desktop = join(root, 'apps', 'desktop');
const require = createRequire(join(desktop, 'package.json'));
const { build } = require('esbuild');
const runtime = join(desktop, 'stage', 'runtime');
const cache = process.env.CONTEXTGRAPH_BUILD_CACHE || join(root, '.desktop-cache');
const nodeVersion = '22.19.0';
const nodeArchive = `node-v${nodeVersion}-win-x64.zip`;
const officialNode = `https://nodejs.org/dist/v${nodeVersion}/`;

async function exists(path) { try { await access(path); return true; } catch { return false; } }
async function fetchFile(url, path) {
  if (await exists(path)) return;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  await writeFile(path, Buffer.from(await response.arrayBuffer()));
}

// This script deletes only its generated stage, never application data or repository files.
if (resolve(runtime) !== resolve(root, 'apps/desktop/stage/runtime')) throw new Error('Invalid desktop stage');
await rm(runtime, { recursive: true, force: true });
await mkdir(runtime, { recursive: true });
await mkdir(cache, { recursive: true });
if (!(await exists(join(root, 'apps/web/dist/index.html')))) throw new Error('Run pnpm build before desktop:build.');
const meta = [];
for (const [entry, output] of [['apps/desktop/server.ts', 'server.mjs'], ['packages/mcp/src/stdio.ts', 'mcp.mjs']]) {
  const result = await build({
    absWorkingDir: root, entryPoints: [entry], outfile: join(runtime, output),
    bundle: true, platform: 'node', target: 'node22', format: 'esm', metafile: true,
    banner: { js: "import { createRequire as __cgCreateRequire } from 'node:module'; const require = __cgCreateRequire(import.meta.url);" },
    legalComments: 'eof', sourcemap: false,
  });
  meta.push(result.metafile);
}
await cp(join(root, 'apps/web/dist'), join(runtime, 'apps/web/dist'), { recursive: true });
await cp(join(root, 'docs'), join(runtime, 'docs'), { recursive: true });

// Pin and verify the ordinary Node runtime used by the local service and MCP.
await fetchFile(`${officialNode}SHASUMS256.txt`, join(cache, 'node-SHASUMS256.txt'));
await fetchFile(`${officialNode}${nodeArchive}`, join(cache, nodeArchive));
const sums = await readFile(join(cache, 'node-SHASUMS256.txt'), 'utf8');
const expected = sums.split(/\r?\n/).find((line) => line.trim().endsWith(` ${nodeArchive}`))?.split(/\s+/)[0];
const actual = createHash('sha256').update(await readFile(join(cache, nodeArchive))).digest('hex');
if (!expected || actual !== expected) throw new Error('Official Node archive checksum mismatch');
const extracted = join(cache, `node-v${nodeVersion}-win-x64`);
if (!(await exists(join(extracted, 'node.exe')))) {
  // The extractor is supplied by the pinned Electron build dependency.
  const { extract } = require(require.resolve('@electron-internal/extract-zip', { paths: [dirname(require.resolve('electron'))] }));
  await extract(join(cache, nodeArchive), { dir: resolve(cache) });
}
await mkdir(join(runtime, 'node'), { recursive: true });
await cp(join(extracted, 'node.exe'), join(runtime, 'node/node.exe'));
await cp(join(extracted, 'LICENSE'), join(runtime, 'node/LICENSE'));

const licenseDir = join(runtime, 'third-party-licenses');
await mkdir(licenseDir, { recursive: true });
const packages = new Map();
for (const input of meta.flatMap((m) => Object.keys(m.inputs))) {
  if (!input.includes('node_modules')) continue;
  let path = dirname(resolve(root, input));
  while (path !== dirname(path)) {
    if (await exists(join(path, 'package.json'))) {
      try {
        const pkg = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
        if (pkg.name && pkg.version) packages.set(`${pkg.name}@${pkg.version}`, { ...pkg, path });
      } catch {}
      break;
    }
    path = dirname(path);
  }
}
// The web bundle is built by Vite, so its inputs are not in esbuild's metadata.
// Include its production dependency tree explicitly as well as the backend inputs.
async function collectWebNotices(name, parent) {
  if (name.startsWith('@contextgraph/')) return;
  const from = createRequire(join(parent, 'package.json'));
  let entry;
  try { entry = from.resolve(`${name}/package.json`); }
  catch { try { entry = from.resolve(name); } catch { throw new Error(`Cannot locate web dependency notices: ${name}`); } }
  let path = dirname(entry);
  while (path !== dirname(path)) {
    if (await exists(join(path, 'package.json'))) {
      const pkg = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
      if (pkg.name === name) {
        const key = `${pkg.name}@${pkg.version}`;
        if (packages.has(key)) return;
        packages.set(key, { ...pkg, path });
        for (const dependency of Object.keys(pkg.dependencies ?? {})) await collectWebNotices(dependency, path);
        return;
      }
    }
    path = dirname(path);
  }
  throw new Error(`Cannot locate package metadata for web dependency: ${name}`);
}
const webPackage = JSON.parse(await readFile(join(root, 'apps/web/package.json'), 'utf8'));
for (const dependency of Object.keys(webPackage.dependencies ?? {})) await collectWebNotices(dependency, join(root, 'apps/web'));
const notices = ['ContextGraph desktop — bundled third-party software', '', `Node.js ${nodeVersion}: see node/LICENSE (official distribution SHA-256 verified).`, 'Electron: see LICENSE.electron.txt and LICENSES.chromium.html in the application directory.', '', 'Bundled JavaScript packages:'];
for (const [key, pkg] of [...packages].sort(([a], [b]) => a.localeCompare(b))) {
  const licenseFiles = (await readdir(pkg.path)).filter((name) => /^(licen[sc]e|copying|notice)([.-]|$)/i.test(name));
  const folder = key.replace(/[^a-zA-Z0-9_.-]/g, '_');
  await mkdir(join(licenseDir, folder), { recursive: true });
  for (const file of licenseFiles) await cp(join(pkg.path, file), join(licenseDir, folder, basename(file)), { recursive: true });
  notices.push(`${key} — ${typeof pkg.license === 'string' ? pkg.license : JSON.stringify(pkg.license ?? 'see package notices')} — ${licenseFiles.length ? `third-party-licenses/${folder}` : 'license comments retained in bundled source'}`);
}
await writeFile(join(runtime, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n') + '\n');
await writeFile(join(runtime, 'build-info.json'), JSON.stringify({ version: JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8')).version, node: nodeVersion, nodeArchiveSha256: actual, builtAt: new Date().toISOString() }, null, 2));
console.log(`Desktop runtime prepared: ${runtime}`);
