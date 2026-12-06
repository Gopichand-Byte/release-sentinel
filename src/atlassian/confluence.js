import api, { route } from '@forge/api';
import { parseLastReviewed } from '../engine/runbook';

async function confluence(path, init = {}) {
  const res = await api.asApp().requestConfluence(path, {
    ...init,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Confluence request failed (${res.status}): ${body.slice(0, 300)}`);
  }
  return res.json();
}

/** Finds "<service> runbook" in the configured space and reads its review date. */
export async function findRunbook(service, spaceKey) {
  const cql = `type = page AND space = "${spaceKey}" AND title ~ "${service}" AND title ~ "runbook"`;
  try {
    const data = await confluence(
      route`/wiki/rest/api/content/search?cql=${cql}&expand=body.storage,version&limit=5`,
    );
    const page = (data.results ?? [])[0];
    if (!page) return null;
    const base = data._links?.base ?? '';
    return {
      id: page.id,
      title: page.title,
      url: `${base}${page._links?.webui ?? ''}`,
      lastReviewed: parseLastReviewed(page.body?.storage?.value) ?? page.version?.when?.slice(0, 10) ?? null,
    };
  } catch (e) {
    console.warn(`Runbook search failed for ${service}: ${e.message}`);
    return null;
  }
}

export async function createPage(spaceKey, title, storageHtml) {
  const spaces = await confluence(route`/wiki/api/v2/spaces?keys=${spaceKey}`);
  const spaceId = spaces.results?.[0]?.id;
  if (!spaceId) throw new Error(`Confluence space ${spaceKey} not found or the app cannot see it.`);
  const page = await confluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    body: JSON.stringify({
      spaceId,
      status: 'current',
      title,
      body: { representation: 'storage', value: storageHtml },
    }),
  });
  return { id: page.id, title: page.title, url: `${page._links?.base ?? ''}${page._links?.webui ?? ''}` };
}
