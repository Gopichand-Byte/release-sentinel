// An issue counts as an incident if it carries the "incident" label or has an
// incident work type (for example Jira Service Management's "[System] Incident").
export function isIncidentIssue(issue) {
  const labels = (issue?.labels ?? []).map((l) => String(l).toLowerCase());
  return labels.includes('incident') || /incident/i.test(issue?.type ?? '');
}
