# Release Sentinel – Privacy Policy

_Last updated: 6 December 2026_

Release Sentinel is an Atlassian Forge app built by Gopichand K (individual developer) for Codegeist 2026.

## What data the app uses

- **Jira data** (issues, versions, components, priorities, labels) to score release risk and match incidents to deploys.
- **Confluence data** (runbook pages) to check runbook freshness, and **writes** postmortem pages only when a user asks for one.
- **Teamwork Graph data** (goals, teams, team members, linked pull requests) to show who and what a release affects.
- **Deploy events** that your own CI/CD pipeline sends to the app's web trigger (service, version, environment, time, status, pipeline URL).

## Where data is stored

- Deploy events and app settings are stored in **Forge storage**, which is hosted by Atlassian inside your Atlassian site. They are not sent to, or stored on, any server owned by the developer.
- The app has **no external egress**: it does not call any non-Atlassian service.
- Jira, Confluence and Teamwork Graph data is read on demand and is not copied elsewhere.
- The app does not store user account IDs, emails or other personal data.

## Retention and deletion

- Deploy history can be deleted at any time from the app's setup page ("Clear deploy history").
- Uninstalling the app removes all of its Forge storage data, as managed by Atlassian.

## Sharing

The developer does not sell, share or have access to your data.

## Contact

Questions: open an issue in this repository.
