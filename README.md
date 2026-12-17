# upwork-acquisition

A self-hosted service that finds relevant Upwork jobs soon after they are posted, rates them against a freelancer's own rules, drafts the proposal on request, and lets the freelancer revise and submit it from Slack. It follows the proposals that were sent, and brings urgent messages of clients to Slack with answers to choose from. Code runs the process and every calculation; AI (Claude) only judges and writes. No proposal is submitted and no Connects are spent without the freelancer's explicit approval.

![A job suggestion in Slack, with invented data](docs/images/job-suggestion.png)

## Documentation

**[The project in five minutes](docs/project.md)** explains what it does and why, in plain language. From there:

- [How it works](docs/how-it-works.md): key concepts, the four workflows, and what happens when
- [AI and costs](docs/ai-and-costs.md): where AI is used, how it is checked, and how the costs stay small
- [Architecture](docs/architecture.md): the parts, the guards and the trade-offs
- [Integrations](docs/integrations.md): Upwork, Slack, Claude, and which data goes where
- [User controls](docs/user-controls.md): what the freelancer decides and can change
- [Development](docs/development/README.md): the plan with all decisions

Status: first version, in daily use by one freelancer since mid-December 2026. Its limits are listed [here](docs/project.md#status-and-limits).

## Setup

1. Clone the private repository into `private/`, or start from `examples/private/`.
2. Create a Slack app from `slack-manifest.yaml`, install it, and create an app-level token with `connections:write`. `assets/slack-app-icon.png` is its icon (Basic Information, Display Information).
3. Copy `.env.example` to `.env` and fill it in. Without `ANTHROPIC_API_KEY` the service still collects jobs and follows proposals, and the Claude steps wait.
4. `pnpm install`, then `pnpm auth:upwork` to sign in to Upwork once in the browser.
5. `docker compose up -d --build`

## Operating it

| Task | How |
| --- | --- |
| See whether it runs, and the jobs it found | The app's Home tab in Slack. It is written anew every five minutes and when opened, so an old time on it means that the service has stopped. Also `/upwork status`, `docker compose logs -f app`, or `http://localhost:8080/health`. The green dot next to the app is always on and proves nothing |
| Pause and resume | `/upwork pause`, `/upwork resume`, or one workflow: `/upwork pause discovery`. Preparing and submitting still work while paused |
| Analyze a job | `/upwork analyze <job link>`, or paste the link in a message |
| Answer or change a suggestion | Use the buttons on its card, which open a window with the questions or the current values, or reply in its thread |
| See what waits for you | The top of the Home tab, the summary at the hours in `slack.summary_hours`, or `/upwork summary` |
| Answer a client | Use the buttons on the message in Slack, or say in its thread what to answer; you get the text back to check and send |
| Switch automatic messages to clients on or off | `messages.automatic_reply` in the settings: `none`, `away` or `answer`. See [When a client writes](docs/how-it-works.md#when-a-client-writes) |
| Review submitted proposals | `/upwork proposals` |
| Review problems of the Claude steps | `docker compose exec app node src/issues.ts` lists them, `… <id>` shows the prompt, input and output; `… resolve <id> "what was done"` closes it |
| Report a bad result | Say so in Slack, for example "log an issue: the score ignores the budget" |
| Change settings, policy, strategies, or the background and voice documents | Edit the files in `private/`. The service applies them within half a minute, and reports a mistake in Slack while the last good version stays in use |
| Look at the card design | `docker compose exec app node src/sample.ts` posts an invented card to try |
| Move to another Slack workspace | Create the app there from `slack-manifest.yaml`, change the three `SLACK_` values in `.env`, then `docker compose up -d --build`. Undecided jobs are posted again in the new workspace |
| Sign in to Upwork again | `pnpm auth:upwork` on the host |
| Apply changes to `.env` or the code | `docker compose up -d --build` |
| Restore a backup | `docker compose stop app`, then `docker compose exec -T db pg_restore -U upwork -d upwork --clean --if-exists < data/backups/upwork-Mon.dump`, then `docker compose start app` |
| Move to another host | Copy this folder with `.env`, `private/` and `data/`, start the database, restore a backup, then start the rest |

Development: `pnpm test` and `pnpm typecheck`.

## Repository layout

- `src/`: the service. `workflows/` holds discovery, analysis, proposals, client messages and the Slack commands, `policy/` the rules and calculations, `upwork/` and `claude/` the gateways, `slack/` the interface.
- `docs/`: what the service does and how, for people; the plan is in `docs/development/`.
- `test/`: tests for the rules, the money math, the submission guard, the rate lanes, proposal monitoring and client messages.
- `assets/`: the icon of the Slack app.
- `examples/private/`: the expected layout of the private repository, with made-up values.
- `private/`: a clone of a separate private repository that holds the policy, evidence register, settings, strategies, and documents about the freelancer's background and voice. It is not part of this repository.
- `data/`: local-only database backups, Upwork fixtures and OAuth tokens. Never committed.
