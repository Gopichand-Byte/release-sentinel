#!/usr/bin/env node
// Seeds a realistic demo on your Atlassian developer site:
//   - Jira components (= services) with you as owner
//   - fix versions v2.3.0 (released) and v2.4.0 (the risky release)
//   - release issues, past incidents and one "live" incident
//   - Confluence runbooks (one stale, one fresh, one service with none)
//   - 30 days of deploy history sent to the app's web trigger
//
// Usage (Node 18+, no dependencies):
//   cp .env.example .env   # fill it in
//   node --env-file=.env scripts/seed-demo.mjs
//   node --env-file=.env scripts/seed-demo.mjs --force   # create issues again

const {
  ATLASSIAN_SITE,
  ATLASSIAN_EMAIL,
  ATLASSIAN_API_TOKEN,
  PROJECT_KEY = 'SHOP',
  CONFLUENCE_SPACE = 'ENG',
  WEBTRIGGER_URL,
  SENTINEL_TOKEN,
} = process.env;

const FORCE = process.argv.includes('--force');
const DEMO_LABEL = 'sentinel-demo';

for (const [k, v] of Object.entries({ ATLASSIAN_SITE, ATLASSIAN_EMAIL, ATLASSIAN_API_TOKEN })) {
  if (!v) {
    console.error(`Missing ${k}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }
}

const BASE = `https://${ATLASSIAN_SITE.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
const AUTH = 'Basic ' + Buffer.from(`${ATLASSIAN_EMAIL}:${ATLASSIAN_API_TOKEN}`).toString('base64');

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: AUTH, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : {};
}

const log = (...a) => console.log('•', ...a);
const adf = (text) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

// ---------------------------------------------------------------- data
const SERVICES = ['payments-api', 'checkout-web', 'search-api', 'notifications-svc'];

const RELEASE_ISSUES = [
  { summary: 'Migrate card payments to new PSP SDK v5', svc: ['payments-api'], priority: 'Highest', done: false, type: 'Story' },
  { summary: 'Retry and idempotency keys for payment webhooks', svc: ['payments-api'], priority: 'High', done: false, type: 'Story' },
  { summary: 'New checkout summary page', svc: ['checkout-web'], priority: 'Medium', done: true, type: 'Story' },
  { summary: 'Show saved cards on checkout', svc: ['checkout-web', 'payments-api'], priority: 'Medium', done: true, type: 'Story' },
  { summary: 'Fix currency rounding for INR refunds', svc: ['payments-api'], priority: 'High', done: true, type: 'Bug' },
  { summary: 'Order confirmation email template refresh', svc: ['notifications-svc'], priority: 'Low', done: true, type: 'Task' },
];

const OLD_RELEASE_ISSUES = [
  { summary: 'Search ranking: boost in-stock items', svc: ['search-api'], priority: 'Medium', done: true, type: 'Story' },
];

const PAST_INCIDENTS = [
  { summary: 'INCIDENT: Payment timeouts after PSP SDK upgrade (rolled back)', svc: ['payments-api'], priority: 'Highest' },
  { summary: 'INCIDENT: Duplicate charges from webhook retries', svc: ['payments-api'], priority: 'High' },
  { summary: 'INCIDENT: Search returning empty results for 12 minutes', svc: ['search-api'], priority: 'High' },
];

const LIVE_INCIDENT = {
  summary: 'INCIDENT: Checkout payments failing with HTTP 502',
  svc: ['payments-api'],
  priority: 'Highest',
};

const runbook = (svc, reviewed, extra) => `
<p><strong>Service:</strong> ${svc}</p>
<p><strong>Owner:</strong> Payments squad</p>
<p><strong>Last reviewed:</strong> ${reviewed}</p>
<h2>Health checks</h2>
<ul><li>Dashboard: Datadog / ${svc} / overview</li><li>p95 latency under 400 ms, 5xx under 0.5%</li></ul>
<h2>Rollback</h2>
<p><code>argocd app rollback ${svc} --revision PREVIOUS</code></p>
${extra ?? ''}`;

const RUNBOOKS = [
  // Reviewed ~10 months ago: will be flagged as stale.
  { title: 'payments-api runbook', body: runbook('payments-api', '2026-02-10', '<p>Note: still references the old PSP SDK v4 endpoints.</p>') },
  { title: 'search-api runbook', body: runbook('search-api', new Date(Date.now() - 20 * 864e5).toISOString().slice(0, 10)) },
  { title: 'notifications-svc runbook', body: runbook('notifications-svc', new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10)) },
  // checkout-web deliberately has no runbook.
];

// ---------------------------------------------------------------- Jira
async function ensureComponents(projectKey, accountId) {
  const existing = await call('GET', `/rest/api/3/project/${projectKey}/components`);
  const names = new Set(existing.map((c) => c.name));
  for (const name of SERVICES) {
    if (names.has(name)) continue;
    await call('POST', '/rest/api/3/component', {
      name,
      project: projectKey,
      leadAccountId: accountId,
      description: `${name} service`,
    });
    log('component', name);
  }
}

async function ensureVersions(project) {
  const existing = await call('GET', `/rest/api/3/project/${project.key}/versions`);
  const names = new Set(existing.map((v) => v.name));
  const today = new Date().toISOString().slice(0, 10);
  const wanted = [
    { name: 'v2.3.0', released: true, releaseDate: new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10) },
    { name: 'v2.4.0', released: false, releaseDate: today },
  ];
  for (const v of wanted) {
    if (names.has(v.name)) continue;
    await call('POST', '/rest/api/3/version', { ...v, projectId: Number(project.id) });
    log('version', v.name);
  }
}

function pickType(project, wanted) {
  const types = project.issueTypes.filter((t) => !t.subtask);
  return (
    types.find((t) => t.name === wanted) ??
    types.find((t) => t.name === 'Task') ??
    types.find((t) => t.name === 'Story') ??
    types[0]
  ).id;
}

async function createIssue(project, item, { fixVersion, labels = [] }) {
  const fields = {
    project: { key: project.key },
    summary: item.summary,
    issuetype: { id: pickType(project, item.type ?? 'Bug') },
    components: item.svc.map((name) => ({ name })),
    labels: [DEMO_LABEL, ...labels],
    description: adf('Created by the Release Sentinel demo seed script.'),
    ...(fixVersion ? { fixVersions: [{ name: fixVersion }] } : {}),
  };
  let res;
  try {
    res = await call('POST', '/rest/api/3/issue', { fields: { ...fields, priority: { name: item.priority } } });
  } catch (e) {
    // Some project types hide the priority field on the create screen.
    if (!/priority/i.test(e.message)) throw e;
    res = await call('POST', '/rest/api/3/issue', { fields });
  }
  log('issue', res.key, item.summary);
  return res.key;
}

async function transitionTo(key, category) {
  const { transitions } = await call('GET', `/rest/api/3/issue/${key}/transitions`);
  const t = transitions.find((x) => x.to?.statusCategory?.key === category);
  if (t) await call('POST', `/rest/api/3/issue/${key}/transitions`, { transition: { id: t.id } });
}

async function seedIssues(project) {
  const already = await call(
    'GET',
    `/rest/api/3/search/jql?jql=${encodeURIComponent(`project = ${project.key} AND labels = ${DEMO_LABEL}`)}&maxResults=1`,
  );
  if ((already.issues ?? []).length && !FORCE) {
    log('demo issues already exist, skipping (use --force to add another set)');
    return null;
  }
  for (const item of RELEASE_ISSUES) {
    const key = await createIssue(project, item, { fixVersion: 'v2.4.0' });
    await transitionTo(key, item.done ? 'done' : 'indeterminate');
  }
  for (const item of OLD_RELEASE_ISSUES) {
    const key = await createIssue(project, item, { fixVersion: 'v2.3.0' });
    await transitionTo(key, 'done');
  }
  for (const item of PAST_INCIDENTS) {
    const key = await createIssue(project, { ...item, type: 'Bug' }, { labels: ['incident'] });
    await transitionTo(key, 'done');
  }
  const live = await createIssue(project, { ...LIVE_INCIDENT, type: 'Bug' }, { labels: ['incident'] });
  return live;
}

// ---------------------------------------------------------------- Confluence
async function seedRunbooks() {
  const spaces = await call('GET', `/wiki/api/v2/spaces?keys=${encodeURIComponent(CONFLUENCE_SPACE)}`);
  const spaceId = spaces.results?.[0]?.id;
  if (!spaceId) {
    console.warn(`! Confluence space ${CONFLUENCE_SPACE} not found. Create it, then re-run. Skipping runbooks.`);
    return;
  }
  for (const rb of RUNBOOKS) {
    const found = await call(
      'GET',
      `/wiki/api/v2/spaces/${spaceId}/pages?title=${encodeURIComponent(rb.title)}&limit=1`,
    );
    if (found.results?.length) {
      log('runbook exists', rb.title);
      continue;
    }
    await call('POST', '/wiki/api/v2/pages', {
      spaceId,
      status: 'current',
      title: rb.title,
      body: { representation: 'storage', value: rb.body },
    });
    log('runbook', rb.title);
  }
}

// ---------------------------------------------------------------- deploys
function deployHistory() {
  const now = Date.now();
  const out = [];
  const failureRate = { 'payments-api': 0.3, 'checkout-web': 0.05, 'search-api': 0.1, 'notifications-svc': 0 };
  let seed = 42;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const svc of SERVICES) {
    for (let i = 20; i >= 1; i--) {
      const ts = now - i * 1.5 * 864e5 - rand() * 6 * 3600e3;
      const failed = rand() < failureRate[svc];
      out.push({
        service: svc,
        version: `v2.3.${20 - i}`,
        environment: 'production',
        status: failed ? (rand() < 0.5 ? 'rolled_back' : 'failed') : 'successful',
        commit: Math.floor(rand() * 0xfffffff).toString(16),
        author: 'ci-bot',
        changeSize: Math.floor(rand() * 400) + 20,
        rollback: `argocd app rollback ${svc}`,
        timestamp: new Date(ts).toISOString(),
      });
    }
  }
  // The deploys around the live incident (created right after this runs).
  out.push(
    { service: 'search-api', version: 'v2.3.21', environment: 'production', status: 'successful', changeSize: 40, timestamp: new Date(now - 45 * 60e3).toISOString(), rollback: 'argocd app rollback search-api' },
    { service: 'payments-api', version: 'v2.4.0-rc1', environment: 'staging', status: 'successful', changeSize: 520, timestamp: new Date(now - 90 * 60e3).toISOString() },
    { service: 'payments-api', version: 'v2.4.0', environment: 'production', status: 'degraded', changeSize: 520, timestamp: new Date(now - 18 * 60e3).toISOString(), rollback: 'argocd app rollback payments-api --revision 41', pipelineUrl: 'https://github.com/your-org/payments-api/actions' },
  );
  return out;
}

async function seedDeploys() {
  if (!WEBTRIGGER_URL || !SENTINEL_TOKEN) {
    console.warn('! WEBTRIGGER_URL or SENTINEL_TOKEN not set. Skipping deploy history.');
    return;
  }
  const all = deployHistory();
  for (let i = 0; i < all.length; i += 50) {
    const res = await fetch(WEBTRIGGER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sentinel-Token': SENTINEL_TOKEN },
      body: JSON.stringify(all.slice(i, i + 50)),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Web trigger returned ${res.status}: ${text}`);
  }
  log(`sent ${all.length} deploy events`);
}

// ---------------------------------------------------------------- main
const me = await call('GET', '/rest/api/3/myself');
log('signed in as', me.displayName);
const project = await call('GET', `/rest/api/3/project/${PROJECT_KEY}?expand=issueTypes`);
log('project', project.key, project.name);

await ensureComponents(project.key, me.accountId);
await ensureVersions(project);
await seedDeploys();
await seedRunbooks();
const live = await seedIssues(project);

console.log('\nDone. Try these in Rovo chat with Release Sentinel:');
console.log(`  "Is ${PROJECT_KEY} v2.4.0 safe to ship?"`);
if (live) console.log(`  "Which deploy most likely caused ${live}?"`);
console.log('  "Tell me about payments-api"');
