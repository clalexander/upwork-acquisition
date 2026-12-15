# upwork-acquisition

A self-hosted service that finds relevant Upwork jobs soon after they are posted, qualifies them against a business policy, applies a proposal strategy, drafts the proposal, and lets the freelancer revise and submit it from Slack. Code runs the pipeline and every calculation; Claude is used only for judgment and writing. Nothing is submitted to Upwork without the freelancer's explicit approval.

Status: early development. The plan is [docs/development/upwork-acquisition-plan.md](docs/development/upwork-acquisition-plan.md).

## How it works

1. Pollers read the personalized feed, title searches, invitations and proposals through Upwork's official MCP server.
2. Each new job moves through code rules, a quick screen, the full details, an assessment, and a draft that applies one strategy from the catalog.
3. Qualified jobs arrive in Slack as a card, with the draft in its thread. Reply in the thread to ask or revise; use the buttons to change terms, strategy or text.
4. **Prepare on Upwork** creates the official preview. **Submit** confirms that exact preview, once.

## Setup

1. Clone the private repository into `private/`, or start from `examples/private/`.
2. Create a Slack app from `slack-manifest.yaml`, install it, and create an app-level token with `connections:write`.
3. Copy `.env.example` to `.env` and fill it in.
4. `pnpm install`, then `pnpm auth:upwork` to sign in to Upwork once in the browser.
5. `docker compose up -d --build`

## Operating it

| Task | How |
| --- | --- |
| See the state | `/upwork status`, the app's Home tab, `docker compose logs -f app`, or `http://localhost:8080/health` |
| Pause and resume | `/upwork pause`, `/upwork resume`. Preparing and submitting still work while paused |
| Change numbers and cadences | `/upwork settings` |
| Change policy text or strategies | Edit the files in `private/`, then `/upwork reload` |
| Review proposed strategies | `/upwork strategies` |
| Sign in to Upwork again | `pnpm auth:upwork` on the host |
| Restore a backup | `docker compose stop app`, then `docker compose exec -T db pg_restore -U upwork -d upwork --clean --if-exists < data/backups/upwork-Mon.dump`, then `docker compose start app` |
| Move to another host | Copy this folder with `.env`, `private/` and `data/`, start the database, restore a backup, then start the rest |

Development: `pnpm test` and `pnpm typecheck`.

## Repository layout

- `src/`: the service. `policy/` holds the rules and calculations, `upwork/` and `claude/` the gateways, `slack/` the interface.
- `test/`: tests for the rules, the money math, the submission guard and the rate lanes.
- `examples/private/`: the expected layout of the private repository, with made-up values.
- `private/`: a clone of a separate private repository that holds the policy, evidence register, settings seed and strategies. It is not part of this repository.
- `data/`: local-only database backups, Upwork fixtures and OAuth tokens. Never committed.
