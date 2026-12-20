// Gathers context from Jira, Confluence and deploy history, then hands it to
// the pure engines. Everything the agent says comes from what is built here.

import { config } from './config';
import { getSettings } from './settings';
import { getIssue, getReleaseIssues, getIncidentsForService, getComponentOwners } from './atlassian/jira';
import { findRunbook, createPage } from './atlassian/confluence';
import { listDeploysForService, listAllDeploys } from './atlassian/deploys';
import { computeReleaseRisk, changeFailureRate } from './engine/risk';
import { rankSuspects } from './engine/suspects';
import { isIncidentIssue } from './engine/incident';
import { releaseContext, owningTeams } from './atlassian/teamwork';
import { buildTriageComment } from './engine/comment';
import api, { route } from '@forge/api';

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

export async function resolveRelease({ issueKey, fixVersion, projectKey }) {
  let projectId;
  let project = projectKey?.toUpperCase();
  let version = fixVersion;
  if (issueKey) {
    if (!ISSUE_KEY.test(issueKey)) throw new Error(`"${issueKey}" is not a valid Jira issue key.`);
    const issue = await getIssue(issueKey);
    project = issue.projectKey;
    projectId = issue.projectId;
    version = version ?? issue.fixVersions[0];
    if (!version) {
      // Not in a release yet: score the single issue on its own.
      return { name: `${issueKey} (no fix version)`, projectKey: project, projectId, issues: [issue] };
    }
  }
  if (!project && version) project = (await getSettings()).demoProjectKey ?? undefined;
  if (!project || !version) {
    throw new Error('Tell me which release: give an issue key, or a project key and fix version name.');
  }
  const issues = await getReleaseIssues(project, version);
  return { name: version, projectKey: project, projectId: projectId ?? issues[0]?.projectId, issues };
}

async function serviceSnapshot(service, settings, owners) {
  const [incidents, deploys, runbook] = await Promise.all([
    getIncidentsForService(service, settings.incidentJql, config.incidentLookbackDays),
    listDeploysForService(service),
    findRunbook(service, settings.confluenceSpace),
  ]);
  return {
    incidents: incidents.map(({ key, summary, priority, created }) => ({ key, summary, priority, created })),
    deploys,
    runbook,
    owner: owners?.[service] ?? null,
  };
}

export async function assessRisk(input, { cloudId } = {}) {
  const release = await resolveRelease(input);
  if (!release.issues.length) return computeReleaseRisk({ release, services: {} });
  const serviceNames = [...new Set(release.issues.flatMap((i) => i.components))];
  const [owners, settings, teamwork] = await Promise.all([
    getComponentOwners(release.projectKey),
    getSettings(),
    releaseContext({ cloudId, projectId: release.projectId, issues: release.issues }).catch((e) => ({
      goals: [],
      pullRequests: [],
      teams: [],
      notes: [`Teamwork Graph unavailable: ${e.message}`],
      queried: false,
    })),
  ]);
  const snapshots = await Promise.all(serviceNames.map((s) => serviceSnapshot(s, settings, owners)));
  const inRelease = new Set(release.issues.map((i) => i.key));
  for (const snap of snapshots) snap.incidents = snap.incidents.filter((i) => !inRelease.has(i.key));
  const services = Object.fromEntries(serviceNames.map((s, i) => [s, snapshots[i]]));

  const result = computeReleaseRisk({ release, services, tzOffsetMinutes: settings.tzOffsetMinutes, teamwork });
  if (teamwork.notes?.length) result.teamworkNotes = teamwork.notes;
  console.log(
    `Teamwork Graph for ${release.name}: cloudId=${cloudId ? 'yes' : 'NO'} queried=${teamwork.queried} goals=${teamwork.goals.length} prs=${teamwork.pullRequests.length} teams=${teamwork.teams.length} notes=${JSON.stringify(teamwork.notes ?? [])}`,
  );
  if (serviceNames.length === 0) {
    result.notes = [
      'No Jira components are set on the issues in this release, so service-level checks (incidents, deploys, runbooks) were skipped. Add components named after your services.',
    ];
  }
  result.owners = Object.fromEntries(serviceNames.map((s) => [s, services[s].owner]));
  result.runbooks = Object.fromEntries(serviceNames.map((s) => [s, services[s].runbook?.url ?? null]));
  return result;
}

export async function suspectsForIncident({ incidentKey, lookbackHours }, { cloudId } = {}) {
  if (!ISSUE_KEY.test(incidentKey ?? '')) throw new Error('Give me the incident issue key, for example OPS-7.');
  const incident = await getIssue(incidentKey);
  const deploys = await listAllDeploys();
  const hours = Number.isInteger(lookbackHours) && lookbackHours > 0 ? Math.min(lookbackHours, 168) : 24;
  const result = rankSuspects({
    incident: { key: incident.key, created: incident.created, services: incident.components },
    deploys,
    lookbackHours: hours,
  });
  result.incidentSummary = incident.summary;
  const notes = [];
  result.escalateTo = await owningTeams(cloudId, incident.projectId, notes);
  if (notes.length) result.teamworkNotes = notes;
  console.log(`Teamwork Graph for incident ${incidentKey}: cloudId=${cloudId ? 'yes' : 'NO'} teams=${result.escalateTo.length} notes=${JSON.stringify(notes)}`);
  result.incidentServices = incident.components;
  if (deploys.length === 0) {
    result.notes = ['No deploys have been recorded yet. Point your CI/CD at the deploy-events web trigger.'];
  }
  return result;
}

export async function serviceContext({ service, projectKey }) {
  const name = String(service ?? '').trim().toLowerCase();
  if (!name) throw new Error('Which service? Use the Jira component name, for example payments-api.');
  const settings = await getSettings();
  const project = projectKey?.toUpperCase() || settings.demoProjectKey;
  const owners = project ? await getComponentOwners(project) : {};
  const snap = await serviceSnapshot(name, settings, owners);
  return {
    service: name,
    owner: snap.owner,
    runbook: snap.runbook,
    recentIncidents: snap.incidents,
    recentDeploys: snap.deploys.slice(0, 10),
    changeFailureRate: changeFailureRate(snap.deploys),
  };
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export async function writePostmortem({ incidentKey }, opts = {}) {
  const sus = await suspectsForIncident({ incidentKey }, opts);
  const top = sus.suspects[0];
  const rows = sus.suspects
    .map(
      (d, i) =>
        `<tr><td>${i + 1}</td><td><strong>${esc(d.service)}</strong> ${esc(d.version)}</td><td>${esc(d.environment)}</td><td>${Math.max(0, d.minutesBefore)} min</td><td>${d.score}/100</td></tr>`,
    )
    .join('');
  const hhmm = (iso) => `${new Date(iso).toISOString().slice(11, 16)} UTC`;
  const timeline = [
    ...(top ? [`<li>${hhmm(top.timestamp)}: ${esc(top.service)} ${esc(top.version)} deployed to ${esc(top.environment)} (status: ${esc(top.status)})</li>`] : []),
    `<li>${hhmm(sus.incidentAt)}: incident ${esc(incidentKey)} raised</li>`,
    '<li>(Add mitigation and resolution times.)</li>',
  ].join('');
  const why = top ? top.reasons.map((r) => `<li>${esc(r)}</li>`).join('') : '';
  const html = `
<p><strong>Status:</strong> DRAFT, generated by Release Sentinel. Edit before sharing.</p>
<h2>Summary</h2>
<p>Incident ${esc(incidentKey)}: ${esc(sus.incidentSummary)}</p>
<p>Detected at ${esc(sus.incidentAt)}. Affected services: ${esc(sus.incidentServices.join(', ') || 'unknown')}.</p>
${
  sus.escalateTo?.length
    ? `<h2>Owning team</h2><ul>${sus.escalateTo
        .map((t) => `<li><strong>${esc(t.name)}</strong>${t.members?.length ? `: ${esc(t.members.join(', '))}` : ''}</li>`)
        .join('')}</ul>`
    : ''
}
<h2>Most likely cause</h2>
${
  top
    ? `<p><strong>${esc(top.service)} ${esc(top.version)}</strong> deployed to ${esc(top.environment)} ${Math.max(0, top.minutesBefore)} minutes before the incident (confidence ${top.score}/100).</p><ul>${why}</ul>${
        top.rollback ? `<p>Rollback: <code>${esc(top.rollback)}</code></p>` : ''
      }`
    : '<p>No deploys found in the lookback window. The cause may be outside your release process (traffic, dependency, infrastructure).</p>'
}
<h2>Timeline</h2><ul>${timeline}</ul>
<h2>Deploys in the ${sus.lookbackHours}h before the incident</h2>
<table><tbody><tr><th>#</th><th>Deploy</th><th>Environment</th><th>Before incident</th><th>Confidence</th></tr>${rows}</tbody></table>
<h2>Root cause</h2><p>(Confirm or correct the suspected cause above.)</p>
<h2>What went well / what did not</h2><p></p>
<h2>Action items</h2><ul><li>(Create Jira issues and link them here.)</li></ul>`;
  const title = `Postmortem: ${incidentKey} ${sus.incidentSummary ?? ''}`.slice(0, 250);
  const { confluenceSpace } = await getSettings();
  const page = await createPage(confluenceSpace, title, html);
  return { page, suspectedCause: top ?? null };
}


/** What the Jira panel shows: likely cause on incidents, release risk everywhere else. */
export async function panelView(issueKey, opts = {}) {
  const issue = await getIssue(issueKey);
  if (isIncidentIssue(issue)) {
    const sus = await suspectsForIncident({ incidentKey: issueKey }, opts);
    return { mode: 'incident', issue: { key: issue.key, summary: issue.summary, status: issue.status }, ...sus };
  }
  return { mode: 'release', ...(await assessRisk({ issueKey }, opts)) };
}

/** Adds the triage (likely cause, rollback, who to escalate to) as a comment on the incident, as the signed-in user. */
export async function postTriageComment({ incidentKey }, opts = {}) {
  const sus = await suspectsForIncident({ incidentKey }, opts);
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${incidentKey}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: buildTriageComment(sus) }),
  });
  if (!res.ok) throw new Error(`Could not add the comment (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return { ok: true, incidentKey };
}
