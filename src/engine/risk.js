// Pure risk-scoring engine. No Forge or network calls here, so it is easy to
// unit test (see test/engine.test.mjs) and easy to explain in the demo.

const DAY_MS = 24 * 60 * 60 * 1000;

export const LEVELS = [
  { max: 29, level: 'LOW', verdict: 'GO' },
  { max: 59, level: 'MEDIUM', verdict: 'GO WITH CAUTION' },
  { max: 100, level: 'HIGH', verdict: 'NO-GO' },
];

const HIGH_PRIORITIES = new Set(['highest', 'high', 'blocker', 'critical']);
const FAILED_STATUSES = new Set(['failed', 'rolled_back', 'rolledback', 'degraded']);

export const levelFor = (score) => LEVELS.find((l) => score <= l.max) ?? LEVELS[LEVELS.length - 1];

/** Change failure rate over the most recent `window` deploys (production only when available). */
export function changeFailureRate(deploys, window = 20) {
  const prod = deploys.filter((d) => (d.environment ?? 'production') === 'production');
  const pool = (prod.length ? prod : deploys)
    .slice()
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    .slice(0, window);
  if (pool.length === 0) return { rate: null, failed: 0, total: 0 };
  const failed = pool.filter((d) => FAILED_STATUSES.has(String(d.status).toLowerCase())).length;
  return { rate: failed / pool.length, failed, total: pool.length };
}

/** Local day/hour for a timestamp given a timezone offset in minutes. */
export function localTime(date, tzOffsetMinutes) {
  const shifted = new Date(date.getTime() + tzOffsetMinutes * 60 * 1000);
  return { day: shifted.getUTCDay(), hour: shifted.getUTCHours() }; // 0 = Sunday
}

/**
 * @param {object} input
 * @param {{name:string, issues:Array}} input.release
 * @param {Record<string, {incidents:Array, deploys:Array, runbook:object|null, owner?:string}>} input.services
 * @param {Date} [input.now]
 * @param {number} [input.tzOffsetMinutes]
 */
export function computeReleaseRisk({ release, services, now = new Date(), tzOffsetMinutes = 330, teamwork = null }) {
  const factors = [];
  const serviceNames = Object.keys(services);

  // Nothing to check is not the same as nothing risky: never give GO for an
  // empty release (for example a mistyped or not yet planned fix version).
  if (!release.issues?.length) {
    return {
      release: release.name,
      score: null,
      level: 'NOT_ASSESSED',
      verdict: 'NOT ASSESSED',
      reason: `No Jira work items found for ${release.name}, so nothing could be checked. Check the fix version name and that work items are assigned to it.`,
      services: [],
      issueCount: 0,
      factors: [],
      teamwork: null,
      changeFailureRates: [],
      generatedAt: now.toISOString(),
    };
  }

  // 1. Past incidents on the services this release touches
  const incidents = serviceNames.flatMap((s) => services[s].incidents.map((i) => ({ ...i, service: s })));
  if (incidents.length > 0) {
    factors.push({
      id: 'incident_history',
      label: 'Recent incidents on affected services',
      points: Math.min(30, incidents.length * 10),
      detail: `${incidents.length} incident(s) in the lookback window: ${incidents
        .map((i) => `${i.key} (${i.service})`)
        .join(', ')}`,
      evidence: incidents.map((i) => i.key),
      recommendation: 'Review what went wrong last time and confirm the fixes are in place before deploying.',
    });
  }

  // 2. High-priority work still open in the release
  const openHigh = release.issues.filter(
    (i) => HIGH_PRIORITIES.has(String(i.priority).toLowerCase()) && i.statusCategory !== 'done',
  );
  if (openHigh.length > 0) {
    factors.push({
      id: 'open_high_priority',
      label: 'High-priority work not finished',
      points: Math.min(20, openHigh.length * 7),
      detail: `${openHigh.length} high-priority issue(s) not done: ${openHigh.map((i) => i.key).join(', ')}`,
      evidence: openHigh.map((i) => i.key),
      recommendation: 'Finish or descope these issues, or ship them behind a feature flag.',
    });
  }

  // 3. Change failure rate from deploy history
  const cfrByService = serviceNames.map((s) => ({ service: s, ...changeFailureRate(services[s].deploys) }));
  const measured = cfrByService.filter((c) => c.total >= 3);
  const worst = measured.sort((a, b) => b.rate - a.rate)[0];
  if (worst && worst.rate >= 0.15) {
    factors.push({
      id: 'change_failure_rate',
      label: 'High change failure rate',
      points: worst.rate >= 0.3 ? 20 : 10,
      detail: `${worst.service}: ${worst.failed} of the last ${worst.total} production deploys failed or were rolled back (${Math.round(
        worst.rate * 100,
      )}%).`,
      evidence: [worst.service],
      recommendation: 'Use a canary or blue/green rollout and keep the previous version warm for fast rollback.',
    });
  }

  // 4. Runbook missing or stale (points = worst problem, detail lists all of them)
  const runbookIssues = [];
  for (const s of serviceNames) {
    const rb = services[s].runbook;
    if (!rb) {
      runbookIssues.push({ points: 15, missing: true, service: s, text: `no runbook for ${s}`, ref: s });
    } else if (rb.lastReviewed) {
      const age = Math.floor((now - new Date(rb.lastReviewed)) / DAY_MS);
      const points = age > 180 ? 10 : age > 90 ? 5 : 0;
      if (points) {
        runbookIssues.push({ points, service: s, text: `${s} runbook last reviewed ${age} days ago`, ref: rb.url ?? s });
      }
    }
  }
  if (runbookIssues.length) {
    runbookIssues.sort((a, b) => b.points - a.points);
    const missing = runbookIssues.filter((r) => r.missing).map((r) => r.service);
    const stale = runbookIssues.filter((r) => !r.missing).map((r) => r.service);
    factors.push({
      id: 'runbook',
      label: missing.length ? 'Runbook missing' : 'Runbook is out of date',
      points: runbookIssues[0].points,
      detail: `${runbookIssues.map((r) => r.text).join('; ')}.`,
      evidence: runbookIssues.map((r) => r.ref),
      recommendation: [
        missing.length ? `Write a one-page runbook with rollback steps for ${missing.join(', ')}.` : '',
        stale.length ? `Have on-call re-check the rollback steps for ${stale.join(', ')}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
    });
  }

  // 5. Blast radius: how many services change at once
  if (serviceNames.length >= 2) {
    factors.push({
      id: 'blast_radius',
      label: 'Several services change together',
      points: serviceNames.length >= 3 ? 10 : 5,
      detail: `This release touches ${serviceNames.length} services: ${serviceNames.join(', ')}.`,
      evidence: serviceNames,
      recommendation: 'Deploy services one at a time and watch error rates between each step.',
    });
  }

  // 6. Deploy timing
  const { day, hour } = localTime(now, tzOffsetMinutes);
  const weekend = day === 0 || day === 6;
  const fridayAfternoon = day === 5 && hour >= 14;
  const lateNight = hour >= 20 || hour < 7;
  if (weekend || fridayAfternoon || lateNight) {
    factors.push({
      id: 'timing',
      label: 'Risky time to deploy',
      points: weekend || fridayAfternoon ? 10 : 5,
      detail: weekend
        ? 'It is the weekend in your team timezone.'
        : fridayAfternoon
          ? 'It is Friday afternoon in your team timezone.'
          : 'It is outside working hours in your team timezone.',
      evidence: [],
      recommendation: 'Wait for a time when the owning team is online for at least two hours after the deploy.',
    });
  }

  // 7. Teamwork Graph: business goals that depend on this release
  const goals = teamwork?.goals ?? [];
  if (goals.length > 0) {
    const soonest = goals
      .filter((g) => g.dueDate)
      .map((g) => ({ ...g, days: Math.ceil((new Date(`${g.dueDate}T00:00:00Z`) - now) / DAY_MS) }))
      .sort((a, b) => a.days - b.days)[0];
    const dueSoon = soonest && soonest.days >= 0 && soonest.days <= 30;
    factors.push({
      id: 'goal_exposure',
      label: 'Business goals depend on this release',
      points: dueSoon ? 10 : 5,
      detail: `${goals.map((g) => `"${g.name}" (via ${g.workItems.join(', ')})`).join('; ')}${
        dueSoon ? `. "${soonest.name}" is due in ${soonest.days} day(s).` : '.'
      }`,
      evidence: goals.map((g) => g.url ?? g.name),
      recommendation: `Tell the goal owner${goals.some((g) => g.owner) ? ` (${[...new Set(goals.map((g) => g.owner).filter(Boolean))].join(', ')})` : ''} before shipping, and agree a rollback plan.`,
    });
  }

  // 8. Teamwork Graph: code for unfinished work that is not merged yet
  const openPrs = (teamwork?.pullRequests ?? []).filter((p) => ['OPEN', 'DRAFT'].includes(p.status) && !p.workItemDone);
  if (openPrs.length > 0) {
    factors.push({
      id: 'open_pull_requests',
      label: 'Code not merged yet',
      points: Math.min(10, openPrs.length * 5),
      detail: `${openPrs.length} open or draft pull request(s): ${openPrs.map((p) => `${p.workItem} "${p.title}" (${p.status})`).join(', ')}.`,
      evidence: openPrs.map((p) => p.url ?? p.workItem),
      recommendation: 'Merge and review these pull requests, or remove the work items from the release.',
    });
  }

  const score = Math.min(100, factors.reduce((sum, f) => sum + f.points, 0));
  const { level, verdict } = levelFor(score);
  factors.sort((a, b) => b.points - a.points);

  return {
    release: release.name,
    score,
    level,
    verdict,
    services: serviceNames,
    issueCount: release.issues.length,
    factors,
    teamwork: teamwork
      ? { goals: teamwork.goals ?? [], teams: teamwork.teams ?? [], pullRequests: teamwork.pullRequests ?? [] }
      : null,
    changeFailureRates: cfrByService.map(({ service, rate, failed, total }) => ({ service, rate, failed, total })),
    generatedAt: now.toISOString(),
  };
}
