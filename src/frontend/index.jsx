import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Code,
  Heading,
  Inline,
  Link,
  List,
  ListItem,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const APPEARANCE = { LOW: 'success', MEDIUM: 'moved', HIGH: 'removed' };

const factorBox = xcss({
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius',
  padding: 'space.150',
});

function Factor({ f }) {
  return (
    <Box xcss={factorBox}>
      <Stack space="space.050">
        <Inline spread="space-between" alignBlock="center">
          <Strong>{f.label}</Strong>
          <Lozenge>+{f.points}</Lozenge>
        </Inline>
        <Text>{f.detail}</Text>
        <Text size="small">→ {f.recommendation}</Text>
      </Stack>
    </Box>
  );
}


function TeamList({ teams, title }) {
  if (!teams?.length) return null;
  return (
    <Stack space="space.050">
      <Strong>{title}</Strong>
      {teams.map((t) => (
        <Text key={t.id ?? t.name}>
          {t.url ? (
            <Link href={t.url} openNewTab>
              {t.name}
            </Link>
          ) : (
            t.name
          )}
          {t.members?.length ? `: ${t.members.join(', ')}` : ''}
        </Text>
      ))}
    </Stack>
  );
}

function GoalList({ goals }) {
  if (!goals?.length) return null;
  return (
    <Stack space="space.050">
      <Strong>Goals at stake</Strong>
      {goals.map((g) => (
        <Text key={g.id}>
          {g.url ? (
            <Link href={g.url} openNewTab>
              {g.name}
            </Link>
          ) : (
            g.name
          )}
          {g.dueDate ? ` · due ${g.dueDate}` : ''}
          {g.owner ? ` · owner ${g.owner}` : ''} · via {g.workItems.join(', ')}
        </Text>
      ))}
    </Stack>
  );
}

function IncidentView({ data, onReload }) {
  const [pm, setPm] = useState(null);
  const [drafting, setDrafting] = useState(false);
  const [posted, setPosted] = useState(null);
  const [posting, setPosting] = useState(false);
  const top = data.suspects?.[0];

  const post = async () => {
    setPosting(true);
    setPosted(await invoke('postToIncident'));
    setPosting(false);
  };

  const draft = async () => {
    setDrafting(true);
    setPm(await invoke('draftPostmortem'));
    setDrafting(false);
  };

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Heading size="small">Incident triage</Heading>
        <Lozenge appearance={top ? 'removed' : 'default'} isBold>
          {top ? `Likely cause found` : 'No suspect deploy'}
        </Lozenge>
      </Inline>

      {top ? (
        <Box xcss={factorBox}>
          <Stack space="space.100">
            <Inline spread="space-between" alignBlock="center">
              <Strong>
                {top.service} {top.version}
              </Strong>
              <Lozenge>{top.score}/100</Lozenge>
            </Inline>
            <Text>
              Deployed to {top.environment} {Math.max(0, top.minutesBefore)} min before this incident
              {top.status && top.status !== 'successful' ? ` (status: ${top.status})` : ''}.
            </Text>
            <List type="unordered">
              {top.reasons.map((r) => (
                <ListItem key={r}>
                  <Text size="small">{r}</Text>
                </ListItem>
              ))}
            </List>
            {top.rollback && (
              <Stack space="space.050">
                <Text size="small">Rollback:</Text>
                <Code>{top.rollback}</Code>
              </Stack>
            )}
          </Stack>
        </Box>
      ) : (
        <SectionMessage appearance="information" title="No deploys in the last 24 hours">
          <Text>
            Nothing was deployed shortly before this incident, so the cause is probably outside your release process
            (traffic, a dependency or infrastructure).
          </Text>
        </SectionMessage>
      )}

      {data.suspects?.length > 1 && (
        <Stack space="space.050">
          <Strong>Other deploys considered</Strong>
          {data.suspects.slice(1, 4).map((d) => (
            <Text key={`${d.service}-${d.version}-${d.timestamp}`} size="small">
              {d.service} {d.version} · {d.environment} · {Math.max(0, d.minutesBefore)} min before · {d.score}/100
            </Text>
          ))}
        </Stack>
      )}

      <TeamList teams={data.escalateTo} title="Escalate to" />
      {!data.escalateTo?.length && (
        <SectionMessage appearance="information" title="No owning team found yet">
          <Text size="small">
            {(data.teamworkNotes ?? [])[0] ??
              'Link a team to this Jira space (team profile → Add Jira space) and click Re-check. Right after install the first Teamwork Graph lookup can take a moment.'}
          </Text>
        </SectionMessage>
      )}

      {pm?.page?.url && (
        <SectionMessage appearance="success" title="Postmortem drafted">
          <Link href={pm.page.url} openNewTab>
            {pm.page.title}
          </Link>
        </SectionMessage>
      )}
      {posted?.ok && (
        <SectionMessage appearance="success" title="Triage posted">
          <Text>Added as a comment on {posted.incidentKey}.</Text>
        </SectionMessage>
      )}
      {posted?.error && (
        <SectionMessage appearance="error" title="Could not post the triage">
          <Text>{posted.error}</Text>
        </SectionMessage>
      )}
      {pm?.error && (
        <SectionMessage appearance="error" title="Could not draft the postmortem">
          <Text>{pm.error}</Text>
        </SectionMessage>
      )}

      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" onClick={draft} isDisabled={drafting || Boolean(pm?.page)}>
          {drafting ? 'Drafting…' : 'Draft postmortem in Confluence'}
        </Button>
        <Button onClick={post} isDisabled={posting || Boolean(posted?.ok)}>
          {posting ? 'Posting…' : 'Post triage to incident'}
        </Button>
        <Button appearance="subtle" onClick={onReload}>
          Re-check
        </Button>
      </Inline>
    </Stack>
  );
}

const App = () => {
  const [risk, setRisk] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    setRisk(await invoke('getRisk'));
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  if (loading) return <Spinner label="Release Sentinel is checking this work item" />;
  if (!risk || risk.error) {
    return (
      <SectionMessage appearance="warning" title="Release Sentinel could not check this work item">
        <Text>{risk?.error ?? 'Unknown error'}</Text>
      </SectionMessage>
    );
  }
  if (risk.mode === 'incident') return <IncidentView data={risk} onReload={load} />;

  if (risk.level === 'NOT_ASSESSED') {
    return (
      <SectionMessage appearance="warning" title={`${risk.release}: not assessed`}>
        <Text>{risk.reason}</Text>
      </SectionMessage>
    );
  }

  const runbooks = Object.entries(risk.runbooks ?? {}).filter(([, url]) => url);

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Heading size="small">
          {risk.release}: {risk.verdict}
        </Heading>
        <Lozenge appearance={APPEARANCE[risk.level]} isBold>
          {risk.level} · {risk.score}/100
        </Lozenge>
      </Inline>
      <ProgressBar
        value={risk.score / 100}
        appearance={risk.level === 'LOW' ? 'success' : 'default'}
        ariaLabel="Risk score"
      />
      <Text size="small">
        {risk.issueCount} issue(s) · services: {risk.services.join(', ') || 'none tagged'}
      </Text>

      {risk.factors.length === 0 ? (
        <SectionMessage appearance="success" title="Nothing risky found">
          <Text>No incidents, open blockers, failing deploys or stale runbooks for this release.</Text>
        </SectionMessage>
      ) : (
        <Stack space="space.100">
          {risk.factors.map((f) => (
            <Factor key={f.id} f={f} />
          ))}
        </Stack>
      )}

      <GoalList goals={risk.teamwork?.goals} />
      <TeamList teams={risk.teamwork?.teams} title="Owning team" />

      {runbooks.length > 0 && (
        <Stack space="space.050">
          <Strong>Runbooks</Strong>
          <List type="unordered">
            {runbooks.map(([svc, url]) => (
              <ListItem key={svc}>
                <Link href={url} openNewTab>
                  {svc}
                </Link>
              </ListItem>
            ))}
          </List>
        </Stack>
      )}

      {(risk.teamworkNotes ?? []).length > 0 && !risk.teamwork?.goals?.length && !risk.teamwork?.teams?.length && (
        <SectionMessage appearance="information" title="Teamwork Graph">
          <Text size="small">
            {/query-builder|not allowed this account/i.test(risk.teamworkNotes.join(' '))
              ? risk.teamworkNotes.find((n) => /query-builder|not allowed this account/i.test(n))
              : 'Goals and owning team could not be read from the Teamwork Graph right now. Click Re-check in a moment.'}
          </Text>
        </SectionMessage>
      )}
      {(risk.notes ?? []).map((n) => (
        <SectionMessage key={n} appearance="information">
          <Text>{n}</Text>
        </SectionMessage>
      ))}

      <Inline space="space.100" alignBlock="center">
        <Button appearance="subtle" onClick={load}>
          Re-check
        </Button>
        <Text size="small">Ask Release Sentinel in Rovo chat for details.</Text>
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
