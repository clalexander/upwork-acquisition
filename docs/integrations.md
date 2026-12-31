# Integrations

| System | What it is used for | How it is connected |
| --- | --- | --- |
| [Upwork](#upwork) | Finding jobs, following proposals, reading and answering client messages, submitting | Upwork's official MCP server, signed in with the freelancer's own account |
| [Slack](#slack) | The whole user interface | A Slack app in a private workspace, without a public address |
| [Claude](#claude) | Judging and writing | Anthropic's API with its official SDK |
| [Everything else](#everything-else) | Storage, backup, versions of the rules | PostgreSQL, Docker, a private Git repository |

## Upwork

Upwork offers an official interface for AI assistants, an [MCP server](https://modelcontextprotocol.io). The service is a client of it. It uses no other way: no scraping, no browser automation, no shared passwords. The freelancer signs in once in the browser, and the service gets a token that it renews by itself.

**Only a short list of operations is allowed.** The gateway holds the complete list and refuses anything else, even if other code asked for it.

| Allowed | When |
| --- | --- |
| Reading jobs, proposals, invitations, messages, the account's status and the help pages | In the background |
| Preparing and confirming a proposal, or the answer to an invitation | Only after a tap of the freelancer |
| Adding a boost to a submitted proposal | Once, up to the maximum that the freelancer approved when submitting, or after a tap |
| Answering in a conversation that a client has already taken part in | After the freelancer sends the answer, or as an automatic message under the rules in [When a client writes](how-it-works.md#when-a-client-writes) |

**Limits are respected, and the freelancer comes first.** Upwork limits how often a program may ask. The service sets itself lower limits, per minute and per day. Requests run in lanes: searching, opening job pages, the account, and everything that the freelancer does. The background lanes share a smaller allowance and pause while the freelancer prepares or submits something. Looks at submitted proposals, the one kind of read that grows with use, keep to a pace that makes the day's reads last until Upwork's reset at midnight UTC, so that client messages are never left unread for want of reads. When Upwork refuses a lane, only that lane waits, for as long as Upwork says or longer each time. Should Upwork restrict the account itself, the service stops asking and tells the freelancer at once.

**Scarce things are kept for the freelancer.** Upwork opens only a limited number of job pages for an account, counted over the last 24 hours, and does not say how many. Search results already hold the whole description, so the service rates jobs from them and opens a page only when it has to: in the background for the rare job whose text is incomplete, a handful a day at most and none for a day after Upwork refused one. The rest are left for the freelancer: a letter they ask for opens the page first, and so does preparing a proposal whose page was never read, because the client's questions must be answered before anything is sent. When Upwork refuses the page, the freelancer pastes the questions into a window and the service prepares the proposal from them. The Home tab counts the pages of the last 24 hours, and Slack says when Upwork refuses them.

## Slack

Slack is the interface, because it is already on every device, sends notifications, and has buttons, forms and tables.

- **No public address.** The app uses Slack's Socket Mode: the service opens the connection, so nothing at home is reachable from outside.
- **One person.** Every event is checked for the freelancer's user ID. Anyone else is ignored and logged. The app lives in a workspace of its own, where nobody else sees it.
- **Few rights.** It can write messages, read its own conversation with the freelancer, and offer one command. It cannot read channels.
- **Messages that stay true.** The service remembers what it has sent and updates it. A button disappears when it is used, and a problem that is over says so.

What the freelancer does there is described in [User controls](user-controls.md).

## Claude

All AI work goes through one gateway that checks the budget, records the price and validates the answer. What each step does, and how costs are kept down, is in [AI and costs](ai-and-costs.md).

## Everything else

- **PostgreSQL** keeps all jobs, ratings, drafts, decisions and costs. It runs next to the service, and a backup is written every night.
- **Docker Compose** starts the three containers together, and starts them again after a failure. Moving to another computer means copying a folder and restoring a backup.
- **A private Git repository** holds the business rules, strategies, evidence and writing samples. The service reads it and never writes to it.

## Which data goes where

| Data | Where it is | Who else gets it |
| --- | --- | --- |
| Jobs, proposals, conversations | The database at home | Claude reads what a step needs, Slack shows what the freelancer needs |
| Client messages | The database at home, deleted after 30 days | As above |
| Everything else that Upwork returns | The database at home. After 30 days Upwork's answers and its own text of each job are deleted. What stays is the service's own: a title, summary and list of skills in its words, the ratings, decisions and results | As above |
| Rules, prices, strategies, evidence | Private repository | Claude, as instructions for the steps that need them |
| Passwords and access tokens | Files on the computer at home that are never part of a repository | Nobody |
| This repository | Public | Contains code and invented examples only |
