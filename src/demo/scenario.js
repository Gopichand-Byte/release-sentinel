// One-click demo scenario, run step by step from the admin page so each call
// stays well inside Forge's function time limit. Runs as the signed-in admin
// (asUser), so it only does what that person is allowed to do.

import api, { route } from '@forge/api';
import { saveDeploys, countDeploys, clearDeploys } from '../atlassian/deploys';
import { normalizeDeploy } from '../engine/runbook';
import { getSettings, saveSettings } from '../settings';
import {
  DEMO_PROJECT,
  DEMO_SPACE,
  DEMO_LABEL,
  SERVICES,
  RELEASE_ISSUES,
  PAST_INCIDENTS,
  LIVE_INCIDENT,
  runbooks,
  deployHistory,
} from './data';

export const STEPS = [
  { id: 'project', label: 'Jira project, services and releases' },
  { id: 'issues', label: 'Release v2.4.0 work items' },
  { id: 'runbooks', label: 'Confluence space and runbooks' },
  { id: 'deploys', label: '30 days of deploy history' },
  { id: 'incidents', label: 'Past incidents and one live incident' },
];

async function send(requester, product, method, path, body) {
  const fn = product === 'jira' ? requester.requestJira : requester.requestConfluence;
  const res = await fn(path, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`${product} ${method} failed (${res.status}): ${text.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return text ? JSON.parse(text) : {};
}

// Jira runs as the signed-in admin. Confluence is called from a Jira page, where
// acting as the user needs a separate consent, so we act as the app first and
// only fall back to the user (which lets Forge show "Allow access").
async function call(product, method, path, body) {
  if (product === 'jira') return send(api.asUser(), product, method, path, body);
  try {
    return await send(api.asApp(), product, method, path, body);
  } catch (e) {
    console.warn(`Confluence ${method} as app failed: ${e.message}`);
    if (![401, 403].includes(e.status)) throw e;
    return send(api.asUser(), product, method, path, body);
  }
}
const jira = (m, p, b) => call('jira', m, p, b);
const confluence = (m, p, b) => call('confluence', m, p, b);

const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

async function projectKey() {
  const s = await getSettings();
  return s.demoProjectKey || DEMO_PROJECT.key;
}

// ---------------------------------------------------------------- step: project
async function stepProject({ existingProjectKey }) {
  const me = await jira('GET', route`/rest/api/3/myself`);
  let key = (existingProjectKey || DEMO_PROJECT.key).toUpperCase();
  let project;
  try {
    project = await jira('GET', route`/rest/api/3/project/${key}`);
  } catch (e) {
    if (e.status !== 404 || existingProjectKey) throw e;
    project = await jira('POST', route`/rest/api/3/project`, {
      key,
      name: DEMO_PROJECT.name,
      projectTypeKey: 'software',
      projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-scrum-classic',
      leadAccountId: me.accountId,
      assigneeType: 'UNASSIGNED',
      description: 'Demo data for Release Sentinel. Safe to delete.',
    });
    project = await jira('GET', route`/rest/api/3/project/${key}`);
  }
  await saveSettings({ demoProjectKey: key });

  const comps = await jira('GET', route`/rest/api/3/project/${key}/components`);
  const have = new Set(comps.map((c) => c.name));
  for (const name of SERVICES.filter((s) => !have.has(s))) {
    await jira('POST', route`/rest/api/3/component`, {
      name,
      project: key,
      leadAccountId: me.accountId,
      description: `${name} service`,
    });
  }

  const versions = await jira('GET', route`/rest/api/3/project/${key}/versions`);
  const vhave = new Set(versions.map((v) => v.name));
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  for (const v of [
    { name: 'v2.3.0', released: true, releaseDate: day(14) },
    { name: 'v2.4.0', released: false, releaseDate: day(0) },
  ]) {
    if (!vhave.has(v.name)) await jira('POST', route`/rest/api/3/version`, { ...v, projectId: Number(project.id) });
  }
  return `Project ${key} ready with ${SERVICES.length} services and releases v2.3.0 and v2.4.0.`;
}

// ---------------------------------------------------------------- step: issues / incidents helpers
async function projectWithTypes(key) {
  return jira('GET', route`/rest/api/3/project/${key}?expand=issueTypes`);
}

function pickType(project, wanted) {
  const types = (project.issueTypes ?? []).filter((t) => !t.subtask);
  return (types.find((t) => t.name === wanted) ?? types.find((t) => t.name === 'Task') ?? types[0]).id;
}

async function createIssue(project, item, { fixVersion, labels = [] }) {
  const fields = {
    project: { key: project.key },
    summary: item.summary,
    issuetype: { id: pickType(project, item.type ?? 'Bug') },
    components: item.svc.map((name) => ({ name })),
    labels: [DEMO_LABEL, ...labels],
    description: adf('Created by the Release Sentinel demo scenario.'),
    ...(fixVersion ? { fixVersions: [{ name: fixVersion }] } : {}),
  };
  try {
    return (await jira('POST', route`/rest/api/3/issue`, { fields: { ...fields, priority: { name: item.priority } } })).key;
  } catch (e) {
    if (!/priority/i.test(e.message)) throw e;
    return (await jira('POST', route`/rest/api/3/issue`, { fields })).key;
  }
}

async function transitionTo(key, category) {
  const { transitions } = await jira('GET', route`/rest/api/3/issue/${key}/transitions`);
  const t = (transitions ?? []).find((x) => x.to?.statusCategory?.key === category);
  if (t) await jira('POST', route`/rest/api/3/issue/${key}/transitions`, { transition: { id: t.id } });
}

async function countDemo(key, extraJql) {
  const jql = `project = "${key}" AND labels = "${DEMO_LABEL}" ${extraJql}`;
  const data = await jira('GET', route`/rest/api/3/search/jql?jql=${jql}&maxResults=50&fields=summary`);
  return (data.issues ?? []).length;
}

// ---------------------------------------------------------------- step: issues
async function stepIssues() {
  const key = await projectKey();
  if ((await countDemo(key, 'AND labels != "incident"')) > 0) return 'Release work items already exist, skipped.';
  const project = await projectWithTypes(key);
  const keys = [];
  for (const item of RELEASE_ISSUES) {
    const k = await createIssue(project, item, { fixVersion: 'v2.4.0' });
    await transitionTo(k, item.done ? 'done' : 'indeterminate');
    keys.push(k);
  }
  return `Created ${keys.length} work items in v2.4.0 (${keys[0]}–${keys.at(-1)}).`;
}

// ---------------------------------------------------------------- step: runbooks
async function stepRunbooks({ existingSpaceKey }) {
  let spaceKey = existingSpaceKey || DEMO_SPACE.key;
  let spaces = await confluence('GET', route`/wiki/api/v2/spaces?keys=${spaceKey}`);
  if (!spaces.results?.length) {
    if (existingSpaceKey) throw new Error(`Confluence space ${existingSpaceKey} was not found.`);
    await confluence('POST', route`/wiki/rest/api/space`, {
      key: spaceKey,
      name: DEMO_SPACE.name,
      description: { plain: { value: 'Runbooks and postmortems for the Release Sentinel demo.', representation: 'plain' } },
    });
    spaces = await confluence('GET', route`/wiki/api/v2/spaces?keys=${spaceKey}`);
  }
  const spaceId = spaces.results[0].id;
  let created = 0;
  for (const rb of runbooks()) {
    const found = await confluence('GET', route`/wiki/api/v2/spaces/${spaceId}/pages?title=${rb.title}&limit=1`);
    if (found.results?.length) continue;
    await confluence('POST', route`/wiki/api/v2/pages`, {
      spaceId,
      status: 'current',
      title: rb.title,
      body: { representation: 'storage', value: rb.body },
    });
    created++;
  }
  await saveSettings({ confluenceSpace: spaceKey });
  return `Space ${spaceKey} ready, ${created} runbook(s) created (checkout-web deliberately has none).`;
}

// ---------------------------------------------------------------- step: deploys
async function stepDeploys() {
  const existing = await countDeploys();
  if (existing > 0) return `${existing} deploys already recorded, skipped.`;
  const deploys = deployHistory().map(normalizeDeploy).filter(Boolean);
  await saveDeploys(deploys);
  return `Recorded ${deploys.length} deploys. payments-api v2.4.0 went to production 18 minutes ago.`;
}

// ---------------------------------------------------------------- step: incidents
async function stepIncidents() {
  const key = await projectKey();
  if ((await countDemo(key, 'AND labels = "incident"')) > 0) return 'Incidents already exist, skipped.';
  const project = await projectWithTypes(key);
  for (const item of PAST_INCIDENTS) {
    const k = await createIssue(project, { ...item, type: 'Bug' }, { labels: ['incident'] });
    await transitionTo(k, 'done');
  }
  const live = await createIssue(project, { ...LIVE_INCIDENT, type: 'Bug' }, { labels: ['incident'] });
  return `Created 3 past incidents and live incident ${live}. Ask the agent: "Which deploy most likely caused ${live}?"`;
}

// Only the open demo copies of the live incident (same summary, demo label) are
// removed, so repeated resets do not pile up duplicate incidents.
async function removeOldLiveIncidents(key) {
  const jql = `project = "${key}" AND labels = "${DEMO_LABEL}" AND labels = "incident" AND statusCategory != Done`;
  const data = await jira('GET', route`/rest/api/3/search/jql?jql=${jql}&maxResults=50&fields=summary`);
  const old = (data.issues ?? []).filter((i) => i.fields?.summary === LIVE_INCIDENT.summary).map((i) => i.key);
  const replaced = [];
  for (const k of old) {
    try {
      await jira('DELETE', route`/rest/api/3/issue/${k}`);
    } catch (e) {
      // Without "Delete issues" permission: close it and drop the incident label
      // so it no longer counts as an incident.
      console.warn(`Could not delete ${k} (${e.status}); closing it instead.`);
      try {
        await jira('PUT', route`/rest/api/3/issue/${k}`, {
          update: { labels: [{ remove: 'incident' }, { add: 'sentinel-demo-replaced' }] },
        });
        await transitionTo(k, 'done');
      } catch (e2) {
        console.warn(`Could not close ${k}: ${e2.message}`);
        continue;
      }
    }
    replaced.push(k);
  }
  return replaced;
}

/**
 * For recording a clean demo: wipes deploy history, records a fresh 30 days
 * (with payments-api v2.4.0 going out 18 minutes ago) and raises a new live incident.
 */
export async function resetDemo() {
  const removed = await clearDeploys();
  const deploys = deployHistory().map(normalizeDeploy).filter(Boolean);
  await saveDeploys(deploys);
  const key = await projectKey();
  const replaced = await removeOldLiveIncidents(key).catch((e) => {
    console.warn(`Live incident clean-up skipped: ${e.message}`);
    return [];
  });
  const project = await projectWithTypes(key);
  const live = await createIssue(project, { ...LIVE_INCIDENT, type: 'Bug' }, { labels: ['incident'] });
  const was = replaced.length ? ` (replaced ${replaced.join(', ')})` : '';
  return {
    message: `Cleared ${removed} old deploys, recorded ${deploys.length} fresh ones and raised live incident ${live}${was}. Ask: "Which deploy most likely caused ${live}?"`,
    incident: live,
  };
}

const RUNNERS = {
  project: stepProject,
  issues: stepIssues,
  runbooks: stepRunbooks,
  deploys: stepDeploys,
  incidents: stepIncidents,
};

export async function runStep(id, options = {}) {
  const fn = RUNNERS[id];
  if (!fn) throw new Error(`Unknown step ${id}`);
  return fn(options);
}
