// Demo scenario used by the in-app "Load demo scenario" button.
// The story: release v2.4.0 of an online shop touches a flaky payments service
// with a stale runbook, and a live incident starts 18 minutes after a deploy.

export const DEMO_PROJECT = { key: 'SENTINEL', name: 'Release Sentinel Demo' };
export const DEMO_SPACE = { key: 'SENTINEL', name: 'Release Sentinel Demo' };
export const DEMO_LABEL = 'sentinel-demo';

export const SERVICES = ['payments-api', 'checkout-web', 'search-api', 'notifications-svc'];

export const RELEASE_ISSUES = [
  { summary: 'Migrate card payments to new PSP SDK v5', svc: ['payments-api'], priority: 'Highest', done: false, type: 'Story' },
  { summary: 'Retry and idempotency keys for payment webhooks', svc: ['payments-api'], priority: 'High', done: false, type: 'Story' },
  { summary: 'New checkout summary page', svc: ['checkout-web'], priority: 'Medium', done: true, type: 'Story' },
  { summary: 'Show saved cards on checkout', svc: ['checkout-web', 'payments-api'], priority: 'Medium', done: true, type: 'Story' },
  { summary: 'Fix currency rounding for INR refunds', svc: ['payments-api'], priority: 'High', done: true, type: 'Bug' },
  { summary: 'Order confirmation email template refresh', svc: ['notifications-svc'], priority: 'Low', done: true, type: 'Task' },
];

export const PAST_INCIDENTS = [
  { summary: 'INCIDENT: Payment timeouts after PSP SDK upgrade (rolled back)', svc: ['payments-api'], priority: 'Highest' },
  { summary: 'INCIDENT: Duplicate charges from webhook retries', svc: ['payments-api'], priority: 'High' },
  { summary: 'INCIDENT: Search returning empty results for 12 minutes', svc: ['search-api'], priority: 'High' },
];

export const LIVE_INCIDENT = {
  summary: 'INCIDENT: Checkout payments failing with HTTP 502',
  svc: ['payments-api'],
  priority: 'Highest',
};

const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

const runbookBody = (svc, reviewed, extra = '') => `
<p><strong>Service:</strong> ${svc}</p>
<p><strong>Owner:</strong> Platform team</p>
<p><strong>Last reviewed:</strong> ${reviewed}</p>
<h2>Health checks</h2>
<ul><li>Dashboard: ${svc} / overview</li><li>p95 latency under 400 ms, 5xx under 0.5%</li></ul>
<h2>Rollback</h2>
<p><code>argocd app rollback ${svc} --revision PREVIOUS</code></p>
${extra}`;

export const runbooks = () => [
  // About 300 days old, so it shows up as stale. checkout-web deliberately has none.
  {
    title: 'payments-api runbook',
    body: runbookBody('payments-api', daysAgo(300), '<p>Note: still references the old PSP SDK v4 endpoints.</p>'),
  },
  { title: 'search-api runbook', body: runbookBody('search-api', daysAgo(20)) },
  { title: 'notifications-svc runbook', body: runbookBody('notifications-svc', daysAgo(40)) },
];

/** 30 days of deploys per service, plus the deploys around the live incident. */
export function deployHistory(now = Date.now()) {
  const failureRate = { 'payments-api': 0.3, 'checkout-web': 0.05, 'search-api': 0.1, 'notifications-svc': 0 };
  let seed = 42;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out = [];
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
  out.push(
    { service: 'search-api', version: 'v2.3.21', environment: 'production', status: 'successful', changeSize: 40, rollback: 'argocd app rollback search-api', timestamp: new Date(now - 45 * 60e3).toISOString() },
    { service: 'payments-api', version: 'v2.4.0-rc1', environment: 'staging', status: 'successful', changeSize: 520, timestamp: new Date(now - 90 * 60e3).toISOString() },
    { service: 'payments-api', version: 'v2.4.0', environment: 'production', status: 'degraded', changeSize: 520, rollback: 'argocd app rollback payments-api --revision 41', timestamp: new Date(now - 18 * 60e3).toISOString() },
  );
  return out;
}
