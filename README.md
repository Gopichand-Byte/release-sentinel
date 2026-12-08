# Release Sentinel

**Should we ship this?** Release Sentinel is a Rovo agent for Jira and Confluence that answers that question using context your team already has. When something breaks, it tells you which deploy most likely caused it and drafts the postmortem.

Codegeist 2026 entry · Category: **Apps for Software Teams** · Bonus entered: **Best Agents (Rovo)** · Also uses **Teamwork Graph**, `rovo:mcp` and `rovo:skill`

## What it does

| Ask | What happens |
|---|---|
| "Is v2.4.0 safe to ship?" | Scores the release 0–100 and gives a GO / GO WITH CAUTION / NO-GO verdict, with each reason and the evidence behind it. |
| "Which deploy caused SHOP-14?" | Ranks the deploys from the 24 hours before the incident by timing, service match, environment and outcome, and includes the rollback command. |
| "Tell me about payments-api" | Shows owner, runbook and when it was last reviewed, recent incidents, recent deploys and change failure rate. |
| "Draft the postmortem" | Creates a pre-filled Confluence page. |
| Open any Jira issue | A **Release risk** panel shows the same score on the issue. |

### How the score is built

All scoring is in `src/engine/risk.js`, which is pure code with unit tests. The LLM only explains the result. It never makes up the score.

| Factor | Points |
|---|---|
| Incidents on the affected services in the last 90 days | 10 each, max 30 |
| High or Highest priority issues in the release that aren't done | 7 each, max 20 |
| Change failure rate over the last 20 production deploys | 10 if ≥15%, 20 if ≥30% |
| Runbook missing (15), or last reviewed >180 days ago (10) or >90 days ago (5) | max 15 |
| Release touches 2 services (5) or 3 or more (10) | max 10 |
| Friday afternoon or weekend (10), outside working hours (5), in the team's timezone | max 10 |

0–29 is **LOW (GO)**, 30–59 is **MEDIUM (GO WITH CAUTION)**, 60 and above is **HIGH (NO-GO)**.

### Where the data comes from

- **Jira:** release issues (fix version), incidents (label `incident`), services (components), owners (component leads)
- **Confluence:** pages titled `<service> runbook`, using the `Last reviewed: YYYY-MM-DD` line in the page
- **Your CI/CD:** deploy events POSTed to the app's web trigger and stored in Forge storage. Examples for GitHub Actions and ArgoCD are in `ci-examples/`.

## Project layout

```
manifest.yml               Rovo agent, 4 actions, MCP module, Jira issue panel, web trigger
src/index.js               Forge handlers (actions, panel resolver, web trigger)
src/services.js            Gathers Jira, Confluence and deploy context, writes postmortems
src/engine/                Pure logic: risk.js, suspects.js, runbook.js (unit tested)
src/atlassian/             Jira, Confluence and Forge KVS adapters
src/frontend/index.jsx     UI Kit issue panel
src/frontend/admin.jsx     Setup page: one-click demo, webhook URL, settings
src/demo/                  Demo scenario data and step runner
src/settings.js            Settings saved from the setup page
skills/release-readiness/  SKILL.md for the rovo:skill module
scripts/seed-demo.mjs      Builds the whole demo on your developer site
scripts/send-deploy.sh     Send one deploy event by hand
ci-examples/               GitHub Actions step and ArgoCD Notifications config
test/engine.test.mjs       Unit tests: npm test
docs/                      Build plan and demo video script
```

## Setup (about 30 minutes)

### 1. Forge CLI and the Codegeist development site

Follow the official Codegeist "Set up your dev environment" steps (codegeist2026.devpost.com/resources):

```bash
node --version                     # needs Node 20 or later
npm install -g @forge/cli
forge --version
forge login                        # your Atlassian email + an API token from id.atlassian.com/manage-profile/security/api-tokens
forge site provision               # free 90-day site with Jira, Confluence, JSM, Rovo Enterprise, Studio and demo data
```

Open the site URL it prints and check that Jira loads, Confluence loads at `/wiki`, and Rovo Chat is available.

### 2. Register, configure and deploy

```bash
cd release-sentinel
npm install
npm test                                   # 9 engine tests should pass
forge register "Release Sentinel"          # writes your real app id into manifest.yml
openssl rand -hex 24 > ~/.sentinel-token && chmod 600 ~/.sentinel-token
forge variables set --encrypt --read-secret-value DEPLOY_WEBHOOK_SECRET < ~/.sentinel-token
forge variables set TZ_OFFSET_MINUTES 330  # IST; your team's timezone
forge lint
forge deploy
forge install --demo-site --product jira        # installs on your provisioned Codegeist site
forge install --demo-site --product confluence  # same site; needed for runbooks and postmortems
forge webtrigger create                    # choose your Jira installation and deploy-events; copy the URL
```

The secret stays in `~/.sentinel-token` on your machine; use it as `SENTINEL_TOKEN` in `.env` and in your CI. Forge won't show encrypted values again.

### 3. Load the demo (one click, recommended)

In Jira's left sidebar open **Apps → Release Sentinel**. Click **Load demo scenario**. It creates:

- a company-managed Jira project **SENTINEL** with 4 services (components) and releases v2.3.0 / v2.4.0
- v2.4.0 work items, 3 past incidents and 1 live incident
- a Confluence space **SENTINEL** with runbooks (one stale; `checkout-web` has none)
- 30 days of deploy history

You need to be a Jira and Confluence admin; Forge will ask you to allow access the first time. To use your own project or space instead, type its key in the optional fields.

### 3b. (Alternative) seed from your laptop

Only if you prefer a script. Create the project and space in the browser first:

- **Jira:** create a **company-managed Scrum** project with key `SHOP`. Company-managed is needed for components.
- **Confluence:** create a space with key `ENG`.

### 4. (Alternative, continued) run the seed script

```bash
cp .env.example .env      # fill in site, email, API token, webtrigger URL and secret
node --env-file=.env scripts/seed-demo.mjs
```

This creates four services, releases v2.3.0 and v2.4.0, release issues, three past incidents plus one **live** incident, three runbooks (one stale; `checkout-web` has none), and 30 days of deploy history. In that history, `payments-api` fails often, and a `v2.4.0` deploy went out 18 minutes before the live incident.

### 5. Try it

- Open Rovo chat, pick **Release Sentinel** and ask: *"Is SHOP v2.4.0 safe to ship?"* You should get HIGH / NO-GO.
- *"Which deploy most likely caused SHOP-&lt;live incident&gt;?"* `payments-api v2.4.0` should come out on top.
- Open any v2.4.0 issue and look at the **Release risk** panel.
- MCP: in Rovo Studio, create an agent, choose **Add tools** and add the Release Sentinel tools.

While developing, `forge tunnel` runs your code locally against the real site, and `forge logs` shows errors.

## Testing instructions for judges

1. Open the install link and install Release Sentinel on your Jira site (Confluence on the same site is used for runbooks).
2. In Jira's left sidebar: **Apps → Release Sentinel → Load demo scenario**. Allow access when asked. All five steps should show **Done** (about a minute).
3. Open **Rovo chat**, choose the **Release Sentinel** agent and ask:
   - "Is release v2.4.0 safe to ship?" → **NO-GO**, around 89/100 (94 once a goal is linked), with evidence
   - "Which deploy most likely caused SENTINEL-&lt;live incident number shown on the setup page&gt;?" → payments-api v2.4.0, about 18 minutes before
   - "Tell me about payments-api"
   - "Draft the postmortem" → a Confluence page in the SENTINEL space
4. Open any v2.4.0 work item, choose the **Apps** icon under the title and add the **Release Sentinel** panel. On an incident (for example the live one) the same panel switches to incident triage. Click **Post triage to incident** to add the likely cause, rollback command and team to escalate to as a Jira comment.
5. MCP and skill: in Rovo Studio, create an agent, choose **Add tools** and add the Release Sentinel tools and the **release-readiness** skill.
6. **Teamwork Graph (goals, owning team, escalation):** link a goal to SENTINEL-1 (open the goal → Jira tab → Add Jira work item) and a team to the SENTINEL space (team profile → Add Jira space). If the panel shows "The Teamwork Graph did not allow this account to query the organization", open https://teamwork-graph.atlassian.com/query-builder once, sign in and pick your site; this one-time consent is a known requirement on provisioned demo sites.

## Judges' install link

The app is deployed to the **production** environment and shared with "anyone with the link". The installation link (Jira + Confluence) is in the Devpost submission form. After installing, follow the testing steps above.

To deploy your own copy instead, run `forge deploy -e production`, then turn on sharing in the developer console (My apps → Release Sentinel → Distribution).

## Roadmap (during the hackathon)

- [x] Teamwork Graph: goals, pull requests and owning teams for the release (done)
- [ ] Bitbucket: count changed lines per PR as a factor
- [ ] Optional: publish to the Marketplace for the 4th bonus
