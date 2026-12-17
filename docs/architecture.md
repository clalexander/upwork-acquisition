# Architecture

## Overview

The service is one program, one database and a nightly backup, in three Docker containers on a computer at home. It opens no ports to the internet: it calls Upwork, Slack and Claude, and nobody calls it.

```mermaid
flowchart TB
  subgraph home["Computer at home, in Docker"]
    subgraph app["The service"]
      W["Workflows<br/>what happens next"]
      R["Policy<br/>rules, score, money"]
      SL["Slack interface"]
      GUARD["Submission guard"]
      GU["Upwork gateway<br/>pace and limits"]
      GC["Claude gateway<br/>budget and log"]
    end
    DB[("PostgreSQL")]
    BK["Nightly backup"]
    PR["Private files<br/>rules, strategies, evidence, voice"]
  end
  UP["Upwork<br/>official MCP server"]
  CL["Claude API"]
  SK["Slack"]
  W --> R
  W <--> DB
  W --> SL
  W --> GU
  W --> GC
  SL --> GUARD
  GUARD --> GU
  PR --> R
  PR --> GC
  DB --> BK
  GU <--> UP
  GC <--> CL
  SL <--> SK
```

## The parts

| Part | Responsibility | Code |
| --- | --- | --- |
| Workflows | Move items from step to step. They know nothing about Slack or about how Upwork is called | [`src/workflows/`](../src/workflows) |
| Policy | Rules and math as pure functions: score, competition, prices, limits, checks of texts. No network, no database, so they are easy to test | [`src/policy/`](../src/policy) |
| Upwork gateway | The only way to Upwork. Holds the list of allowed operations, keeps the pace, turns answers into our own types | [`src/upwork/`](../src/upwork) |
| Claude gateway | The only way to the AI. Checks the budget, records the price, validates the answer, logs problems | [`src/claude/`](../src/claude) |
| Slack interface | Draws messages, reads buttons and forms, accepts one person only | [`src/slack/`](../src/slack) |
| Submission guard | The only code that can submit a proposal or a boost | [`src/submission.ts`](../src/submission.ts) |
| Store | The database and its versioned changes | [`src/store.ts`](../src/store.ts), [`src/migrations/`](../src/migrations) |

Each outside system has one door. That is where its limits, prices, errors and permissions are handled, so no other code has to think about them.

## The database is the to-do list

Each job has a stage, such as "waiting for its rating" or "waiting for the freelancer". A step looks for jobs in its stage, does its work, saves the result, and then moves the job on. That last move only succeeds while the job is still in the same stage, so no step counts twice. There is no separate queue to keep in step.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> New
  New --> Screening: passes the rules
  Screening --> Rating: not rejected
  Rating --> Waiting: good enough
  Waiting --> Writing: freelancer wants it
  Writing --> Waiting: draft ready
  Waiting --> Preview: first tap
  Preview --> Waiting: go back or too late
  Preview --> Following: second tap
  New --> Closed
  Screening --> Closed
  Rating --> Closed
  Waiting --> Closed: skip
  Closed --> Waiting: reopen
  Following --> [*]
```

The diagram leaves out a few stages. Besides jobs, the database keeps each rating and draft with its version, every suggestion next to what the freelancer did, each look at a sent proposal, and every call to Upwork and Claude.

## Sending something exactly once

Submitting a proposal costs money and cannot be undone, so it is built like a payment:

1. The first tap asks Upwork for an official preview. The service stores its ID together with a fingerprint of the exact terms.
2. The second tap names that preview and that fingerprint. A single database statement claims it, so a double tap or a second device finds nothing left to claim.
3. Right after the claim, the preview is confirmed at Upwork, once.
4. The service then reads the list of proposals from Upwork. "Submitted" rests on what Upwork shows, not on the answer to the request.
5. If the program dies in the middle, the preview counts as failed and is never repeated. The next reading of the list shows what really happened.

Background work cannot reach any of this. Sending operations exist only on the path that starts with a tap, and the gateway refuses them from anywhere else. The one exception, the automatic message to a waiting client, has a guard of its own with the same idea: claim first, read the conversation again, send once.

## When things go wrong

| What happens | What the service does |
| --- | --- |
| The program or the computer restarts | Every step can be repeated, so work goes on where it stopped. Missed readings are made up, further back than usual |
| Upwork says "too many requests" | Only that kind of request pauses, longer each time. What the freelancer asks for goes first |
| A single job fails several times | It is set aside with its error, and the others go on |
| Claude is down or the budget is used up | Work waits instead of failing. The buttons still work |
| The AI answers nonsense | The answer is rejected and logged, and the step is tried again a limited number of times |
| The freelancer changes their mind during a step | Each job counts its "turns". A result from an earlier turn no longer counts, and the running request is stopped |
| A settings file has a mistake | The last good version stays in use, and the mistake is reported in Slack |
| A problem lasts for hours | One message that is updated, not a new one each time. It is marked as solved when it is over |

## Decisions and trade-offs

| Decision | Why | What it costs |
| --- | --- | --- |
| Steps led by code, not one AI agent that plans its own work | Predictable, cheap, testable, and each step can be improved alone | New abilities have to be programmed |
| PostgreSQL as queue and memory | One place for the truth, survives restarts, easy to question later | Steps check for work every few seconds, which is fine for one user |
| Asking Upwork regularly | Upwork offers no notifications for programs | A few minutes of delay, and a budget for requests |
| Rules and personal texts in a separate private repository | The code can be public, the business stays private | Two repositories to keep in step |
| No workflow tool such as n8n or Zapier | Most of the work is rules, state over days, and guards, which such tools do not bring | Connections to other apps have to be written |
| Tests only where a mistake is expensive | Money, sending, limits and forms are covered. A first version does not need more | Other defects are found in use |

All decisions, with the alternatives that were considered, are in the [plan](development/upwork-acquisition-plan.md#settled-design-decisions).

## Technology

TypeScript on Node.js 24, which runs it without a build step. PostgreSQL 17, Docker Compose, the official SDKs of Anthropic and Slack, the Model Context Protocol SDK for Upwork, and Zod to validate settings and the answers of the AI. There is no web framework and no ORM, because there is no website and the queries are plain SQL.
