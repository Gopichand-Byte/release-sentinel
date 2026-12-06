import api, { route } from '@forge/api';

const ISSUE_FIELDS = 'summary,priority,status,components,fixVersions,issuetype,created,labels,assignee,project';

async function jiraGet(path) {
  const res = await api.asApp().requestJira(path, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Jira request failed (${res.status}): ${body.slice(0, 300)}`);
  }
  return res.json();
}

export function toIssue(raw) {
  const f = raw.fields ?? {};
  return {
    id: raw.id,
    key: raw.key,
    summary: f.summary,
    priority: f.priority?.name ?? 'Medium',
    status: f.status?.name,
    statusCategory: f.status?.statusCategory?.key, // 'new' | 'indeterminate' | 'done'
    components: (f.components ?? []).map((c) => c.name.toLowerCase()),
    fixVersions: (f.fixVersions ?? []).map((v) => v.name),
    labels: f.labels ?? [],
    type: f.issuetype?.name,
    projectKey: f.project?.key,
    projectId: f.project?.id,
    assignee: f.assignee?.displayName,
    created: f.created,
  };
}

export async function getIssue(key) {
  const data = await jiraGet(route`/rest/api/3/issue/${key}?fields=${ISSUE_FIELDS}`);
  return toIssue(data);
}

export async function searchIssues(jql, maxResults = 100) {
  const data = await jiraGet(
    route`/rest/api/3/search/jql?jql=${jql}&fields=${ISSUE_FIELDS}&maxResults=${String(maxResults)}`,
  );
  return (data.issues ?? []).map(toIssue);
}

const quote = (s) => `"${String(s).replace(/["\\]/g, '\\$&')}"`;

export async function getReleaseIssues(projectKey, fixVersion) {
  return searchIssues(`project = ${quote(projectKey)} AND fixVersion = ${quote(fixVersion)} ORDER BY priority DESC`);
}

export async function getIncidentsForService(service, baseJql, lookbackDays) {
  const jql = `${baseJql} AND component = ${quote(service)} AND created >= -${Number(lookbackDays)}d ORDER BY created DESC`;
  try {
    return await searchIssues(jql, 20);
  } catch (e) {
    // A component that only exists in another project makes JQL fail with 400.
    console.warn(`Incident search failed for ${service}: ${e.message}`);
    return [];
  }
}

export async function getComponentOwners(projectKey) {
  try {
    const comps = await jiraGet(route`/rest/api/3/project/${projectKey}/components`);
    return Object.fromEntries(comps.map((c) => [c.name.toLowerCase(), c.lead?.displayName ?? null]));
  } catch (e) {
    console.warn(`Could not read components for ${projectKey}: ${e.message}`);
    return {};
  }
}
