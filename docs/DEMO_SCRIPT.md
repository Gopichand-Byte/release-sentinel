# Demo video script (target 3:30, hard limit 5:00)

Presentation is 20% of the score. Judges should see the problem, the product working end to end, and why it matters, all within the first minute.

| Time | Screen | Say |
|---|---|---|
| 0:00–0:25 | You on camera, or a title card | "Every team asks 'should we ship this?' before a release. The answer is scattered: open bugs in Jira, a runbook nobody has touched since February, the last three incidents on the same service, and a deploy pipeline that failed twice this week. Release Sentinel pulls all of that together in seconds." |
| 0:25–1:30 | Rovo chat → Release Sentinel → "Is SHOP v2.4.0 safe to ship?" | Read the NO-GO verdict. Go through the top three reasons: past incidents with keys, the 40% change failure rate on payments-api, and the stale runbook that still mentions the old SDK. "Every reason links to evidence. The score is deterministic code, not the LLM's guess. The AI only explains it." |
| 1:30–2:00 | Open a v2.4.0 Jira issue and show the **Release risk** panel | "The same check sits right on the issue, so the release manager sees it without asking." |
| 2:00–2:50 | Live incident: "Which deploy most likely caused SHOP-14?" | payments-api v2.4.0, 18 minutes before, same service, degraded, and the rollback command. "In a real incident those are the first ten minutes of digging, done in five seconds." |
| 2:50–3:10 | "Yes, draft the postmortem" → open the Confluence page | A pre-filled timeline and suspect table. |
| 3:10–3:30 | Terminal: `send-deploy.sh` or the GitHub Actions run, then Rovo Studio with the MCP tools | "Deploys arrive from GitHub Actions or ArgoCD through a Forge web trigger, and the same tools are exposed over MCP so any agent can use them." |
| 3:30–3:45 | Closing card | "Release Sentinel: context before you ship, answers when you break. Built on Forge, Rovo, Jira and Confluence." |

## Recording tips

- 1080p, browser zoom at 125%, notifications off, a clean demo site with no personal data.
- Record the chat parts first. Rovo answers vary, so take two or three runs and keep the best one.
- Add captions. Judges often watch on mute.
- Upload to YouTube as **Public** (Unlisted can be rejected) and put the link in the Devpost form.
