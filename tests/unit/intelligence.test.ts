import { describe, expect, it } from 'vitest';
import { analyzeDeterministic, detectDeclaredModes, extractFiles, segment, similarity } from '@contextgraph/intelligence';
import { normalizeRemote } from '@contextgraph/core';
import { redact } from '../../apps/server/src/redact.ts';
import { parseRolloutText } from '@contextgraph/adapter-codex';
import { rolloutLines } from '../helpers/fixtures.ts';

const ctx = { modes: [] as any[] };

describe('deterministic analysis', () => {
  it('detects declared modes', () => {
    expect(detectDeclaredModes('We are now in UI change mode. Only focus on frontend improvements.')[0].name.toLowerCase()).toContain('ui');
    expect(detectDeclaredModes("Let's switch to backend development mode.")[0].name.toLowerCase()).toContain('backend');
    expect(detectDeclaredModes('Please fix the login bug.')).toHaveLength(0);
  });
  it('splits a multi-intent prompt and classifies each part to different modes', () => {
    const a = analyzeDeterministic('Redesign the student profile and introduce an achievements API', 'user', ctx);
    expect(a.segments.length).toBe(2);
    const modes = a.segments.map((s) => s.modes[0]?.slug);
    expect(modes).toEqual(['ui', 'backend']);
    expect(a.segments.every((s) => s.isTask)).toBe(true);
    expect(a.segments[0].modes[0].evidence[0]).toMatch(/keyword/);
    expect(a.method).toBe('deterministic');
  });
  it('does not treat questions or chatter as tasks', () => {
    const a = analyzeDeterministic('What does this function do?', 'user', ctx);
    expect(a.segments.filter((s) => s.isTask)).toHaveLength(0);
  });
  it('extracts decisions, blockers and file paths', () => {
    const a = analyzeDeterministic('We decided to use Tailwind. Blocked on the API key. See src/pages/Profile.tsx and `server/api.ts`.', 'user', ctx);
    expect(a.decisions.length).toBe(1);
    expect(a.blockers.length).toBe(1);
    expect(a.files).toEqual(expect.arrayContaining(['src/pages/Profile.tsx', 'server/api.ts']));
  });
  it('treats assistant completion claims as claims with separate verification evidence', () => {
    const a = analyzeDeterministic("I've implemented the route in src/a.ts. All 12 tests pass.", 'assistant', ctx);
    expect(a.completionClaims.length).toBe(1);
    expect(a.verificationEvidence.length).toBe(1);
  });
  it('similarity is symmetric and bounded', () => {
    expect(similarity('fix navigation menu', 'fix the navigation menu')).toBeGreaterThan(0.5);
    expect(similarity('pricing models', 'database migration')).toBe(0);
  });
  it('segment ignores code blocks', () => {
    expect(segment('Fix this: ```rm -rf /``` and add tests').join(' ')).not.toContain('rm -rf');
    expect(extractFiles('see a/b/c.ts')).toEqual(['a/b/c.ts']);
  });
});

describe('helpers', () => {
  it('normalizes git remotes so ssh and https match', () => {
    expect(normalizeRemote('git@github.com:Org/Repo.git')).toBe(normalizeRemote('https://github.com/org/repo'));
    expect(normalizeRemote('https://user:tok@github.com/org/repo.git/')).toBe('https://github.com/org/repo');
  });
  it('redacts secrets', () => {
    const s = redact('key sk-abcdefghijklmnopqrstuvwx and token=ghp_abcdefghijklmnopqrstuv and Authorization: Bearer abcdefghijklmnop1234');
    expect(s).not.toMatch(/sk-abcdef|ghp_abcdef|abcdefghijklmnop1234/);
    expect(s).toContain('[REDACTED]');
  });
});

describe('codex rollout parser (format fixtures)', () => {
  const text = rolloutLines({ id: 'abc', cwd: '/w', ts: '2026-01-02T03:04:05.000Z', remote: 'git@github.com:o/r.git', forkedFrom: 'parent1', messages: [['user', 'Add a button'], ['assistant', 'Done.']] }).join('\n');
  it('reads meta, git info, fork metadata and ignores injected context/unknown records', () => {
    const r = parseRolloutText(text + '\n{not json');
    expect(r.meta?.id).toBe('abc');
    expect(r.meta?.forkedFromId).toBe('parent1');
    expect(r.meta?.git?.remote).toBe('git@github.com:o/r.git');
    expect(r.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(r.unknownTypes).toContain('brand_new_future_record');
    expect(r.parseErrors).toBe(1);
  });
  it('falls back to response items when there are no event messages', () => {
    const only = text.split('\n').filter((l) => !l.includes('"event_msg"')).join('\n');
    expect(parseRolloutText(only).messages).toHaveLength(2);
  });
});
