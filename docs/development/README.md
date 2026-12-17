# Development

These documents are working papers for building the service. To understand what it does, start with the [overview](../README.md).

- [Architecture and implementation plan](upwork-acquisition-plan.md): requirements, decisions with their alternatives, exact rules with numbered cases, open questions, and the history of changes. It is long, and it is the reference for the exact rules.
- [Phase 0 findings](phase-0-findings.md): what tests of Upwork's MCP server showed before anything was built on it.

## How the work goes

- A wish or a problem becomes a requirement or a decision in the plan first, with its source and its reason.
- Development happens in working sessions on the files. Slack is for using the service, and what goes wrong there lands in an issue log for the next session.
- Tests cover what is expensive to get wrong: money, sending, limits, forms, and what may go to a client. `pnpm test` runs them, `pnpm typecheck` checks the types.
- A change that could affect quality, such as a cheaper model, is compared on invented job postings first.
