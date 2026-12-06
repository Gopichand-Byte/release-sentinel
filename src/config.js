// Runtime configuration. Set these with `forge variables set <NAME> <value>`
// (add --encrypt for the secret). Defaults match the demo data seeded by
// scripts/seed-demo.mjs, so the app works out of the box on a fresh site.

const env = (name, fallback) => {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
};

export const config = {
  // JQL fragment that identifies incidents. Combined with a component filter.
  incidentJql: env('INCIDENT_JQL', 'labels = incident'),
  // How far back to look for past incidents when scoring risk.
  incidentLookbackDays: Number(env('INCIDENT_LOOKBACK_DAYS', '90')),
  // Confluence space that holds runbooks and where postmortems are drafted.
  confluenceSpace: env('CONFLUENCE_SPACE', 'ENG'),
  // Shared secret your CI/CD sends in the X-Sentinel-Token header.
  deployWebhookSecret: env('DEPLOY_WEBHOOK_SECRET', ''),
  // Team's local timezone offset in minutes, used for "Friday afternoon" checks.
  // 330 = IST. Use -300 for US Eastern, 0 for UTC.
  tzOffsetMinutes: Number(env('TZ_OFFSET_MINUTES', '330')),
};
