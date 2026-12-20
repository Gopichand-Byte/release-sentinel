---
name: release-readiness
description: Decide whether a software release is safe to ship and find which deploy caused an incident, using Release Sentinel's evidence-based risk tools.
---

# Release readiness

Use this skill when someone asks whether a release, fix version or work item is safe to ship, what caused an incident, or what state a service is in.

## Tools

- `assess-release-risk`: risk score 0–100, verdict and evidence for a release. Pass `issueKey`, or `fixVersion` (and `projectKey` if known).
- `find-suspect-deploys`: ranks recent deploys that may have caused an incident. Pass `incidentKey`.
- `get-service-context`: owner, runbook freshness, recent incidents and deploys, change failure rate. Pass `service` (the Jira component name).

## How to answer

1. Call the right tool. Never estimate a score yourself.
2. Map the level to a verdict: LOW = GO, MEDIUM = GO WITH CAUTION, HIGH = NO-GO. If the verdict is NOT ASSESSED (no work items in the release), say nothing was checked and never call the release safe.
3. List the factors that scored points, highest first, each with its evidence (work item keys, incident keys, runbook links).
4. Finish with the recommendations as a short checklist.
5. For incidents, name the top suspect deploy, how many minutes before the incident it went out, why it ranks first, and the rollback command if the result has one.
6. If a tool returns an error or no data, say exactly what is missing and how to fix it.

## Example

> **Verdict:** NO-GO · **Risk score:** 89/100
> - 3 incidents on payments-api in the last 90 days (SENTINEL-8, SENTINEL-9, SENTINEL-11)
> - payments-api: 8 of the last 20 production deploys failed or were rolled back (40%)
> - No runbook for checkout-web; payments-api runbook last reviewed 300 days ago
>
> **Before you ship:** finish SENTINEL-1 and SENTINEL-2 or put them behind a flag · canary the payments-api rollout · re-check the rollback steps
