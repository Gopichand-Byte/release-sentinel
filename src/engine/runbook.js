// Runbooks usually carry a "Last reviewed: YYYY-MM-DD" line. We read that
// rather than the page's edit date, because a typo fix is not a review.

const PATTERN = /last\s+reviewed\s*[:\-]?\s*(\d{4}-\d{2}-\d{2})/i;

export function parseLastReviewed(text) {
  if (!text) return null;
  const plain = String(text).replace(/<[^>]+>/g, ' ');
  const m = plain.match(PATTERN);
  if (!m) return null;
  const d = new Date(`${m[1]}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : m[1];
}

/** Map a raw deploy payload from any CI/CD tool to our shape. Returns null if invalid. */
export function normalizeDeploy(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const service = String(raw.service ?? raw.app ?? '').trim().toLowerCase();
  if (!service || !/^[a-z0-9._-]{1,80}$/.test(service)) return null;
  const timestamp = raw.timestamp ? new Date(raw.timestamp) : new Date();
  if (Number.isNaN(timestamp.getTime())) return null;
  const status = String(raw.status ?? 'successful').toLowerCase();
  const issueKeys = Array.isArray(raw.issueKeys)
    ? raw.issueKeys.filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k)).slice(0, 50)
    : [];
  return {
    service,
    version: String(raw.version ?? 'unknown').slice(0, 80),
    environment: String(raw.environment ?? 'production').toLowerCase().slice(0, 40),
    status,
    commit: raw.commit ? String(raw.commit).slice(0, 40) : undefined,
    author: raw.author ? String(raw.author).slice(0, 80) : undefined,
    pipelineUrl: typeof raw.pipelineUrl === 'string' && raw.pipelineUrl.startsWith('https://') ? raw.pipelineUrl : undefined,
    rollback: raw.rollback ? String(raw.rollback).slice(0, 300) : undefined,
    changeSize: Number.isFinite(raw.changeSize) ? raw.changeSize : undefined,
    issueKeys,
    timestamp: timestamp.toISOString(),
  };
}
