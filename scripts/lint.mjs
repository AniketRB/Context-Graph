// Dependency-free lint: catches the mistakes that matter for this codebase without adding a lint toolchain.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const problems = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    if (['node_modules', 'dist', '.git', '.data', '.local-data', '.demo-data', '.desktop-runtime', '.desktop-cache', 'release', 'test-results'].includes(n)) continue;
    const p = join(d, n);
    if (p === join(root, 'apps/desktop/stage')) continue; // generated third-party bundles
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx|mjs)$/.test(n) && p !== join(root, 'scripts/lint.mjs')) check(p, readFileSync(p, 'utf8'));
  }
};
function check(p, t) {
  const rel = relative(root, p).replace(/\\/g, '/');
  const lines = t.split('\n');
  lines.forEach((l, i) => {
    const at = `${rel}:${i + 1}`;
    if (/\bdebugger\b/.test(l)) problems.push(`${at} debugger statement`);
    if (/\.only\(/.test(l) && rel.startsWith('tests/')) problems.push(`${at} focused test (.only)`);
    if (/console\.log/.test(l) && rel.startsWith('packages/mcp/src/') && !l.includes('//')) problems.push(`${at} console.log in MCP code corrupts the stdio protocol; use stderr`);
    if (/\bcurl\b.*(-k|--insecure)|rejectUnauthorized:\s*false|NODE_TLS_REJECT_UNAUTHORIZED/.test(l)) problems.push(`${at} TLS verification disabled`);
    if (/\b(writeFileSync|appendFileSync|unlinkSync|rmSync|renameSync)\b/.test(l) && rel.startsWith('packages/adapters/codex/src/')) problems.push(`${at} the Codex adapter must be read-only`);
    if (/git\s+(push|reset --hard|checkout|clean)|'(push|reset|checkout|clean)'/.test(l) && rel.startsWith('packages/') ) problems.push(`${at} mutating Git operation in library code`);
  });
}
walk(root);
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log('lint: OK');
