# upwork-acquisition

A self-hosted service that finds relevant Upwork jobs soon after they are posted, qualifies them against a business policy, applies a proposal strategy, drafts the proposal, and lets the freelancer revise and submit it from Slack. Code runs the pipeline and every calculation; Claude is used only for judgment and writing. Nothing is submitted to Upwork without the freelancer's explicit approval. It also brings urgent messages of clients to Slack, with answers to choose from.

Status: first version, under test. The plan is [docs/development/upwork-acquisition-plan.md](docs/development/upwork-acquisition-plan.md).

## How it works

Four workflows run on their own and share only the database. Each can be paused without stopping the others.

- **Discovery** reads whole categories of the marketplace, the personalized feed, title searches and invitations through Upwork's official MCP server.
- **Analysis** takes each stored job, wherever it came from, through code rules, a quick screen, the full details and an assessment. Qualified jobs arrive in Slack as a card that asks one thing at a time. The proposal is written when you ask for it, with one strategy from the catalog.
- **Proposals** follows what was submitted: status, whether the client opened it, and how active the client is. It suggests what to do, such as adding a boost once the client reads proposals.
- **Messages** reads your conversations on Upwork. When a client waits for an answer and it is urgent, you get the message in Slack with an analysis and answers to choose from.

You steer them from Slack. Write to the app in plain words ("analyze <job link>", "how are my proposals doing?", "skip the Shopify job"), reply in the thread of any message to ask about its job or revise, or use the buttons. Claude turns messages into actions from a fixed list, and none of those actions can write to Upwork. Slack is for notifications, feedback and approvals; strategies, settings and the code are developed outside it, in the files.

Writing to Upwork always takes two taps. **Yes, prepare it** creates the official preview, and **Submit and spend N Connects** confirms that exact preview, once. No proposal goes out with a boost, because Upwork charges a top place even when the client never looks. The service offers one later, when it sees the client open or answer proposals, and it works the same way: **Check boost price**, then **Boost with N Connects**.

An answer to a client opens in a window first, where you can change it, and goes out when you send it there. If you react neither on Upwork nor in Slack, the service can send an away message, or an answer where a safe one exists. That is the setting `messages.automatic_reply`, and `none` turns it off. Such a message always says that it is automatic and comes from an AI assistant, which Upwork's terms require.

Every message starts with what it wants from you. 🚨 means that waiting costs something, 👉 that a decision waits for you in your own time, and anything else needs nothing. A button is replaced by what you did and what came of it, and the details go to the thread. A job that you engaged with, for example by answering its questions, stays open until you decide: the service only changes its suggestion. Any other job it skips by itself when it stops fitting or when you leave it alone for long enough, and **Reopen** brings it back. A job that became private can wait for an invitation: it leaves your list, and returns with its draft when the client invites you.

**What the client gets** on a card is the whole proposal, word for word. Everything else on the card is marked as not sent. The service submits only jobs whose page it could read; for any other, or when Upwork fails to submit one, the card links to the job so that you can send it there.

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
- `test/`: tests for the rules, the money math, the submission guard, the rate lanes, proposal monitoring and client messages.
- `assets/`: the icon of the Slack app.
- `examples/private/`: the expected layout of the private repository, with made-up values.
- `private/`: a clone of a separate private repository that holds the policy, evidence register, settings, strategies, and documents about the freelancer's background and voice. It is not part of this repository.
- `data/`: local-only database backups, Upwork fixtures and OAuth tokens. Never committed.
