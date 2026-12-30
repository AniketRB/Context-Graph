// Built-in mode lexicons for the deterministic classifier. These are *suggestions*: a built-in mode
// only becomes a real Mode in a project once it is detected or created. Users can add keywords to
// any mode (including custom ones) and those keywords are used the same way.
export interface ModeLexicon {
  slug: string;
  name: string;
  description: string;
  keywords: string[];
}

export const BUILTIN_MODES: ModeLexicon[] = [
  {
    slug: 'ui',
    name: 'UI',
    description: 'Frontend, interface and visual design work',
    keywords: ['ui', 'ux', 'frontend', 'front-end', 'css', 'layout', 'design', 'redesign', 'component', 'components', 'page', 'screen', 'button', 'style', 'styling', 'responsive', 'tailwind', 'react', 'dashboard', 'profile page', 'navigation', 'nav', 'navbar', 'menu', 'modal', 'form', 'theme', 'dark mode', 'visual', 'sidebar', 'animation', 'icon', 'icons', 'view', 'card', 'cards'],
  },
  {
    slug: 'backend',
    name: 'Backend',
    description: 'Server, API and service work',
    keywords: ['api', 'apis', 'endpoint', 'endpoints', 'server', 'backend', 'back-end', 'route', 'routes', 'rest', 'graphql', 'service', 'services', 'controller', 'middleware', 'webhook', 'fastify', 'express', 'handler', 'microservice', 'queue', 'worker', 'cron', 'rate limit'],
  },
  {
    slug: 'database',
    name: 'Database',
    description: 'Schema, migrations and data storage',
    keywords: ['database', 'db', 'schema', 'migration', 'migrations', 'table', 'tables', 'sql', 'query', 'queries', 'index', 'postgres', 'postgresql', 'sqlite', 'mysql', 'column', 'columns', 'orm', 'prisma', 'drizzle', 'foreign key'],
  },
  {
    slug: 'debugging',
    name: 'Debugging',
    description: 'Finding and fixing defects',
    keywords: ['bug', 'bugs', 'fix', 'error', 'errors', 'crash', 'crashes', 'debug', 'debugging', 'stack trace', 'failing', 'broken', 'exception', 'regression', 'not working', "doesn't work", 'undefined', 'null pointer', 'traceback'],
  },
  {
    slug: 'security',
    name: 'Security & Access',
    description: 'Authentication, authorization and permissions',
    keywords: ['permission', 'permissions', 'auth', 'authentication', 'authorization', 'role', 'roles', 'rbac', 'access control', 'secret', 'secrets', 'vulnerability', 'login', 'oauth', 'token', 'tokens', 'csrf', 'xss'],
  },
  {
    slug: 'business',
    name: 'Business',
    description: 'Strategy, pricing and market reasoning',
    keywords: ['pricing', 'business', 'revenue', 'market', 'customer', 'customers', 'strategy', 'go-to-market', 'gtm', 'monetization', 'monetize', 'competitor', 'competitors', 'sales', 'investor', 'investors', 'pitch', 'subscription', 'b2b', 'b2c', 'positioning'],
  },
  {
    slug: 'planning',
    name: 'Product Planning',
    description: 'Roadmaps, scope and requirements',
    keywords: ['plan', 'planning', 'roadmap', 'milestone', 'milestones', 'scope', 'requirements', 'spec', 'specification', 'prioritize', 'priority', 'backlog', 'user story', 'user stories', 'mvp', 'feature list'],
  },
  {
    slug: 'documentation',
    name: 'Documentation',
    description: 'Docs, guides and written explanations',
    keywords: ['documentation', 'docs', 'readme', 'guide', 'manual', 'changelog', 'docstring', 'docstrings', 'tutorial', 'write-up'],
  },
  {
    slug: 'testing',
    name: 'Testing',
    description: 'Tests, QA and verification',
    keywords: ['test', 'tests', 'testing', 'unit test', 'unit tests', 'e2e', 'end-to-end', 'coverage', 'vitest', 'jest', 'playwright', 'cypress', 'qa', 'assert', 'assertion', 'snapshot'],
  },
  {
    slug: 'research',
    name: 'Research',
    description: 'Investigation, comparison and evaluation',
    keywords: ['research', 'investigate', 'investigation', 'compare', 'comparison', 'evaluate', 'evaluation', 'explore options', 'benchmark', 'study', 'survey', 'alternatives', 'pros and cons', 'trade-offs', 'tradeoffs'],
  },
  {
    slug: 'analytics',
    name: 'Analytics',
    description: 'Metrics, tracking and reporting',
    keywords: ['analytics', 'metrics', 'tracking', 'telemetry', 'report', 'reports', 'reporting', 'chart', 'charts', 'kpi', 'kpis', 'statistics', 'stats'],
  },
  {
    slug: 'devops',
    name: 'DevOps',
    description: 'Build, deployment and infrastructure',
    keywords: ['deploy', 'deployment', 'ci', 'cd', 'pipeline', 'docker', 'kubernetes', 'k8s', 'infrastructure', 'terraform', 'build', 'release', 'github actions', 'hosting', 'nginx'],
  },
];

export const ACTION_VERBS = [
  'add', 'build', 'create', 'implement', 'redesign', 'design', 'introduce', 'fix', 'refactor', 'write', 'update',
  'migrate', 'set up', 'setup', 'improve', 'remove', 'replace', 'integrate', 'make', 'change', 'optimize',
  'investigate', 'research', 'document', 'test', 'deploy', 'support', 'rework', 'rewrite', 'extract', 'move',
  'rename', 'clean up', 'cleanup', 'convert', 'enable', 'disable', 'restructure', 'draft', 'define', 'plan',
  'analyze', 'analyse', 'evaluate', 'compare', 'debug', 'audit', 'review', 'prepare', 'configure', 'upgrade',
  'connect', 'wire', 'hook up', 'expose', 'validate', 'polish', 'tweak', 'adjust', 'restrict', 'lock down',
];

export const PIVOT_PHRASES = [
  'actually', 'instead', 'first', 'before that', 'wait', 'hold on', 'meanwhile', 'in the meantime',
  'side note', 'quick detour', 'switch to', "let's switch", 'pause', 'on second thought', 'also need', 'while we',
  'that reminds me', 'which means', 'but first', 'turns out',
];

export const STOPWORDS = new Set(
  'a an the and or but if then else to of in on at for from by with without into onto over under is are was were be been being this that these those it its we you i me my our your they them their he she his her can could should would will shall may might must do does did done have has had not no yes so just also now please lets let us let\'s some any all each every more most other such only own same than too very via as up out about again further once here there when where why how what which who whom both few nor off per'.split(
    /\s+/,
  ),
);
