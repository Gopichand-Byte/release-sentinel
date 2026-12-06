import { kvs } from '@forge/kvs';
import { config } from './config';

// Settings saved from the admin page override the environment defaults, so a
// judge can configure the app from the UI without touching the Forge CLI.
const KEY = 'settings';

export async function getSettings() {
  let saved = {};
  try {
    saved = (await kvs.get(KEY)) ?? {};
  } catch (e) {
    console.warn(`Could not read settings: ${e.message}`);
  }
  return {
    confluenceSpace: saved.confluenceSpace || config.confluenceSpace,
    incidentJql: saved.incidentJql || config.incidentJql,
    tzOffsetMinutes: Number.isFinite(saved.tzOffsetMinutes) ? saved.tzOffsetMinutes : config.tzOffsetMinutes,
    demoProjectKey: saved.demoProjectKey || null,
  };
}

export async function saveSettings(patch) {
  const current = (await kvs.get(KEY)) ?? {};
  const next = { ...current };
  if (typeof patch.confluenceSpace === 'string' && /^[A-Za-z0-9]{1,255}$/.test(patch.confluenceSpace)) {
    next.confluenceSpace = patch.confluenceSpace;
  }
  if (Number.isFinite(patch.tzOffsetMinutes) && Math.abs(patch.tzOffsetMinutes) <= 14 * 60) {
    next.tzOffsetMinutes = patch.tzOffsetMinutes;
  }
  if (typeof patch.demoProjectKey === 'string') next.demoProjectKey = patch.demoProjectKey;
  await kvs.set(KEY, next);
  return getSettings();
}
