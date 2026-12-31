// Deterministic (rule/lexicon based) analysis. Always available, no network, fully explainable:
// every mode association carries the exact keywords that triggered it as evidence.
import { ACTION_VERBS, BUILTIN_MODES, PIVOT_PHRASES, STOPWORDS } from './lexicon.ts';
import type { Analysis, AnalysisContext, ModeCandidate, SegmentAnalysis } from './types.ts';

export function tokens(s: string): string[] {
  return (s.toLowerCase().match(/[a-z0-9][a-z0-9_-]*/g) || []).filter((t) => !STOPWORDS.has(t) && t.length > 1);
}

/** Jaccard similarity on content tokens with light stemming. */
export function similarity(a: string, b: string): number {
  const A = new Set(tokens(a).map(stem));
  const B = new Set(tokens(b).map(stem));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}
export function overlap(a: string, b: string): number {
  const A = new Set(tokens(a).map(stem));
  const B = new Set(tokens(b).map(stem));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / Math.min(A.size, B.size);
}
function stem(t: string) {
  return t.replace(/(ing|ed|es|s)$/, '').slice(0, 12) || t;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
const kwReCache = new Map<string, RegExp>();
function kwRe(k: string) {
  let r = kwReCache.get(k);
  if (!r) {
    r = new RegExp(`(^|[^a-z0-9])${escapeRe(k.toLowerCase())}([^a-z0-9]|$)`, 'i');
    kwReCache.set(k, r);
  }
  return r;
}

const VERB_RE = new RegExp(`\\b(${ACTION_VERBS.map(escapeRe).join('|')})\\b`, 'i');
const LEAD_VERB_RE = new RegExp(
  `^(?:(?:please|now|also|then|and|so|ok|okay|next|first|actually|instead|can you|could you|would you|i want you to|i want to|i need you to|we need to|we should|let's|lets|let us|go ahead and|i'd like to|we want to|help me|need to|time to)[,\\s]+)*(${ACTION_VERBS.map(escapeRe).join('|')})\\b`,
  'i',
);

/** Split a prompt into intent-bearing segments (sentences, then "and <verb>" conjunctions). */
export function segment(text: string): string[] {
  const clean = text.replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1');
  const sentences = clean
    .split(/(?<=[.!?])\s+|\n+|;\s*/)
    .map((s) => s.trim().replace(/^(?:[-*+]\s+|\d+[.)]\s+)/, ''))
    .filter((s) => s.length > 2);
  const out: string[] = [];
  const verbAlt = ACTION_VERBS.map(escapeRe).join('|');
  const splitter = new RegExp(`\\s*(?:,\\s*)?\\b(?:and(?: then| also| so)?|then|plus|as well as|also|so(?: we| we need to| please)?|which means we need to)\\s+(?=(?:${verbAlt})\\b)`, 'i');
  for (const s of sentences) {
    const parts = s.split(splitter).map((p) => p.trim()).filter(Boolean);
    out.push(...parts);
  }
  return out.length ? out : [text.trim()];
}

export interface DeclaredMode {
  name: string;
  evidence: string;
}
/** Detect explicit mode declarations such as "We are now in UI change mode." */
export function detectDeclaredModes(text: string): DeclaredMode[] {
  const res: DeclaredMode[] = [];
  const re = /\b(?:we are|we're|we will be|let's|lets|let us|switch(?:ing)?|move|go|going|now|enter(?:ing)?|start(?:ing)?|back)\b[^.?!\n]{0,40}?\b(?:in|into|to|enter|entering)?\s*(?:the\s+)?([a-z][\w&/+-]*(?:\s+[a-z][\w&/+-]*){0,3})\s+mode\b/gi;
  for (const m of text.matchAll(re)) {
    let words = m[1].split(/\s+/);
    const lead = new Set(['in', 'into', 'to', 'the', 'now', 'are', 'a', 'enter', 'entering', 'back', 'switch', 'go', 'be', 'our', 'we', 'on']);
    while (words.length && lead.has(words[0].toLowerCase())) words.shift();
    words = words.slice(-3);
    if (!words.length) continue;
    const name = words.join(' ');
    if (/^(dark|light|debug log|strict|edit|plan|read|auto|full[- ]auto)$/i.test(name) && !/we are|we're|switch|enter/i.test(m[0])) continue;
    res.push({ name, evidence: m[0].trim() });
  }
  return res;
}

const DECISION_RE = /\b(we(?:'ll| will)? (?:go with|use|keep|choose|adopt|stick with)|(?:we|i) (?:have )?decided|decided to|let'?s go with|decision:|going with|we chose|final answer is|the plan is to|agreed to)\b/i;
const CLAIM_RE = /\b(done|completed|implemented|finished|i(?:'ve| have) (?:added|implemented|updated|fixed|created|built|refactored|written|wired)|has been (?:added|implemented|fixed|updated|created)|is now (?:implemented|working|in place))\b/i;
const VERIFY_RE = /\b(tests? (?:pass|passed|passing|are green|succeeded)|all \d+ tests? pass|build (?:passes|succeeded|is green)|verified (?:that|by)|0 failed)\b/i;
const BLOCK_RE = /\b(blocked (?:by|on)|can(?:no|')t proceed|waiting (?:for|on)|stuck on|blocker|cannot continue until)\b/i;
const FILE_RE = /(?:^|[\s`'"(])((?:\.{0,2}\/)?(?:[\w@.-]+\/)*[\w@-]+\.(?:tsx?|jsx?|mjs|cjs|py|rs|go|java|kt|swift|rb|php|cs|css|scss|html|md|json|ya?ml|toml|sql|prisma|sh|vue|svelte))(?=$|[\s`'"),:;.])/g;

export function extractFiles(text: string): string[] {
  const set = new Set<string>();
  for (const m of text.matchAll(FILE_RE)) {
    const f = m[1].replace(/^\.\//, '');
    if (f.length < 200 && !/^\d+\.\d+/.test(f)) set.add(f);
  }
  return [...set].slice(0, 50);
}

function classifySegment(seg: string, ctx: AnalysisContext): ModeCandidate[] {
  const lower = seg.toLowerCase();
  const out: ModeCandidate[] = [];
  const known = new Map<string, { name: string; keywords: string[] }>();
  for (const b of BUILTIN_MODES) known.set(b.slug, { name: b.name, keywords: b.keywords });
  for (const m of ctx.modes) {
    const base = known.get(m.slug);
    const nameKw = m.name.toLowerCase().replace(/\s+(mode|change|changes|work|development|dev)$/i, '').trim();
    known.set(m.slug, { name: m.name, keywords: [...new Set([...(base?.keywords ?? []), ...m.keywords.map((k) => k.toLowerCase()), nameKw].filter(Boolean))] });
  }
  for (const [slug, def] of known) {
    const hits = def.keywords.filter((k) => k && kwRe(k).test(lower));
    if (!hits.length) continue;
    // Multi-word keyword hits are stronger evidence than single tokens.
    const score = hits.reduce((s, h) => s + (h.includes(' ') ? 1.5 : 1), 0);
    const confidence = Math.min(0.95, 0.45 + 0.15 * score);
    out.push({ slug, name: def.name, confidence: round(confidence), evidence: hits.map((h) => `keyword "${h}"`) });
  }
  out.sort((a, b) => b.confidence - a.confidence);
  return out;
}

function round(n: number) {
  return Math.round(n * 100) / 100;
}

export function taskTitleFrom(seg: string): string | null {
  const m = seg.match(LEAD_VERB_RE);
  let start = -1;
  if (m) start = m.index! + m[0].length - m[1].length;
  else {
    const v = seg.match(VERB_RE);
    // Only accept a mid-sentence verb in short, directive segments ("UI: redesign the header").
    if (v && v.index! < 25 && !/^\s*(what|why|how|when|where|who|is|are|does|do|did)\b/i.test(seg)) start = v.index!;
  }
  if (start < 0) return null;
  let title = seg.slice(start).replace(/[.!?:,;]+$/, '').trim();
  if (tokens(title).length < 2) return null;
  if (title.length > 90) title = title.slice(0, 87).replace(/\s+\S*$/, '') + '…';
  return title.charAt(0).toUpperCase() + title.slice(1);
}

export function analyzeDeterministic(text: string, role: 'user' | 'assistant', ctx: AnalysisContext): Analysis {
  const declared = role === 'user' ? detectDeclaredModes(text) : [];
  const segs = role === 'user' ? segment(text) : [];
  const listed = new Set([...text.matchAll(/^\s*(?:[-*+]\s+|\d+[.)]\s+)(.+)$/gm)].map((m) => m[1].trim().replace(/[.!?]+$/, '')));
  const segments: SegmentAnalysis[] = segs.map((s) => {
    const modes = classifySegment(s, ctx);
    const explicitRequirement = listed.has(s.replace(/[.!?]+$/, '')) || /\b(?:must|should|needs? to|has to)\s+(?:be|have|include|support|allow|provide)\b/i.test(s) || /^(?:(?:can|could|would) you\s+)?(?:explain|summari[sz]e|assess|calculate|do (?:some )?(?:business|market|competitor) analysis)\b/i.test(s);
    const title = taskTitleFrom(s) ?? (explicitRequirement ? s.slice(0, 120) : null);
    return { text: s, modes, taskTitle: title, isTask: !!title };
  });
  // A declaration-only sentence ("We are now in UI mode.") is not itself a task.
  for (const s of segments) if (/\bmode\b/i.test(s.text) && declared.some((d) => s.text.includes(d.evidence.slice(0, 12)))) {
    s.isTask = false;
    s.taskTitle = null;
  }
  const lower = text.toLowerCase();
  const pivot = role === 'user' ? PIVOT_PHRASES.filter((p) => kwRe(p).test(lower)) : [];
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  const decisions = sentences.filter((s) => DECISION_RE.test(s)).map((s) => s.trim().slice(0, 200));
  const claims = role === 'assistant' ? sentences.filter((s) => CLAIM_RE.test(s)).map((s) => s.trim().slice(0, 200)) : [];
  const verification = role === 'assistant' ? sentences.filter((s) => VERIFY_RE.test(s)).map((s) => s.trim().slice(0, 200)) : [];
  const blockers = sentences.filter((s) => BLOCK_RE.test(s)).map((s) => s.trim().slice(0, 200));
  return {
    method: 'deterministic',
    declaredModes: declared,
    segments,
    decisions,
    completionClaims: claims,
    verificationEvidence: verification,
    blockers,
    pivotPhrases: pivot,
    files: extractFiles(text),
  };
}
