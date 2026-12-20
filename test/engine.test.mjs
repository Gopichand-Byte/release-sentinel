import test from 'node:test';
import assert from 'node:assert/strict';
import { computeReleaseRisk, changeFailureRate, localTime } from '../src/engine/risk.js';
import { rankSuspects } from '../src/engine/suspects.js';
import { parseLastReviewed, normalizeDeploy } from '../src/engine/runbook.js';

// Tuesday 2026-12-08 11:00 IST (05:30 UTC): a normal working hour.
const TUESDAY_MORNING = new Date('2026-12-08T05:30:00Z');

const issue = (key, priority = 'Medium', statusCategory = 'indeterminate', components = ['payments-api']) => ({
  key,
  priority,
  statusCategory,
  components,
});
const deploy = (service, status, minutesAgo, now = TUESDAY_MORNING, extra = {}) => ({
  service,
  version: `v${minutesAgo}`,
  environment: 'production',
  status,
  timestamp: new Date(now.getTime() - minutesAgo * 60000).toISOString(),
  ...extra,
});

test('quiet release scores LOW / GO', () => {
  const r = computeReleaseRisk({
    release: { name: 'v1.0.0', issues: [issue('SHOP-1', 'Low', 'done')] },
    services: {
      'payments-api': {
        incidents: [],
        deploys: Array.from({ length: 10 }, (_, i) => deploy('payments-api', 'successful', i * 600)),
        runbook: { url: 'https://x/rb', lastReviewed: '2026-11-20' },
      },
    },
    now: TUESDAY_MORNING,
  });
  assert.equal(r.score, 0);
  assert.equal(r.level, 'LOW');
  assert.equal(r.verdict, 'GO');
});

test('risky release scores HIGH / NO-GO with explained factors', () => {
  const deploys = [
    ...Array.from({ length: 6 }, (_, i) => deploy('payments-api', 'successful', 1000 + i * 600)),
    deploy('payments-api', 'rolled_back', 100),
    deploy('payments-api', 'failed', 200),
    deploy('payments-api', 'failed', 300),
  ];
  const r = computeReleaseRisk({
    release: {
      name: 'v2.4.0',
      issues: [issue('SHOP-1', 'Highest'), issue('SHOP-2', 'High'), issue('SHOP-3', 'Medium', 'done', ['checkout-web'])],
    },
    services: {
      'payments-api': {
        incidents: [{ key: 'SHOP-90' }, { key: 'SHOP-91' }],
        deploys,
        runbook: { url: 'https://x/rb', lastReviewed: '2026-01-02' },
      },
      'checkout-web': { incidents: [], deploys: [], runbook: null },
    },
    now: TUESDAY_MORNING,
  });
  const ids = r.factors.map((f) => f.id);
  assert.deepEqual(new Set(ids), new Set(['incident_history', 'open_high_priority', 'change_failure_rate', 'runbook', 'blast_radius']));
  assert.equal(r.level, 'HIGH');
  assert.equal(r.verdict, 'NO-GO');
  // Factors are sorted by weight, highest first
  assert.ok(r.factors[0].points >= r.factors.at(-1).points);
  // Missing runbook (15) beats stale runbook (10)
  assert.equal(r.factors.find((f) => f.id === 'runbook').points, 15);
});

test('score is capped at 100', () => {
  const incidents = Array.from({ length: 10 }, (_, i) => ({ key: `OPS-${i}` }));
  const r = computeReleaseRisk({
    release: { name: 'x', issues: Array.from({ length: 5 }, (_, i) => issue(`A-${i}`, 'Highest', 'new', ['a', 'b', 'c'])) },
    services: {
      a: { incidents, deploys: Array.from({ length: 5 }, (_, i) => deploy('a', 'failed', i * 10)), runbook: null },
      b: { incidents: [], deploys: [], runbook: null },
      c: { incidents: [], deploys: [], runbook: null },
    },
    now: new Date('2026-12-11T10:00:00Z'), // Friday 15:30 IST
  });
  assert.equal(r.score, 100);
});

test('Friday afternoon in team timezone adds timing risk', () => {
  const friday = new Date('2026-12-11T10:00:00Z'); // 15:30 IST
  assert.deepEqual(localTime(friday, 330), { day: 5, hour: 15 });
  const r = computeReleaseRisk({ release: { name: 'x', issues: [issue('X-1', 'Medium', 'done', [])] }, services: {}, now: friday });
  assert.equal(r.factors[0].id, 'timing');
  assert.equal(r.score, 10);
});

test('change failure rate ignores non-production and needs data', () => {
  assert.deepEqual(changeFailureRate([]), { rate: null, failed: 0, total: 0 });
  const c = changeFailureRate([
    deploy('a', 'failed', 1),
    deploy('a', 'successful', 2),
    deploy('a', 'failed', 3, TUESDAY_MORNING, { environment: 'staging' }),
  ]);
  assert.equal(c.total, 2);
  assert.equal(c.failed, 1);
});

test('suspect ranking prefers same-service production deploys just before the incident', () => {
  const incidentAt = new Date('2026-12-08T09:00:00Z');
  const res = rankSuspects({
    incident: { key: 'OPS-7', created: incidentAt.toISOString(), services: ['payments-api'] },
    deploys: [
      deploy('payments-api', 'successful', 20, incidentAt, { version: 'v2.4.0' }),
      deploy('search-api', 'successful', 5, incidentAt),
      deploy('payments-api', 'successful', 10, incidentAt, { environment: 'staging' }),
      deploy('payments-api', 'successful', 60 * 30, incidentAt), // outside 24h
      deploy('payments-api', 'successful', -60, incidentAt), // after incident
    ],
  });
  assert.equal(res.considered, 3);
  assert.equal(res.suspects[0].version, 'v2.4.0');
  assert.ok(res.suspects[0].reasons.includes('same service as the incident'));
});

test('runbook review date parsing', () => {
  assert.equal(parseLastReviewed('<p><strong>Last reviewed:</strong> 2026-03-14</p>'), '2026-03-14');
  assert.equal(parseLastReviewed('Last reviewed - 2025-12-01 by Gopi'), '2025-12-01');
  assert.equal(parseLastReviewed('no date here'), null);
  assert.equal(parseLastReviewed(null), null);
});

test('deploy payload normalisation rejects junk and cleans fields', () => {
  assert.equal(normalizeDeploy(null), null);
  assert.equal(normalizeDeploy({ service: 'bad name!' }), null);
  assert.equal(normalizeDeploy({ service: 'x', timestamp: 'not-a-date' }), null);
  const d = normalizeDeploy({
    app: 'Payments-API',
    version: 'v2',
    issueKeys: ['SHOP-1', 'not a key'],
    pipelineUrl: 'javascript:alert(1)',
    timestamp: '2026-12-08T09:00:00Z',
  });
  assert.equal(d.service, 'payments-api');
  assert.deepEqual(d.issueKeys, ['SHOP-1']);
  assert.equal(d.pipelineUrl, undefined);
  assert.equal(d.environment, 'production');
  assert.equal(d.status, 'successful');
});

test('in-app demo scenario produces a HIGH-risk release and a clear suspect', async () => {
  const { deployHistory } = await import('../src/demo/data.js');
  const now = Date.now();
  const deploys = deployHistory(now).map(normalizeDeploy);
  assert.ok(deploys.every(Boolean), 'all demo deploys are valid');
  const res = rankSuspects({
    incident: { key: 'SENTINEL-11', created: new Date(now).toISOString(), services: ['payments-api'] },
    deploys,
  });
  assert.equal(res.suspects[0].version, 'v2.4.0');
  assert.equal(res.suspects[0].environment, 'production');
});

test('incident detection uses the incident label or an incident work type', async () => {
  const { isIncidentIssue } = await import('../src/engine/incident.js');
  assert.equal(isIncidentIssue({ labels: ['incident', 'sentinel-demo'], type: 'Bug' }), true);
  assert.equal(isIncidentIssue({ labels: ['Incident'], type: 'Task' }), true);
  assert.equal(isIncidentIssue({ labels: [], type: '[System] Incident' }), true);
  assert.equal(isIncidentIssue({ labels: ['sentinel-demo'], type: 'Story' }), false);
  assert.equal(isIncidentIssue({}), false);
});

test('Teamwork Graph context adds goal and open pull request factors', () => {
  const now = TUESDAY_MORNING;
  const base = {
    release: { name: 'v2.4.0', issues: [issue('SHOP-1', 'Medium', 'indeterminate')] },
    services: { 'payments-api': { incidents: [], deploys: [], runbook: { url: 'u', lastReviewed: '2026-11-30' } } },
    now,
  };
  const plain = computeReleaseRisk(base);
  assert.equal(plain.score, 0);
  assert.equal(plain.teamwork, null);

  const r = computeReleaseRisk({
    ...base,
    teamwork: {
      goals: [{ id: 'g1', name: 'Grow checkout conversion', url: 'https://x/g1', dueDate: '2026-12-20', owner: 'Priya', workItems: ['SHOP-1'] }],
      pullRequests: [
        { workItem: 'SHOP-1', workItemDone: false, title: 'PSP SDK v5', status: 'OPEN', url: 'https://x/pr/1' },
        { workItem: 'SHOP-9', workItemDone: true, title: 'Old', status: 'OPEN', url: 'https://x/pr/2' },
        { workItem: 'SHOP-1', workItemDone: false, title: 'Merged one', status: 'MERGED', url: 'https://x/pr/3' },
      ],
      teams: [{ name: 'Team Atlas', members: ['Kevin'] }],
    },
  });
  const goal = r.factors.find((f) => f.id === 'goal_exposure');
  assert.equal(goal.points, 10, 'goal due within 30 days scores 10');
  assert.match(goal.detail, /due in 12 day/);
  assert.match(goal.recommendation, /Priya/);
  const prs = r.factors.find((f) => f.id === 'open_pull_requests');
  assert.equal(prs.points, 5, 'only the open PR on unfinished work counts');
  assert.equal(r.score, 15);
  assert.equal(r.teamwork.teams[0].name, 'Team Atlas');
});

test('triage comment names the cause, rollback and team', async () => {
  const { buildTriageComment } = await import('../src/engine/comment.js');
  const doc = buildTriageComment({
    suspects: [
      { service: 'payments-api', version: 'v2.4.0', environment: 'production', minutesBefore: 18, score: 100, reasons: ['same service as the incident'], rollback: 'argocd app rollback payments-api --revision 41' },
      { service: 'search-api', version: 'v2.3.21', environment: 'production', minutesBefore: 45, score: 48, reasons: [] },
    ],
    escalateTo: [{ name: 'Team Atlas', members: ['Kevin Campbell'] }],
  });
  const flat = JSON.stringify(doc);
  assert.equal(doc.type, 'doc');
  assert.match(flat, /payments-api v2\.4\.0/);
  assert.match(flat, /codeBlock/);
  assert.match(flat, /argocd app rollback payments-api --revision 41/);
  assert.match(flat, /search-api v2\.3\.21/);
  assert.match(flat, /Team Atlas \(Kevin Campbell\)/);

  const none = JSON.stringify(buildTriageComment({ suspects: [], escalateTo: [] }));
  assert.match(none, /No deploy went out/);
  assert.doesNotMatch(none, /Escalate/);
});

test('empty release is NOT ASSESSED, never GO', () => {
  const r = computeReleaseRisk({ release: { name: 'v9.9', issues: [] }, services: {}, now: TUESDAY_MORNING });
  assert.equal(r.verdict, 'NOT ASSESSED');
  assert.equal(r.level, 'NOT_ASSESSED');
  assert.equal(r.score, null);
  assert.equal(r.issueCount, 0);
  assert.match(r.reason, /No Jira work items found for v9\.9/);
});

test('a release with work items and nothing risky is still GO', () => {
  const r = computeReleaseRisk({
    release: { name: 'v1.0', issues: [issue('A-1', 'Medium', 'done', [])] },
    services: {},
    now: TUESDAY_MORNING,
  });
  assert.equal(r.verdict, 'GO');
  assert.equal(r.score, 0);
  assert.equal(r.issueCount, 1);
});
