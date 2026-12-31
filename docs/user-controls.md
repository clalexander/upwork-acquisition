# User controls

The service prepares, the freelancer decides. This page shows what they decide, how they tell the service, and what they can change.

## What needs a person

| Action | What it takes |
| --- | --- |
| Submit a proposal, or answer an invitation | Two taps: prepare the official preview, then confirm exactly that one with its price on the button. If Upwork will not open the job page for the service, the freelancer first pastes the client's questions into a window |
| Spend extra on a boost | Approved when submitting, up to the maximum on the button. *Change boost maximum* sets another one, and 0 calls it off, until the boost goes out. Without that approval: two taps, check today's price, then confirm it |
| Answer a client | Pick or write an answer, check it in a window, send it |
| Write a letter | One tap, because it costs money. Nothing is sent by it |
| Skip a job that the freelancer has worked on | One tap. The service only suggests it |

These happen without asking: finding and rating jobs, skipping jobs that nobody has touched, following proposals, and an away message to a waiting client where that is switched on.

## In Slack

**Every message starts with what it wants.** 🚨 means that waiting costs something. 👉 means that a decision can wait for a good moment. Anything else is only for information. Below that come labels with the key facts, a reminder of what the job is, and one row of buttons. Longer parts are folded.

**Buttons tell the truth.** After a tap the buttons give way to what was chosen and what came of it, with a way back where there is one. Nothing can be tapped twice.

**One job at a time.** New suggestions wait on a stack, best match first. One message says how many there are, how their matches spread and which comes first, with *Start the review* and the pause buttons. The review then shows one card at a time. Under its buttons the card names the next job with its match, has a box for going on to it after a decision, and *Next job now*. A review ends after a set time without an answer, and jobs that come later start a new one. Invitations and jobs that the freelancer asked for come at once.

**What the client gets is set apart.** A card with a draft shows the whole proposal, word for word, under "What the client gets". Everything else on it is marked as not sent.

**There is always a way by hand.** The service submits only jobs whose page it could read. For any other, or when Upwork refuses, the card links to the job and has the text ready to copy. A job that became private can be set aside until the client sends an invitation, and then returns with its draft.

**Plain words work too.** The freelancer can write to the app as to a colleague:

- "analyze" and a link to a job
- "how are my proposals doing?"
- "skip the Shopify job, too small"
- "make the opening shorter and ask about their deadline", as a reply under the job
- "nothing to do for that client, take it off my list"
- "log an issue: the score ignores the budget"

The service turns that into one of its allowed actions and says what it did.

**The Home tab is the dashboard.** It shows whether everything runs, what waits for the freelancer, with a *View* link to each message and a button to take each entry off the list, such as *Skip* for a job or *No answer needed* for a client, how many job pages Upwork opened or refused in the last 24 hours, the jobs with their results and a button to assess a skipped one again, the last 24 hours as a chart, the newest proposals, today's costs, and a *Settings* section with the match thresholds and a button to change them. Buttons there look for jobs right away, set a temporary match threshold, or pause and resume either new job suggestions alone or everything; the message about the stack has the same pause buttons.

**Summaries** come at set hours of the day, the later ones only when there is something to say.

## Rules in files

Everything that expresses how the freelancer wants to work is in files and not in the code. A change takes effect within half a minute, without a restart. A file with a mistake, such as a misspelled setting, is reported, and the last good version stays in use.

| File | What it controls |
| --- | --- |
| Settings | Lowest rates, weights of the score, limits, schedule, quiet hours, weekend rules, budgets, the model of each step, automatic messages |
| Qualification rules | What makes a job good or bad, in plain language |
| Evidence register | What may be claimed, with links and limits |
| Strategies | The approaches to choose from, and when each applies |
| Writing guide and past letters | The freelancer's voice |
| Rules for client messages | What counts as urgent, and what may be said |

The folder [`examples/private/`](../examples/private) has an invented version of each.

## Switches

| To | Do this |
| --- | --- |
| Review new job suggestions | *Start the review* on the message about them, or `/upwork review` |
| Give a review more or less time before it ends | `slack.review_timeout_minutes` in the settings |
| Stop new job suggestions, while jobs are still found and invitations, proposals and client messages go on | *Pause suggestions* on the Home tab, or `/upwork pause suggestions`. Jobs found meanwhile are judged after the resume if they are still recent |
| Stop everything, or one workflow | *Pause everything* on the Home tab, `/upwork pause`, or `/upwork pause discovery`. Submitting still works |
| Stop automatic messages to clients | `messages.automatic_reply: none` in the settings |
| Stop one automatic message | Tap any button on the message in Slack, or reply under it. The time when it would go out is shown there |
| Let the service answer clients itself where it is safe | `messages.automatic_reply: answer`. An answer then needs proof from the register or from what the freelancer already said, and may not decide anything. With `away`, the service shows in Slack what it would have answered |
| See more or fewer suggestions for a while, such as over a holiday | *Temporary threshold* on the Home tab, `/upwork threshold 80 for 5 days`, or in plain words. It holds on every day of the week and ends by itself after the days named, at most 30, or after `policy.apply_threshold_revert_days`. The same window or `/upwork threshold reset` ends it early |
| Change how many suggestions come in general | *Change settings* on the Home tab, `/upwork threshold weekday 72`, `/upwork threshold weekend 78`, or in plain words. Weekdays and weekends each have their own threshold, and a change stays until the next one, there or in the settings file (`policy.apply_threshold` and `weekend.apply_threshold`) |
| Spend less on AI | Lower the monthly budget, or give a step a cheaper model |
| Never see a client or a kind of job again | Exclude it when skipping, or `/upwork exclude` and a word |
| Be left alone at night | Set the quiet hours. Clients who write then still get an away message, where that is switched on |

## Learning from decisions

The service records each suggestion next to what the freelancer did and what became of the proposal. It does not change its own rules from that. The freelancer looks at the record, decides what should change, and the change goes into the files, where it can be read and taken back.
