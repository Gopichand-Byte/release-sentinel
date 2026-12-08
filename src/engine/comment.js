// Builds the Jira comment (Atlassian Document Format) that "Post to incident"
// adds to an incident. Pure function so it can be unit tested.

const text = (t, marks) => ({ type: 'text', text: String(t), ...(marks ? { marks } : {}) });
const bold = (t) => text(t, [{ type: 'strong' }]);
const para = (...content) => ({ type: 'paragraph', content });
const bullets = (items) => ({
  type: 'bulletList',
  content: items.map((i) => ({ type: 'listItem', content: [para(text(i))] })),
});

/**
 * @param {{suspects?: Array, escalateTo?: Array}} sus result of suspectsForIncident
 * @returns {object} ADF document
 */
export function buildTriageComment(sus) {
  const top = sus?.suspects?.[0];
  const content = [para(bold('Release Sentinel triage'))];

  if (!top) {
    content.push(
      para(text('No deploy went out shortly before this incident, so the cause is probably outside the release process (traffic, a dependency or infrastructure).')),
    );
  } else {
    const when = Math.max(0, top.minutesBefore);
    content.push(
      para(
        text('Most likely cause: '),
        bold(`${top.service} ${top.version}`),
        text(`, deployed to ${top.environment} ${when} min before this incident (confidence ${top.score}/100).`),
      ),
    );
    if (top.reasons?.length) content.push(bullets(top.reasons));
    if (top.rollback) {
      content.push(para(text('Rollback:')));
      content.push({ type: 'codeBlock', attrs: { language: 'bash' }, content: [text(top.rollback)] });
    }
    const others = (sus.suspects ?? []).slice(1, 3);
    if (others.length) {
      content.push(
        para(
          text(
            `Also considered: ${others
              .map((d) => `${d.service} ${d.version} (${d.environment}, ${Math.max(0, d.minutesBefore)} min before, ${d.score}/100)`)
              .join('; ')}.`,
          ),
        ),
      );
    }
  }

  const teams = (sus?.escalateTo ?? []).filter((t) => t?.name);
  if (teams.length) {
    content.push(
      para(
        bold('Escalate to: '),
        text(teams.map((t) => (t.members?.length ? `${t.name} (${t.members.join(', ')})` : t.name)).join('; ')),
      ),
    );
  }
  return { type: 'doc', version: 1, content };
}
