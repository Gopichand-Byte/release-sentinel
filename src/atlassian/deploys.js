import { kvs, WhereConditions } from '@forge/kvs';

// Keys look like deploy:<service>:<iso-timestamp>:<random>. Prefix queries
// give us one service's history; the plain "deploy:" prefix gives everything.

const PAGE = 100;

export async function saveDeploy(deploy) {
  const key = `deploy:${deploy.service}:${deploy.timestamp}:${Math.random().toString(36).slice(2, 8)}`;
  await kvs.set(key, deploy);
  return key;
}


const keyFor = (d) => `deploy:${d.service}:${d.timestamp}:${Math.random().toString(36).slice(2, 8)}`;

/** Writes many deploys in batches of 20. */
export async function saveDeploys(deploys) {
  for (let i = 0; i < deploys.length; i += 20) {
    const res = await kvs.batchSet(deploys.slice(i, i + 20).map((d) => ({ key: keyFor(d), value: d })));
    if (res.failedKeys?.length) throw new Error(`Could not save ${res.failedKeys.length} deploy(s).`);
  }
}

export async function countDeploys() {
  return (await listByPrefix('deploy:', 2000)).length;
}

async function listEntries(prefix, max) {
  const out = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(PAGE);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    out.push(...page.results);
    cursor = page.nextCursor;
  } while (cursor && out.length < max);
  return out;
}

async function listByPrefix(prefix, max) {
  const entries = await listEntries(prefix, max);
  return entries.map((e) => e.value).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

/** Deletes all recorded deploys. Returns how many were removed. */
export async function clearDeploys() {
  const entries = await listEntries('deploy:', 5000);
  for (let i = 0; i < entries.length; i += 20) {
    await kvs.batchDelete(entries.slice(i, i + 20).map((e) => ({ key: e.key })));
  }
  return entries.length;
}

export const listDeploysForService = (service, max = 200) => listByPrefix(`deploy:${service.toLowerCase()}:`, max);
export const listAllDeploys = (max = 1000) => listByPrefix('deploy:', max);
