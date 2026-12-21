// Teamwork Graph: goals, teams, people and pull requests connected to a release.
// Calls always run as the current user (Forge does not allow asApp for the
// Teamwork Graph), so results respect what that person is allowed to see.
// Everything here is best-effort: a failure adds a note instead of breaking
// the risk check.

import api from '@forge/api';
import { kvs } from '@forge/kvs';

const MAX_ITEMS = 10; // work items to look up per release
// "not permitted to query this organization" fails intermittently on Forge
// demo sites (same user and query succeed moments later), so it is retried too.
const RETRYABLE = /RATE_LIMIT|THROTTL|429|502|503|504|not permitted to query this organization|temporarily unavailable|retry after/i;
const ATTEMPTS = 4;

// Operation names must look like <company>_<operation> or the API answers
// HTTP 200 with no data, so every query starts with "query OP" and gets a
// "releasesentinel_" name at call time.
const Q = {
  workItemGoals: `query OP($id: ID!) {
    jiraWorkItemGoals(id: $id, first: 10) {
      edges { node { __typename ... on AtlassianGoal { id name url dueDateEndedAt owner { ... on AtlassianUser { name } } } } }
    }
  }`,
  workItemPullRequests: `query OP($id: ID!) {
    jiraWorkItemLinkedExternalPullRequests(id: $id, first: 10) {
      edges { node { __typename ... on ExternalPullRequest { id title displayName status url } } }
    }
  }`,
  spaceTeams: `query OP($spaceAri: ID!) {
    atlassianTeamsBySpace(spaceAri: $spaceAri, first: 5) {
      edges { node { __typename ... on AtlassianTeam { id displayName profileUrl } } }
    }
  }`,
  teamMembers: `query OP($teamAri: ID!) {
    atlassianTeamMembers(teamAri: $teamAri, first: 6) {
      edges { node { __typename ... on AtlassianUser { name } } }
    }
  }`,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function twg(name, variables) {
  const op = `releasesentinel_${name}`;
  const query = Q[name].replace('query OP', `query ${op}`);
  let lastError = 'unknown error';
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      const res = await api.asUser().requestTeamworkGraph(query, variables, op);
      const body = await res.json();
      const errors = body?.errors ?? [];
      if (!errors.length && body?.data) return body.data;
      lastError = errors.map((e) => e.message).join('; ').slice(0, 200) || `HTTP ${res.status}`;
      if (!RETRYABLE.test(JSON.stringify(errors))) break;
    } catch (e) {
      lastError = e.message;
      if (e?.name === 'NeedsAuthenticationError' || !RETRYABLE.test(e.message)) break;
    }
    await sleep(Math.min(1200, 200 * 2 ** attempt) + Math.random() * 250);
  }
  if (/not permitted to query this organization/i.test(lastError)) {
    throw new Error(
      'The Teamwork Graph did not allow this account to query the organization. Open teamwork-graph.atlassian.com/query-builder once, sign in and pick this site, then try again.',
    );
  }
  throw new Error(lastError);
}

const nodes = (conn) => (conn?.edges ?? []).map((e) => e?.node).filter(Boolean);

export const workItemAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;
export const projectAri = (cloudId, projectId) => `ari:cloud:jira:${cloudId}:project/${projectId}`;

/** Teams linked to a Jira space, each with a few member names. */
export async function owningTeams(cloudId, projectId, notes = []) {
  if (!cloudId || !projectId) return [];
  // The last good answer is kept so a slow or throttled Teamwork Graph call
  // does not drop the team or its members from an incident view.
  const cacheKey = `teams:${projectId}`;
  const cached = (await kvs.get(cacheKey).catch(() => null)) ?? [];
  try {
    const data = await twg('spaceTeams', { spaceAri: projectAri(cloudId, projectId) });
    const teams = nodes(data.atlassianTeamsBySpace).filter((n) => n.__typename === 'AtlassianTeam');
    const result = await Promise.all(
      teams.slice(0, 2).map(async (t) => {
        let members = [];
        try {
          const m = await twg('teamMembers', { teamAri: t.id });
          members = nodes(m.atlassianTeamMembers)
            .map((u) => u.name)
            .filter((n) => n && !/bot$|^bot[-_ ]|\[bot\]/i.test(n));
        } catch (e) {
          notes.push(`Could not read members of ${t.displayName}: ${e.message}`);
        }
        if (!members.length) members = cached.find((c) => c.id === t.id)?.members ?? [];
        return { id: t.id, name: t.displayName, url: t.profileUrl, members };
      }),
    );
    if (result.length) await kvs.set(cacheKey, result).catch(() => {});
    return result;
  } catch (e) {
    if (cached.length) return cached;
    notes.push(`Teamwork Graph (teams) unavailable: ${e.message}`);
    return [];
  }
}

/**
 * Goals, pull requests and owning teams for the work items in a release.
 * @returns {{goals: Array, pullRequests: Array, teams: Array, notes: string[], queried: boolean}}
 */
export async function releaseContext({ cloudId, projectId, issues }) {
  const notes = [];
  if (!cloudId) {
    return { goals: [], pullRequests: [], teams: [], notes: ['Teamwork Graph skipped: site id not available.'], queried: false };
  }
  const items = issues.filter((i) => i.id).slice(0, MAX_ITEMS);
  const perItem = await Promise.all(
    items.map(async (issue) => {
      const id = workItemAri(cloudId, issue.id);
      const [goals, prs] = await Promise.allSettled([twg('workItemGoals', { id }), twg('workItemPullRequests', { id })]);
      if (goals.status === 'rejected') notes.push(`Goals for ${issue.key}: ${goals.reason.message}`);
      if (prs.status === 'rejected') notes.push(`Pull requests for ${issue.key}: ${prs.reason.message}`);
      return {
        issue,
        goals: goals.status === 'fulfilled' ? nodes(goals.value.jiraWorkItemGoals).filter((n) => n.__typename === 'AtlassianGoal') : [],
        prs:
          prs.status === 'fulfilled'
            ? nodes(prs.value.jiraWorkItemLinkedExternalPullRequests).filter((n) => n.__typename === 'ExternalPullRequest')
            : [],
      };
    }),
  );

  // Merge goals across work items, remembering which items point at each goal.
  const goalMap = new Map();
  for (const { issue, goals } of perItem) {
    for (const g of goals) {
      const entry = goalMap.get(g.id) ?? {
        id: g.id,
        name: g.name,
        url: g.url,
        dueDate: g.dueDateEndedAt ? String(g.dueDateEndedAt).slice(0, 10) : null,
        owner: g.owner?.name ?? null,
        workItems: [],
      };
      entry.workItems.push(issue.key);
      goalMap.set(g.id, entry);
    }
  }

  const pullRequests = perItem.flatMap(({ issue, prs }) =>
    prs.map((p) => ({
      workItem: issue.key,
      workItemDone: issue.statusCategory === 'done',
      title: p.title ?? p.displayName,
      status: p.status ?? 'UNKNOWN',
      url: p.url,
    })),
  );

  const teams = await owningTeams(cloudId, projectId, notes);
  if (issues.length > MAX_ITEMS) notes.push(`Teamwork Graph checked the first ${MAX_ITEMS} of ${issues.length} work items.`);
  return { goals: [...goalMap.values()], pullRequests, teams, notes, queried: true };
}
