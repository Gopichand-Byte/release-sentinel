import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Code,
  Heading,
  Inline,
  Label,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  Textfield,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const card = xcss({
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius',
  padding: 'space.200',
});

const STATE = {
  idle: { text: 'Not run', appearance: 'default' },
  running: { text: 'Running…', appearance: 'inprogress' },
  done: { text: 'Done', appearance: 'success' },
  failed: { text: 'Failed', appearance: 'removed' },
  skipped: { text: 'Skipped', appearance: 'moved' },
};

const App = () => {
  const [status, setStatus] = useState(null);
  const [results, setResults] = useState({});
  const [busy, setBusy] = useState(false);
  const [projectKey, setProjectKey] = useState('');
  const [spaceKey, setSpaceKey] = useState('');
  const [resetMsg, setResetMsg] = useState(null);

  const reset = async () => {
    setBusy(true);
    setResetMsg(null);
    let res;
    try {
      res = await invoke('resetDemo');
    } catch (e) {
      res = { ok: false, message: e?.message ?? 'Reset did not respond. Check forge logs.' };
    }
    setResetMsg(res);
    setBusy(false);
    refresh();
  };

  const refresh = async () => setStatus(await invoke('getStatus'));
  useEffect(() => {
    refresh();
  }, []);

  const runAll = async () => {
    setBusy(true);
    setResults({});
    const options = {
      existingProjectKey: projectKey.trim() || undefined,
      existingSpaceKey: spaceKey.trim() || undefined,
    };
    for (const step of status.steps) {
      setResults((r) => ({ ...r, [step.id]: { state: 'running' } }));
      let res;
      try {
        res = await invoke('runStep', { step: step.id, options });
      } catch (e) {
        res = { ok: false, message: e?.message ?? 'The step did not respond. Check forge logs.' };
      }
      const state = !res.ok ? 'failed' : res.skipped ? 'skipped' : 'done';
      setResults((r) => ({ ...r, [step.id]: { state, message: res.message } }));
      if (!res.ok) break;
    }
    setBusy(false);
    refresh();
  };

  if (!status) return <Spinner label="Loading Release Sentinel setup" />;
  const finished = status.steps.every((s) => ['done', 'skipped'].includes(results[s.id]?.state));

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="medium">Get started in two steps</Heading>
        <Text>
          Release Sentinel answers "Is this release safe to ship?" and "Which deploy caused this incident?" using your
          Jira releases and incidents, Confluence runbooks and deploy history.
        </Text>
      </Stack>

      <Box xcss={card}>
        <Stack space="space.200">
          <Heading size="small">1. Try it in one click</Heading>
          <Text>
            Creates a small demo: a Jira project with four services and release v2.4.0, three runbooks in Confluence, 30
            days of deploy history and a live incident. Everything is labelled <Code>sentinel-demo</Code>.
          </Text>
          <Inline space="space.200" shouldWrap>
            <Stack space="space.050">
              <Label labelFor="proj">Use an existing company-managed project (optional)</Label>
              <Textfield id="proj" placeholder="Leave empty to create SENTINEL" value={projectKey} onChange={(e) => setProjectKey(e.target.value)} />
            </Stack>
            <Stack space="space.050">
              <Label labelFor="space">Use an existing Confluence space (optional)</Label>
              <Textfield id="space" placeholder="Leave empty to create SENTINEL" value={spaceKey} onChange={(e) => setSpaceKey(e.target.value)} />
            </Stack>
          </Inline>
          <Stack space="space.100">
            {status.steps.map((s) => {
              const r = results[s.id] ?? { state: 'idle' };
              return (
                <Stack key={s.id} space="space.025">
                  <Inline space="space.100" alignBlock="center">
                    <Lozenge appearance={STATE[r.state].appearance}>{STATE[r.state].text}</Lozenge>
                    <Text>{s.label}</Text>
                  </Inline>
                  {r.message && <Text size="small">{r.message}</Text>}
                </Stack>
              );
            })}
          </Stack>
          <Inline space="space.100">
            <Button appearance="primary" onClick={runAll} isDisabled={busy}>
              {busy ? 'Working…' : 'Load demo scenario'}
            </Button>
            <Button onClick={reset} isDisabled={busy}>
              Reset demo (fresh deploys + replace live incident)
            </Button>
          </Inline>
          {resetMsg && (
            <SectionMessage appearance={resetMsg.ok ? 'success' : 'error'} title={resetMsg.ok ? 'Demo reset' : 'Reset failed'}>
              <Text>{resetMsg.message}</Text>
            </SectionMessage>
          )}
          {finished && (
            <SectionMessage appearance="success" title="Demo ready">
              <Text>
                Open Rovo chat, choose <Strong>Release Sentinel</Strong>, and ask "Is release v2.4.0 safe to ship?". Then open
                any v2.4.0 work item to see the Release risk panel.
              </Text>
            </SectionMessage>
          )}
        </Stack>
      </Box>

      <Box xcss={card}>
        <Stack space="space.150">
          <Heading size="small">2. Connect your real pipeline</Heading>
          <Inline space="space.200" alignBlock="center">
            <Text>
              Deploys recorded: <Strong>{String(status.deployCount)}</Strong>
            </Text>
            <Button
              appearance="subtle"
              isDisabled={busy || status.deployCount === 0}
              onClick={async () => {
                setBusy(true);
                await invoke('clearDeploys');
                setResults({});
                setBusy(false);
                refresh();
              }}
            >
              Clear deploy history
            </Button>
          </Inline>
          <Text>POST deploy events from GitHub Actions, ArgoCD or Azure DevOps to this URL:</Text>
          <Code>{status.webhookUrl ?? 'Web trigger URL unavailable'}</Code>
          {status.webhookSecretSet ? (
            <Lozenge appearance="success">Webhook token configured</Lozenge>
          ) : (
            <SectionMessage appearance="warning" title="Webhook token not set">
              <Text>
                The app owner sets it with: forge variables set --encrypt DEPLOY_WEBHOOK_SECRET &lt;value&gt;. The demo
                scenario above works without it.
              </Text>
            </SectionMessage>
          )}
          <Text size="small">
            Body: {'{"service":"payments-api","version":"v2.4.1","environment":"production","status":"successful"}'} with
            header X-Sentinel-Token.
          </Text>
        </Stack>
      </Box>

      <Box xcss={card}>
        <Stack space="space.100">
          <Heading size="small">Current settings</Heading>
          <Text>Runbooks and postmortems space: {status.settings.confluenceSpace}</Text>
          <Text>Incidents: work items matching {status.settings.incidentJql} with a component per service</Text>
          <Text>Team timezone offset: {String(status.settings.tzOffsetMinutes)} minutes from UTC</Text>
        </Stack>
      </Box>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
