// Pure ranking of deploys that may have caused an incident.

const MIN_MS = 60 * 1000;
const FAILED_STATUSES = new Set(['failed', 'rolled_back', 'rolledback', 'degraded']);

/**
 * @param {object} input
 * @param {{key:string, created:string, services:string[]}} input.incident
 * @param {Array} input.deploys  all known deploys (any service)
 * @param {number} [input.lookbackHours]
 * @param {number} [input.limit]
 */
export function rankSuspects({ incident, deploys, lookbackHours = 24, limit = 5 }) {
  const incidentAt = Date.parse(incident.created);
  const windowMs = lookbackHours * 60 * MIN_MS;
  const affected = new Set(incident.services.map((s) => s.toLowerCase()));

  const candidates = deploys
    .map((d) => ({ ...d, minutesBefore: Math.round((incidentAt - Date.parse(d.timestamp)) / MIN_MS) }))
    // Allow a 5-minute grace after the incident for clock skew between systems.
    .filter((d) => d.minutesBefore >= -5 && d.minutesBefore * MIN_MS <= windowMs);

  const ranked = candidates.map((d) => {
    const reasons = [];
    let score = 0;

    const recency = 1 - Math.max(0, d.minutesBefore) / (lookbackHours * 60);
    score += Math.round(recency * 50);
    reasons.push(`went out ${Math.max(0, d.minutesBefore)} min before the incident`);

    if (affected.has(String(d.service).toLowerCase())) {
      score += 40;
      reasons.push('same service as the incident');
    } else if (affected.size > 0) {
      reasons.push('different service (possible dependency)');
    }

    const env = d.environment ?? 'production';
    if (env !== 'production') {
      score -= 30;
      reasons.push(`${env} environment, not production`);
    }

    if (FAILED_STATUSES.has(String(d.status).toLowerCase())) {
      score += 10;
      reasons.push(`deploy status was ${d.status}`);
    }

    if (d.changeSize && d.changeSize > 300) {
      score += 5;
      reasons.push(`large change (${d.changeSize} lines)`);
    }

    return { ...d, score: Math.max(0, Math.min(100, score)), reasons };
  });

  ranked.sort((a, b) => b.score - a.score || a.minutesBefore - b.minutesBefore);
  return {
    incident: incident.key,
    incidentAt: new Date(incidentAt).toISOString(),
    lookbackHours,
    considered: candidates.length,
    suspects: ranked.slice(0, limit),
  };
}
