# How it works

## Key concepts

| Concept | Meaning |
| --- | --- |
| **Workflow** | A part of the work that runs on its own. There are four, and each can be paused without stopping the others |
| **Step** | One small piece of a workflow, such as "rate this job". It takes one waiting item, does its work, and saves the result before the next step starts |
| **Match score** | A whole number from 0 to 100, rounded down, for how well a job fits. AI rates the areas, code does the math |
| **Evidence register** | The list of what the freelancer has really done, with what may and may not be claimed about each entry |
| **Strategy** | A written way to approach a kind of job: when it applies, how to open, how to price. The service chooses among them and never makes up its own |
| **Card** | The one Slack message that belongs to a job. It always shows the current state and asks one question at a time |
| **Connects** | Upwork's currency for applying. Each proposal costs some |
| **Boost** | A bid of extra Connects for one of the top places in the client's list |

## Four workflows

They share a database and nothing else. One of them can stop, fail or be paused while the others go on.

```mermaid
flowchart LR
  U["Upwork"]
  subgraph S["The service"]
    D["Discovery<br/>finds new jobs"]
    A["Analysis<br/>rates jobs, writes proposals"]
    P["Proposals<br/>follows what was sent"]
    M["Messages<br/>notices waiting clients"]
    DB[("Database")]
  end
  F["Freelancer in Slack"]
  U --> D
  U --> P
  U --> M
  D --> DB
  A <--> DB
  P <--> DB
  M <--> DB
  A --> F
  P --> F
  M --> F
  F -->|approves| U
```

- **Discovery** reads the newest jobs of whole categories, the freelancer's personal feed, a rotating list of title searches, and invitations.
- **Analysis** takes every stored job through the funnel below, wherever the job came from. A link that the freelancer pastes into Slack goes the same way.
- **Proposals** follows each submitted proposal and suggests what to do next, for example to prepare for a call, or to look at an offer. It also adds the boost that was approved with the proposal, once the client is reading.
- **Messages** reads the conversations with clients and speaks up when an urgent one waits.

## The funnel

Each stage costs more than the one before and sees fewer jobs. In the first days of use, this is what became of every 100 jobs found:

```mermaid
flowchart TB
  A["100 jobs found"] --> B["Rules in code<br/>age, pay, already applied, exclusions<br/><b>about 40 left</b>"]
  B --> C["Quick screen by a small AI model<br/>ten jobs in one request<br/><b>about 17 left</b>"]
  C --> D["First rating by a small AI model<br/>the same questions as the full one<br/><b>about 11 left</b>"]
  D --> E["Full rating by a stronger model<br/>code computes the score and applies the rules<br/><b>about 1 left</b>"]
  E --> F["Review in Slack<br/>one card at a time, best match first<br/>the freelancer decides"]
  F --> G["Letter, price and answers<br/>only for jobs the freelancer wants"]
```

A small sample of the jobs that fail the first rating gets the full one anyway. That shows whether the cheap step throws away good jobs.

### What the score is made of

AI rates five areas from 0 to 5 and gives a reason for each: how well the freelancer would do this work, pay, how credible the client is, how valuable and stable the work is, and whether the working arrangement fits. The sixth area, competition and timing, is a formula. It estimates how many proposals the job will have by the time this one could arrive, because "no proposals yet" two minutes after posting means nothing.

Experience that can be shown raises the rating. Missing experience alone does not rule a job out, because clients list more than they need and good engineers learn new tools with every project. Only what nobody can learn in time does, such as a license or a security clearance.

Code then applies weights, minimum ratings and firm rules, such as the lowest acceptable rate. A short or generic posting, or a small job, costs points off the score, and the card says how many and why. Code also takes part in the client rating: a client who asks for many times what they have spent on Upwork is rated down far, unless they look like a real new client, and the card says so. The same ratings always lead to the same decision, and the card shows why. When a rule skips a job, the card says that the rule counts whatever the score.

For a fixed price, the hourly rate depends on how many hours the work takes, and that is a guess. So code lets the guess count against a job only when even a generous estimate would pay far below the lowest rate (below a share of it, set in the settings). Above that, the freelancer sees the job and decides about the price.

## What happens when

The service looks at the clock, not at a counter, so it catches up by itself after a restart. A typical schedule, taken from the [example settings](../examples/private/config/settings.yaml):

| What | By day | At night |
| --- | --- | --- |
| New jobs in whole categories | every 5 minutes | every 30 minutes |
| Personal feed, invitations | every 15 minutes | every 30 minutes |
| One title search from the list | every 30 minutes | every 30 minutes |
| Messages from clients | every 10 minutes | every 30 minutes |
| List of submitted proposals | every hour | every 2 hours |
| A closer look at each recent proposal | about every hour | about every hour, less often when many are live |
| Summary in Slack | at set hours | none |

On weekends new jobs are looked for less often, because the freelancer answers later then. The score that a job needs is set separately for weekdays and weekends, and a job meets the one of the day it is rated on.

Upwork allows a fixed number of reads a day, counted from midnight UTC. Looks at proposals grow with every proposal sent, so they keep to a pace: by any hour they may only have used the part of the day's reads that the hours so far are worth, and a night hour is worth less than an hour by day. Above the pace they wait, the newest proposals first, while client messages and the account go on. So the reads last until the reset, and the freelancer's afternoon has them too.

In the first days of use, half of the new jobs were stored within about five minutes of being posted. The rating takes two to three minutes more, and a letter one to two minutes after the freelancer asks for it.

### Quiet hours

At night the service goes on working and keeps its news for the morning. The only thing it sends to Slack then is the result of something that the freelancer does themselves at that hour. A client who writes at night does not have to wait for the morning, see below.

### One job at a time

New suggestions do not arrive as a pile of cards. They wait on a stack, best match first, and one message says how many there are, how their matches spread and which comes first. The freelancer starts the review there when it suits them. Then the jobs come one card at a time, and each card names the next job, so the freelancer knows what follows. After a decision the next card comes by itself, unless the freelancer unticks that box. A review ends after a set time without an answer, and jobs that come later start a new one with a new message. Invitations and jobs that the freelancer asked for skip the stack and come at once.

The bar for the stack stays the same. A busy day puts more jobs on it, but the best one is always on top, so a good job is never hidden behind a number that moves.

### Why timing has its own rules

- **A job that cannot wait is marked.** A fresh job with few proposals gets "Needs you now". The mark goes away when it is no longer true.
- **A suggestion is not taken back because time passes.** More proposals will arrive while the freelancer reads. The rating keeps the value it had when the card was sent. Before that, while a job waits on the stack, code rates it again every minute, so the order follows the competition and a job that falls below the bar leaves the stack.
- **A boost waits for the client.** A top place is charged even when the client never looks. The service therefore adds one only after it has seen the client open or answer proposals. The freelancer sets the most it may cost, and submitting the proposal approves that. The service picks the cheapest place that is worth it, with some room over the bid below, and never goes above that maximum.
- **A prepared submission expires** after 20 minutes, so that nobody confirms something they no longer remember.

## When a client writes

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Service
  participant F as Freelancer
  C->>S: Message on Upwork
  Note over S: Waits a few minutes.<br/>The freelancer may answer on Upwork.
  S->>S: Is an answer needed, and is it urgent?
  S->>F: Alert with the message, what it means, and answers to choose from
  alt The freelancer reacts
    F->>S: Picks an answer, changes it, sends it
    S->>C: The freelancer's answer
  else No reaction for a set time
    S->>C: Away message, marked as automatic
    S->>F: What was sent, and that the client still waits
  end
```

![A client message in Slack, with invented data](images/client-message.png)

The message leaves the freelancer's list as soon as they have answered, in Slack or on Upwork. When no answer is needed, a button takes it off.

Before anything is sent, the service reads the conversation once more. If the freelancer has answered on Upwork meanwhile, or the client wrote again, nothing goes out.

The away message shows that the message was understood and promises nothing. Code rejects a text that names a price, a day or a time that the client did not mention, that sounds like an agreement, or that contains contact details or unknown links, and uses a plain sentence instead. A client gets one automatic message a day at most, and a conversation with several people gets none. Whether automatic messages are sent at all is a setting.

At night the freelancer is not disturbed. The client gets the away message after the same time as by day, and in the morning Slack shows the conversation and what was sent.

## Changing your mind

People change their minds while a machine is working, and here the newest word always wins.

- An answer, a new instruction or a skip stops the work that is running for that job and takes its place. Nobody is told to wait.
- A skipped job can be reopened, and a draft can be rewritten as often as needed. Earlier drafts stay in the thread.
- Once the freelancer has worked on a job, the service no longer closes it on its own. It only says "I would skip this one now", with the reason.
- Two messages about two jobs are handled side by side. Two messages about the same job are read together, and the later one counts.
