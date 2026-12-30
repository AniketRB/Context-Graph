// OPTIONAL demo environment. Everything lives in one project flagged is_demo=1, labelled "DEMO DATA"
// in the UI. Events are inserted with source 'demo' and then run through the *real* deterministic
// analyzer — so classification results are genuine deterministic-fallback output, not hard-coded graphs.
import type { Engine } from '@contextgraph/core';

const DAY = 86400000;

export async function seedDemo(engine: Engine) {
  const existing = engine.listProjects(true).find((p) => p.isDemo);
  if (existing) return { project: existing, created: false };
  const project = engine.createProject({ name: 'Demo: School Portal (sample data)', description: 'Clearly labelled sample data. Delete this project any time.', isDemo: true }, 'demo');
  const t0 = Date.now() - 6 * DAY;
  const mk = (title: string, day: number, msgs: ['user' | 'assistant', string][]) => ({ title, day, msgs });
  const sessions = [
    mk('Student profile and dashboard', 0, [
      ['user', 'We are now in UI change mode. Only focus on frontend improvements.'],
      ['user', 'Redesign the student profile page and introduce an achievements API.'],
      ['assistant', "I've implemented the redesigned profile in src/pages/Profile.tsx and added a /api/achievements route in server/achievements.ts. Tests pass: all 12 tests pass."],
      ['user', "Let's redesign the dashboard layout with summary cards."],
      ['user', 'Actually, first fix the navigation menu on the dashboard, it overlaps on mobile.'],
      ['user', 'The navigation should depend on user permissions, so implement role-based permissions for navigation items.'],
      ['assistant', 'Working on role-based navigation in src/components/Nav.tsx. We decided to use a permissions map keyed by role.'],
    ]),
    mk('Pricing and go-to-market', 2, [
      ['user', 'We are now in business mode. Research pricing models for school districts and compare per-seat versus per-school pricing.'],
      ['assistant', 'Per-school pricing is simpler to sell; per-seat scales with usage. We will go with per-school tiers for the pilot.'],
    ]),
    mk('Dashboard follow-up', 4, [
      ['user', 'Continue the dashboard layout redesign with summary cards in src/pages/Dashboard.tsx.'],
      ['assistant', 'Started the summary cards component in src/pages/Dashboard.tsx.'],
    ]),
    mk('Unrelated: billing webhook', 5, [
      ['user', 'Debug the failing Stripe webhook handler in services/billing.ts, it throws an error on retries.'],
    ]),
  ];
  for (const s of sessions) {
    const { session } = engine.upsertSession({ agent: 'demo', externalId: `demo-${s.title}`, projectId: project.id, title: s.title, sourceKind: 'demo', startedAt: new Date(t0 + s.day * DAY).toISOString() });
    let i = 0;
    for (const [role, content] of s.msgs) {
      const ev = engine.addEvent(session.id, { role, content, ts: new Date(t0 + s.day * DAY + i++ * 60000).toISOString(), source: 'demo' });
      if (ev) await engine.analyzeEvent(ev.id);
    }
  }
  engine.suggestSessionLinks(project.id);
  return { project, created: true };
}
