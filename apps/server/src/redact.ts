// Best-effort secret redaction for anything that reaches logs or error responses.
const PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /(authorization["']?\s*[:=]\s*["']?(?:bearer\s+)?)[A-Za-z0-9._~+/=-]{12,}/gi,
  /((?:api[_-]?key|secret|token|password)["']?\s*[:=]\s*["']?)[^\s"',;]{8,}/gi,
];
export function redact(s: string): string {
  let out = s;
  for (const p of PATTERNS) out = out.replace(p, (_m, pre) => (typeof pre === 'string' ? pre : '') + '[REDACTED]');
  return out;
}
