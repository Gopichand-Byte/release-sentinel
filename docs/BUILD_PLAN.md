# Release Sentinel: build plan to Dec 22

**Hard deadline:** Tue Dec 22, 12:00 pm PT, which is **Wed Dec 23, 1:30 am IST**.
**Our target:** submit by **Mon Dec 21, 11 pm IST**, so a broken upload doesn't cost us the prize.

About 1.5–2 hours on weekday evenings and longer sessions at weekends. Entering as an individual.

## Week 1 (Dec 1–7): get it running end to end

| Day | Task | Done when |
|---|---|---|
| Tue 1 | Register on Devpost (Join Hackathon). Create the developer site and turn Rovo on. Install the Forge CLI and run `forge login`. | `forge whoami` works |
| Wed 2 | Follow README steps 2–3: register, deploy, install on Jira and Confluence. Create the SHOP project and ENG space. | Agent shows up in Rovo chat |
| Thu 3 | Seed the demo (step 4). Ask the three demo questions. Fix anything broken using `forge logs`. | All three answers make sense |
| Fri 4 | Watch the "Forge Remote Agents" session (live 4:00 am IST, or the recording) | Notes on anything to add |
| Sat 5–Sun 6 | Check the issue panel. Test the MCP tools in a Rovo Studio agent. Push a private GitHub repo. | Panel and MCP both work |

## Week 2 (Dec 8–14): make it impressive

- Teamwork Graph: pull related Confluence decisions and PRs for the release, for the TWG bonus. Start from the "Call the Teamwork Graph API" tutorial.
- Make the agent prompt sharper by testing tricky questions: no fix version, unknown service, no deploys.
- Connect one real pipeline using `ci-examples/` (GitHub Actions on a personal repo) so the demo shows a live deploy arriving.
- Optional: a Bitbucket factor for PR size and review count.

## Week 3 (Dec 15–21): polish and submit

| Day | Task |
|---|---|
| Mon 15–Tue 16 | UI polish on the panel. Handle empty and error states. Update the README. |
| Wed 17 | `forge deploy -e production`, then create the sharing install link. **Install on a second, clean site and follow the README as a judge would.** |
| Thu 18 | Record the demo video (see `DEMO_SCRIPT.md`). Upload to YouTube as **Public**. |
| Fri 19 | Write the Devpost story: problem, how it works, how it was built, challenges, what's next. Add screenshots. |
| Sat 20 | Optional: submit for a Marketplace listing (4th bonus). |
| **Mon 21** | **Submit.** Tick the category "Apps for Software Teams" and the bonus prizes: Best Agents, Best app with Atlassian MCP, and Teamwork Graph if done. |

## Rules checklist

- [ ] Runs on Forge with a manifest and Forge modules ✅ (done in the scaffold)
- [ ] Uses Jira, Confluence and Rovo ✅
- [ ] Install link works on a clean site
- [ ] Public YouTube video under 5 minutes
- [ ] Everything in English
- [ ] Test instructions for judges (README steps 3–5)
- [ ] Nothing from work used. Personal laptop and accounts only, and no client names or data.
