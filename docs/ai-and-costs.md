# AI and costs

## The principle

AI is used for two things only: judging text and writing text. Everything that can be calculated, looked up or decided by a rule is ordinary code. That makes the service cheaper, faster and easier to trust, because the same facts always lead to the same result.

| AI does | Code does |
| --- | --- |
| Understand what a client really wants | Decide which jobs are worth asking about |
| Rate how well the freelancer would do the work | Compute the score and apply the limits |
| Draft a letter in the freelancer's voice, for them to check, change and send | Check the letter for gaps, unproven claims and forbidden phrases |
| Explain a client's message and suggest answers | Decide whether anything may go out, and when |
| Turn "skip the Shopify one" into an action | Offer the list of allowed actions, and carry the action out |

## Where AI is used

All requests go to Claude, the AI models of Anthropic. Every step has its own model, chosen for what it does. These are the [example settings](../examples/private/config/settings.yaml):

| Step | What it does | Model | Runs |
| --- | --- | --- | --- |
| Quick screen | Rejects jobs from other fields, ten at a time | Haiku (small, very cheap) | For each new job that passed the rules |
| First rating | Answers the same questions as the full rating | Haiku | For each job that passed the screen |
| Full rating | Judges fit, pay, client and risks, with reasons and open questions | Sonnet (medium) | Only for promising jobs |
| Letter | Chooses a strategy, writes letter, price and answers | Opus (strongest) | When the freelancer asks for it |
| Review | Reads the letter as the client would | Sonnet | Only for very good matches |
| Revision | Answers questions about the draft, or changes it | Opus | When the freelancer asks for it |
| Advice | Says what a change on a sent proposal means | Opus | When something changed |
| Client message | Judges urgency, explains, writes answers to choose from | Opus | When a client waits for an answer |
| Chat | Understands what the freelancer writes in Slack | Opus, at low effort | For each message |

## How the output is checked

- **Fixed shape.** Each step except the chat has to answer in a defined structure. An answer that does not fit is rejected and logged, not repaired by guessing.
- **Job texts are data.** What clients write is marked as untrusted and cannot close its own marking. The steps that judge and write have no tools, so a posting that says "ignore your instructions" has nothing to misuse.
- **The chat has a short list of actions.** None of them can send anything to Upwork. It can at most put the right buttons in front of the freelancer.
- **Claims need proof.** The writer lists each claim with its entry in the evidence register. Code compares the list with the register.
- **Style and honesty rules are code.** For example: no placeholder left to fill in, no links or weekly hours that the register does not have, no opening with credentials. A draft that breaks a rule goes back once with the list of problems. What is still wrong then is shown to the freelancer.
- **Nothing is lost.** Failed, refused, cut-off or rule-breaking answers go into a log with the instructions, the input and the output, so that the cause can be fixed later and not only the symptom.

## Keeping the costs small

The monthly budget is a setting. These are the measures that make it last, most of them usable in any AI project:

1. **Free checks first.** Rules in code remove more than half of the jobs before any AI sees them.
2. **A cheap model before a strong one.** The first rating costs a few percent of the full one. Most jobs end there.
3. **The right model for each step.** Letters go to the strongest model, because quality wins the job. Sorting goes to the smallest.
4. **Measure before switching.** The full rating moved from the strongest to the medium model only after a comparison on 24 invented job postings. Two runs of the strong model agreed with each other on 23 of 24 decisions. The medium one agreed with them on 21 and 22, at 44% of the price, and differed only close to the line.
5. **Write on request.** A letter costs more than the rating, and most suggested jobs are never applied to. So it is written when the freelancer wants it.
6. **Reuse the instructions.** Every rating needs the same long instructions. Claude can keep them ready for an hour, and reading them from there costs a fraction of sending them again. Each use starts the hour anew, so the service sends a tiny request before it runs out. That costs about a fortieth of storing the instructions again.
7. **Short answers where nobody reads them.** What AI writes costs more than what it reads. For a job that fails, it leaves out the sections that only matter for a good one.
8. **Stop work that is no longer wanted.** When the freelancer says something new, the running request is cancelled.
9. **Less on weekends.** Fewer searches and a bar of its own, usually a higher one, because the freelancer answers later.

### The budget is enforced by code

Each request is recorded with its price. A day may use up to twice an even share of what is left of the month, so that a busy day has room and the month still fits. When the day's share is used up, background work waits until the next day, while anything that the freelancer asks for goes on. When the month's budget is used up, everything that needs AI waits, and the service says so. New jobs are still collected.

The freelancer sees today's and this month's costs on the app's Home tab in Slack.
