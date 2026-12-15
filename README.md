# upwork-acquisition

A self-hosted service that finds relevant Upwork jobs soon after they are posted, qualifies them against a business policy, applies a proposal strategy, drafts the proposal, and lets the freelancer revise and submit it from Slack. Code runs the pipeline and every calculation; Claude is used only for judgment and writing. Nothing is submitted to Upwork without the freelancer's explicit approval.

Status: early development (Phase 0 feasibility spike). The plan is [docs/development/upwork-acquisition-plan.md](docs/development/upwork-acquisition-plan.md).

## Repository layout

- `docs/`: project documentation and plans.
- `private/`: a clone of a separate private repository that holds the policy, evidence register, settings seed and strategies. It is not part of this repository.
- `data/`: local-only database backups, Upwork fixtures and OAuth tokens. Never committed.
