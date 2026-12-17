# The project in five minutes

## The problem

A freelancer on Upwork competes on two things at once: being early and being relevant. Good jobs collect dozens of proposals within the first hours, most new jobs do not fit, and a proposal that could have been sent to anyone does not get read. Doing this well by hand means checking the site all day. Handing it to an unsupervised bot means careless proposals under your own name.

## What the service does

It watches for new jobs around the clock and does the reading, sorting, calculating and first writing. The freelancer gets a message in Slack for the few jobs that are worth a look, and decides. The same service follows the proposals that were sent, and notices when a client has written and waits for an answer.

![A job suggestion in Slack, with invented data](images/job-suggestion.png)

## One job, from posting to proposal

1. A company posts a job. The service finds it on its next look, usually within minutes.
2. Plain code drops it at once if it is too old, pays too little, or was applied to already. Most jobs end here, at no cost.
3. A small, fast AI model reads what is left and rejects the jobs from other fields.
4. The survivors get a rating in six areas, from "would this freelancer do the work well?" to "how many others will have applied by then?". Only the promising ones are read in full by a stronger model.
5. Code turns the ratings into a score and compares it with the freelancer's rules. About one job in a hundred becomes a message in Slack.
6. The freelancer taps **Yes, write it**. The service picks one of the freelancer's own strategies, and drafts the letter, the price and the answers to the client's questions. The letter may only claim experience that stands in a register of what the freelancer has really done.
7. The freelancer reads it, changes what they like, by hand or by saying it in a sentence, and decides. The letter is theirs, and it goes out under their name only when they say so.
8. One tap prepares the official preview, a second tap sends exactly that preview. There is no other way for a proposal to go out.
9. From then on the service watches: did the client open it, is the client choosing right now, has the client written?

## What makes it trustworthy

- **People decide, code checks, AI suggests.** AI reads and writes. Scores, prices, limits and permissions are ordinary code, so they are the same every time and can be tested.
- **Nothing irreversible happens by accident.** Sending a proposal and spending money on it take two deliberate taps by one person. The only thing that can go out without a tap is an automatic message to a client who is waiting. It is optional, says openly that it is automatic, and is checked so that it agrees to nothing.
- **It has to prove what it claims.** The AI lists every claim in a letter with its entry in the register, and code sends the draft back when there is none.
- **It has a budget.** The AI costs have a monthly limit that code enforces, and every single request is recorded with its price.
- **It says when something is wrong.** Every failed or odd AI answer is kept with everything that is needed to fix it.

## What this project shows

It is a small product built for one user, with the problems of a large one. If you are considering similar work, these are the parts that carry over:

| Topic | Where it shows |
| --- | --- |
| AI in a real process, with checks, limits and a person in charge | [AI and costs](ai-and-costs.md), [`src/claude/`](../src/claude) |
| Working against limits of a platform that others control | [Integrations](integrations.md#upwork), [`src/upwork/lanes.ts`](../src/upwork/lanes.ts) |
| An action that must happen once and only with approval | [Architecture](architecture.md#sending-something-exactly-once), [`src/submission.ts`](../src/submission.ts) |
| Work that survives restarts, failures and a user who changes their mind | [Architecture](architecture.md#when-things-go-wrong), [`src/workflows/`](../src/workflows) |
| An interface that people read on a phone between other work | [User controls](user-controls.md), [`src/slack/`](../src/slack) |
| Business rules as settings instead of code | [User controls](user-controls.md#rules-in-files), [`examples/private/`](../examples/private) |
| Decisions written down with their reasons and alternatives | [Development](development/README.md) |

## Status and limits

The service is in daily use since mid-December 2026, in its first version. These are its limits today:

- **It is built for one freelancer**, on one computer. It is not a product to sign up for.
- **There is no success rate to show yet.** It records every suggestion next to what the freelancer did and what came of it, and enough of that has to come together first.
- **Upwork decides what is possible.** The first submission through Upwork's interface was refused by Upwork without a reason, and the same proposal went through by hand on the website. When that happens, the service links to the job and has the text ready to copy.
- **It looks, it is not told.** Upwork does not send notifications to a program, so the service asks every few minutes. "Within minutes" is the best it can do.
- **AI judgment varies near the line.** The same model, asked twice, does not always rate a borderline job the same way. That is one reason why a person decides.
