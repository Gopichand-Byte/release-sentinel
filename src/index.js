import Resolver from '@forge/resolver';
import { webTrigger, NeedsAuthenticationError } from '@forge/api';
import { config } from './config';
import { assessRisk, suspectsForIncident, serviceContext, writePostmortem, panelView, postTriageComment } from './services';
import { normalizeDeploy } from './engine/runbook';
import { saveDeploy, countDeploys, clearDeploys } from './atlassian/deploys';
import { getSettings, saveSettings } from './settings';
import { STEPS, runStep, resetDemo } from './demo/scenario';

// Rovo passes action inputs at the top level of the payload, and the page the
// user is on under payload.context (for example context.jira.issueKey).
const onPageIssue = (payload) => payload?.context?.jira?.issueKey;

// The site (cloud) id is needed to build Teamwork Graph ids. Forge provides it
// in slightly different places depending on the module, so check them all.
const SITE_ID = /site\/([0-9a-f-]{36})/i;
export function cloudIdFrom(...sources) {
  for (const src of sources) {
    if (!src) continue;
    if (typeof src.cloudId === 'string' && src.cloudId) return src.cloudId;
    for (const k of ['installContext', 'contextAri', 'siteAri']) {
      const m = typeof src[k] === 'string' && src[k].match(SITE_ID);
      if (m) return m[1];
    }
  }
  return null;
}

// Return errors as data so the agent can explain them instead of failing.
const safe = (fn) => async (payload, context) => {
  const p = payload ?? {};
  if (!cloudIdFrom(p.context, context, p)) {
    console.warn('No site id found. payload.context keys:', Object.keys(p.context ?? {}), 'context keys:', Object.keys(context ?? {}));
  }
  try {
    return await fn(p, { cloudId: cloudIdFrom(p.context, context, p) });
  } catch (e) {
    console.error(e);
    return { error: e.message };
  }
};

export const assessReleaseRisk = safe((p, opts) =>
  assessRisk(
    {
      issueKey: p.issueKey ?? (p.fixVersion ? undefined : onPageIssue(p)),
      fixVersion: p.fixVersion,
      projectKey: p.projectKey ?? p.context?.jira?.projectKey,
    },
    opts,
  ),
);

export const findSuspectDeploys = safe((p, opts) =>
  suspectsForIncident({ incidentKey: p.incidentKey ?? onPageIssue(p), lookbackHours: p.lookbackHours }, opts),
);

export const getServiceContext = safe((p) =>
  serviceContext({ service: p.service, projectKey: p.projectKey ?? p.context?.jira?.projectKey }),
);

export const draftPostmortem = safe((p, opts) => writePostmortem({ incidentKey: p.incidentKey ?? onPageIssue(p) }, opts));

// ---- Issue panel resolver ----
const resolver = new Resolver();
resolver.define('getRisk', async ({ context }) => {
  const issueKey = context?.extension?.issue?.key;
  try {
    return await panelView(issueKey, { cloudId: cloudIdFrom(context) });
  } catch (e) {
    return { error: e.message };
  }
});
resolver.define('draftPostmortem', async ({ context }) => {
  try {
    return await writePostmortem({ incidentKey: context?.extension?.issue?.key }, { cloudId: cloudIdFrom(context) });
  } catch (e) {
    return { error: e.message };
  }
});
resolver.define('postToIncident', async ({ context }) => {
  try {
    return await postTriageComment({ incidentKey: context?.extension?.issue?.key }, { cloudId: cloudIdFrom(context) });
  } catch (e) {
    return { error: e.message };
  }
});
export const panelResolver = resolver.getDefinitions();

// ---- Admin / getting-started page resolver ----
const admin = new Resolver();
admin.define('getStatus', async () => {
  const [settings, deployCount, webhookUrl] = await Promise.all([
    getSettings(),
    countDeploys().catch(() => 0),
    webTrigger.getUrl('deploy-events').catch(() => null),
  ]);
  return {
    settings,
    deployCount,
    webhookUrl,
    webhookSecretSet: Boolean(config.deployWebhookSecret),
    steps: STEPS,
  };
});
admin.define('runStep', async ({ payload }) => {
  try {
    return { ok: true, message: await runStep(payload.step, payload.options ?? {}) };
  } catch (e) {
    console.error(`Step ${payload.step} failed:`, e?.message ?? e);
    // Runbooks are optional: without them the score simply reports "no runbook".
    if (payload.step === 'runbooks') {
      const consent = e instanceof NeedsAuthenticationError || /Authentication Required/i.test(e?.message ?? '');
      return {
        ok: true,
        skipped: true,
        message: consent
          ? 'Skipped: Confluence needs separate access for this app. The demo continues without runbooks.'
          : `Skipped: ${e.message}. The demo continues without runbooks.`,
      };
    }
    return { ok: false, message: e?.message ?? String(e) };
  }
});
admin.define('resetDemo', async () => {
  try {
    return { ok: true, ...(await resetDemo()) };
  } catch (e) {
    console.error('Reset demo failed:', e?.message ?? e);
    return { ok: false, message: e?.message ?? String(e) };
  }
});
admin.define('clearDeploys', async () => ({ removed: await clearDeploys() }));
admin.define('saveSettings', async ({ payload }) => saveSettings(payload ?? {}));
export const adminResolver = admin.getDefinitions();

// ---- Deploy events web trigger ----
const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'] },
  body: JSON.stringify(body),
});

export const deployEvents = async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'POST only' });
  const token = request.headers?.['x-sentinel-token']?.[0];
  if (!config.deployWebhookSecret || token !== config.deployWebhookSecret) {
    return json(401, { error: 'Missing or wrong X-Sentinel-Token' });
  }
  let body;
  try {
    body = JSON.parse(request.body || '{}');
  } catch {
    return json(400, { error: 'Body must be JSON' });
  }
  const items = Array.isArray(body) ? body.slice(0, 100) : [body];
  const saved = [];
  const rejected = [];
  for (const raw of items) {
    const d = normalizeDeploy(raw);
    if (!d) {
      rejected.push(raw?.service ?? null);
      continue;
    }
    await saveDeploy(d);
    saved.push(`${d.service}@${d.version}`);
  }
  return json(rejected.length && !saved.length ? 400 : 202, { saved, rejected: rejected.length });
};
