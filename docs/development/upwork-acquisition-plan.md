# Upwork Acquisition Service: Architecture and Implementation Plan

> Status: IN PROGRESS (Phase 0 complete; Phases 1 to 3 running since 2026-12-15. Triage and assessment run and all eight strategies are accepted; the first jobs qualified on 2026-12-15. The Slack messages were rebuilt around one question per message on the same day)
>
> Plan version: 0.5
>
> Revision: 44
>
> Last updated: 2026-12-31
>
> Repository/workspace: `C:\Users\clale\Projects\Work\Self\upwork-acquisition` (git repository; remote `https://github.com/clalexander/upwork-acquisition`, public; private companion `https://github.com/clalexander/upwork-acquisition-private` cloned into `private/`)
>
> Branch: `main`
>
> Baseline commit: none yet
>
> Working tree: see `git log`; work is committed directly to `main` (SRC-011)
>
> Canonical location: `docs/development/upwork-acquisition-plan.md`
>
> Current phase: Phases 1 to 3, first run
>
> Implementation authorization: all phases, in order, without stopping at acceptance gates; stop only when Chris's input is needed (Chris, 2026-12-15, SRC-011). Commits and pushes, packages for this project, and rebuilding and restarting the Compose stack at any time are approved (SRC-011, SRC-012; Chris, 2026-12-15). Every Upwork write still needs Chris's tap in Slack; the only exception that Chris asked for is the automatic away message to a client who waits, switched on since 2026-12-17 (DEC-064, Q-014)
>
> Supersedes: the ChatGPT "Upwork Acquisition Agent v9.1" (instructions only, not a plan)

## Purpose

Replace the ChatGPT scheduled Upwork acquisition agent with a self-hosted service and a way to develop its strategies:

1. **Job pipeline**: finds relevant Upwork jobs soon after they are posted, qualifies them against Chris's business policy, chooses and applies the best-fit strategy from the current strategy catalog, drafts the proposal, and lets Chris revise and submit it from Slack.
2. **Strategy development**: strategies are markdown files in a private repository. They are developed with Chris in working sessions, from market data and outcomes in the database, and change only with their approval (revision 10).

Code runs the workflows, stores state and does every calculation. Claude is called only for steps that need judgment or writing.

This is a planning document. It does not authorize implementation.

## Intent and Goals

### Intent

Win more well-paid Upwork engagements (target 40+ billable hours/week) by being early, selective, strategic and well written, with Chris approving every outward action.

### Goals

1. Use Claude only where judgment or writing is needed; everything computable is code.
2. Be efficient: never re-request data already held; process only new or changed jobs; finish each job's pipeline in minutes; pick the model per task.
3. Be responsive: discover jobs within minutes of posting during the day and within 30 minutes overnight, inside Upwork's limits; push a Slack notification when Chris needs to act.
4. Keep Chris in control: no Upwork write without their explicit approval, and background work never uses up the rate budget they need to submit.
5. Improve the win rate deliberately: strategies are developed with Chris from drafts that a separate analysis workflow raises from market and outcome evidence, and every job submission uses a strategy chosen from the active catalog and applied to the job.
6. Support a revision loop: Chris can revise drafts, terms, the chosen strategy and settings, or change their mind, at any point before submission; only the affected steps rerun.

### Success Outcomes

- Strong jobs reach Chris in Slack with the applied strategy and an assessment, and a draft once Chris asks for it (DEC-062), within about 10 minutes of appearing in the feed during the day (target confirmed after Phase 1 measurement).
- Chris submits from Slack in two taps (prepare the official preview, then confirm it).
- Chris spends their time on decisions and edits, not on searching or research.
- Every submission records which strategy and version it used, so the analysis workflow can learn what wins.

## Scope

### In Scope

- Continuous discovery: whole categories of the marketplace filtered by pay, personalized most-recent feed, rotating targeted title searches, invitations.
- Deterministic prefiltering, rate limiting with a reserved lane for Chris's actions, and throttle handling.
- Claude-based triage, qualification, strategy selection and application with drafting, draft review and revisions, with structured outputs.
- A separate strategy analysis workflow with its own state, which drafts strategies and develops them with Chris in Slack.
- Deterministic gates, scoring, economics, Connects and boost math, strategy applicability and parameter validation, and draft style checks.
- Boost advice on every qualified job.
- Client messages: urgent unanswered ones come to Slack with an analysis and answers to choose from (FR-042).
- Slack (a workspace only for Chris) for notifications, feedback, approvals and starting workflows: job cards, threads, modals, App Home dashboard, `/upwork` command. Everything that develops the service (strategies, settings, policy, documents, code) happens in working sessions with Claude Code.
- Assisted submission from the start: official Upwork preview, then a separate confirm. The answer to an invitation goes the same way since revision 43.
- Settings changeable from Slack with re-evaluation of active jobs.
- Proposal and outcome tracking; summary once or twice a day; health alerts.
- Rewriting the v9 policy into Claude-ready prompt files, seed settings and the seed strategy catalog.
- Local Docker deployment that survives restarts and moves cleanly to an in-house server later.
- A public GitHub repository for code and docs; a private companion repository for Chris's policy, evidence, settings seed, strategies and analysis context; runtime data in the local database only (SR-010, SR-011).

### Out of Scope

- Any Upwork write without Chris's per-action approval (never).
- Withdrawing or editing submitted proposals, accepting offers, starting a conversation with a client (manual on Upwork). Answers in existing conversations are in scope since revision 24 (FR-042).
- Any change to the Upwork profile, public rate, ads or account settings (suggestions only).
- Web scraping or non-official data sources.
- Importing ChatGPT-era state (fresh data model; history rebuilt from Upwork).
- Porting ChatGPT-specific mechanics: Library persistence, storage diagnostics, stage-status narration, the six-section report and A–N field tables.
- Creating a new strategy per job (strategies come only from the catalog; SRC-008).
- A strategy becoming active without Chris accepting it (SRC-009).
- Availability details in drafts until Chris provides them (Q-006, deferred by Chris).

### Deferred Possibilities

- Moving the stack to an in-house server (Chris will explore later; the stack is built to be portable).
- Declining invitations through the same two-step preview flow.
- A web UI, only if Slack proves too limited.
- Message Batches API for non-urgent re-evaluation at lower cost.
- A higher or lower bar for weekend jobs from evidence (P5-T013).
- Automatically proposed writing-guide updates from accumulated feedback, applied only after Chris approves.

## Execution Protocol

1. No phase starts without Chris's explicit authorization for that phase. Approving this plan does not authorize a phase.
2. Each phase stops at its acceptance gate and waits for explicit acceptance before the next phase is detailed or started.
3. Read this plan in full before planning or starting each phase, and after any context loss or handoff.
4. Work not listed in the authorized phase backlog is added to the plan first; work that changes design or intent needs Chris's direction.
5. Commits, pushes, branch and repository creation each need Chris's approval (version-control rule). No AI attribution trailers on commits or pull requests.
6. Adding dependencies, starting or stopping containers, and installing anything need approval of the exact command (environment-safety rule). Machine settings are changed by Chris, not the agent.
7. GitHub actions run as the agent account, except those Chris authorizes the agent to run as them (github-identity rule). Chris authorized creating the repository as them on 2026-12-14 and chose a private companion repository for private content (P0-T001 creates both); in a later session, reconfirm before running it.

## Document Maintenance Protocol

- Plan version `major.minor`, `0.x` while in draft: bump for scope, architecture, semantics or phase-structure changes. Revision increments on every saved update; the log is the last appendix.
- Requirements, decisions and tasks are never deleted; they are marked `SUPERSEDED` or `OUT OF SCOPE` with the reason. IDs are never reused.
- Status moves `DRAFT` → `READY FOR REVIEW` → `APPROVED` → `IN PROGRESS` ⇄ `AWAITING ACCEPTANCE` → `COMPLETE`.

## Planning Baseline

| Field | Value | Evidence |
| --- | --- | --- |
| Workspace | `C:\Users\clale\Projects\Work\Self\upwork-acquisition`, contains this plan only | 2026-12-14 |
| Migration source | `C:\Users\clale\Projects\Work\Synaptech\downloads\Upwork_Acquisition_Agent_Migration\` (v9.1 prompt, 9 v9 references, legacy v8 files, config) | Reviewed 2026-12-14 |
| Toolchain on host | Node v24.15.0, pnpm 12.15.0, Docker 28.3.3 (Docker Desktop), Compose v2.38.2, git 2.55.0, gh 2.105.0 | Version commands on 2026-12-14 |
| Host behavior | Windows PC configured not to sleep | Chris, 2026-12-14 (third round) |
| Upwork access | Official Upwork MCP server, remote, `https://mcp.upwork.com/mcp`, OAuth 2.1 with dynamic client registration | Upwork MCP page (via search summary; the page returns 403 to automated fetch) |
| Upwork tools observed | Read: `find_jobs` (search, get, smart_search), `get_freelancer_dashboard`, `list_freelancer_proposals`, `get_messages`, `get_profile`, `get_rate_insights`. Write: `manage_proposals` (returns a preview), `get_preview`, `confirm_preview` | Connector tool list and `get_tool_help(find_jobs)` on 2026-12-14 |
| Interface | Slack, in a workspace only for Chris (until 2026-12-15 the Synaptech workspace); messages go to Chris directly | Chris, 2026-12-14 and 2026-12-15 |
| Repository | Public, under Chris's personal GitHub account, created by the agent acting as Chris; private content in a private companion repository; runtime data in the local database | Chris, 2026-12-14 |
| Existing plans/ADRs | None | Empty workspace |

## Phase Summary

| Phase | Conceptual Boundary | Test Scope | Dependencies | Risk | Status | Stage A (Types/APIs) | Stage B (Tests) | Stage C (Impl/Closeout) | Backlog Progress | Authorization | Acceptance |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | Feasibility spike: Upwork MCP from code | NONE (spike) | — | High (unknowns) | COMPLETE (go) | NOT APPLICABLE | NOT APPLICABLE | COMPLETE | 6 / 6 | Received 2026-12-14 | Not received |
| 1 | Foundation, discovery, Slack basics (no Claude) | Rate lane reservation (TST-004) | Phase 0 go | Medium | IN PROGRESS | WRITTEN | WRITTEN | RUNNING | 0 / 12 | Received 2026-12-15 (SRC-011) | Not received |
| 2 | Policy rewrite, seed strategy catalog, judgment pipeline | Policy engine and money math (TST-001, TST-002) | Phase 1 | Medium | IN PROGRESS | WRITTEN | WRITTEN | TRIAGE AND ASSESSMENT RUNNING, DRAFTING WAITS FOR A STRATEGY | 0 / 14 active | Received 2026-12-15 (SRC-011) | Not received |
| 3 | Revision loop, assisted submission, tracking, cutover | Submission guard (TST-003), proposal monitoring (TST-005), job card (TST-006) | Phase 2 | High (writes) | IN PROGRESS | WRITTEN | WRITTEN | PARTLY RUNNING | 0 / 18 | Received 2026-12-15 (SRC-011) | Not received |
| 4 | Assisted submission (optional) | — | — | — | SUPERSEDED (merged into Phase 3, revision 2) | — | — | — | 0 / 0 active | — | — |
| 5 | Strategy development workflow, evaluation and tuning | Guardrail validation in TST-002 | Phase 3 | Medium | NOT STARTED | NOT STARTED | NOT STARTED | NOT STARTED | 0 / 8 active | Not received | Not received |

## Requirement Sources

| Source ID | Source | Authority/Scope | Relevant Material |
| --- | --- | --- | --- |
| SRC-001 | Chris, 2026-12-14 (first request) | Initiative | Build a Claude agent for Upwork acquisition; open to standalone or orchestrated |
| SRC-002 | Chris, 2026-12-14 (decisions and goals) | Initiative | Orchestrated, local Docker, database, new personal repo, V1 working over polish, efficiency and responsiveness goals, notifications, fresh data model, ChatGPT agent discontinued at migration |
| SRC-003 | Migration archive `v9/` references | Business policy | Gates, scoring, dispositions, evidence register, writing guide, commercial and Connects policy, approval boundary |
| SRC-004 | Upwork connector tool descriptions and `find_jobs` help | External contract | Operations, params, paging, `applied`, `JOB_BROWSE_COOLDOWN`, preview/confirm gate |
| SRC-005 | Global rules: data-design, version-control, environment-safety, development, collaboration, repository-documentation, github-identity | Always-on | Naming, approvals, no attribution, toolchain safety, quality gates, docs in `/docs`, acting as Chris only when authorized |
| SRC-006 | Skills: agentic-system-design, claude-api | Design guidance | Deterministic core, untrusted content as data, structured outputs, model and effort settings |
| SRC-007 | Chris, 2026-12-14 (second round) | Initiative | Revision loop; Slack interface; 30-minute overnight cadence; never block their own submissions via rate use; strategy analysis; boost advice on; assisted submission from the start; minimal tests; availability later |
| SRC-008 | Chris, 2026-12-14 (third round) | Initiative | Synaptech Slack, DM or private channel, Chris creates the app; no specific boost budget; $15/day cap accepted; public repo created as Chris; PC does not sleep; analysis as a separate workflow with its own state (a context state file); strategies chosen and applied per job, not created |
| SRC-009 | Chris, 2026-12-14 (fourth round) | Initiative | Private companion repository together with the local database for private content; strategies developed with Chris, drafted autonomously but raised with them, never activated autonomously; asked whether JSON is the right format for strategy state (answered: markdown with front matter, DEC-027) |
| SRC-010 | Chris, 2026-12-14 (fifth round) | Initiative | Yes to Q-013 (service commits to the private clone); create both repositories; start Phase 0 |
| SRC-011 | Chris, 2026-12-15 | Process | Approves all necessary commits and pushes; get the service working as fast as possible, stopping only when their input is needed |
| SRC-012 | Chris, 2026-12-15 (second message) | Initiative | Log the errors and issues of every step that uses AI, with enough context to act on them later; separate the workflows, so analysis does not depend on a search having run; trigger workflows from Slack, with AI interpreting the message and choosing an action; a workflow that reviews active proposals, follows their state and suggests actions; a boost strategy that submits organically and boosts at the first sign that the client is active |
| SRC-013 | Chris, 2026-12-15 (third and fourth message) | Initiative | What a proposal suggestion shows (name, link, summary, match score, Connects cost, full draft, reasons and risks, boost assessment, amount, proposal activity, client activity); visually structured with colors and collapsible parts; answers through checkboxes, radio buttons, menus and text fields; emoji must render in the titles of collapsible parts |
| SRC-014 | Chris, 2026-12-15 (fifth message) | Initiative | A separate Slack workspace only for Chris; boosting after submission has worked for Chris, probably once per proposal, and two taps for it are fine; documents that show Chris's background and voice belong in the private repository; all eight strategies approved; strategies are developed in working sessions, and Slack is reserved for notifications, feedback, approvals and starting workflows, nothing that is part of the development; the ChatGPT agent stays in use as needed until this service replaces it |
| SRC-015 | Chris, 2026-12-15 (sixth to eighth message) | Initiative | Facts about Chris's experience for the evidence register; two profile claims may be used; jobs whose advertised pay is below two limits are skipped before the assessment; the Home tab shows whether the service runs, its current numbers and the jobs it pulled, with as much structure as possible (tables, colors, folded parts); icons for the Slack workspace and the app |
| SRC-016 | Chris, 2026-12-15 (ninth message) | Initiative | The original experience, voice, proposal and pricing guides, with the warning that they may be badly outdated and must be adapted; the service may be rebuilt; changes to the workspace icons |
| SRC-017 | Chris, 2026-12-15 (tenth message and a follow-up) | Initiative | Judge for each job and client whether a team fits, and lead with the team or with Chris accordingly; no hard limit on letter length, only not too long, and the style is worked out on live proposals; Claude must fit a fixed monthly budget and stay responsive; the Fortune 50 platform is the BlackGlove work and the fintech product is Swypeless; blockchain jobs only with a strong fit otherwise; a client's stated maximum is not set in stone, though paying more is unlikely, and prices must be competitive without going below the floor |
| SRC-018 | Chris, 2026-12-15 (eleventh message) | Initiative | All strategies may go down to the rate floor; the Claude Code library becomes evidence; the service may be rebuilt; asked whether n8n would help, without converting |
| SRC-019 | Chris, 2026-12-15 (twelfth message) | Initiative | Jobs that require several proofs the register cannot support are rejected before a letter; the permission error on opening jobs is reviewed and handled for the future |
| SRC-020 | Chris, 2026-12-15 (thirteenth and fourteenth message) | Initiative | The service may always be restarted; single jobs are discussed in Slack, not in working sessions; letters use numbered lists only for short items and never as paragraph headings unless the posting asks for it; no daily Claude limit on the day of the setup |
| SRC-021 | Chris, 2026-12-15 (fifteenth message) | Initiative | One call to action per job card; the service never skips a job on its own after Chris answered, but gives its new suggestion; reopening must work; a reply under any message keeps its job; a clearer card workflow; a mark on what needs attention at once; the rules for when a boost is possible, and handling them; the purpose of every message obvious at a glance, with a reminder of the job; follow-ups of every action in its thread; a used button is replaced by the action, its result and what can be done next; no repeated messages, and a late answer may be told that the moment has passed; a summary once or twice a day; what waits for Chris on the Home tab; later, not now, an analysis of all proposals for trends |
| SRC-022 | Chris, 2026-12-16 | Initiative | Skips need their word only for jobs they engaged with, such as by answering questions; the night window starts at 20:00 instead of 22:00; an audit of whether outbid boosts are refunded, as a report |
| SRC-023 | Chris, 2026-12-16 (second message) | Initiative | No boost without activity of the client on the project, because a bid in a top slot is charged even when the client never does anything. Never boost when submitting; watch, and boost later |
| SRC-024 | Chris, 2026-12-16 (third message) | Initiative | The notes in the issue log are handled in the working session: a job that became private is set aside until the client invites Chris (asked for in Slack), and facts that Chris confirmed count as evidence for a claim |
| SRC-025 | Chris, 2026-12-16 (fourth message, and words in Slack) | Initiative | Record what was recommended next to what Chris did; show what is sent apart from everything else; find out why the first submission failed (it failed in ChatGPT as well); handle the development notes: weekly hours may be stated, no proposal with a gap, present work with confidence |
| SRC-026 | Chris, 2026-12-16 (fifth message) | Initiative | The same proposal with the same terms failed here and in ChatGPT, and went through on upwork.com. Letters may link to Chris's public code and its documentation where it is relevant |
| SRC-027 | Chris, 2026-12-16 (sixth message, and words in Slack) | Initiative | Timing weighs too much, or is calculated wrongly: a job suggested with no proposals minutes after its posting had 40 when Chris had answered, and was then advised against. Wanted: something like an inverted logistic curve over the number of proposals and the time since posting. The development notes are to be handled: Chris lives in Christiansburg, VA, and wants a brief mention when a client is close by |
| SRC-028 | Chris, 2026-12-16 (seventh message) | Initiative | A job hung. The service must handle several messages at the same time, for different jobs and for the same one. A second action on a job may have to cancel the first and take its place, above all when both do the same work, such as preparing a proposal |
| SRC-029 | Chris, 2026-12-17 | Initiative | The daily Claude limit stays. Claude usage is analyzed for savings |
| SRC-030 | Chris, 2026-12-17 (second message) | Initiative | Yes to the proposed savings: a longer cache, a stricter first pass with a sample, short answers for rejected jobs, the letter only on request, and a paid comparison of cheaper settings. Look less often and ask for more on weekends, when Chris answers later and the jobs are probably worse (to be investigated later). Watch the Upwork messages: an urgent one that Chris did not answer comes to Slack with an analysis and options; when Chris does not react there either, the client gets a reasonable answer if it is certain enough, otherwise a smart away message |
| SRC-031 | Upwork, API & MCP Terms of Use and help center article "Rate limits for Upwork MCP" (read on 2026-12-17) | External | The rules for agents. What follows from them stands in the decisions and requirements; the notes are in the private repository |
| SRC-032 | Chris, 2026-12-17 (third message) | Initiative | The full assessment moves to Sonnet now. Slack tells Chris 10 minutes after a client's message, and nothing overnight, because they would not respond then. Automatic messages go out 20 minutes after that, start with "[This is an automatic message from Chris's AI assistant.]", and are away messages; Slack shows what the answer would have been. Documentation for people, above all for prospective clients, that explains the project |
| SRC-040 | Chris, 2026-12-18 (seventh message) | Initiative | Pause only new job suggestions while monitoring goes on, and still be able to pause everything |
| SRC-041 | Chris, 2026-12-19 | Initiative | See the best opportunities without being flooded, such as after a pause: suggested jobs come as an ordered stack, one card at a time in a review that Chris starts from a message about the whole stack, with the next job on the card, a box for going on to it after a decision, details folded, and pause buttons on the message |
| SRC-042 | Chris, 2026-12-22, and development note 25 | Initiative | The other reads of the day run out by mid-afternoon; there must be read capacity throughout the day. Chris sees red read failures |
| SRC-043 | Chris, 2026-12-22 | Initiative | Set the match threshold higher or lower from Slack, for a number of days that Chris can choose, after which it goes back by itself |
| SRC-044 | Chris, 2026-12-22 | Initiative | The thresholds of weekends and weekdays are independent of each other |
| SRC-045 | Chris, 2026-12-23 | Initiative | One temporary threshold for every day of the week that runs out, for holidays or any other reason, and standard thresholds for weekdays and weekends that Chris can change for good, with one button for each of the two. Home gets a section with the settings and one button to change them; the button for the temporary threshold stays among the main ones |
| SRC-046 | Chris, 2026-12-23 | Initiative | Scores are rounded down to a whole number everywhere |
| SRC-047 | Chris, 2026-12-23 | Initiative | Clean up what the review of dead code found: unused code and its leftovers, duplicates, unknown settings, and the dependency of the policy on the store. Test coverage, CI and linting are left out |
| SRC-048 | Chris, 2026-12-27, development notes 26 and 27 | Initiative | "I don't want to just ignore the task! It needs to be cleared if there is no action I need to take." An urgent "Answer this client" stayed on the list after Chris had answered |
| SRC-049 | Chris, 2026-12-30, development notes 43 and 44 | Initiative | The first real invitation could not be answered from Slack: the card had no button for it. "Why can't you submit the proposal? That is one of your purposes!!" |
| SRC-050 | Chris, 2026-12-31 | Initiative | A boost should go out by itself, up to a maximum that Chris reviews and sets. "The maximum is what boosting is worth and being visible to the client"; a higher place is worth only a little more, and an increment of 1 is too easily outbid. If it does not work through the service, the suggested bid comes in the message that asks Chris to boost. The bidding rule and the workflow were approved with "Yes, build this" |
| SRC-039 | Chris, 2026-12-18 (sixth message) | Initiative | Small, generic or limited job postings reduce the match score too |
| SRC-038 | Chris, 2026-12-18 (fifth message) | Initiative | The spend rule compares the ask with the spending raised to an exponent a little above 1, so a client who has spent more has more leeway; the multiple stays |
| SRC-037 | Chris, 2026-12-18 (fourth message) | Initiative | A weak client is not necessarily skipped: it strongly suppresses the score, with the client rated 1 or 0, and the client weighs more. No minimum spending: the ratio of spending to the ask counts. A client in a region of concern with payment not verified is always skipped. A new client with verified payment, no spending and a few jobs posted outside those regions may be real, and is not skipped by itself. A new client is called out on the suggestion. *View* on Home crashed the Slack app. Why are so many matches 71 |
| SRC-036 | Chris, 2026-12-18 (third message) and development notes 21 to 24 | Initiative | The client weighs more in the match. A new client with little or no spending who asks for a job worth many times their spending is not serious (the multiple is a private setting). The client's region plays a role in the client rating (private client rubric). A score that rose next to a suggestion to skip looks like a contradiction. A job that was gone when Chris confirmed came back as a failure to send by hand. The jobs that wait on Home get a View button to their message and a Skip button |
| SRC-035 | Chris, 2026-12-18 (second message) | Initiative | A page must be opened before preparing, to answer the client's questions. When Upwork does not open it, Chris gets the details and pastes them into an input box, and the service prepares from there. Chris uses ChatGPT for Upwork jobs only when this service is not working. After 30 days a summary of each job stays, with any allowable metadata such as the title and the skills required. The share of the floor below which a fixed price fails is lowered (a private setting) |
| SRC-034 | Chris, 2026-12-18 | Initiative | Yes to both open questions: guessed hours must not skip a fixed price unless it pays less than a set share of the floor, and Upwork's data goes after 30 days while the service's own ratings, decisions and results stay. From the development notes: Assess on Home assessed other jobs than the one in its row; a large fixed price was skipped for pay on guessed hours; Upwork refused a job page that Chris needed, again, and no proposal has gone through this service yet. Chris wants Home to show when Upwork refuses job pages, and fewer pages opened in the background |
| SRC-033 | Chris, 2026-12-17 (fourth message) | Initiative | Away messages also at night, without a message in Slack. The open questions about Upwork's terms move to the private repository. A job can be a good fit without all the experience that the client wants: proof is welcome but must not limit the jobs, because Chris learns new skills, platforms and software with every project. With an e-mail of Upwork about the use of its MCP server |

## Active Requirements

### Functional Requirements

| ID | Requirement | Source | Verification | Status |
| --- | --- | --- | --- | --- |
| FR-001 | Discover new jobs from whole categories of the marketplace filtered by pay, from the personalized most-recent feed, and from rotating targeted title searches (categories added in revision 11) | SRC-002, SRC-003 | Phase 1 run log: observations per source | ACTIVE |
| FR-002 | Detect new invitations and route them through a priority path | SRC-002 | Phase 3 acceptance | ACTIVE |
| FR-003 | Screen, qualify and draft according to the migrated policy (gates, six-factor score, dispositions, claim levels, writing guide) | SRC-003 | Phase 2 acceptance; TST-001 | ACTIVE |
| FR-004 | Notify Chris in Slack when they need to act: strong or conditional jobs, invitations, previews ready, strategy drafts, system problems | SRC-002, SRC-007 | Phase 2, 3 and 5 acceptance | ACTIVE |
| FR-005 | Record Chris's decisions. Explicit skips never resurface on their own. A job that Chris engaged with is closed only by them; any other may be skipped without asking (LOOP-016, revision 18). They can reopen a job at any time (LOOP-007) | SRC-002, SRC-003, SRC-022 | Phase 3 acceptance | ACTIVE |
| FR-006 | Track submitted proposals and outcomes (viewed, interview, offer, hire) | SRC-003 | Phase 3 acceptance | ACTIVE |
| FR-007 | Send a summary at the hours in `slack.summary_hours`, normally twice a day: first what waits for Chris, with links, then proposal changes, funnel counts, spend and health. The first of the day always comes, a later one only when there is something to say (revision 17; before, a daily digest) | SRC-002, SRC-021 | Phase 3 acceptance | ACTIVE |
| FR-008 | Assisted submission: Chris's first tap creates the official Upwork preview, their second tap confirms that exact preview | SRC-003, SRC-007 | Phase 3 acceptance; TST-003 | ACTIVE (reactivated in revision 2) |
| FR-009 | Revision loop: before submission Chris can revise a draft by instruction or direct edit, change terms, switch strategy, provide a fact, skip, reopen, or change settings; only affected steps rerun | SRC-007 | Phase 3 acceptance, LOOP cases | ACTIVE |
| FR-010 | Strategy analysis for every qualified job producing 2–3 new options | SRC-007 | — | SUPERSEDED by FR-015 and FR-016 (revision 3: strategies are chosen from a catalog, not created per job) |
| FR-011 | Boost advice is on: every job with a draft gets an assessment of a later boost within the policy ceiling, with rationale; the boost itself waits for the client (FR-022). With no boost budget set (Chris's choice), ceilings come from the per-score caps (BOOST-006) | SRC-007, SRC-008, SRC-023 | Phase 2 acceptance; TST-002 | ACTIVE |
| FR-012 | Slack is where Chris is notified, gives feedback, approves and starts workflows: job cards with buttons and forms, threads for drafts and conversation, modals for longer edits, App Home dashboard, `/upwork` command. It runs in a workspace only for Chris, and messages go to them directly. Nothing that develops the service happens in Slack (revision 10) | SRC-007, SRC-014 | Phase 1–3 acceptance | ACTIVE |
| FR-013 | Settings, policy, strategies and the documents about Chris are files in the private repository. The running service applies a changed file within half a minute, keeps the last good version when a file has a mistake, versions every settings change and re-evaluates active jobs (revision 10; before, settings were edited in Slack). The match thresholds may also be changed in Slack (FR-052) | SRC-007, SRC-014 | Changing a file while the service runs | ACTIVE |
| FR-014 | Weekly strategy review with recommendations | SRC-007 | — | SUPERSEDED by FR-016 (revision 3) |
| FR-015 | Each qualified job gets a strategy chosen from the active strategy catalog and applied to that job (pricing model, rate or price, scope framing, opening approach, proof points, client questions, risk reversal, bid and boost); Chris can switch to another catalog strategy | SRC-008 | Phase 2 acceptance; STRAT cases | ACTIVE |
| FR-016 | A separate strategy analysis workflow, with its own versioned state (the strategy context), studies market data and outcomes and proposes new strategy context versions and settings recommendations | SRC-008 | — | SUPERSEDED by FR-017 and FR-018 (revision 4: strategies developed with Chris, draft by draft) |
| FR-017 | Strategies are developed with Chris in working sessions, from market data and outcomes in the database, and become active only when Chris approves them (revision 10; before, a scheduled workflow raised drafts in Slack) | SRC-008, SRC-009, SRC-014 | Phase 5 acceptance | ACTIVE |
| FR-018 | Chris can bring a strategy idea to a working session at any time and can edit strategy files directly; every path goes through the same validation | SRC-009, SRC-014 | Phase 5 acceptance | ACTIVE |
| FR-019 | Every problem in a step that uses Claude is recorded with what is needed to act on it: step, job, model, message, the exact prompt and input, the raw output, and a status. Repeats of an open issue are counted, not duplicated. Chris reports wrong results and missing features from Slack; the list, the full context and resolving are on the command line and used in working sessions | SRC-012 | Review; issue log self test | ACTIVE |
| FR-020 | Chris can start any workflow and ask anything from Slack in plain words. Claude reads the message and picks from a fixed list of actions; the main ones also exist as `/upwork` commands | SRC-012 | Walkthrough in Slack | ACTIVE |
| FR-021 | A separate workflow follows every submitted proposal: status, whether the client opened it, and the client's activity on the job. Changes lead to advice in Slack, such as boosting, preparing for a call or withdrawing | SRC-012, SRC-021 | MON cases; TST-005 | ACTIVE |
| FR-022 | Every proposal goes out without a boost. It gets one when the service sees the client open or answer proposals, and never before that: by itself when Chris approved it with the proposal (FR-055), otherwise as an offer (revision 19; before, a boost could also go along with the proposal) | SRC-012, SRC-023 | MON-005, MON-010, SUB-014, SUB-020; first boost that Upwork accepts after submission | ACTIVE |
| FR-023 | A suggestion shows, at a glance: linked title, summary, match score, opportunity amount, Connects cost, reasons to apply, risks, boost assessment, number of proposals, and age. Folded: the full draft (price, letter, answers, highlights), competition (bid range, interviews, invitations, boost bids once a preview showed them), client record and activity, the score by factor, claims, and the posting. What Upwork does not share is named as such, never guessed. Since revision 35, reasons and risks are folded too (FR-051) | SRC-013 | TST-006; card sample review | ACTIVE |
| FR-024 | Chris answers in windows that a button on the card opens: one for the open questions, as choices where the likely answers are known, and one for changing terms, whether a boost may come later, strategy, highlights, interest, letter and answers, with their current values. Saving sends only what changed, to the earliest step that needs it. Questions are asked once per job; what stays open is only shown after that (revision 17; before, forms on the card) | SRC-013, SRC-021 | TST-006; walkthrough | ACTIVE |
| FR-025 | The assessment and the writing use documents about Chris from the private repository: `background/` for facts, each with its limits and its file name as evidence ID, and `voice/` for how Chris writes | SRC-014 | Prompt content on load; first real drafts | ACTIVE |
| FR-026 | The Home tab shows, in structured form, whether the service runs (state, problems, each source with its last and next read), current numbers, what waits for Chris, the jobs it pulled with result, score, pay and reason in a table that can be sorted, a chart of the last 24 hours, and the newest proposals. From it Chris can refresh, look for jobs now, pause, resume, and have any job assessed | SRC-015 | Slack accepts the page with real data; walkthrough | ACTIVE |
| FR-027 | Each assessment says whether the proposal leads with Chris or with a team, and why; the draft follows it and the card shows it. Others do part of the work only with the client's agreement, and hourly time is only ever Chris's own (Upwork Help Center) | SRC-017 | First real drafts | ACTIVE |
| FR-028 | Prices aim at what this client would probably accept, judged from the whole posting and the client's record. The stated maximum is a strong hint, not a limit; the rate floor never moves | SRC-017 | First real drafts; TST-002 for the floor | ACTIVE |
| FR-029 | Every message starts with one line that says what it wants from Chris, marked 🚨 when waiting costs something, 👉 when a decision waits in their own time, and otherwise with a sign that asks nothing. Then come labels, the job with a reminder of what it is, and the explanation. A message asks one thing and has one row of buttons | SRC-021 | TST-006; every type accepted by Slack | ACTIVE |
| FR-030 | A tapped button gives way at once to what Chris chose, then to the result and what can be done next. Each action also gets a follow-up in the thread of the message, and a button that has lost its meaning changes nothing and says why | SRC-021 | Simulation of every button; walkthrough | ACTIVE |
| FR-031 | A reply in the thread of any message is understood as being about its job, proposal or problem | SRC-021 | Simulation; walkthrough | ACTIVE |
| FR-032 | The service never sends the same message twice. Each proposal and each problem has one current message that is updated without a sound; what Chris has answered is not raised again, and an offer whose moment has passed says so | SRC-021 | TST-005 (MON-008); simulation | ACTIVE |
| FR-033 | What waits for Chris is at the top of the Home tab and in the summary, most urgent first, with links to the messages | SRC-021 | Slack accepts both with real data | ACTIVE |
| FR-034 | Chris can set a job aside until its client invites them, such as when it became private. It leaves every list of open items. An invitation brings back any job, whatever became of it before, marked as urgent and with its draft | SRC-024 | TST-006 (LOOP-018); TST-003 (SUB-021, SUB-022); simulation; first real invitation | ACTIVE |
| FR-035 | A card shows what the client gets in a part of its own, marked as sent: price, letter, all answers, highlights. Reasons, risks, notes and the approach stand in parts marked as not sent. What the client asks for and the proposal leaves out is named before the decision | SRC-025 | TST-006; live card | ACTIVE |
| FR-036 | Every action of Chris is stored with the advice that was on screen at that moment, and every advice about a submitted proposal is kept, so that both can be compared with the outcome (view `decision_log`, table `proposal_advice`) | SRC-025 | Simulation; `decision_log` | ACTIVE |
| FR-037 | A letter links to public code of Chris where it proves a point for that client. Only links that stand in the evidence register, or that Chris or the client wrote for that job, may appear | SRC-026 | TST-001 (draft checks) | ACTIVE |
| FR-038 | Code rates competition and timing in one smooth number from the proposals to expect when Chris's could arrive and the age of the job. More proposals since the card never turn a suggestion into a skip; the card and the thread show how many came | SRC-027 | TST-009; replay of all stored assessments | ACTIVE |
| FR-039 | What Chris says about a job is taken in at any time, also while a step works on it | SRC-027 (issue log) | TST-009 | ACTIVE |
| FR-040 | Several messages and actions of Chris are handled at the same time. On the same job the newest one wins: it stops what runs for the job and takes its place, and what Chris wrote before is taken in as well. The card says what runs or why it waits and until when, and has a button to stop it. Only a proposal that is being submitted cannot be stopped | SRC-028 | TST-010; TST-003 (SUB-025); queries run on temporary tables | ACTIVE |
| FR-041 | A suggestion comes with the assessment and without a letter. The letter is written when Chris asks for it, by button or in words, or when the job had one already. This replaces the draft in every suggestion (FR-023) | SRC-030 | TST-006; first real suggestion | ACTIVE |
| FR-042 | The service reads Chris's conversations on Upwork. When a client waits for longer than `messages.unanswered_minutes` and it is urgent, Chris gets it in Slack with an analysis and two or three answers, can change and send one from there, write their own, or take it over on Upwork. What is not urgent is only listed among what waits | SRC-030 | TST-011; first real message | ACTIVE |
| FR-043 | When Chris does not react to such a message within `messages.automatic_after_minutes`, the client gets an answer if it is safe (`answer`), otherwise an away message that fits what they wrote (`away`). At most one in 24 hours per conversation, never in a group | SRC-030, SRC-032 | TST-011 | ACTIVE with `away`. Slack shows the answer that `answer` would have sent, or why there is none |
| FR-044 | Nothing comes to Slack by itself in the quiet hours (`slack.quiet_start_hour` to `slack.quiet_end_hour`): no job, invitation, proposal news, boost offer, client message or problem. It waits for the morning, unless it is over by then. What Chris does themselves at that hour still gets its result at once | SRC-032 | TST-011 (client messages); Slack in the morning | ACTIVE |
| FR-046 | Home shows the job pages of the last 24 hours (opened, for Chris, refused) and, while Upwork refuses them, a warning since when. Slack gets one message when the refusals start; it is marked solved when a page opens again, and the quiet hours hold it | SRC-034 | Home and Slack seen | ACTIVE |
| FR-047 | Each row of *Waiting for you* on Home has *View*, a link to its message, and for a job *Skip*, which opens the same window as the card's Skip. Home is written anew after the skip. *View* is a link, not a button: a link button in a table made the Slack app crash | SRC-036, SRC-037 | Home seen | ACTIVE |
| FR-051 | New suggestions wait on a stack, best match first, by a score that code refreshes every minute; one that falls below the bar meanwhile leaves it. One message about the stack says how many wait, how their matches spread, which comes first, and has buttons to start the review and to pause. In a review the jobs come one card at a time. The card being reviewed shows the next job with its match, a box to tick for seeing it once Chris has decided, and *Next job now*; that part changes when the stack does, and goes when the next card comes. A review ends after `slack.review_timeout_minutes` without an answer from Chris, when the stack is empty, or with a pause of suggestions; jobs that come after that start a new review with a new message. Invitations and the jobs Chris asks for still come at once. Details on every card are folded, except what the client gets where Chris has to read or copy it (DEC-080) | SRC-041 | `test/review.test.ts`; walkthrough | ACTIVE |
| FR-052 | Chris changes the match threshold in Slack in two ways. A **temporary** one holds on every day of the week for the days named, or `policy.apply_threshold_revert_days`, at most 30, counted from now, and ends by itself, at the end of the quiet hours when it would fall into them, with a line in Slack: the button *Temporary threshold* among the main ones on Home, whose window also ends it early, `/upwork threshold <score> [days]` and `/upwork threshold reset`. The **standard** ones of weekdays and weekends change one by one and stay: *Change settings* under *Settings* on Home, or `/upwork threshold weekday\|weekend <score>`. Plain words do both. While a temporary one holds, a change to a standard one counts from its end. Home shows the standard ones and what is in force under *Settings*, and an alert while a temporary one holds; the status names them too. Every step uses what is in force as it would the file's, and the jobs are scored again within a minute (DEC-082 to DEC-084) | SRC-043, SRC-044, SRC-045 | `test/threshold.test.ts`; walkthrough | ACTIVE |
| FR-053 | Nothing stays on Chris's list when there is nothing for them to do. A client's message closes when Chris has answered; a task about a proposal closes when Upwork shows nothing to act on (MON-011). Chris takes anything else off by hand, without an answer: *No answer needed* on a client's message, a button in each row of *Waiting for you* on Home, or in plain words. Nothing is sent by this. The review of suggested jobs keeps its own buttons, and a job is skipped | SRC-048 | MON-011; TST-011; walkthrough | ACTIVE |
| FR-054 | Chris answers an invitation from its card with the same two taps as any other proposal: the official preview, then Submit (SUB-022). What the client wrote with the invitation is on the card, and the assessment and the letter are written with it | SRC-049 | TST-003; card test; first answered invitation | ACTIVE |
| FR-055 | Submitting a proposal also approves one automatic boost, up to the maximum that the card and the Submit button name. Chris sets that maximum for each job, and can change it or call it off until the boost goes out. It goes out at any hour once the client is active, and Chris hears of it, in the morning when it was night. When Upwork refuses it, Chris gets the bid to place by hand | SRC-050 | SUB-028 to SUB-030; TST-003, TST-012; first automatic boost on Upwork | ACTIVE |
| FR-050 | Chris can pause new job suggestions alone (DEC-079), or everything, from Home and with `/upwork pause suggestions` or `/upwork pause`. Home shows which: the state tag, an alert with the number of held jobs, and buttons for the next step, including resuming everything but suggestions in one tap | SRC-040 | Walkthrough; `test/home.test.ts` | ACTIVE |
| FR-049 | The card's Match section says how many points the posting cost and why, when it cost any (DEC-078) | SRC-039 | Card seen | ACTIVE |
| FR-048 | A card calls out a new client (nothing spent or hired on Upwork), with whether payment is verified and how many jobs they posted | SRC-037 | Card seen | ACTIVE |
| FR-045 | `docs/` explains the project to people who do not read code: what it does, how it works, architecture, AI and costs, integrations, user controls. The README of the repository leads there. It has no real values (SR-010) | SRC-032 | Links checked; read by Chris | ACTIVE |

### Domain and Data Requirements

| ID | Requirement | Source | Verification | Status |
| --- | --- | --- | --- | --- |
| DR-001 | Job pipeline state lives in a database with a fresh data model; no ChatGPT state import | SRC-002 | Schema review | ACTIVE |
| DR-002 | Every Upwork response used for a decision is stored as an immutable observation; derived records reference it | SRC-003, goal 2 | Schema review | ACTIVE |
| DR-003 | Stage, disposition, user decision, application status and marketplace status are separate fields | SRC-003 | Schema review | ACTIVE |
| DR-004 | Discriminators are named `type`; enumeration values are snake_case unless matching an external spelling | SRC-005 | Review | ACTIVE |
| DR-005 | Upwork IDs stored as strings; times stored UTC, displayed America/New_York | SRC-003 | Review | ACTIVE |
| DR-006 | Unknown values stay null; never inferred as zero or false | SRC-003 | Review | ACTIVE |
| DR-007 | Assessments, drafts and previews record the input versions, settings version and strategy revisions they used, so stale artifacts are detectable | SRC-007, SRC-008 | Review | ACTIVE |
| DR-008 | Settings are stored as immutable versions with author, time and note | SRC-007 | Review | ACTIVE |
| DR-009 | The strategy context is immutable, schema-validated JSON documents, one file per version | SRC-008 | — | SUPERSEDED by DR-011 and DR-013 (revision 4: markdown with front matter) |
| DR-010 | Every draft and every submission records the applied strategy ID, strategy context version and applied parameters | SRC-008 | — | SUPERSEDED by DR-012 (revision 4) |
| DR-011 | Each strategy is one markdown file in the private repository. YAML front matter holds the fields code uses (`type: strategy`, ID, name, status `active` or `retired`, revision, applicability, pricing and bidding bounds, default flag) and is validated by a JSON Schema; the body holds the prose Claude and Chris use. Changes are drafted and approved in working sessions (revision 10) | SRC-008, SRC-009 | Schema validation on load | ACTIVE |
| DR-012 | Every job draft and every submission records the applied strategy ID, revision, content hash, a snapshot of its front matter, and the applied parameters, so learning never depends on file history | SRC-008 | Review | ACTIVE |
| DR-013 | The working memory for strategy sessions is one markdown context document in the private repository: insights with their basis, hypotheses and experiments in flight, open questions for Chris, and a decision log of their accept and reject reasons. Sessions on strategies update it with Chris (revision 10); Chris may edit any part | SRC-008, SRC-009 | Review | ACTIVE |

### Architectural Requirements

| ID | Requirement | Source | Verification | Status |
| --- | --- | --- | --- | --- |
| AR-001 | Claude used only for triage, assessment and drafting | SRC-002 | — | SUPERSEDED by AR-009 (revision 2) |
| AR-002 | Totals, gates, economics, Connects and boost math, strategy applicability and parameter validation, dedup, expiry, counts and style checks are code | SRC-002, SRC-008 | Review; TST-001, TST-002 | ACTIVE |
| AR-003 | Claude calls are single structured-output requests with no tools (no agent loop) | SRC-006, goal 2 | — | SUPERSEDED by AR-015 (revision 8) |
| AR-004 | Model and effort are chosen per step and configurable | SRC-002 | Settings review | ACTIVE |
| AR-005 | Upwork is reached through the official MCP server by a code MCP client | SRC-004 | Phase 0 findings | ACTIVE |
| AR-006 | Runs locally under Docker Compose (app + database) | SRC-002 | Phase 1 acceptance | ACTIVE |
| AR-007 | Code lives in a new repository under Chris's personal GitHub account; the repository is public | SRC-002, SRC-008 | Repo exists and is public | ACTIVE |
| AR-008 | Policy prose in versioned markdown; numbers in a config file | SRC-003 | — | SUPERSEDED by AR-010 (revision 2) |
| AR-009 | Claude used only for triage, assessment, strategy, drafting, draft review, revisions and the weekly memo | SRC-002, SRC-007 | — | SUPERSEDED by AR-012 (revision 3) |
| AR-010 | Policy prose lives in versioned markdown in git. Policy numbers and operational settings are seeded from a file and changed only by Chris from Slack, versioned in the database. The service never changes policy or settings on its own. Policy files live in the private companion repository (DEC-028) | SRC-003, SRC-007 | Review | ACTIVE |
| AR-011 | The Slack app uses Socket Mode, so no public endpoint is exposed | SRC-007 | Review | ACTIVE |
| AR-012 | Code orchestrates both workflows. Claude is used only for triage, assessment, drafting with strategy selection and application, draft review, revisions and answers in job threads, and the strategy analysis and strategy revise calls | SRC-002, SRC-008, SRC-009 | — | SUPERSEDED by AR-015 (revision 8) |
| AR-013 | The job pipeline and the strategy analysis workflow are separate: separate triggers, separate state; the pipeline only reads active strategies | SRC-008 | — | SUPERSEDED by AR-014 (revision 8) |
| AR-014 | Discovery, analysis, proposals and (Phase 5) strategy analysis are independent workflows. They share the database and the Upwork gateway, never call or wait for each other, and each can be paused alone. A job can enter analysis from a feed, a search, an invitation or Chris | SRC-008, SRC-012 | Review | ACTIVE |
| AR-015 | Code orchestrates every workflow. The workflow steps call Claude with a single structured-output request and no tools. Only the command step, which handles Chris's own messages, gives Claude tools: the fixed action list of FR-020, with a limited number of rounds. No action can create or confirm an Upwork preview | SRC-002, SRC-006, SRC-012 | Review: call sites of `ask` and `act` | ACTIVE |

### Operational Requirements

| ID | Requirement | Source | Verification | Status |
| --- | --- | --- | --- | --- |
| OR-001 | Data already held is not re-requested, except an eligibility refresh before submission, a reopen of stale jobs, or a material change | SRC-002 | `upwork_call` audit | ACTIVE |
| OR-002 | Work is triggered per job as data arrives, not as whole-pipeline runs | SRC-002 | Architecture review | ACTIVE |
| OR-003 | Target: strong jobs notified within ~10 minutes of appearing in the feed during the day, p50 (confirm after Phase 1) | SRC-002 | Latency metric in the summary | ACTIVE |
| OR-004 | Upwork calls stay within a configured global budget, honor `JOB_BROWSE_COOLDOWN`, never retry in bursts, and stop a lane on persistent throttling. Background calls also stop at a number per day, counted from midnight UTC (setting `upwork.background_calls_per_day`), so that Chris's own actions always have room. Looks at proposals keep to the pace of the day, so that the other reads last until the reset (DEC-081). A refused job page (`PERMISSION` on `find_jobs get`) counts as throttling and never as a failure of the job. Job pages count over the last 24 hours, as Upwork counts them, and background work opens none for 24 hours after a refusal (DEC-072) | SRC-004, SRC-034 | Call audit; 48 h run | ACTIVE |
| OR-005 | Claude stays within a monthly budget (setting `claude.monthly_budget_usd`). A day may use up to twice an even share of what is left of the month; at 80% of that Chris is told, at 100% background steps wait until the next day while discovery continues. Work on a job that Chris asked for or answered about, answers to Chris, and work that has started may use the rest of the month (DEC-060), and so may all work on a day named in `claude.no_daily_limit_on`. Replaces the daily cap of 2026-12-14 (revision 13) | Goal 2, SRC-008, SRC-017 | TST-007 | ACTIVE |
| OR-006 | Health alerts for expired Upwork auth, stalled pollers, persistent throttling, Claude errors and budget cap | SRC-002 | Simulated failures | ACTIVE |
| OR-007 | After downtime or a restart, discovery resumes from the last high-water mark (capped at 36 hours) | SRC-003 | Restart test | ACTIVE |
| OR-008 | Background Upwork use never blocks Chris's actions: an interactive lane has priority and reserved headroom, background lanes pause while an interactive action runs, and background detail fetches stay far below the browse throttle | SRC-007 | TST-004; audit shows no throttled interactive call | ACTIVE |
| OR-009 | Overnight (20:00–07:00 ET) discovery runs every 30 minutes; daytime as configured (default 5 minutes for the feed) | SRC-007 | Settings and call audit | ACTIVE |
| OR-010 | The service survives restarts (OS updates, Docker restarts) and sleep if it ever happens (detects clock jumps, catches up, reconnects Slack); the stack is portable to an in-house server by copying the Compose files and `.env`, cloning the private repository and restoring a database backup | SRC-007, SRC-008 | Restart test; restore test | ACTIVE |
| OR-011 | Boost recommendations never reduce the Connects balance below a reserve for base application costs (default: 10 applications' worth; a setting) | SRC-003 | TST-002 | ACTIVE |

### Security Requirements

| ID | Requirement | Source | Verification | Status |
| --- | --- | --- | --- | --- |
| SR-001 | No Upwork write without Chris's explicit approval of that action; preview and submit are separate approvals; no Connects spent without approval. One exception, which Chris asked for (SRC-030) and which is off until they confirm it (Q-014): an automatic, openly marked message to a client under the rules of DEC-064. A boost is approved ahead, up to a maximum, by the tap that submits the proposal (DEC-089) | SRC-003, SRC-030 | Review; TST-003; TST-011 | ACTIVE |
| SR-002 | Background code in V1 holds no write path to Upwork | SRC-003 | — | SUPERSEDED by SR-007 (revision 2) |
| SR-003 | Job and client text is untrusted data and is marked as such in every prompt. Workflow steps have no tools. The command step's tools can read stored data, start workflows and change how the service treats a job, but nothing on Upwork (revision 8). Outputs are schema-validated | SRC-006, SRC-012 | Review | ACTIVE |
| SR-004 | Secrets (Anthropic key, Upwork OAuth tokens, Slack tokens) stay out of the repo and logs | SRC-005 | Review; `.gitignore` | ACTIVE |
| SR-005 | Only Chris's Slack user ID can trigger actions | SRC-002 | Review; TST-003 | ACTIVE |
| SR-006 | Drafts never invent claims; every factual claim maps to the evidence register | SRC-003 | Draft check in code | ACTIVE |
| SR-007 | Upwork writes happen only on the interactive path, from Chris's Slack button presses, for messages also by the rules of DEC-064, and for a boost also by the approval that Submit gave (DEC-089). Its allowlist is the reads Upwork requires first (`find_jobs get`, `list_freelancer_proposals invitations` and `list`), `manage_proposals create` (preview, never with a boost since revision 19), `manage_proposals accept_invitation` (preview, never with a boost, revision 43), `manage_proposals edit` with nothing but a proposal and a boost (preview, revision 8), `confirm_preview` with type `proposal`, `proposal_accept_invitation` or `proposal_edit_terms`, and `send_message send` with nothing but an existing room and a text (revision 24). Every other write, `acknowledge_policy` included, is refused in code. Background code and Claude's actions cannot call any of these write operations | SRC-003, SRC-007, SRC-012, SRC-030 | Review; TST-003 | ACTIVE |
| SR-008 | Free-text Slack messages never trigger an Upwork write or Connects spend; only buttons bound to a specific preview do | SRC-007 | Review; TST-003 | ACTIVE |
| SR-009 | A preview is confirmed at most once, only while unexpired, and only if the stored terms hash equals the terms Chris was shown | SRC-003 | TST-003 | ACTIVE |
| SR-010 | The public repository holds code, templates, synthetic fixtures and docs only: no secrets, no real policy, evidence register, settings values, strategies or analysis context, and no real Upwork job or client data (third-party personal data) | SRC-008 | Review before every push; secret scan | ACTIVE |
| SR-011 | Real Upwork job and client data (observations, fixtures, database backups) stays on the local machine, in the database and the gitignored local data folder, and is never committed to either repository | SRC-009 | `.gitignore` review; repository check at phase closeout | ACTIVE |
| SR-012 | Conversations with clients are stored only while a message waits or was answered, and deleted after 30 days, also from the messages to Chris and from the issue log | SRC-030, SRC-031 | `forget()` in `src/client-messages.ts` | ACTIVE |
| SR-014 | Upwork's raw data and its own text of a job are kept for 30 days at most; the service's own summaries, ratings, drafts, decisions and results stay (DEC-074) | SRC-034, SRC-035 | The daily log entry `upwork_data_forgotten` | ACTIVE |
| SR-013 | A message that goes to a client without Chris starts with a line that says that it is automatic and comes from Chris's AI assistant. Code adds that line, and refuses a text with a price, day or time that the client did not name, words that could bind Chris, contact details, unknown links or gaps | SRC-030, SRC-031 | TST-011 | ACTIVE |

### Testing and Validation Requirements

| ID | Requirement | Source | Verification | Status |
| --- | --- | --- | --- | --- |
| TR-001 | Each phase's test scope is set by Chris before that phase starts | SRC-005 | Answered: minimal, necessary only (SRC-007) | ACTIVE |
| TR-002 | Build, typecheck, lint and format run at phase gates even though V1 code is not reviewed closely | SRC-005 | Gate evidence | ACTIVE |
| TR-003 | Tests are limited to what is necessary: TST-001 policy engine, TST-002 money math (economics, Connects, boost, strategy applicability and parameter validation, analysis guardrails), TST-003 submission guard, TST-004 rate lane reservation, TST-005 proposal monitoring rules (revision 8), TST-007 Claude budget (revision 13), TST-008 job pages (revision 15), TST-006 job card and form (revision 9), TST-009 competition (revision 22), TST-010 newest word (revision 23), TST-011 client messages (revision 24), TST-012 boost bids (revision 44). Nothing else is unit tested in V1 | SRC-007, SRC-008 | Test inventory | ACTIVE |

### Process Requirements

| ID | Requirement | Source | Verification | Status |
| --- | --- | --- | --- | --- |
| PR-001 | No coding until a phase is authorized | SRC-002 | Authorization column | ACTIVE |
| PR-002 | Implementation is limited to the authorized phase backlog | Plan protocol | Closeout | ACTIVE |
| PR-003 | Reread this plan before each phase and after context loss | Plan protocol | Checkpoint | ACTIVE |
| PR-004 | Commit, push, branch and repository creation need per-action approval; no AI attribution | SRC-005 | Process | ACTIVE |
| PR-005 | Dependency additions, container start/stop and installs need approval of the exact command | SRC-005 | Process | ACTIVE |
| PR-006 | V1 favors working code over polish; Chris will not review code closely, so the necessary tests (TR-003) carry correctness | SRC-002 | Phase closeouts | ACTIVE |
| PR-007 | Machine settings (power, sleep, Docker Desktop startup) are changed by Chris; the plan only recommends | SRC-005 | Process | ACTIVE |
| PR-008 | Repository creation runs as Chris (`env -u GH_TOKEN gh repo create … --public`), as they authorized; all other GitHub actions run as the agent account unless they authorize otherwise | SRC-005, SRC-008 | Process | ACTIVE |

### Explicit Exclusions

| ID | Exclusion | Source |
| --- | --- | --- |
| XR-001 | No Upwork submission, withdrawal, invitation reply, message or Connects spend without Chris's per-action approval. For messages see the exception in SR-001 | SRC-003, SRC-030 |
| XR-002 | No ChatGPT Library mechanics, stage narration or six-section report | Review 2026-12-14 |
| XR-003 | No Upwork profile, rate, ads or account changes (the analysis workflow may suggest them) | SRC-003 |
| XR-004 | No scraping or non-official sources | SRC-003 |
| XR-005 | No ChatGPT state import | SRC-002 |
| XR-006 | No withdrawing or editing submitted proposals through the service | SRC-003 |
| XR-007 | No new strategy invented per job; the job pipeline only chooses and applies catalog strategies | SRC-008 |

## Acceptance Criteria

| ID | Acceptance Criterion | Requirements | Evidence |
| --- | --- | --- | --- |
| AC-001 | The service runs 7 days with no unhandled throttling and no data gaps after restarts | OR-004, OR-006, OR-007, OR-010 | Call audit, health log |
| AC-002 | Strong jobs reach Chris with the applied strategy and draft within the agreed latency target (p50, daytime) | OR-003, FR-004 | Digest latency metric |
| AC-003 | No Upwork write call exists outside an approved user action | SR-001, SR-002 | — (SUPERSEDED by AC-008) |
| AC-004 | Disposition, score, economics, boost and strategy validation results match the semantics matrices | FR-003, FR-011, FR-015, AR-002 | TST-001, TST-002 |
| AC-005 | Every draft passes the style and claim checks before it is sent | SR-006 | Draft check log |
| AC-006 | Claude spend stays under the configured cap | OR-005 | `llm_call` totals |
| AC-007 | Chris confirms drafts and strategy choices are good enough to retire the ChatGPT agent | Goal | Chris's acceptance |
| AC-008 | Every Upwork write in the audit traces to Chris's two taps on the matching preview, or for an automatic boost to the tap that submitted the proposal with its maximum | SR-001, SR-007–SR-009 | TST-003, `upwork_call` audit |
| AC-009 | Each LOOP case works end to end in Slack | FR-009, FR-013 | Phase 3 walkthrough with Chris |
| AC-010 | No interactive Upwork call is throttled because of background usage during the 7-day run | OR-008 | TST-004, audit |
| AC-011 | Every qualified job shows 2–3 strategy options | FR-010 | — (SUPERSEDED by AC-012) |
| AC-012 | Every qualified job shows the applied catalog strategy (name and version), why it fits, the applied parameters, a boost recommendation within the ceiling, and the other applicable strategies to switch to | FR-011, FR-015 | Card sample review |
| AC-013 | The analysis workflow produces a schema-valid proposed strategy context; activation switches new drafts to it | FR-016, DR-009, DR-010 | — (SUPERSEDED by AC-015) |
| AC-014 | The public repository contains none of the SR-010 content, and neither repository contains SR-011 data | SR-010, SR-011 | Review and secret scan at each phase closeout |
| AC-015 | A strategy changed in a working session with Chris's approval is used by the next draft, while earlier submissions keep their recorded snapshot | FR-017, FR-018, DR-011, DR-012 | Phase 5 walkthrough |
| AC-016 | A failed or poor Claude result leaves an issue that explains it without needing the logs | FR-019 | Review of the first real issues |
| AC-017 | Chris analyzes a job from a pasted link, asks about a proposal and changes a draft, each in plain words in Slack | FR-020 | Walkthrough |
| AC-018 | A change on a submitted proposal reaches Chris within about an hour of Upwork publishing it, and an approved boost goes out at the first sign of activity | FR-021, FR-022 | First real case |
| AC-019 | Chris can decide on a suggestion from the card without opening Upwork, and can answer everything it asks without typing a message | FR-023, FR-024 | First real suggestions |

## Assumptions

| ID | Assumption | Basis | Risk if False | Resolution |
| --- | --- | --- | --- | --- |
| ASM-001 | A custom Node MCP client can complete Upwork's OAuth (dynamic registration, localhost redirect) and refresh tokens headless | Upwork documents OAuth 2.1 with dynamic client registration; Claude Code does the same flow | Core access path fails | Phase 0 go/no-go |
| ASM-002 | Upwork tool results are JSON that code can parse reliably | Tool help describes structured fields | Fragile parsing | Phase 0 fixtures; tolerant schemas |
| ASM-003 | Search and feed calls tolerate ~6 calls/minute sustained | Prior observation of ~12/min in v9 discovery guide | Slower discovery | Phase 1 measurement; settings |
| ASM-004 | Upwork's native alerts keep covering client messages and offers | v9 business policy | Missed replies | Resolved for messages in revision 24 (FR-042); offers still rely on Upwork |
| ASM-005 | Volume is roughly 100–300 new distinct jobs/day across sources | Inference | Cost and cadence estimates off | Phase 1 measurement |
| ASM-006 | Upwork's per-account browse throttle may be shared with Chris's own use of upwork.com | Tool help calls it a per-account throttle | Background use could block manual browsing | Treated as shared; background detail kept ≤ 1/min, and few pages opened at all (DEC-048) |
| ASM-007 | Chris can create a custom Slack app with Socket Mode in the Synaptech workspace, and since revision 10 in a workspace of their own | Chris confirmed, 2026-12-14 | — | Resolved |
| ASM-008 | Upwork previews expire; expiry is readable from `get_preview` | v9 policy mentions preview expiry | Confirm on stale preview | Phase 0 tool help; SUB-006 |
| ASM-009 | A strategy analysis needs no exploratory data fetching: code-computed aggregates plus rate insights are enough for one Claude call | Design | Analysis too shallow | Drift guard; revisit in Phase 5 |
| ASM-010 | A boost can still be added after a proposal was submitted, once per proposal | Chris has done it (SRC-014), and the MCP server documents `manage_proposals edit` with a boost "for a limited time after a proposal is submitted"; the Help Center says it is not possible. How long the time is, and the limit of one, are not documented | No boost is possible through the service at all, because none is sent with a proposal any more (DEC-054). Then the first automatic boost is refused, and Chris gets the bid to place on upwork.com (SUB-030) | Confirmed by Chris for the website; two attempts through the API were refused because of the price, not because of the time, and none has succeeded yet. The service already refuses a second boost |
| ASM-012 | Upwork counts the job pages of the whole account over a rolling 24 hours, and its limit is lower than the 128 pages of 2026-12-15 | Its refusal on 2026-12-17 says so, and came after 30 pages in 24 hours, all opened by this service: Chris uses no other client for Upwork jobs while it works (SRC-035) | Pages that Chris needs are refused | Background work keeps to a few pages in 24 hours (setting) and stops for a day after a refusal (DEC-072) |
| ASM-011 | Reading a conversation through the MCP server does not mark it as read on upwork.com | The tool is declared read-only; not checked | Chris misses the unread mark of a new message | Chris tells when marks disappear; the service then reads a room only after `messages.unanswered_minutes` |

## Material Open Questions

| ID | Question | Why It Matters | Owner | Required Before | Status |
| --- | --- | --- | --- | --- | --- |
| Q-001 | Primary notification channel | Notifier and action UX | Chris | Phase 1 | ANSWERED: Slack |
| Q-002 | Is the PC on 24/7? | Responsiveness depends on uptime | Chris | Phase 1 | ANSWERED: configured not to sleep (revision 3) |
| Q-003 | V1 submission path | Whether V1 holds write tools | Chris | Phase 3 | ANSWERED: assisted submission from the start |
| Q-004 | Overnight behavior | Notification and polling policy | Chris | Phase 2 | ANSWERED for polling (every 30 min overnight). Quiet hours for normal-priority pushes are 20:00–07:00 ET (revision 18; before, from 22:00); changeable in settings |
| Q-005 | Test scope per phase | Required per phase | Chris | Each phase | ANSWERED: minimal, necessary only (TR-003) |
| Q-006 | Current availability for drafts | Drafts must not invent availability | Chris | Later | RESOLVED 2026-12-16 (SRC-025): the evidence register holds the weekly hours, which a draft states only when the client asks. Start dates stay with Chris |
| Q-007 | Repository name, visibility and creator | Phase 0 needs a home | Chris | Phase 0 | ANSWERED: `upwork-acquisition`, public, created by the agent acting as Chris |
| Q-008 | Daily Claude spend cap | Budget guard | Chris | Phase 2 | ANSWERED: a monthly budget since revision 13 (OR-005); before that a daily cap |
| Q-009 | Boost budget and base reserve | Boost ceiling | Chris | Phase 2 | ANSWERED: no specific boost budget; per-score caps apply (BOOST-006). Base reserve defaults to 10 applications' worth (setting) |
| Q-010 | Slack workspace and app | Phase 1 needs tokens | Chris | Phase 1 | ANSWERED: Synaptech workspace; Chris creates the app; messages go to Chris directly (default) or a private channel. Since 2026-12-15 a separate workspace only for Chris |
| Q-011 | The repository is public. Where do the private files live: policy prose, evidence register, settings seed, strategy context and real Upwork fixtures? Options: (a) a private companion repository cloned into a gitignored folder and mounted into the container (recommended: versioned and private); (b) a local folder outside git, backed up with the database; (c) in the public repository | The v9 policy includes the rate floor, pricing bands, boost rules, the Upwork org ID, a past contract ID, portfolio IDs and claim restrictions; fixtures contain client data and client feedback comments. This plan also states the rate floor, minimum engagement and boost caps, so it would move to the private location too, or have those numbers replaced by references to the settings seed | Chris | Phase 0 | ANSWERED: (a), a private companion repository, together with the local database. Real Upwork data stays local only (SR-011); this plan stays in the public repository with policy numbers replaced by setting names (DEC-028) |
| Q-012 | Strategy analysis workflow: confirm the interpretation (separate scheduled workflow that maintains the strategy context; the job pipeline only chooses and applies from it), and whether a new strategy context version needs Chris's one-tap activation (recommended) or activates automatically within code guardrails | Strategies set prices and Connects spend | Chris | Phase 2 (seed) and Phase 5 | ANSWERED: interpretation confirmed. Strategies are developed with Chris; they may be drafted autonomously but are raised with them, and never become active without their acceptance (DEC-029). Details to be worked through with Chris before Phase 5 |
| Q-013 | May the service commit to the private repository's local clone when Chris accepts a strategy draft and when an analysis run updates the context document (local commits only; pushing stays with Chris)? Recommended: yes, so every strategy change has history and can be reverted without manual steps | Strategy history and rollback (DEC-030) | Chris | Phase 5 | ANSWERED: yes (Chris, 2026-12-14); local commits only, pushing stays with Chris. Not needed since revision 10: files change in working sessions, which commit them |
| Q-014 | May automatic replies be switched on, in view of Upwork's terms (SRC-031)? Such a message has to say at its start that it comes from an AI, and may not decide anything | A message goes to a client without Chris having seen it | Chris | Switching on FR-043 | ANSWERED (SRC-032): yes, with `away` |
| Q-015 | Questions about Upwork's terms | — | Chris | — | MOVED to the private repository (SRC-033) |

## Terminology

| Term | Meaning |
| --- | --- |
| Job | An Upwork job posting, keyed by its Upwork job ID |
| Observation | One immutable record of what an Upwork call returned about a job, with source, parameters and time |
| Source | A discovery stream: `feed`, `search:<category>`, `invitation` |
| Lane | A rate-limited class of Upwork calls: `interactive` (Chris's actions), and background `discovery`, `detail`, `account` |
| Stage | How far the job pipeline has processed a job |
| Disposition | The service's verdict on a job |
| Strategy | A named playbook in the strategy catalog: when it applies, how to price, frame scope, open, prove, question, de-risk, bid and boost |
| Strategy catalog | The active strategy files in the private repository (`strategies/*.md`) |
| Strategy draft | A proposed new, changed or retired strategy, raised with Chris in Slack and discussed until they accept or reject it |
| Analysis context | The analysis workflow's working memory: `analysis/context.md` in the private repository |
| Applied strategy | The catalog strategy chosen for a job, with the parameters filled in for that job |
| Preview | The official Upwork proposal preview created by `manage_proposals create`, confirmed by `confirm_preview` |
| Card | The Slack parent message for one job; its thread holds the strategy, draft and conversation |
| Settings version | An immutable snapshot of all tunable numbers and operational settings |
| Stale | An artifact built from an older assessment, draft, settings version or strategy revision than the current one |
| High-water mark | The newest publication time already covered for a source |
| Private repository | `upwork-acquisition-private`, cloned into the gitignored `private/` folder: policy, evidence register, settings seed, strategies, analysis context |
| Local data folder | The gitignored `data/` folder: database backups and real Upwork fixtures; never committed anywhere (SR-011) |

## Current State: What the v9 Agent Does and Where It Goes

| v9 element | New home |
| --- | --- |
| Stage 1 Initialize (checkpoint reads, reconciliation) | Database; nothing to do at startup beyond resuming queues |
| Stage 2 Ingest (feed, save each page) | Feed poller + observation store (code) |
| Stage 3 Account (dashboard) | Account poller (code) |
| Stage 4 Screen/Qualify/Draft | Triage (Claude), detail fetch (code), assessment (Claude) + policy engine (code), strategy applicability (code) + strategy selection, application and drafting (Claude) + validation and draft checks (code) |
| Stage 5 Expand (targeted searches, pacing) | Search poller rotation + lane limiter (code) |
| Stage 6 Finalize (expiry, checkpoint, counts) | Code: expiry job, transactions, counts by query |
| Stage 7 Report (six sections, A–N tables, decision form) | Slack job cards, threads, modals, App Home, daily digest |
| Commercial policy, competition guidance and Connects/boost formula | Seed strategy catalog (developed with Chris) + money math (code) |
| v9.1 stage tracking, storage diagnostics | Removed; code guarantees execution |
| Policy references | Rewritten into policy prose files, the evidence register, the settings seed and the seed strategy catalog, stored in the private repository |

### Discrepancies in the Migration Source

| ID | Source Says | Problem | Planned Resolution |
| --- | --- | --- | --- |
| DISC-001 | v9 business policy omits availability; legacy says "often 20–30 h/week" | Drafts need a truthful availability statement | Resolved (Q-006): the evidence register has the hours |
| DISC-002 | Reporting guide Level 4 cites blocker rules "in AGENT.md" | Rules moved to `qualification-policy.md` | Moot: report templates not ported |
| DISC-003 | `schemas.json` uses `kind` and values like `"OPTIONAL APPLY"` | Conflicts with data-design rule | New schema uses `type` and snake_case |
| DISC-004 | Discovery guide pacing "~12/min observed" | Connector documents `JOB_BROWSE_COOLDOWN` on `get` | Encode the documented behavior in the limiter |
| DISC-005 | Connects allocation ledger lived in ChatGPT Library | Lost | Boost advice on with per-score caps (Chris set no boost budget) |

## Target Architecture

```mermaid
flowchart LR
  subgraph compose["Docker Compose (Chris's PC now, in-house server later)"]
    DIS["Discovery: feed, searches, invitations"] --> DB[(Postgres)]
    ANA["Analysis: screen, triage, detail, assess, draft, notify"] <--> DB
    PRO["Proposals: sync, watch, advise"] <--> DB
    MSG["Messages: read rooms, judge, answer"] <--> DB
    CMD["Commands: Chris's messages to actions"] <--> DB
    DIS & ANA & PRO & MSG --> GW[Upwork gateway: lanes, reservation, allowlists]
    ANA & PRO & MSG & CMD --> LLM[Claude gateway: structured outputs, caching, monthly budget]
    LLM --> ISS[(AI issue log)]
    ANA --> PE[Policy engine and money math]
    PRO --> PE
    ANA -->|reads active strategies| SC[(Private repo: policy, strategies, documents, settings)]
    SL[Slack adapter] --> CMD
    ANA & PRO & MSG & CMD --> SL
    SL -->|buttons only| SUB[Submission service: interactive lane]
    SUB --> GW
  end
  GW -->|MCP over HTTPS, OAuth| UP[(mcp.upwork.com)]
  LLM -->|Messages API| AN[(Anthropic API)]
  SL <-->|Socket Mode| SK[(Slack, Chris's own workspace)]
```

Components:

- **Runner**: one process runs every workflow, because they share one Upwork rate budget. Each regular read has its own cadence; each step takes work from the database as soon as there is some. Workflows are paused one by one (AR-014), and new job suggestions alone (DEC-079). The review of the stack of new suggestions is not a workflow: the sweep keeps it current every minute (DEC-080).
- **Discovery**: reads the feed, searches and invitations on the background lanes and stores new jobs. It knows nothing about what happens to them.
- **Upwork gateway**: the only code that talks to Upwork. One MCP client session, OAuth token storage and refresh, per-lane allowlists (background lanes: read tools only; interactive lane: SR-007 list), lane budgets with interactive priority, cooldown handling, and a call audit row per request.
- **Analysis**: claims jobs by stage and runs the next step, wherever the job came from. Steps are idempotent and resumable. Reads, never writes, the strategy catalog.
- **Proposals**: syncs the proposal list, looks at each live proposal when it is due, records changes as events, and has Claude advise on them (MON cases).
- **Messages**: looks for conversations that moved, has Claude judge the newest message of a client that Chris left unanswered, brings an urgent one to Slack, and sends the answer that Chris chose (MSG cases).
- **Commands**: turns Chris's Slack messages into actions (FR-020). The same action code serves buttons and `/upwork` commands.
- **AI issue log**: every problem of a Claude step, with its context (FR-019).
- **Strategy aggregates** (Phase 5): a script that computes market and outcome numbers from the database for working sessions on strategies.
- **Strategy store**: loads and validates `strategies/*.md` (front matter against the JSON Schema), and keeps the last good set if a file is invalid.
- **Claude gateway**: the only code that calls Anthropic. Structured outputs validated against schemas, prompt caching of the static policy prefix, refusal fallback, usage and cost per call, monthly budget (OR-005).
- **Policy engine and money math**: pure functions for gates, score, disposition, economics, Connects, boost ceiling, strategy applicability, parameter validation, analysis guardrails and draft checks. No I/O.
- **Slack adapter and action handlers**: render cards, threads, modals and App Home; receive button presses, modal submissions, thread replies and `/upwork` commands; check that the actor is Chris.
- **Submission service**: the only code that submits or boosts proposals, reachable only from action handlers. The only other write, an answer to a client, lives in the messages workflow.
- **Private files**: policy, evidence, documents, strategies and settings are loaded together and reloaded when a file changes (DEC-040). Settings are versioned in the database; a change triggers re-evaluation (LOOP-008).

Dependency direction: workflows and Slack handlers depend on the gateways, the policy engine, settings and the strategy store; the policy engine depends on nothing.

## Settled Design Decisions

| ID | Decision | Rationale | Alternatives Rejected | Consequences | Revisit When |
| --- | --- | --- | --- | --- | --- |
| DEC-001 | Code-orchestrated workflows; Claude only for judgment and writing steps (AR-012) | Chris's decision; v9 shows prompt-enforced pipelines skip work | Claude Code scheduled task; Managed Agents scheduled deployment | More code to own; deterministic behavior | Never for V1 |
| DEC-002 | No tools in Claude calls; code fetches all data first | Bounded latency and cost; untrusted job text cannot trigger actions | Agent loop with Upwork tools | Code must know what data each step needs | A step genuinely needs exploratory fetching |
| DEC-003 | Per-job state machine in the database instead of scheduled batch runs | Responsiveness; restartable; supports the revision loop | Four runs a day | Continuous process on the host | — |
| DEC-004 | TypeScript on Node 24 with pnpm, single package | Chris's stack; installed toolchain | Python | — | — |
| DEC-005 | Postgres in Compose for job pipeline state | Familiar; JSONB for raw observations; safe concurrent claims; easy to move with `pg_dump` | SQLite | Second container | Hosting changes |
| DEC-006 | Upwork via official MCP server from a code MCP client | Official and sanctioned | Upwork GraphQL API (needs API key approval); scraping (excluded) | Depends on Phase 0 | Phase 0 fails |
| DEC-007 | Model per step: triage Claude Haiku 5.5 (low effort); assessment, drafting with strategy selection, revisions and strategy analysis Claude Opus 5.5 (high effort); client-lens review Claude Sonnet 5.5 (medium effort). The full assessment runs on Sonnet 5.5 since revision 26 (DEC-066) | High-volume classification is cheap; judgment and writing quality win work | Opus everywhere (cost); Sonnet for drafting (quality) | Track triage recall | Recall misses, or cost > 2× estimate |
| DEC-008 | Numbers in `config/policy.yaml` | — | — | — | SUPERSEDED by DEC-017 (revision 2) |
| DEC-009 | Dispositions `apply`, `optional_apply`, `conditional_apply`, `skip`, `already_applied`, `closed`, `expired` | v9's `research_incomplete` and `not_assessed` existed to stop the model faking progress; stages and retry fields cover them | Keep v9 set | — | — |
| DEC-010 | Rely on Upwork native alerts for client messages and offers | Avoid duplicates | Mirror everything | Messages in digest only | Chris wants mirroring |
| DEC-011 | Boost off until a pool is configured | — | — | — | SUPERSEDED by DEC-012 (revision 2) |
| DEC-012 | Boost advice on: per-score caps × interest, never below the Connects reserve; the pool-based formula applies only if Chris later sets a boost budget | Chris's direction; they set no budget | Off until configured | Boosts bounded by caps and balance only | Chris sets a budget |
| DEC-013 | Assisted submission in V1 through a dedicated submission service on the interactive lane, two taps bound to one preview | Chris's direction; keeps policy's separate approvals | Manual submit on upwork.com | Write capability exists in V1, isolated and tested (TST-003) | — |
| DEC-014 | Slack is the only interface in V1: cards, threads, modals, App Home, `/upwork`. Messages go to Chris directly from the app by default; a private channel is a setting | Chris's choice; direct messages always notify on mobile; Socket Mode works from a local PC | Telegram, web UI | Block Kit limits (3,000 characters per text block) shape layout | Slack proves too limited |
| DEC-015 | A thread reply goes to one "revise" step that returns either an answer or a revision; state-changing actions (skip, switch strategy, prepare, confirm) are buttons or menus | Natural feedback without an intent router; free text never triggers writes | Separate intent-classification step | Buttons carry every irreversible action | — |
| DEC-016 | Separate per-job strategy step creating 2–3 options | — | — | — | SUPERSEDED by DEC-023 and DEC-024 (revision 3, Chris: choose and apply, don't create) |
| DEC-017 | Settings seeded from a file, then versioned in the database and edited from Slack | — | — | — | SUPERSEDED by DEC-040 (revision 10) |
| DEC-018 | Interactive lane priority: background lanes pause while an interactive action runs, background budget leaves fixed headroom, background detail ≤ 1/min | Chris must never be blocked from submitting | Shared budget | Slightly slower background detail fetches | Phase 1 measurements |
| DEC-019 | Keep the PC awake overnight | — | — | — | SUPERSEDED by DEC-025 (revision 3: PC already configured not to sleep) |
| DEC-020 | Client-lens review (Sonnet 5.5) for drafts of jobs scoring ≥ 80, with at most one Opus revision if the review finds material issues | Creative quality check where it matters most | Review every draft; none | One extra cheap call on top jobs | Phase 5 evidence |
| DEC-021 | Chris's past Offered or Hired proposals are given to the draft step as style exemplars | Upwork's own guidance says prior proposals make good drafting examples | No exemplars | Cached; refreshed weekly | — |
| DEC-022 | (reserved, unused) | — | — | — | — |
| DEC-023 | Per job, code filters the active catalog to the applicable strategies; the draft call selects one, fills its parameters and writes the proposal in the same request; code validates the choice and parameters | One Opus call instead of two; strategies are chosen and applied, never created | Separate selection call; code-only selection (misses judgment on positioning) | Draft output carries strategy ID and parameters | Selection quality is poor |
| DEC-024 | Separate analysis workflow with JSON strategy context versions, activated as a whole | — | — | — | SUPERSEDED by DEC-027 and DEC-029 (revision 4) |
| DEC-025 | The PC stays awake (Chris configured it); the app still handles restarts and clock jumps; the stack stays portable for the in-house server | Chris's answer | Keep-awake tools | — | In-house server ready |
| DEC-026 | Public repository with private content kept elsewhere (pending Q-011) | — | — | — | SUPERSEDED by DEC-028 (revision 4, Q-011 answered) |
| DEC-027 | Strategy state is markdown, not JSON: one file per strategy with YAML front matter for the fields code needs (applicability, pricing and bidding bounds, status, revision, default flag) and a markdown body for the prose (positioning, opening, proof points, client questions, risk reversal, rationale, evidence). The analysis context is a plain markdown document. Claude returns front matter fields as structured output and the body as markdown; code writes the file, so the model never hand-writes YAML | Code needs exact fields to filter and validate; Chris and Claude work in prose; markdown reads, edits and diffs well in git; prose inside JSON is escaped and hard to read or edit | All JSON (unreadable prose, painful edits); all markdown (code would have to parse prose to filter and validate) | Front matter schema and loader in Phase 2 | Front matter grows beyond simple fields |
| DEC-028 | Private companion repository `upwork-acquisition-private`, cloned into the gitignored `private/` folder and mounted into the container, holds policy prose, the evidence register, the settings seed, strategies and the analysis context. Runtime data stays in the local Postgres; real Upwork fixtures and database backups stay in the gitignored `data/` folder. This plan stays in the public repository with policy numbers replaced by setting names when first committed | Chris's answer to Q-011; keeps business terms and third-party data out of the public repository; one home for each number (the settings seed) | Local folder without history; everything public | Two repositories; the container needs read access to the private clone (and write access per DEC-030) | Hosting moves |
| DEC-029 | Scheduled strategy analysis workflow that raises drafts in Slack | — | — | — | SUPERSEDED by DEC-041 (revision 10) |
| DEC-031 | SUPERSEDED by DEC-054. The boost amount is set from live bids when Chris taps Prepare: a first preview without a boost shows the bids, and a second one carries the lowest bid that takes a top slot, if it fits the ceiling. Chris can fix an amount in Edit terms | Upwork shows live bids only in the preview and refuses lower bids (phase-0-findings.md) | Amount chosen at draft time | Two preview calls for boosted proposals; only the last preview can be confirmed | Upwork shows bids elsewhere |
| DEC-032 | Seed strategies raised in Slack with Accept and Reject | — | — | — | SUPERSEDED by DEC-041 (revision 10); Chris accepted all eight on 2026-12-15 |
| DEC-033 | Node 24 runs the TypeScript sources directly; `typescript` is used only for checking types; tests use `node:test` | No build step and fewer packages for V1 | tsx, tsdown, Vitest | Only erasable TypeScript syntax | The service outgrows it |
| DEC-034 | Workflows are separate modules in one process that meet only in the database | Upwork's rate budget and the MCP session must be shared, and a job's stage already says what is next | One container per workflow; a queue | Nothing can call across workflows | The stack moves to several hosts |
| DEC-035 | Chris's messages go to Claude with a fixed list of actions as tools. Actions that touch Upwork's write side only post a button | Plain words cover requests nobody planned a command for, and a misread message can never spend Connects | Only slash commands; a classifier with one action per message | One more Claude step, at low effort | Misread messages are common in the issue log |
| DEC-036 | Client activity is read from Upwork's proposal insights (proposals opened, shortlisted, messaged), without waiting for a recalculation since revision 36 (DEC-081), and from the job's activity (interviewing, offers, hires) | It is the only activity signal the official server gives; there is no "client is online" | Polling the job page more often | Up to about an hour of delay | Upwork adds a faster signal |
| DEC-037 | CHANGED by DEC-089 for boosts that Chris approved with the proposal. Boosts on submitted proposals keep two taps (Prepare, then Confirm), and none is prepared before the client was active (DEC-054) | Two taps are fine for Chris (SRC-014), and no Connects are spent unattended | Boosting automatically up to the limit | Chris's reaction time is part of the delay | Chris pre-approves planned boosts |
| DEC-038 | Forms are input blocks on the card | — | — | — | SUPERSEDED by DEC-050 (revision 17): the forms stood next to the decision buttons, and Chris could not tell what to use |
| DEC-039 | A card that exceeds Slack's size limit continues in its thread: decision, questions, draft, competition and terms first, background after | Slack refuses messages above roughly 13,000 characters of blocks and does not document the limit | Cutting content; separate messages per part | Slack documents or raises the limit |
| DEC-040 | Files in the private repository are the only source for settings, policy, strategies and documents. The service checks them every 30 seconds and applies changes without a restart; each settings change still becomes a version in the database | Development happens in working sessions, which edit files; one home for each number, with Git history | Editing in Slack with the database as source; a reload command | A mistake in a file shows up in Slack, and the last good version stays in use | Someone without access to the files has to change settings |
| DEC-041 | Strategies are developed with Chris in working sessions with Claude Code, not by a scheduled workflow and not through Slack | Chris can give more nuanced feedback in a session (SRC-014); no separate runner, draft tables or approval messages to build | Scheduled analysis with drafts in Slack (DEC-029) | Nothing happens between sessions, so a session has to be started; the service can point out when enough new outcomes exist | Sessions turn out to be too rare |
| DEC-042 | A separate Slack workspace for the service. On a start in another workspace, undecided jobs are posted again there | Slack cannot hide an installed app from other members, and only a separate workspace keeps others out | Staying in the Synaptech workspace, where others can find the app but get no messages or actions from it | One more workspace to open on each device; the free plan shows the last 90 days of messages, while the database keeps everything | Chris wants other people to take part |
| DEC-043 | Whole marketplace categories are read on every turn (setting `market_searches`), newest first, with the pay filters that Upwork offers; the title searches stay as a second net | A check on 2026-12-15 found only 5 of the 30 newest better-paid jobs of three such searches in the database. A title search matches title words only, takes its turn every 100 minutes, and mostly returns jobs that are days old | More titles; a full-text `query` search, which ranks by meaning and is not a complete list | About six more calls every five minutes, inside the background budget; more jobs outside Chris's field reach the triage step, which is cheap | Throttling, or triage cost out of proportion |
| DEC-044 | Advertised pay below two settings closes a job before anything is spent on it (DISP-012). Unknown pay never does, and neither do jobs with an invitation or a request from Chris | Chris approved it (SRC-015). It would have saved more than half of the assessments of the first day | Leaving it to the commercial rating | A client who would pay more than advertised is missed | Chris wins or wants such a job |
| DEC-045 | Every job is first rated by a cheap model with the same rubric and output (`quick_assess`). Only a job that reaches the bounds in `policy.full_assessment_from` gets the full assessment (DISP-013). Invitations and jobs Chris asked for skip the first pass | The full assessment was 92% of the cost of the first day. On 80 stored jobs the cheap model agreed with it on every decision, at about 3% of the price | A cheaper model or less effort for every assessment; a shorter output, which would lose what the Home tab and the card show | A good job is lost when the cheap model rates it far too low; both ratings are stored, so this can be measured | The two ratings drift apart, or good jobs turn up among the dropped ones |
| DEC-046 | The marketplace searches have no pay filter, one search per category | Upwork's filter also hides jobs without a stated budget, and the pay limits (DEC-044) drop badly paid jobs at no cost. Half as many calls per turn, so a turn can come more often | The filters of DEC-043 | More rows to store | A category brings more than two pages per turn |
| DEC-047 | The service stays code; no workflow tool such as n8n or Zapier inside it | Most of the code is rules, state over days, cards with forms and the submission guard, which such a tool does not provide. Connectors and timers, which it does provide, are a small part | n8n for the whole flow; Zapier | Links to other apps have to be written | Follow-up work in several other apps is wanted, for example after a won job; then a tool beside the service, started by a webhook |
| DEC-048 | SUPERSEDED by DEC-072. A job page is opened only after the first pass, for jobs that reached its bounds. While Upwork refuses to open pages, a job whose whole text came from a search goes on without its page, and the card says so | On 2026-12-15, after about 130 opened pages in under five hours, Upwork refused every page with `PERMISSION`. The service took that for a problem of each job, tried each three times and dropped seven jobs. The tool description says that this answer is usually the limit per account. Search results already hold the full description, pay, proposals and part of the client record | Waiting until pages open again, which costs the early hours of a job; a fixed number of pages per day, because the limit is not documented | Client hires, bids, screening questions and the Connects cost are unknown until the page opens; the refresh before a preview tries again | Upwork documents the limit, or refusals continue with far fewer pages |
| DEC-049 | SUPERSEDED by DEC-068. Three or more required proofs that nothing in the register supports put the evidence rating below the minimum, also when they are about AI. One or two stay questions for Chris | Chris skipped such a job (SRC-018) and approved the rule (SRC-019) | A count in code, which would need another reliable field from the model | An exception to the AI override | Chris misses such jobs |
| DEC-050 | The card asks one thing at a time, in two steps: decide (apply, answer my questions first, write, or skip), then check the official preview and send. Filling in happens in windows. Buttons exist only on the message itself, never in its thread | With forms, questions and decision on one card, using one part made the others invalid without a word (SRC-021) | Forms on the card (DEC-038); a message per step, which fills the conversation | One more tap to answer questions | Windows turn out to be slower than forms |
| DEC-051 | Once Chris engaged with a job, an assessment only changes the suggestion. Engaged means any action of theirs on it, a request for it, or an invitation. Code closes such a job only for facts: the listing is closed, or Chris already applied. Every other job may be skipped without asking, also when its card was already sent (revision 18; before, every job with a card waited for Chris) | On 2026-12-15 both jobs that Chris answered questions for were closed by the score, mostly because more proposals had arrived in the meantime. Confirming the skip of jobs they never touched is needless work (SRC-022) | Keeping the old rating for timing, which would hide a real change (reversed by DEC-058 in revision 22) | A card may close by itself before Chris has read it; Reopen brings it back | Chris misses jobs that closed by themselves |
| DEC-052 | Sent messages are stored with their key, purpose and state (`slack_message`) | Updating in place, keeping the subject of a reply and the list of what waits all need to know what was sent | Reading the conversation back from Slack | One more table to keep in step with Slack | — |
| DEC-053 | A job counts as urgent when Chris was invited, when it is under an hour old with fewer than ten proposals, or when it reaches the boost threshold and is under three hours old. The mark goes away when that no longer holds. Boost, client answer and call are always urgent | Good jobs collect dozens of proposals within the first hours; a mark on everything would mean nothing | By score alone | The limits are guesses until outcomes exist | Chris finds the mark too frequent or too rare |
| DEC-054 | A proposal is never boosted when it is submitted. A boost needs activity of the client that the service saw itself after the submission, no longer ago than `boost.client_active_within_hours`: proposals opened or answered. Shortlisting alone, invitations and interviews do not count. The rule also holds for an amount that Chris names in Slack | A bid in a top slot is charged at the end of the auction even when the client never looked (SRC-022, SRC-023). Upwork's assistant shortlists by itself, often with nothing opened, so shortlisting does not show a person | Boosting at submission for high scores; counting every sign of activity; a warning instead of a block | Early top places go to others, bids may be higher later, and nothing works if Upwork does not allow later boosts (ASM-010). Chris can still boost on upwork.com | Upwork refuses later boosts as such, or the outcomes show that early boosts win work |
| DEC-055 | A job that Upwork cannot read any more when Chris wants to apply is taken for private. Chris chooses between waiting for an invitation, trying again and skipping. Setting aside is an outcome of its own (`invitation_only`) and not a skip, so nothing excludes the job or reopens it but an invitation or Chris | Upwork gives the same answer for a private job as for a passing error, so code cannot be sure | Closing the job at once; treating it as a skip with a note | Chris checks the job on Upwork once | Upwork names the reason |
| DEC-056 | SUPERSEDED by DEC-072. The service submits only a job whose page it has read. Without that, the card sends Chris to Upwork and offers the text to copy | Without the page nobody knows whether the client asks questions, which about a third of the opened jobs do, and Upwork's own preview cannot read the job either. The first submission was made that way and Upwork answered `UNEXPECTED_ERROR` twice. The same proposal then went through on upwork.com, without any questions, so missing answers were not the cause: the fault lies in the MCP path, either in general or while the account is refused job pages | Submitting with a warning, as before | While Upwork refuses job pages, proposals go out by hand | Upwork names the reason. The next submission of a job whose page was read tells the two apart: if it works, the refusal of job pages was the cause; if not, the MCP path is broken for this account |
| DEC-057 | SUPERSEDED by DEC-072. Job pages are kept for new jobs. A submitted proposal has its page opened only when its client becomes active, or once when it was never read | On 2026-12-16 most of the opened pages went to proposals that were already submitted, and Upwork then refused all of them | A page per proposal and look | Fewer numbers about quiet proposals | Upwork states a limit that leaves room |
| DEC-058 | Code rates competition and timing (`src/policy/competition.ts`): `5 ÷ (1 + (expected proposals ÷ half_at_proposals + age ÷ half_at_hours) ^ steepness)`, an inverted logistic curve on a logarithmic scale. Expected are the proposals at the moment when Chris's could arrive, projected from the last count, its age and how the numbers of ordinary jobs grow. All numbers are settings (`policy.competition`). Invitations rate 5. Once Chris has a card, the rating stays at least at what the job was suggested with. The factor weighs less than before; the freed weight went to evidence, and the threshold moved so that the bar stays the same | The model rated "0 proposals after two minutes" as exceptional and "40 after twelve minutes" as weak, although the second is what usually becomes of the first: over 4,104 counts, half of all proposals arrive in about the first 15 minutes. This took two jobs on one day from a suggestion to a skip while Chris was answering, and Chris applied to one of them anyway. Clients opened Chris's own proposals about as often in large crowds as in small ones, so the curve is gentle | A lower weight alone, which keeps the jump; a better prompt, which still leaves arithmetic to a model; counting only what is there now, which overrates the first minutes | A job that has become hopeless while Chris was away keeps its score, so the number of proposals is shown next to it | Enough outcomes exist to fit the curve to opened proposals and interviews (P5-T011) |
| DEC-059 | What Chris says while a job is being assessed or drafted starts that work over with it. A step only moves a job on when nothing was added since it began | On 2026-12-16 the questions of a client, pasted 25 seconds after Chris's answers, were refused with "try again in a minute", which cost eight minutes on a job that got 40 proposals in that time | Queueing the words until the draft is done, which pays for a draft that is thrown away as well and takes longer | A started step is sometimes paid for in vain | — |
| DEC-060 | The daily share of the Claude budget only stops background work. A job that Chris asked for or answered about, and a step that is already paid for in part, go on until the monthly budget is used | On 2026-12-16 the share ran out between the first and the second request of a draft that Chris waited for. The paid request was thrown away, and the job was tried again every 30 minutes, which could not work before midnight | A higher share, which only moves the moment | A day with many answers from Chris can cost more than its share; new jobs then wait earlier | The monthly budget runs out before the month does |
| DEC-061 | Every job has a turn (`job.turn`), which goes up with each new word of Chris. A step moves a job on only in the turn it began in, and a running Claude request is stopped at once. Messages are sorted into lanes: one per job or thread, handled side by side, and one for messages that start a thread, which keep their order because they can refer to each other. Messages that wait in the same lane are answered together | Chris should never wait for, or be refused because of, work that is no longer wanted. A number that only goes up is easy to check in the same statement that moves the job | Queueing actions behind the running step; locks, which keep Chris waiting; counting the facts, as DEC-059 did, which misses other actions | A stopped request is paid for up to that moment. Its cost is an estimate, because the API reports it only at the end | More than one app instance: stopping a request works within one process only |
| DEC-062 | The letter is written only when Chris asks for it | Letters were about a quarter of the cost, and most of them were for jobs that Chris then skipped. The assessment alone is enough to decide | Writing it for the best scores only; a cheaper model for a first version | Chris waits one to two minutes for a letter on a job they want, which costs time on jobs where being early counts | Chris misses the letter when deciding, or applies to most suggestions |
| DEC-063 | On Saturday and Sunday new jobs are looked for less often and meet higher bounds, both for the full assessment and for a suggestion (`weekend`). Until revision 38 these were the weekday bounds plus `weekend.extra_points`; now they are numbers of their own (DEC-083) | Chris answers later on weekends, and thinks that those jobs are worse on average (SRC-030) | No search at all, which loses good jobs; holding jobs back until Monday, when they are too old | A good job may be found later or not suggested | The comparison of P5-T013 |
| DEC-064 | A client gets a message without Chris only when all of this holds: the setting allows it, Chris was told in Slack and did not react with a button or a reply for `messages.automatic_after_minutes` (at night nobody is told, DEC-067), the room was read again and nothing has changed, and code found nothing wrong with the text (SR-013). An answer needs evidence from the register or from what Chris already said; everything else gets the away message. Since revision 26 it is switched on with `away` (Q-014). The client's message stays open for Chris after an away message, and what the service wrote itself never counts as an answer of Chris | Chris asked for it (SRC-030). Upwork's terms require the disclosure and forbid that an agent commits anybody (SRC-031), so the safe text decides nothing | An answer in Chris's name without disclosure, which the terms forbid; no automatic message at all, which leaves clients waiting | The disclosure tells clients that Chris uses an AI assistant | Clients react badly, or Upwork objects |
| DEC-065 | The instructions of the assessment stay in Claude's cache for one hour, and a request of one token renews them after 50 idle minutes, as long as something was assessed before | One hour is the longest the API offers, but each use starts the hour again for a tenth of the price of writing it or less. Simulated on the calls of a day and a half, keeping them warm costs about a third to a half of writing them again after each gap | Five minutes, as before; one hour without renewal | A renewal is wasted when no further job comes | Jobs to assess become rare, such as fewer than one in several hours |
| DEC-066 | The full assessment runs on Sonnet 5.5 at high effort (Chris, SRC-032; on Opus 5.5 until revision 25). A lower effort on Opus is not the way to save more | Compared on 24 invented postings, because Upwork's terms forbid evaluating models with its content (SRC-031). Two runs of today's setting agreed on suggest or skip in 23 of 24. Sonnet agreed with them in 21 and 22, at 44% of the price. Opus at medium effort agreed in 19 and 20, at 80% of the price, and suggested clearly fewer jobs. All differences of Sonnet were on jobs close to the bar | Opus at medium effort; staying on Opus | Jobs close to the bar are decided a little less steadily. 24 postings show large differences only | Good jobs are missed or poor ones suggested more often than before, or the models change |
| DEC-067 | The quiet hours hold everything that comes to Slack by itself, also what was marked as urgent (FR-044). A client who writes at night still gets the away message, as late as by day: `messages.unanswered_minutes` plus `messages.automatic_after_minutes` after the message, at the next look. Slack shows message and away message in the morning | Chris does not respond at night (SRC-032), and a client should not wait for hours without a word (SRC-033) | No away messages at night, as in revision 26; exceptions for invitations and top jobs in Slack | At night a client gets an automatic message without Chris having been told first. A top job of the night is seen later | Clients react badly, or Chris misses jobs of the night |
| DEC-068 | The rating `evidence` says how well Chris would do the work; proof only raises it. 5: shown by the register; 4: close to what Chris does, with nothing that shows exactly this or with new tools; 3: the main platform or field is new but can be learned on the job; below 3 only for another profession, a service that Chris does not offer, or the administration of one product. Missing experience is never a hard gate, missing proofs are not counted, and only what cannot be learned rules a job out: citizenship, clearance, license, place, language. The card calls it "experience fit" | Chris learns new skills, platforms and software with every project (SRC-033). Clients list more than they need. Checked with 34 invented postings: seven jobs that ask for a language, platform, industry or proofs that are new to Chris are suggested, while a certified administrator, a clearance and another profession are still rejected | A lower weight for the rating, which would also weaken the advantage of proven work; keeping the rule of three missing proofs (DEC-049) | More jobs reach the full assessment and Slack, and some letters start with a disadvantage | Chris skips many suggestions because of missing experience, or clients do not react to them |
| DEC-069 | An account that Upwork restricts is its own kind of error: the reading stops for an hour each time, and Chris is told at once to look at the account health hub. A stated wait is taken from the field for it, and hours count as well as minutes | Upwork's e-mail says where such a message comes from (SRC-033) | Treating it as a refusal, with a new try every five minutes | The wording is known from the e-mail only | Upwork's real message looks different |
| DEC-070 | For a fixed price, the hours behind its effective rate are a guess, so the rate counts against the job only below `policy.fixed_price_floor_share` of the rate floor. Above that, pay is rated at least the minimum in the first pass, the score, the terms check and the card, and the private commercial rubric says the same | A large fixed-price job was skipped for pay because the model guessed far more hours than its budget covers, and Chris finds the estimates unreliable (SRC-034). Of 21 invented postings that the full assessment suggests, the first pass had stopped five, all with a fixed price (P5-T014) | A lower bound only in `full_assessment_from`, as P5-T014 proposed, which still let the score and the gate skip them | More fixed-price jobs reach the full assessment and Chris; a low price is Chris's call | Chris skips many fixed-price suggestions for pay |
| DEC-071 | SUPERSEDED by DEC-074. Once a day, Upwork's raw data older than 30 days goes: observations, all but the last look at each proposal and at the account, preview responses, proposal payloads, the context of closed issues, and the description and page of jobs not seen for 30 days. What stays is the service's own: ratings, scores and facts, drafts, Chris's decisions and actions, proposal events and results, and each job's ID, link, title and dates | Upwork's API and MCP terms allow its data to be kept for 30 days at most (8.6), and Chris agreed (SRC-034) | Keeping everything for trend analysis; deleting whole jobs | Trend analysis after 30 days works from the service's own ratings and facts | Upwork changes its terms |
| DEC-072 | What it says about Prepare is SUPERSEDED by DEC-073. Job pages are kept for Chris. Background work opens a page only for a job whose whole text is unknown (feed only) and for proposals whose client became active, at most `upwork.background_calls_per_day.job_page` in the last 24 hours, and none for 24 hours after any refusal. A job whose whole text came from a search is assessed without its page. A letter that Chris asks for opens the page first when it was never read, and is written without it when Upwork refuses. Prepare opens no page: it checks that Chris has not applied, and Upwork's preview shows the client's questions and `can_apply`. A page never read adds a note to the preview | On 2026-12-17 Upwork refused a page that Chris needed after 30 pages in 24 hours, all opened by the background, and said that it counts over a rolling 24 hours (SRC-034). Of 1,057 jobs in 48 hours, 7 lacked the whole text. The tool help of `manage_proposals` says that the create preview shows screening questions and `can_apply` | A smaller daily number of pages for strong jobs; keeping DEC-056 | Client hires, bids and the Connects cost are unknown until the preview. Whether a submission fails while pages are refused, the hypothesis of DEC-056, is tested by the next one | A submission fails while pages are refused, or Upwork documents its limit |
| DEC-073 | Prepare knows the client's questions before it asks Upwork for a preview: from the job page, which it opens if it was never read (a letter that Chris asks for opens it earlier), or, when Upwork refuses the page, from what Chris pastes into a window, one question per line or "none". Unanswered questions go into a new draft first. A page or a paste read before is not opened again | Chris: the page has to be read before preparing, so that the questions get answered, and Chris can paste them when Upwork refuses (SRC-035). While pages were refused, Upwork's preview reported `qualification_check_unavailable`, so it cannot be counted on to list the questions | Counting on the preview alone (DEC-072); sending Chris to Upwork (DEC-056) | A Prepare of an unread job takes one page; pasted questions are as complete as Chris's copy | Upwork's preview lists the questions reliably while pages are refused |
| DEC-074 | After 30 days Upwork's own text of a job goes: title, description, skills, budget, client record, posting time, page and pasted questions. The job keeps its ID, a link made from it, its kind of contract, and a title, summary and list of skills in the service's own words, taken from the assessment, or the reason of the quick screen for a job that got no assessment. Everything else is as DEC-071 said | Chris wants a summary and any allowable metadata kept (SRC-035). Section 8.6 of Upwork's API and MCP terms covers every MCP output, the title and the skills included: they may be kept "in no event longer than 30 days, except where you have a documented operational need and Upwork has consented in writing". What the service wrote itself is not an output | Keeping Upwork's title and skills without Upwork's written consent | Old jobs show the service's title; a job that never reached Claude keeps only the quick screen's reason, or nothing beyond its ID | Upwork consents in writing to keep its metadata, or Chris decides otherwise |
| DEC-075 | SUPERSEDED by DEC-077. A client who has spent less than `policy.client_spend.low_below` on Upwork and asks for a job worth more than `policy.client_spend.job_multiple` times that is not serious, and the job is skipped like a hard gate (DISP-016). A fixed price is worth its budget, checked before any AI; an hourly job is worth the expected hours at the client's top rate, or at the floor when none is stated. When the search does not say what the client spent, the client rubric of the private policy states the same rule for Claude. Further rules for clients, and the weight of the client in the score, are private | Chris (SRC-036): such a client is not serious. Code, because it needs only Upwork's numbers and the hours | A lower client rating only | Jobs from clients who have spent nothing yet are skipped when Upwork states the zero; the search often states nothing, and then Claude judges | Chris wants first-time clients treated differently |
| DEC-079 | Suggestions are a fifth thing to pause next to the four workflows. While they are paused, the analysis steps after the code-only rules take only jobs that Chris asked for, was invited to or has a card for; other new jobs wait in their queue without a Claude step, job page or card, and the assessment's cache is not kept warm. Discovery, invitations, the jobs Chris asks for, proposals and client messages go on. Held jobs past the recency window expire, now in `notify_queued` too; on resume the rest are judged, newest first. Pausing everything pauses suggestions too | Chris (SRC-040). Monitoring goes on and costs no Claude money for jobs nobody would see; the recency window keeps a long pause from ending in a flood of old cards | Pausing discovery, which also stops invitations and the record of the market; holding only the card, as at night, which pays Claude for every held job and shows old ones after a long pause | A job posted during the pause is judged only after the resume, if it is still recent | Chris wants held jobs judged during the pause, or a list of them |
| DEC-080 | New suggestions no longer get a card each. They wait in `notify_queued` as the stack, and a review shows them one card at a time. The review is a session kept in `app_value` (`review_session`): offered with one message about the stack, under way from Chris's tap, ended by time, an empty stack or a pause. Write, answer, skip, set aside, keep the draft and submit are decisions that bring the next card when the box is ticked; Prepare and Change are not, because Submit follows on the same card. Code scores the stack again every minute, so its order follows competition and age. The apply threshold stays the bar for the stack; the stack decides the order. The message about the stack is the one current message of its kind, and a new review replaces it | Chris (SRC-041): only one job can be reviewed at a time, and a flood of cards after a pause is hard to take in. A fixed number of top jobs, or a threshold that moves, would hide good jobs on a busy day | A threshold that moves with the day's jobs, or only the top few jobs: both hide jobs Chris would apply to; one card per job with a summary on top: still many messages at once | A job that passes waits until Chris starts a review, so an urgent one waits for that tap; the message marks the stack with 🚨 then. The time from discovery to a card now includes that wait | Chris wants urgent jobs to skip the stack, or a review to end differently |
| DEC-081 | Looks at proposals run in their own lane, `monitor`, and keep to the pace of the day: they go on only while all other reads since midnight UTC stay below the share of `upwork.background_calls_per_day.read` that the hours so far are worth, an hour by day counting 1 and a night hour `upwork.night_pace`. Above it they wait, the newest proposals first; client messages, the account and the proposal lists are not held by it. A fresh proposal is looked at every `monitor.fresh_minutes` again: the rule to read right after Upwork's hourly recalculation looked every half hour, because Upwork recalculates every half hour and shows the numbers about half an hour later. Home and the status show the pace next to the count | Chris (SRC-042): on 2026-12-21 the reads ran out at 2:49 pm Eastern, and client messages, the account and the proposals went unread until 7 pm, which Home showed as red failures. Looks at proposals took about two thirds of the reads, the half-hour rule doubled those at fresh proposals, and they grow with every proposal sent | Fewer reads of client messages or the account, which would delay answers; a fixed number of looks per proposal, which runs out again when more proposals are live; a larger share, which Upwork's own limit of 750 does not allow without taking Chris's room | With many live proposals, older ones are looked at less than twice a day, and at night less than by day. Client activity counts as before, only seen later | Upwork changes its limits, or client activity at night turns out to matter |
| DEC-082 | The threshold from Slack is a layer over the settings file, kept in `app_value` (`threshold_changes` since DEC-084) with the file's threshold at that moment: the settings in force are the file's with that value replaced, and every change is a settings version (`changed_by` `slack` or `expiry`). A new threshold in the file ended it until revision 39; now a temporary one runs its days. The sweep ends it when its time is up, never in the quiet hours, and takes every new settings version to the jobs, so a change from the file now reaches them within a minute as well. It holds for at most 30 days. Until revision 39, a lasting change went into the file in a session; see DEC-084 | Chris (SRC-043), overriding for this one setting the rule that settings change only in sessions (2026-12-15). A layer keeps the file the one record of what lasts, and the time limit keeps a change for a reason from becoming permanent by accident | Writing the file from Slack, which would mix Chris's lasting decisions with passing ones and need a commit from the service; a Slack change without an end | A threshold set late in the day can hold until the next morning | Chris wants other settings in Slack |
| DEC-083 | Weekdays and weekends each have their own bounds, and none is computed from the other: `policy.apply_threshold` and `weekend.apply_threshold` for a suggestion, `policy.full_assessment_from` and `weekend.full_assessment_from` for the scores of the first pass. A temporary threshold from Slack was for one part of the week in revision 38; since DEC-084 it is for all of it. The part of the week is that of the assessment, also when Chris reviews the job later. A job that Chris knows is never held back by the weekend: where the weekend's threshold is the lower one, it counts for jobs assessed or suggested then (`jobPolicy`) | Chris (SRC-044). With `weekend.extra_points`, a threshold raised on a Tuesday raised the weekend too, and none could be set for the weekend alone | Extra points that only apply to the file's threshold: still tied together, and harder to foresee; one override for both parts with a switch | Two numbers to keep in mind when the bar should move everywhere | P5-T013 shows that weekend jobs need no bounds of their own |
| DEC-084 | Slack changes the match threshold in two separate ways: one temporary threshold for the whole week, and the standard ones of weekdays and weekends without an end. Both are layers over the settings file in one stored value (`threshold_changes`). A standard one is kept with the file's threshold at that moment, and a new threshold in the file ends it, because it is the newer word; so a session that changes these numbers first reads what is in force (`/upwork threshold`, or the newest `settings_version`), and may write it into the file. A temporary one replaces both standard ones while it holds and does not touch them. A part of the week in the command means a standard threshold, and a number alone a temporary one; both together are refused. Migration 012 keeps the temporary threshold set last | Chris (SRC-045), changing the parts of DEC-082 and DEC-083 on temporary thresholds after a day of use: a higher bar for a reason should hold every day without a second change for the weekend. A lasting change by button saves a session for a single number | Writing the file from Slack, which needs a commit from the service; a temporary threshold for each part of the week (revision 38), which took two changes for one wish | The file can show an older standard threshold than the one in force | Chris wants more settings in Slack: each gets a row in the section and an input in the window |
| DEC-085 | The score is a whole number, rounded down once where code computes it (`scoreOf`), and that one number is stored, compared with every bound, put in order and shown. Jobs with the same score come newest first. Migration 013 rounds the stored scores down as well; the ratings behind them stay | Chris (SRC-046). Before, code compared one decimal while cards rounded to the nearest number, so a job at 84.6 was skipped at a threshold of 85 and shown as 85. Rounded down, whole-number thresholds decide as before, and what Chris reads is what counted | Rounding to the nearest number, which lowers every threshold by half a point; rounding down only in messages and keeping the decimal for the order, which leaves two numbers for one job | More jobs share a score | A threshold with a decimal is wanted |
| DEC-086 | The settings file is strict at every level: a key that the service does not know is a mistake, as it already is in strategies and the evidence register. The mistake is reported and the last good settings stay in use. So code that knows a new key is deployed before the file gets it, and a key is taken out of the file before the code forgets it | Chris (SRC-047). A misspelled optional setting had no effect, and nobody was told | A warning that lets the file through, which is easy to overlook; ignoring unknown keys, as before | At a start of the service, a file with an unknown key stops it, as any other mistake in the file does | Settings are edited outside of sessions often enough that the order becomes a burden |
| DEC-087 | Only the conversations on Upwork say whether a client waits for an answer. Advice about proposals no longer asks Chris to answer a client; it may only ask them to answer an offer, while Upwork shows one. Code checks every task from the advice against what Upwork shows, when it is made and every minute after | Chris (SRC-048). The advice guessed from the client's numbers that a message was waiting. It came six seconds after the message about the real conversation, asked for the same thing, and nothing but its own button could close it | Closing the advice when the conversation is answered, which keeps two messages for one thing; a time limit, which hides a task that is still open | An offer has not been seen yet, so its name in Upwork's data comes from the filter of the proposal list | The first offer arrives, or tasks close too early |
| DEC-088 | An invitation is answered through `manage_proposals accept_invitation`, with the preview and the confirmation of any other proposal. It carries the letter, the price and the answers to the client's questions, and no highlights, because Upwork names none for it. The preview is of type `proposal`; its request holds the invitation | Chris (SRC-049). The operation was known since phase 0 and had been left for later without a word to Chris, and the card wrongly said that Upwork takes the answer only on its own page | Leaving it by hand; declining invitations too, which nobody has asked for | Upwork's preview for an invitation had not been seen when this was built, so the cost in Connects may be missing in it; the card then says that it is unknown | The first answered invitation |
| DEC-089 | Submit approves one automatic boost, up to the maximum on its button. The maximum is what being in any boosted place is worth. Each place is priced 10% over the bid it beats, and at least 3 Connects over it, but never above the maximum. The cheapest place comes first; a higher one is taken only while each place up adds at most 10% of the maximum. The numbers are settings (`boost.bidding`). A proposal without that approval keeps the two taps, with the same rule for the bid | Chris (SRC-050). Upwork takes one bid, charges all of it and never lets it change, so the bid needs room over the next one, and first place at any price is a waste | A share of the maximum for each place, which treats it as the worth of first place; a bid 1 above the next; asking Chris each time, which costs the hours in which the client reads | The bid may still be passed before the auction ends. A bid for a boost cannot be corrected. The maximum also stops at the reserve for new proposals (OR-011) | Results of the first ten or so automatic boosts, or Upwork refuses them as such |
| DEC-078 | A thin posting costs points off the score, outside the ratings. A description shorter than `policy.posting.short_below_words` costs up to `short_points`, and a job worth less than `small_below` (the worth of DEC-077) up to `small_points`, in proportion to how far below the bound; a posting that Claude reports as generic (the fact `generic_posting`) costs `generic_points`. Code counts the words of the page's description, or of the search result's. Assessments without the fact count it as false. The first pass and its sample (DISP-013, DISP-014) go by the same score | Chris (SRC-039). Points off keep the weights Chris chose and say plainly what they are for; costs in proportion spread scores that whole-number ratings bunch together; length and size are numbers, so code measures them, and only whether a posting is generic needs Claude | A seventh factor with a weight; caps on the client or value rating, which would mix the posting with the client's record | A short posting from a good client loses points too; Claude may also rate the client lower for an unclear posting, so the private rubric says not to count these again | Chris changes the costs, or a posting factor replaces the points |
| DEC-077 | Code takes part in the client rating. A client who asks for more than `policy.client.spend_multiple` times their spending on Upwork raised to `policy.client.history_exponent` is held at 1, or at 0 when they spent nothing; an exponent above 1 gives a client who has spent more a larger multiple. The ask is the fixed price, or hourly work's expected hours at the client's top rate or else the floor. Exempt is a new client who may be real: payment verified, at most `policy.client.new_max_jobs` jobs posted, outside `policy.client.lower_rate_countries`. Upwork leaves the sum out rather than saying 0, so posted jobs without a sum and without hires count as nothing spent. A client in such a country is held at 3 unless the budget pays the floor, and with payment not verified the job is skipped, invitations included (DISP-016). The client has no minimum rating any more (DISP-006, DISP-013); the card shows each overridden rating with Claude's and why | Chris (SRC-037): a weak client suppresses the score rather than skipping the job, and the ratio counts, not a minimum spending. The exponent (Chris, revision 32) keeps a long engagement from a client who hires much from counting as an outsized ask | A hard skip (DEC-075); a minimum spending; counting only the first months of hourly work | Many more jobs of new clients score low; the expected hours of open-ended work are a guess | Chris changes the rules, or the client rating moves to code entirely |
| DEC-076 | A confirmation that Upwork refuses with `JOB_IS_NO_LONGER_AVAILABLE` closes the job with the reason, and is not a failure to send by hand (SUB-027). A skip whose reason is a rule, not the score, says that the rule counts whatever the score | Development notes 22 and 24 (SRC-036) | Keeping the card open to send by hand | None | Upwork reports a closed job in another way |
| DEC-030 | The service commits accepted strategy changes to the private clone | — | — | — | SUPERSEDED by DEC-041 (revision 10): working sessions edit and commit the files |

## Domain Model

### Entities (database)

| Entity | Responsibility | Key fields |
| --- | --- | --- |
| `job` | One Upwork posting and its processing state | `id` (Upwork job ID), `url`, `title`, `published_at`, `first_seen_at`, `last_seen_at`, `sources[]`, `contract_type`, budget fields, `proposals_tier`, `proposals_count`, `applied`, `marketplace_status`, `stage`, `disposition`, `priority`, `interest_level` (1–5, default 3), `retry_at`, `attempts`, `last_error`, `closed_reason`, `expires_at`, `slack_card_ref`, `last_result` (of Chris's last action), `answered` (the questions were asked), `wants_letter` (Chris asked for a proposal) |
| `observation` | Immutable Upwork response slice | `id`, `job_id`, `type` (`feed_row`, `search_row`, `detail`, `invitation`), `source`, `request_params`, `observed_at`, `payload` (JSONB), `payload_hash` |
| `triage` | Claude's screen | `job_id`, `verdict` (`reject`, `plausible`, `strong`), `reason_code`, `reason`, `red_flags[]`, `model`, `prompt_version` |
| `assessment` | Claude's qualification plus code results | `job_id`, `version`, `facts`, `requirements[]`, `ratings`, `score`, `gates`, `disposition`, `conditions[]`, `soft_downsides[]`, `ai_gaps[]`, `summary`, `settings_version`, `policy_version`, `model` |
| `draft` | A proposal draft with its applied strategy | `job_id`, `version`, `author` (`claude`, `chris`), `strategy_id`, `strategy_revision`, `strategy_hash`, `strategy_snapshot` (front matter), `applicable_strategy_ids[]`, `strategy_chosen_by` (`claude`, `chris`), `fit_rationale`, `parameters` (pricing model, rate or price, milestones, boost, proof points, client questions), `strategy_facts` (code-computed inputs), `cover_letter`, `screening_answers[]`, `terms`, `highlights[]`, `claim_audit[]`, `check_results`, `review`, `status` (`current`, `superseded`) |
| `preview` | An official Upwork preview | `preview_id`, `job_id`, `draft_version`, `terms_hash`, `connects_base`, `connects_boost`, `created_at`, `expires_at`, `status` (`ready`, `confirmed`, `cancelled`, `expired`, `failed`), `confirmed_at`, `details` (what it showed, to draw it again) |
| `user_action` | Everything Chris does | `job_id` and `strategy_draft_id` (each nullable), `type` (`thread_reply`, `edit_terms`, `edit_draft`, `switch_strategy`, `provide_fact`, `set_interest`, `skip`, `reopen`, `prepare_preview`, `confirm_submit`, `cancel_preview`, `mark_submitted`, `start_strategy_draft`, `strategy_reply`, `accept_strategy_draft`, `reject_strategy_draft`, `apply_setting_recommendation`), `payload`, `acted_at`, `slack_user_id` |
| `exclusion` | Things never to resurface | `type` (`job`, `client`, `keyword`), `value`, `reason`, `created_at`, `removed_at` |
| `application` | A submitted proposal | `proposal_id`, `job_id`, `submitted_at`, `terms`, `connects_spent`, `boost`, `strategy_id`, `strategy_revision`, `strategy_hash`, `strategy_snapshot`, `parameters`, `features` (price position, boost, proposals tier at submission, minutes since posting, opening approach), `status`, `client_viewed`, `history`, `boost_refusal` (when, price of a slot, most that was possible, message) |
| `settings_version` | Tunable numbers and operational settings | `id`, `values` (JSONB), `changed_by`, `changed_at`, `note` |
| `source_state` | Poller progress | `source`, `high_water_mark`, `cursor`, `next_run_at`, `cooldown_until`, `last_error` |
| `upwork_call` | Audit and rate accounting | `lane`, `tool`, `action`, `params_hash`, `started_at`, `duration_ms`, `status`, `error_code`, `trace_id` |
| `llm_call` | Claude usage and cost | `step`, `job_id`, `model`, `effort`, token counts, `cost_usd`, `latency_ms`, `stop_reason`, `prompt_version` |
| `account_snapshot` | Dashboard state | `connects_balance`, `summary`, `observed_at` |
| `proposal_snapshot` | What Upwork showed for a proposal at one look | `proposal_id`, `state` (JSONB: status, viewed, counts of proposals, opened, shortlisted, messaged, interviewing, offers, hires), `observed_at` |
| `proposal_event` | A change between two looks, or a review Chris asked for | `proposal_id`, `type`, `detail`, `created_at`, `handled_at` |
| `command` | A message from Chris and what was done with it | `text`, `thread_ts`, `job_id`, `about` (what the message said that Chris replied to), `status`, `actions`, `reply`, `finished_at` |
| `slack_message` | A message to Chris that is not a current job card | `channel`, `ts`, `type` (`proposal_news`, `client_message`, `review`, `alert`, `summary`, `card` for a replaced one), `key` (one current message each), `job_id`, `proposal_id`, `purpose`, `urgency` (`now`, `decide`, `info`), `text`, `content` (JSONB, to draw it again), `status` (`open`, `done`, `replaced`) |
| `client_message` | The newest message of a client that waited for an answer | `room_id`, `story_id`, `room_type`, `client`, `job_id`, `topic`, `received_at`, `thread` (JSONB), `status` (`new`, `waiting`, `later`, `chris_answers`, `sending`, `answered`, `no_reply_needed`, `replaced`), `analysis`, `automatic` (what may go out without Chris), `held` (Chris reacted), `alerted_at`, `reply`, `reply_type` (`chris`, `on_upwork`, `automatic_answer`, `automatic_away`), `replied_at`, `result` |
| `ai_issue`, `ai_prompt` | Problems of Claude steps (FR-019), and the prompts they happened with | `type`, `step`, `job_id`, `message`, `context` (JSONB), `fingerprint`, `occurrences`, `status`, `resolution` |
| `analysis_run` | Audit of analysis workflow runs | Not built: superseded in revision 10 (DEC-041) |
| `strategy_draft` | A strategy change under discussion | Not built: superseded in revision 10 (DEC-041) |

### Strategy Files and Analysis Context (analysis workflow state, DEC-027)

Private repository layout:

```text
private/
  policy/               profile, qualification, writing and triage prose; evidence register
  config/settings.yaml  settings seed
  strategies/           one file per strategy, named by its ID, e.g. paid_discovery_first.md
  analysis/context.md   the analysis workflow's working memory
```

A strategy file (illustrative; the schema is final in P2-T015):

```markdown
---
type: strategy
id: paid_discovery_first
name: Paid discovery first
status: active
revision: 3
default: false
applies_when:
  contract_types: [fixed, hourly]
  categories: [architecture, assessment, modernization]
  proposals_tiers: [fewer_than_5, 5_to_10, 10_to_15]
  invitation: any
pricing:
  model: paid_discovery
  rate: public_rate
  discovery_hours: [6, 12]
bidding:
  boost: score_at_least_85
  share_of_ceiling: 0.6
---

## When to use
Vague or large scopes where the client needs a plan before a build.

## Positioning
...

## Opening approach
...

## Proof points
...

## Client questions
...

## Risk reversal
...

## Why this strategy exists
Seeded from the v9 commercial policy; evidence and sample sizes are added as outcomes arrive.
```

`analysis/context.md` has fixed sections: Insights (each with its basis and sample size, labeled correlational), Hypotheses and experiments in flight, Open questions for Chris, and a Decision log (date, draft, accepted or rejected, Chris's reason).

### Invariants

- One `job` row per Upwork job ID; rediscovery updates `last_seen_at` and mutable fields, never `published_at` or `first_seen_at`.
- `applied = true` from any observation, or an `application` row, forces `already_applied`; the job is never recommended again.
- A `job`, `client` or `keyword` exclusion holds until Chris reopens or removes it.
- Chris's actions outrank dispositions.
- At most one `current` draft per job; at most one `ready` preview per job.
- A preview becomes invalid when the current draft, terms or applied strategy change after it was created.
- Exactly one active strategy has `default: true`; every accepted change increments that strategy's revision.
- The service never writes to the private files.
- The strategy catalog changes only in a working session with Chris's approval, or by their own edit.

### Job Stages

| Current Stage | Trigger | Next Stage | On Failure |
| --- | --- | --- | --- |
| `new` | Prefilter (code) | `triage_queued`, or `closed` with reason | — |
| `triage_queued` | Triage (Claude, batched per discovery page) | `assess_queued`; `detail_queued` when only the feed's first lines are known; `closed` (skip) | `retry_at` with backoff, max 3 |
| `detail_queued` | `find_jobs get` (detail lane) for a job without its whole text (DEC-072) | `assess_queued` | Cooldown: `retry_at` = cooldown end |
| `assess_queued` | First pass, then full assessment (Claude), then policy engine | `detail_queued` between the two when the whole text is not known yet, `notify_queued` with the suggestion and no letter, `draft_queued` when Chris asked for the letter or there is one already (DEC-062), or `closed` (skip); `notify_queued` with the suggestion to skip when only Chris may close the job (DEC-051) | Retry max 2, then `closed` with `needs_manual_review`, or `awaiting_user` when it has a card |
| `draft_queued` | Job page on the interactive lane if it was never read, without it when refused (DEC-072); applicability filter (code); draft with strategy selection and application (Claude); validation and checks (code); client-lens review if score ≥ 80; at most one revise | `notify_queued` | Retry max 2 |
| `notify_queued` | Post or update the Slack card | `awaiting_user` | Retry with backoff; never blocks other jobs |
| `awaiting_user` | Chris acts (LOOP cases) | `revise_queued`, `draft_queued`, `assess_queued`, `preview_pending`, `closed` | — |
| `revise_queued` | Revise step (Claude) | `notify_queued` with a new draft, `awaiting_user` with an answer | Retry max 2 |
| `assess_queued`, `draft_queued`, `revise_queued`, `preview_pending` | A new word or action of Chris (DEC-061) | The stage that it asks for, in a new turn; `awaiting_user` after "Stop" | — |
| `preview_pending` | Interactive lane: refresh, `manage_proposals create`, `get_preview` | `preview_ready`, or `awaiting_user` with the reason | SUB cases |
| `preview_ready` | Chris confirms, cancels or revises | `submitted`, or `awaiting_user` | SUB cases |
| `submitted` | Proposal sync links the application | `monitoring` | — |
| `monitoring` | Proposal sync | `closed` on terminal outcome | — |
| `closed` | Chris reopens | `awaiting_user`; `detail_queued` without a full assessment | — |
| `closed` | Proposal sync finds a live proposal for it | `monitoring` | — |
| any (not submitted) | Listing closed, or too old before Chris was told | `closed` with disposition `closed` or `expired` | — |
| `awaiting_user` | No action by Chris on the job within `policy.max_age_hours` of its card | `closed` with disposition `expired`; the card says why, without a notification | — |

(Revision 3 removed `strategy_queued`; selection and application happen in `draft_queued`.)

## Canonical Semantics

### Disposition Rules (policy engine)

Score = Σ (weight × rating ÷ 5) over six factors: evidence, commercial, credibility, timing/competition, value/stability and arrangement, less the points a thin posting costs (DEC-078), never below 0, and rounded down to a whole number (DEC-085). Weights, thresholds and every money value are settings and live in the private settings. Five ratings from 0 to 5 come from Claude; the rating of timing and competition (DEC-058), the total, gates and disposition come from code. Rules apply in order; the first match wins.

| Case ID | Condition | Disposition | Claude called? |
| --- | --- | --- | --- |
| DISP-001 | Any observation has `applied = true`, or an application exists | `already_applied` | No |
| DISP-002 | Job, client or keyword exclusion matches | `skip` (`user_excluded`) | No |
| DISP-003 | Published more than 36 h ago at discovery | `expired` | No |
| DISP-004 | Triage verdict `reject` | `skip` (triage reason) | Triage only |
| DISP-005 | Hard gate fails: exclusivity required, Azure-centered build, AI training-data work, unpaid or speculative, survey or research recruiting, firm budget below the rate floor (setting `policy.rate_floor`), below the minimum engagement (setting `policy.minimum_engagement`), filled openings, a mandatory requirement that no learning can meet (DEC-068) | `skip` (gate) | Yes |
| DISP-006 | Any of evidence (experience fit, DEC-068), commercial, arrangement rated below 3. The client has no minimum since DEC-077 | `skip` (factor minimum) | Yes |
| DISP-007 | Score below `policy.apply_threshold`; a job exactly at it passes | `skip` (score) | Yes |
| DISP-008 | Passes, with an open condition Chris must resolve (including AI proof needed) | `conditional_apply` | Yes |
| DISP-009 | Passes, with a soft downside | `optional_apply` | Yes |
| DISP-010 | Passes otherwise | `apply` | Yes |
| DISP-011 | Score ≥ 80 | Adds `boost_consideration` (see BOOST cases) | — |
| DISP-012 | The highest advertised pay is below `policy.skip_hourly_below`, or at most `policy.skip_fixed_up_to` in total; checked on discovery and again with the job details. Not for invitations and jobs Chris asked for; unknown pay passes | `skip` (pay) | No |
| DISP-013 | The first pass scores below `policy.full_assessment_from.score`, or rates evidence, commercial or arrangement below its own bound in `policy.full_assessment_from.ratings` (one bound per factor since revision 24). Its hard gates do not count here. Not for invitations and jobs Chris asked for | Result of the first pass by DISP-005 to DISP-007 | First pass only |
| DISP-014 | DISP-013 applies, but the score reaches `policy.full_assessment_from.sample.score` and the job ID falls into the sample (one in `sample.one_in`) | Full assessment all the same, to measure what the first pass loses | Yes |
| DISP-016 | Client in a country of `policy.client.lower_rate_countries` with payment not verified (DEC-077). Checked before triage, invitations included, and again with DISP-005 | `skip` (client in a region that usually pays less, with payment not verified) | No |
| DISP-015 | The job is assessed on Saturday or Sunday, and Chris neither asked for it, nor was invited, nor has a card for it | `weekend.apply_threshold` replaces the bound of DISP-007, and `weekend.full_assessment_from` those on the score in DISP-013 and DISP-014 (DEC-063, DEC-083). The other jobs, assessed or suggested on a weekend, meet the weekday bounds, or those of the weekend where its threshold is lower | — |

AI override (policy): a perceived AI gap never lowers a rating or causes a skip; it becomes a condition (DISP-008), except where a posting requires a long list of proof (DEC-049). The assessment schema records AI gaps separately so code can enforce this.

### Strategy Selection and Application (job pipeline)

| Case ID | Condition | Result |
| --- | --- | --- |
| STRAT-001 | A job reaches `draft_queued` | Code filters the active strategies by each strategy's front matter `applies_when` against the job's facts (contract type, budget or rate range, proposals tier, category tags, invitation or organic) |
| STRAT-002 | No strategy applies | The catalog's default strategy is used; the card says "no specific strategy matched" |
| STRAT-003 | The draft call returns a strategy ID | Accepted only if it is in the applicable set; otherwise one retry naming the allowed IDs, then the default strategy |
| STRAT-004 | Applied parameters returned | Money math validates: rate or effective hourly ≥ floor, minimum engagement met, boost ≤ ceiling (clamped), strategy's own bounds respected, proof points map to evidence IDs. Out-of-bounds values are clamped where safe or trigger one revise |
| STRAT-005 | Chris switches strategy (menu lists applicable strategies, plus "show all") | Redraft with that strategy fixed; `strategy_chosen_by = chris` |
| STRAT-006 | An accepted strategy change (new revision, new strategy, or retirement) | Open job drafts affected by it are marked stale, not redrafted automatically; the card offers "Re-apply with current strategies" |
| STRAT-007 | Submission | The application records strategy ID, revision, hash, front matter snapshot, parameters and features |

### Strategy Development

Strategies are developed with Chris in working sessions (DEC-041). The cases for a scheduled workflow with drafts in Slack (ANL-001, ANL-005 to ANL-010 and ANL-012) are SUPERSEDED since revision 10. What stays:

| Case ID | Condition | Result |
| --- | --- | --- |
| ANL-002 | A session on strategies starts | Code computes aggregates: market (jobs seen by category, budgets and rates, proposals tiers at discovery, client quality, posting times), outcomes by strategy and features (sample sizes included), Connects and boost spend, Chris's strategy switches and edits |
| ANL-003 | Too few new outcomes since the last session (default 10) | Market numbers only; no conclusions from outcomes |
| ANL-004 | A strategy file is added or changed | The loader checks the front matter, unique IDs and exactly one default. Pricing below the floor, new claims about Chris, and outcome claims without their sample size are raised in the session |
| ANL-011 | A changed strategy file is saved while the service runs | Valid changes take effect within half a minute (STRAT-006); an invalid file is reported in Slack and the last good set stays loaded |

### Boost Rules (money math)

| Case ID | Condition | Result |
| --- | --- | --- |
| BOOST-001 | Score < 80 | No boost, also not later |
| BOOST-002 | Score 80–84 | First band's qualification multiplier and Connects cap (setting `boost.bands`) |
| BOOST-003 | Score 85–89 | Second band: higher multiplier and cap (same setting) |
| BOOST-004 | Score ≥ 90 | Top band: highest multiplier and cap (same setting) |
| BOOST-005 | A boost budget is configured (not the case today) | Ceiling = min(band cap, remaining budget ÷ planned remaining boost-eligible applications × qualification multiplier × interest multiplier, balance − base reserve) |
| BOOST-006 | No boost budget (current setting) | Ceiling = min(band cap × interest multiplier, balance − base reserve) |
| BOOST-007 | Interest level 1–5 (Chris sets on the card; default 3) | Interest multiplier from setting `boost.interest_multipliers`, rising with the level; level 3 is neutral (1.0) |
| BOOST-008 | Live competitive bid data exposed by Upwork (U-008) | For a submitted proposal whose client is active: the bid of DEC-089 within the maximum; otherwise Chris decides whether to go higher (SUB-016) |
| BOOST-009 | No live bid data | The offer names the ceiling; the price shows when Chris taps Check boost price (SUB-015) |
| BOOST-010 | Balance − base reserve ≤ 0 | Boost 0, and the card warns that Connects are low |
| BOOST-011 | The maximum for a boost: Chris's number for the job, which wins, or the ceiling when the strategy's `boost` is `when_client_active` | Every proposal is submitted without a boost. Submit approves the maximum for later (SUB-028); `never` and 0 mean no boost, and Upwork boosts no answer to an invitation |

#### Boost Rules of Upwork

From the Upwork Help Center (articles 4406395531795, 40444834983059, 211060388, 57221525626643, 57221802476179, 11983621573395), read on 2026-12-15 and 2026-12-16, and checked against the Connects history of the account (SRC-022). They are part of the prompts for advice and conversation (`src/policy/upwork-rules.ts`).

- The auction has four slots and ends seven days after the job was posted, or with the first hire. Some jobs and some freelancers are not eligible.
- A bid below the recommended amount is refused. The most one can bid is the balance minus the cost of the proposal itself.
- One boost per proposal, and the bid cannot be changed. Upwork's own documents disagree on whether a submitted proposal can still be boosted (ASM-010). If it can, a submitted proposal can only get one if it went out without, and the client has not accepted, declined or made an offer.
- A boost ends when the client interacts with the proposal, has seen it several times without acting, or it is outbid.
- The bid is charged when it is in the top four at the end of the auction, even if the client never did anything, or when the client interacted with the proposal while it was boosted. Otherwise it comes back after the auction. Withdrawing the proposal does not avoid the charge (article 40445074387475).
- The refund does not come at the moment of being outbid, but when the auction ends. The Connects history then shows a return (`… refund period ended itm` or `otm`, or `… refund 1st hire itm`), and when the bid is kept, a `clearing charge` of the same amount in the same second. "itm" seems to mean in a top slot, "otm" not; Upwork does not document the labels.
- On a few random jobs Upwork tests boosts: a bid is recorded and nothing is charged.
- The base cost comes back only when the client cancels the job before a contract, or Upwork removes it. A hire of someone else, a decline, an unread proposal, an expired job and a withdrawal return nothing.

USD cost is shown at $0.15 per Connect (setting). Base reserve = average base Connects cost × reserved applications (setting, default 10).

### Submission Rules (submission service)

| Case ID | Condition | Result |
| --- | --- | --- |
| SUB-001 | Chris taps Prepare; refresh `get` shows `can_apply` true and not `applied`, and the draft answers every question on the page | `manage_proposals create` with the current draft, and terms, without a boost; `get_preview`; stage `preview_ready`; the card shows the official preview, Connects and USD, with Submit and Go back |
| SUB-002 | Chris taps Prepare | A job page that was never read, and no questions pasted: the page is opened first (DEC-073). Upwork refuses or a cooldown runs: no preview, and the card offers *Paste the questions*. A question on the page or in the paste that the draft does not answer goes into a new draft first |
| SUB-003 | Chris has applied (own record, the search's or the page's `applied`), the page shows the job closed or `can_apply` false, or the preview shows `can_apply` false | No preview kept; the card states why |
| SUB-004 | Chris taps Confirm; preview `ready`, unexpired, stored terms hash equals the shown terms | `confirm_preview` once; stage `submitted`; card updated |
| SUB-005 | Confirm tapped again, or a duplicate event | Ignored (idempotent on `preview_id`) |
| SUB-006 | Confirm after expiry | Refused; card offers Prepare again |
| SUB-007 | Draft, terms, boost or strategy changed after the preview | Preview marked `cancelled`; Confirm disabled; Prepare again required |
| SUB-008 | Write call fails (not throttling) | Upwork's list of proposals is read back. Not there: preview `failed`, an entry in the issue log, and the card asks Chris to submit by hand (SUB-023) |
| SUB-009 | Interactive call throttled | Background lanes stay paused; one retry after the stated cooldown; Chris is told |
| SUB-010 | Anyone other than Chris taps | Rejected and logged |
| SUB-011 | Upwork requires `acknowledge_policy` | Shown to Chris with its text; Chris acknowledges it on upwork.com (revision 7: the service does not call it) |
| SUB-012 | The preview asks screening questions the draft does not answer | No preview is kept; the questions go to a redraft; Chris taps Prepare again |
| SUB-013 | Confirm returns or fails | The proposal list is read back; the job counts as submitted if Upwork lists it, or if Upwork accepted the confirm without objection |
| SUB-014 | A proposal is submitted (DEC-054) | The preview carries no boost. The card and the Submit button name the maximum for the automatic one later, which can be changed there without a new preview. The gateway refuses `create` with a boost |
| SUB-015 | Chris taps Check boost price for a submitted proposal | `manage_proposals edit` with the limit (at least 1 Connect, to learn the price), then with the bid of DEC-089; Confirm spends it, once; the proposal is read back |
| SUB-016 | The bid needed is over the limit | Nothing is kept. The button becomes "Go higher: check N Connects"; Chris can also name an amount |
| SUB-017 | Upwork refuses a boost and names the price of a slot | The refusal is stored with the price and what Chris could bid at most. Above the balance, the offer is settled with that reason, and a boost is not suggested again at this price |
| SUB-018 | SUPERSEDED (revision 19, DEC-054). A boost sent along with a new proposal takes no slot | The preview is made without a boost, and says so |
| SUB-019 | A preview runs out, or its button is tapped after it was used | The message goes back to the step before and says that nothing was spent; a used button changes nothing |
| SUB-020 | Chris asks for a boost, with or without an amount, while the client is silent (MON-010) | No preview; the answer says that there is no boost yet, and why |
| SUB-021 | Upwork cannot read the job when Chris taps Prepare | The job stays with Chris. The card says that it is probably private and asks: wait for an invitation, try again or skip (DEC-055) |
| SUB-022 | Chris was invited to the job | The same two taps, with `accept_invitation` in place of `create` (DEC-088). Afterwards the proposal is looked for among the accepted invitations too. When Upwork fails to submit it, the card links to the invitations on Upwork (SUB-023) |
| SUB-023 | Upwork took the confirmation and did not submit | The card says that nothing was sent, links to the job, keeps the text to copy, and gives what Upwork Support needs (job, error, time, trace ID). Another try counts only after an hour |
| SUB-024 | The letter or an answer has a gap, such as a placeholder | No preview; the gap is named |
| SUB-026 | Chris pastes the client's questions | Kept as the job's questions, "none" as none, numbers and bullets dropped; the preview goes on from them, with a note that they are Chris's |
| SUB-027 | Upwork refuses the confirmation with `JOB_IS_NO_LONGER_AVAILABLE` and does not list the proposal | Job closed with its reason; no failure to send by hand and no issue logged; the thread says that nothing was sent |
| SUB-025 | Chris asks for something else while a preview is being made | The preview does not count and is cancelled. Nothing is sent. Once Chris has confirmed, nothing can stop the submission, and the other action is refused with that reason |
| SUB-028 | A proposal with an approved boost is looked at, and the client is active | Prepared with the bid of DEC-089 and confirmed at once, at any hour. Chris can call it off until it is being confirmed. While Upwork is busy it waits for the next look. Above the maximum, Chris is told once, and it goes on when they raise the maximum. A restart in the middle is settled by reading the proposal first |
| SUB-029 | Which bid | The table in TST-012, for example bids of 500 and 10: 13 Connects for second place |
| SUB-030 | Upwork refuses the automatic boost, or its result is not clear | Never sent again by the service. Chris gets a message with the suggested bid and the link to the proposal; *Work out a bid* takes the bids they see on Upwork and returns what to bid |

### Proposal Monitoring Rules (proposals workflow)

| Case ID | Condition | Result |
| --- | --- | --- |
| MON-001 | A look differs from the last one | One event per kind of change. The first look is only a baseline, and numbers Upwork did not give are never a change |
| MON-002 | The client opened or messaged applicants since the last look | The client counts as active. Shortlisting, invitations, interviews, more proposals, an offer, a hire or a closed job do not |
| MON-003 | Already boosted, opened by the client, someone hired, job closed, not waiting any more, over 7 days old, or refused by Upwork at a price above the balance | A boost cannot help, so none is suggested |
| MON-004 | Cadence (setting `monitor`) | Up to 7 days old: hourly, and less often when many are live, so that all looks together stay below `monitor.looks_per_day`. Older: twice a day. After 30 days: no longer watched |
| MON-005 | The client is active, no automatic boost was approved with the proposal, and neither the strategy nor Chris ruled a boost out | Offered to Chris at once, without waiting for advice. In quiet hours it is left to the advice of the morning |
| MON-006 | Other events, or Chris asks for a review | Claude advises (wait, boost, prepare for a call, answer the client, consider withdrawing, stop following); Chris hears only what is worth telling. Held in quiet hours |
| MON-007 | Upwork refused a boost before | Its price is compared with the balance and the limit before anything is suggested (SUB-017) |
| MON-008 | News about a proposal that already has a message | Same purpose and still open: the message is updated without a sound. Another purpose: a new message, and the old one shrinks to one line. A boost that Chris declined is not raised again. Nothing to do while something is open: a reply in its thread |
| MON-009 | The moment of an open boost offer passes | The message says that it is too late, and why; its button is gone. When only the client went quiet, the offer may come again with new activity |
| MON-010 | No activity (MON-002) was seen since the submission, or the last was seen longer ago than `boost.client_active_within_hours`. Activity counts from the look before the rise, so a long gap between two looks never makes it fresh | No boost is suggested or prepared. The card says what the service waits for |
| MON-011 | The advice asks for an answer to an offer while Upwork shows none, or for a call or a withdrawal while the proposal is not live any more; or an open task gets there later | It becomes news without a task, and is recorded in the issue log; an open task is settled within a minute, with the reason, and cannot be put back |

### Client Message Rules (messages workflow)

| Case ID | Situation | Result |
| --- | --- | --- |
| MSG-001 | A room moved since the last look | Its messages are read. The newest one is from a client: stored as `new`. From Chris or their side: what was open in the room becomes `answered` |
| MSG-002 | A stored message is unanswered for `messages.unanswered_minutes` | The room is read again, then Claude judges the message. Urgent: a message in Slack (`waiting`), which in quiet hours waits for the morning while the away message goes out (DEC-067). With `messages.automatic_reply: none` nothing is judged at night. Not urgent: on the list of what waits (`later`). No answer needed: settled |
| MSG-003 | Claude is not available or fails three times | The message comes to Slack without an analysis |
| MSG-004 | Chris sends an answer from the window | The message is claimed, the room is read once more, and the answer goes out once |
| MSG-005 | The client wrote again, or Chris answered on Upwork, before the answer goes out | Nothing is sent. The newer message is judged anew, or the old one is settled |
| MSG-006 | The result of sending is lost | The room is read. The text is there: `answered`. It is not, or that cannot be read: back to Chris with the reason, never sent again without them |
| MSG-007 | Chris taps a button, opens a window or replies in the thread | `held`: nothing goes out without Chris any more for this message |
| MSG-008 | No reaction for `messages.automatic_after_minutes` after the message in Slack | By `messages.automatic_reply`: nothing, the away message, or the answer where there is a safe one (DEC-064). Never in a group, and not when the client got one within the last day; Slack then says so instead of naming a time |
| MSG-009 | The message is older than `messages.max_age_hours` | Left alone |
| MSG-010 | An away message went out | The message stays `waiting` with its buttons, and on the list of what waits. Slack shows what was sent |
| MSG-011 | The last message in a room is one that the service sent on its own | It is passed over: the client's message before it still counts as unanswered, until Chris writes |
| MSG-012 | The quiet hours end | What came up at night and is still open comes to Slack, with what the client got |

### Revision Loop Rules (action handlers)

| Case ID | Chris's action | Result |
| --- | --- | --- |
| LOOP-001 | Replies in the job thread | Revise step (Claude) returns either an answer (posted in the thread) or a revision (new draft version within the same applied strategy, checks, card updated) |
| LOOP-002 | Switches strategy | STRAT-005 |
| LOOP-003 | Edits terms (rate or price, hours, duration, milestones, boost timing) in the window "Change something" | Code validates against the rate floor, minimum engagement and the strategy's bounds. Terms update; if the draft text mentions changed values, redraft; otherwise keep the draft |
| LOOP-004 | Edits the letter or answers in the same window | New draft version authored by Chris; checks run and warnings show; their text is not changed automatically |
| LOOP-005 | Answers questions in the window, or adds a fact | Re-assess with the fact. The thread says what changed in the match, with a mention; redraft unless the new suggestion is to skip (LOOP-016). All questions left open: the official preview is prepared |
| LOOP-006 | Skips (reason; optional exclusion of client or keyword) | `closed`; card collapses with Reopen |
| LOOP-007 | Reopens | The job returns at once as it was, with its suggestion and its draft, without another assessment. A job that never had a full assessment gets one |
| LOOP-008 | Changes settings (in the file) | New settings version; policy engine recomputes active jobs without Claude. Newly qualifying jobs → `draft_queued`; newly disqualified → `closed` (`settings_change`), but a job that only Chris may close (DEC-051) just gets other labels and another score; cadence changes apply at the next tick; Slack says how many jobs opened, changed and closed |
| LOOP-009 | Changes policy prose or a document (in the file) | Applies to the next Claude step. Finished assessments and drafts stay as they are, unless Chris asks for a job again |
| LOOP-010 | Revises while a preview is ready | Preview cancelled (SUB-007); normal revision flow |
| LOOP-011 | Sets the interest level | Boost ceiling recomputed; card updated |
| LOOP-012 | Accepts, rejects or discusses a strategy draft | SUPERSEDED (revision 10, DEC-041) |
| LOOP-013 | Saves several things at once | Everything is recorded. Edits are saved on the current draft. The job goes to the earliest step needed: answers or facts → assess; another strategy → draft; an instruction → revise; only edits → an updated card. Edits and instructions travel along when a new draft is written. Nothing changed → an error, no step runs |
| LOOP-014 | Asks in Slack for a new strategy, a settings change or a feature | Recorded in the issue log as `missing_action` for the next working session, and answered with that |
| LOOP-015 | Looks at a card | One question, one row of buttons, chosen by the step: answer questions, apply, write, skip or keep going, submit. While a step runs, no button |
| LOOP-016 | Has a job whose new assessment falls below the bounds | When Chris engaged with it (DEC-051), the job stays open. The card suggests to skip it and says what changed; Chris skips it, asks for a new draft, or keeps the one there is. Otherwise the job is skipped without asking: the card shows the reason and Reopen |
| LOOP-017 | Does nothing with a card for `policy.max_age_hours` | The job closes by itself as expired; the card shows the reason and Reopen |
| LOOP-018 | Sets a job aside until an invitation, with the button or in words, also after skipping it | Closed as `invitation_only`, without an exclusion and without a mark. When the invitation comes, a job with an accepted assessment and a draft returns at once as a new message, marked as urgent (SUB-022); any other is analyzed first |
| LOOP-019 | Says something about a job while it is being worked on | A fact before the assessment is noted and read by it. During or after the assessment, the job is assessed again with it. A wish for the draft goes into the one being written, which starts over (DEC-059) |
| LOOP-020 | Sends a second message or taps another button on the same job before the first is done | The first is stopped and the second takes its place (DEC-061). A message about the draft is kept, so the answer covers both, and the later one counts where they contradict each other. "Stop" gives the job back with the draft it had |
| LOOP-021 | Taps "Write the proposal" on a suggestion, or asks for it in words | The letter is written with what was said so far, and the card comes back with it. In words, the wish is part of the first draft (DEC-062) |

## Upwork Access

### Lanes and Cadence (initial; tuned from Phase 1 data; all values are settings)

| Source | Operation | Day (07:00–23:00 ET) | Night (23:00–07:00 ET) | Paging Rule | Lane |
| --- | --- | --- | --- | --- | --- |
| `feed` | `find_jobs smart_search` `mode=most_recent`, `from_date = high-water mark − 30 min`, `limit=10` | Every 5 min | Every 30 min | Next page only while every row is unseen; max 3 pages per tick | discovery |
| `market:<name>` | `find_jobs search` per category (DEC-043, DEC-046), `sort=recency`, `limit=10`, `include_full_details=true` | All categories every 3 min | Every 30 min | Next page only while at most two rows are known; max 2, or 30 after downtime | discovery |
| `search:<category>` | `find_jobs search` `title=<1–3 words>`, `sort=recency`, `limit=10`, `include_full_details=true` | One title per 15-min tick, in rotation | One category per 30-min tick | Page 2 only if page 1 is all unseen; max 2 | discovery |
| detail | `find_jobs get` | Only jobs without their whole text, and proposals whose client became active; at most `background_calls_per_day.job_page` in 24 hours, none for 24 hours after a refusal (DEC-072); ≤ 1/min | Same | — | detail |
| account | `get_freelancer_dashboard check` | Every 15 min | Every 30 min | — | account |
| invitations | `list_freelancer_proposals invitations` | When the dashboard shows new invitations | Same | — | account |
| proposals | `list_freelancer_proposals list` (plus other statuses as needed) | Every 60 min | Every 120 min | Follow cursor until known rows | account |
| messages | `get_messages list_rooms`, then `list_messages` only for rooms that moved since the last look | `schedule.messages_minutes` | 30 min | The 20 rooms that moved last | account |
| profile and exemplars | `get_profile`; `list_freelancer_proposals` Offered/Hired | Not built, and `get_profile` is not in the allowlist (P3-T048) | — | — | account |
| rate insights | `get_rate_insights` for key categories | Not available: the tool answers client accounts only (checked 2026-12-15), and it is not in the allowlist (P3-T048) | — | — | — |
| Chris's actions | SR-007 operations | On demand | On demand | — | interactive |

On Saturday and Sunday, `feed`, `market` and `search` run `weekend.slower` times less often (DEC-063). Messages, proposals and the account keep their pace.

### Rate Reservation (OR-008)

- Global ceiling 6 calls/min (setting). Background lanes together are capped at 4/min, leaving 2/min that only the interactive lane uses.
- When Chris taps Prepare or Confirm, all background lanes pause until the action completes, or for at most 3 minutes.
- Background `get` stays at ≤ 1/min because the browse throttle may be shared with Chris's own use of upwork.com (ASM-006).
- On any throttle signal, background lanes back off first (exponential) and stay reduced until 30 minutes pass without a signal.
- Connects follow the same idea: boost recommendations never dip into the base reserve (OR-011).

### Throttle and Error Handling

| Condition | Behavior | Alert |
| --- | --- | --- |
| `get` returns 403 / `JOB_BROWSE_COOLDOWN` | Also `PERMISSION`. Pause the detail lane for the stated cooldown, then 1, 2, 60, 120 and 240 minutes while refusals go on. A restart keeps the count. Jobs go on without the page where possible | The Home tab shows it |
| Search or feed throttled | Exponential backoff on that lane; no retry within the same tick | After 30 min |
| 401 / auth failure | Pause all lanes | Immediate, with the re-auth command |
| Parameter error | One corrected retry where the fix is known; otherwise log | On repeat |
| Network error | Retry with backoff, max 3 | After 15 min of failures |
| Interactive call throttled | SUB-009 | Immediate, in the job thread |

## Claude Steps

| Step | Workflow | Default Model | Effort | Input | Output (schema-validated) | Trigger |
| --- | --- | --- | --- | --- | --- | --- |
| Triage | Job pipeline | `claude-haiku-5-5` | low | Up to 10 job rows from one discovery page + triage rubric (cached) | Per job: `verdict`, `reason_code`, `reason`, `red_flags[]` | New jobs after prefilter |
| First pass (`quick_assess`) | Job pipeline | `claude-haiku-5-5` | medium | Same as Assess | Same as Assess | Detail fetched for a `plausible` or `strong` job (DEC-045) |
| Assess | Job pipeline | `claude-sonnet-5-5` | high | Job detail, client record, profile and evidence, qualification rubric (cached prefix) | `facts`, `requirements[]`, five `ratings` with rationale (code adds timing and competition, DEC-058), `delivery` (Chris or team), `conditions[]` and `ai_gaps[]` (each a question with its answer type and options), `reasons_to_apply[]`, `soft_downsides[]`, `risks[]`, `summary` (outcome, problem, why now) | First pass reached the bounds (DISP-013) or the job is in the sample (DISP-014); invitations; again on material change, a new fact, or when Chris asks for it. A job that fails a minimum or a gate gets a short answer, because nobody reads it |
| Draft (select and apply strategy) | Job pipeline | `claude-opus-5-5` | high | Job, assessment, code-computed `strategy_facts` (effective hourly at the advertised budget, client's comparable paid rates from sampled contracts labeled as a sample, raw bid statistics with units flagged, proposals tier, interviews, invites, hires, minutes since posting, Connects cost and balance, boost ceiling), the applicable strategies (STRAT-001), writing guide, evidence register, exemplar proposals, Chris's facts; a fixed strategy when Chris switched | `strategy_id`, `fit_rationale`, `parameters`, `cover_letter`, `screening_answers[]`, `terms`, `highlights[]` (evidence IDs), `claim_audit[]` | Chris asks for the letter (DEC-062); LOOP-002, -003, -005; STRAT-006 re-apply |
| Client-lens review | Job pipeline | `claude-sonnet-5-5` | medium | Draft, job, typical competing-proposal patterns | `stands_out[]`, `generic_parts[]`, `missing[]`, `verdict` (`send`, `revise`) | Score ≥ 80 (DEC-020) |
| Revise | Job pipeline | `claude-opus-5-5` | high | Current draft, applied strategy, job, thread history, Chris's reply | `type` (`answer`, `revision`), answer text or revised draft fields | LOOP-001; check or review failure |
| Strategy analysis | — | — | — | — | — | SUPERSEDED (revision 10, DEC-041) |
| Strategy revise | — | — | — | — | — | SUPERSEDED (revision 10, DEC-041) |
| Advise | Proposals | `claude-opus-5-5` | medium | The changes on up to a batch of proposals, their last looks, terms, letter, job and the boost limit from code | Per proposal: action, reason, whether it is worth telling Chris | MON-006 |
| Reply | Messages | `claude-opus-5-5` | high | The conversation, the job, background, evidence, commercial rules, voice, the rules for client messages | `needs_reply`, `urgent`, `headline`, `about`, `analysis`, two or three `options[]`, and what could go out without Chris: `can_answer`, `answer`, `evidence_ids[]`, `away` | MSG-002 |
| Command | Commands | `claude-opus-5-5` | low | Chris's message, the conversation, the job of the thread | Action calls (FR-020) and a short reply | A Slack message |

- Except for the command step (AR-015), requests use structured outputs (`output_config.format`), never forced tool choice. Opus requests set effort explicitly (its default is `medium`), enable server-side refusal fallback, and check `stop_reason` before reading content. Long outputs stream.
- The static prefix (policy, profile, evidence, writing guide, active strategies) comes first and is cached; per-job content follows. An accepted strategy change changes the prefix once. The instructions of the assessment are cached for an hour, and a request of one token renews them after 50 idle minutes (DEC-065).
- Draft checks in code: no em dashes; no "not only … but also"; word count only against extremes (under 50 or over 350; the writing guide aims for 80 to 200, client instructions override); every claim in `claim_audit` references an evidence ID at level L0–L2; the opening does not start with title, years, JSS or earnings; no gap left to fill in; no other weekly hours than the register states (Q-006). A failure triggers one revise call listing the violations.
- Credentials: the container reads `ANTHROPIC_API_KEY` from `.env`. For local scripts outside the container, `ant auth login` also works. If Claude Code warns that its own `/login` is expiring, run `/login` first so Claude Code does not switch to the Console sign-in.

### Cost (measured on 2026-12-15)

A weekday brings about 145 jobs with a known posting time, of which about 50 pass the pay limits and triage. Average cost per call: triage under $0.001 for ten jobs, first pass $0.003, full assessment $0.09 (three quarters of it output and thinking), draft $0.25.

| Step | Calls per weekday | Cost per weekday |
| --- | --- | --- |
| Triage | ~30 | ~$0.02 |
| First pass | ~55 | ~$0.17 |
| Full assessment | ~15 (18 of 64 stored jobs reach the bounds) | ~$1.40 |
| Draft, review, revisions | ~3 (assumed; no draft came from the workflow yet) | ~$0.90 |
| Advice and commands | ~5 | ~$0.10 |
| Total | | ~$2.60, about $70 a month with quieter weekends |

Without the first pass the full assessments alone would cost about $4.50 per weekday. To be checked against `llm_call` after a full week.

Since 2026-12-17 (revision 24) the letter is only written when Chris asks for it, fewer jobs reach the full assessment, rejected jobs get a short one, and the instructions stay in the cache. Measured over a day and a half before that, assessments were about 60% and drafts about a quarter of the cost. The effect is to be measured over a full week in `llm_call`.

## Slack Interface

- **Where:** a workspace only for Chris (DEC-042). Job cards, summaries and system alerts go to Chris directly from the app.
- **Scope:** notifications, feedback, approvals and starting workflows. Strategies, settings, policy, the issue log and design samples are handled in working sessions (SRC-014).
- **Every message (FR-029):** a large line with its purpose, labels, the job with a reminder of what it is, the explanation, then one row of buttons. 🚨 now, 👉 decide, anything else asks nothing.
- **Job card, step 1, decide:** the question depends on the job: apply, answer my questions first, write a proposal, or "I would skip this job" with the reasons. Above the buttons: match, pay type, age, proposals, summary, opportunity, client budget, Connects and client. Folded below: why it fits, risks and what is still open, draft, competition and boost, match by factor, client, claims, posting (FR-051). Parts that do not fit continue in the thread (DEC-039).
- **Review of suggestions (FR-051, DEC-080):** one message about the stack: how many jobs wait, a table of their matches in bands of five, the first one, and *Start the review* with the pause buttons of Home. Then one card at a time, best match first; under its buttons the card being reviewed names the next job with its match, has the box *Show it when I decide on this one* and *Next job now*. While a review runs, the message only keeps count; after it, it says how it ended.
- **Job card, step 2, check and send:** the official preview with its price in Connects and USD, the balance after it and that no boost goes along, with "Submit and spend N Connects" and "Go back".
- **After a tap (FR-030):** the buttons give way to what Chris chose, then to the result and what is possible next. The same result goes to the thread. A step that takes minutes ends with a mention in the thread, because Slack is silent about updates.
- **Windows:** answer (open questions), change (terms, whether a boost may come later, strategy, highlights, interest, letter, answers, instruction, facts), skip (reason, exclude client or keyword).
- **News about a proposal:** one current message per proposal (MON-008), with the purpose on top: boost now, answer the client, get ready for a call, withdraw, over, nothing to do. A boost goes through "Check boost price" and then "Boost with N Connects" on the same message.
- **Messages from clients (FR-042):** one current message per conversation: what the client wrote, what it means, two or three answers, each with a button that opens it in a window where Chris can change and send it, "Write my own", "I answer on Upwork", and what would go out without Chris.
- **Problems:** one message per problem while it lasts, updated in place, marked as over when it ends; "Got it" takes it off the list.
- **Summary (FR-007) and Home (FR-033)** show the same list of what waits for Chris.
- **Threads:** history, details and conversation, never buttons. A reply is about the message it stands under (FR-031). A message anywhere else in the conversation is a request in plain words (FR-020), and the newest messages about jobs go along as context.
- **Titles of parts** use Slack's rich text title, because emoji in the plain title show as their names.
- **Sample:** `docker compose exec app node src/sample.ts` posts an invented job to look at the card; nothing on it reaches Upwork or Claude.
- **App Home (FR-026):** state and problems; buttons to refresh, look for jobs, pause and resume suggestions or everything (FR-050), and set a temporary match threshold (FR-052); tiles with the numbers of the day (being worked on, proposals followed, Connects, Claude spend, open issues, jobs found); what waits for Chris, at the top, with the message about the stack when it waits; each source with its state, cadence, last and next read; the jobs in a sortable table with a list to choose; a chart and table of the last 24 hours; the newest proposals; the settings that Chris can change there, with one button for all of them (FR-052); help. The page is written anew every five minutes and when it is opened, so an old time on it means that the service has stopped. The green dot next to the app proves nothing, because the manifest sets it to always on.
- **`/upwork` command:** `status`, `summary`, `review`, `threshold [score] [days]` or `threshold reset` for the temporary one, `threshold weekday [score]` or `threshold weekend [score]` for a standard one (FR-052), `analyze <job link>`, `proposals`, `exclude <keyword>`, `pause` and `resume` with an optional workflow or `suggestions`; anything else is read as plain words.
- A redraft changes the existing card, and the earlier draft goes folded into the thread; it does not create a new card.

### Events

| ID | Event | Urgency | Delivery |
| --- | --- | --- | --- |
| N-001 | `apply`, `optional_apply` or `conditional_apply` that cannot wait (DEC-053) | High | On the stack, which the message about it marks 🚨 (FR-051); jobs that Chris asked for and invitations at once. Held in quiet hours, except for jobs that Chris asked for (FR-044) |
| N-002 | `apply` or `optional_apply` otherwise | Normal | On the stack, for the review (FR-051); invitations and jobs that Chris asked for at once. Held in quiet hours |
| N-003 | `conditional_apply` | Normal | On the stack, for the review (FR-051); invitations and jobs that Chris asked for at once. Held in quiet hours |
| N-004 | Invitation received | High | Immediate; held in quiet hours |
| N-005 | Proposal news (opened, shortlisting, interviews, hire, status change) with advice | Normal | When the advice says it is worth telling; one message per proposal (MON-008); held in quiet hours |
| N-006 | System problem (auth expired, persistent throttle, budget cap, stalled source, error spike, failed analysis run) | High | Immediate; one message per problem; held in quiet hours unless Chris was active in the last 30 minutes |
| N-007 | Summary | Low | At `slack.summary_hours` |
| N-008 | Preview ready | High | On the card, with a reply in its thread |
| N-009 | Submission result | High | Card update and thread message |
| N-010 | Strategy drafts raised | — | SUPERSEDED (revision 10, DEC-041) |
| N-011 | Time for a planned boost (MON-005) | High | Immediate; not in quiet hours |
| N-012 | A new suggestion or draft after Chris answered or asked for something | High | Card update, and a reply with a mention |
| N-013 | A job that Chris waits for has to wait, or has not moved for 15 minutes | High | Once, in its thread, with the reason; without a known reason also an entry in the issue log |
| N-014 | An urgent message of a client that Chris left unanswered (MSG-002) | High | Immediate; in the morning for a message of the night |

## Hosting and Uptime

The PC is configured not to sleep (Chris, 2026-12-14). Remaining recommendations for Chris: enable Docker Desktop "Start when you sign in"; containers use `restart: unless-stopped`. A Windows Update restart stops the service until Chris signs in again; the health check and catch-up cover the gap. Moving to the in-house server is copying the Compose files and `.env`, cloning the private repository, then restoring the latest `pg_dump`.

## Security and Privacy

- Trust boundaries: Upwork data, Slack free text and Claude output are untrusted. Claude output is schema-validated; policy and money decisions are recomputed in code; analysis results pass guardrails before Chris sees them.
- Write safety: background lanes allow only read operations. The interactive lane allows only the SR-007 list, reachable only from action handlers, bound to one preview and Chris's user ID (SR-007 to SR-009, SUB cases).
- Prompt injection: job text cannot cause actions because Claude calls have no tools; free text cannot trigger writes (SR-008).
- Repository hygiene (SR-010, SR-011): the public `.gitignore` excludes `.env`, `private/` (the private repository clone) and `data/` (database backups and real fixtures); the public repository ships `*.example` templates and synthetic fixtures; a secret scan runs before each push to either repository.
- Secrets in `.env` and a Docker volume, never committed or logged.

## Data and Persistence

- Job pipeline: Postgres with versioned SQL migrations; observations in JSONB.
- Strategies, documents about Chris and, once there is something to record, the analysis context: markdown files in the private repository (DR-011, DR-013).
- Policy prose, evidence register and settings seed: private repository (DEC-028).
- Nightly `pg_dump` to `data/backups/` (local only, SR-011); with the private repository it is the migration path to the in-house server.
- No migration from ChatGPT data (XR-005). Applied history is rebuilt by the proposal sync and the `applied` flag.

## Concurrency and Idempotency

- Single app instance. Stage transitions use conditional updates (`WHERE stage = <expected> AND turn = <expected>`), so a step never runs twice for a job and an outdated one changes nothing (DEC-061). New facts and messages of Chris are added in the same statement.
- New jobs go through assessment and drafting one after the other, which reuses the prompt cache. Two more places in each step only take jobs that Chris waits for. Four messages of Chris are handled at the same time.
- Unique constraints: `job.id`; `observation(job_id, type, payload_hash)`; `preview.preview_id`.
- Confirm locks the preview row and checks status before calling Upwork (SUB-005).
- The service only reads the private files. A file caught half-written fails to load, keeps the last good version and is read again when it changes.
- Every step is safe to rerun after a crash; Claude results are stored before the stage advances.

## Observability and Operations

- Structured JSON logs to stdout.
- `upwork_call` and `llm_call` feed App Home and the summary: calls by lane, throttles, spend, discovery-to-notification latency (p50, p90), funnel counts, strategy usage.
- `/health` endpoint with per-source last success and queue depths.
- Runbook: re-authenticate Upwork, rotate keys, restore backup, pause, move hosts, revert a strategy change (git revert in the private repository).

## Testing Strategy

Test scope (answered by Chris: minimal, necessary only):

| Test ID | Covers | Phase | Why it is necessary |
| --- | --- | --- | --- |
| TST-001 | Policy engine: DISP-001 to DISP-015, score math | 2 | Wrong results silently mis-rank or skip jobs |
| TST-002 | Money math: economics, BOOST-001 to BOOST-010, Connects reserve, STRAT-001 and STRAT-004 (applicability and parameter validation), ANL-004 guardrails | 2 (ANL-004 in 5) | Wrong results spend Connects or underprice |
| TST-003 | Submission guard: SUB-001 to SUB-011, SUB-014 to SUB-018, write operations unreachable from background code, actor check | 3 | Prevents unapproved writes and double submission |
| TST-004 | Lane reservation: background pauses and yields to interactive calls | 1 | Chris must never be blocked from submitting |
| TST-005 | Proposal monitoring: MON-001 to MON-004, MON-007, MON-008, MON-010, MON-011 and boost timing (BOOST-011) | 3 | Wrong results offer boosts that cannot help, or miss the moment |
| TST-006 | Job card and windows: one question and one row of buttons per step, urgency, an untouched window changes nothing, every input type is read, LOOP-007, LOOP-013, LOOP-015 and LOOP-016, and Slack's size limits | 3 | A misread form changes a price or a claim without anyone noticing; a card that is too large is never posted |
| TST-007 | Claude budget: share of a day, whole month never above the budget | 3 | A mistake costs money or stops the service for days |
| TST-008 | Job pages: a refusal is a limit, jobs go on or wait, and none counts as failed; a job with its whole text is never opened; background work stops at its number in 24 hours and for a day after a refusal | 2 | Good jobs were lost without anyone noticing |
| TST-009 | The competition curve: smooth, projected from early counts, held once a card is out; old counts; what Chris says during a step (LOOP-019) | 3 | A jump in this number took back suggestions while Chris was answering them |
| TST-010 | The newest word wins: a second action stops the first, both messages are kept, a late answer does not count, no job is worked on twice at once | 3 | Chris was refused or kept waiting while the service worked on a job |
| TST-011 | Client messages: one answer at most, none after Chris answered or the client wrote again, nothing automatic while it is off or Chris reacted, what an automatic text may say | 3 | A wrong message goes to a client under Chris's name and cannot be taken back |
| TST-012 | Boost bids: the place and the bid for given bids and a maximum, never above the maximum | 3 | A wrong bid cannot be changed and is charged in full |

No other unit tests in V1. Phase 5 builds an evaluation set for the Claude steps.

## Validation Protocol

Commands: `pnpm test`, then `pnpm typecheck` (no build step, DEC-033). Lint and format are not set up yet (TR-002 is partly met). Each phase closeout also checks SR-010 and SR-011 (AC-014).

## Phases

### Phase 0: Feasibility Spike (Upwork MCP from code)

- Goal: prove a Node MCP client can authenticate to `https://mcp.upwork.com/mcp`, refresh tokens without a browser, and call the read tools; read the write tools' documentation; answer the unknowns. No write calls.
- Unknowns: U-001 OAuth with dynamic registration and localhost redirect, token lifetime; U-002 result format; U-003 throttle response at ~6/min for search and feed; U-004 whether `get` includes screening questions and attachment names; U-005 exact proposal counts or tiers only; U-006 a stable client identifier for client exclusions; U-007 `org_uid` still valid; U-008 whether live boost bid data is exposed (preview or job detail); U-009 what `get_rate_insights` returns; U-010 preview expiry, preview contents, and whether `acknowledge_policy` is required.
- Gate: go/no-go recorded in `docs/development/phase-0-findings.md`. If OAuth from code fails: stop and choose between the Agent SDK with a token, Claude Code headless as the Upwork lane, or applying for Upwork API access.

| Task ID | Task | Requirements | Deliverable | Verification | Status |
| --- | --- | --- | --- | --- | --- |
| P0-T001 | Acting as Chris (`env -u GH_TOKEN gh repo create …`; authorized 2026-12-14): create the public repository `upwork-acquisition` and the private repository `upwork-acquisition-private`; clone the private one into the gitignored `private/` folder; `.gitignore` covers `.env`, `private/` and `data/`; this plan is committed with policy numbers replaced by setting names, the originals moving to the private settings seed (DEC-028). Commits and pushes still need Chris's approval | AR-007, PR-004, PR-008, SR-010, SR-011 | Two repositories, local layout | Public repo has no SR-010 content; private repo is private | COMPLETE |
| P0-T002 | Minimal spike script: MCP client with OAuth, list tools | AR-005 | `spikes/` script (removed on 2026-12-23, P3-T048) | Tool list printed | COMPLETE |
| P0-T003 | Call each read tool once; save fixtures in the local data folder only | ASM-002, SR-011 | Fixtures | Files present in `data/` only | COMPLETE |
| P0-T004 | Light throttle probe (short sequence at planned cadence, stop at first refusal) | ASM-003 | Findings entry | Recorded | COMPLETE |
| P0-T005 | Write findings and the go/no-go | — | `phase-0-findings.md` | Chris acceptance | COMPLETE |
| P0-T006 | Read `get_tool_help` for `manage_proposals`, `get_preview`, `confirm_preview`, `get_rate_insights`, `boost_profile` (documentation only) | U-008–U-010 | Findings entries | Recorded | COMPLETE |

### Phase 1: Foundation, Discovery and Slack Basics (no Claude)

- Goal: a running Compose stack that discovers, stores, deduplicates and prefilters jobs, respects lanes and the interactive reservation, survives restarts, and sends system alerts and a plain "new jobs" digest to Chris in Slack.
- Acceptance: 48 h run including at least one restart; no unhandled throttling; measured calls/day, new jobs/day per source, feed overlap with searches, discovery lag; simulated auth failure raises an alert; TST-004 passes.

| Task ID | Task | Requirements | Deliverable | Status |
| --- | --- | --- | --- | --- |
| P1-T001 | Bootstrap: TypeScript, pnpm scripts, Dockerfile, Compose (app + Postgres, private repository and local data folder mounted), `.env.example` | AR-006, TR-002, SR-010 | Runnable skeleton | RUNNING |
| P1-T002 | Settings seed file (in the private repository) with a public `*.example` template, and source categories | AR-010, SR-010 | Seed, template and loader | RUNNING |
| P1-T003 | Schema and migrations for `job`, `observation`, `source_state`, `upwork_call`, `account_snapshot`, `exclusion`, `settings_version` | DR-001–008 | Migrations | RUNNING |
| P1-T004 | Upwork gateway: MCP client, token store, `pnpm auth:upwork`, per-lane allowlists, limiter, cooldowns, call audit | AR-005, OR-004, SR-007 | Gateway module | RUNNING |
| P1-T005 | Pollers: feed, search rotation, account; day/night cadence; high-water marks; paging rules; observation storage; upsert | FR-001, OR-001, OR-007, OR-009 | Pollers | RUNNING |
| P1-T006 | Prefilter: DISP-001 to DISP-003 | AR-002 | Policy engine module | RUNNING |
| P1-T007 | Slack app: manifest (Chris creates the app in Synaptech), Socket Mode connection, direct messages to Chris (channel optional), system alerts N-006, shadow digest, App Home skeleton | FR-004, FR-012, AR-011, OR-006 | Slack adapter | RUNNING |
| P1-T008 | Health endpoint, logs, nightly backup | OR-006 | Ops | WRITTEN, NOT RUN |
| P1-T009 | Update this plan with measured volumes and cadence | — | Plan revision | NOT STARTED |
| P1-T010 | Interactive lane reservation and background pause (DEC-018) with TST-004 | OR-008 | Gateway feature + test | RUNNING |
| P1-T011 | Settings service: versioned settings seeded from file, read by all components | AR-010, DR-008 | Settings module | RUNNING |
| P1-T012 | Restart and clock-jump handling: catch-up, Slack reconnect | OR-010 | Resilience | WRITTEN, NOT RUN |

### Phase 2: Policy Rewrite, Seed Strategy Catalog and Judgment Pipeline

- Goal: jobs flow from discovery to a Slack card with an applied catalog strategy, a boost recommendation and a checked draft. Cards are read-only in this phase (Details works; actions arrive in Phase 3).
- Gate inside the phase: Chris reviews and approves the rewritten policy files, and the seed strategy catalog is developed with them in a working session, before they are used.
- Acceptance: over several days, strong jobs are notified within the latency target; Chris rates most strategy choices and drafts usable with light edits; spend within budget; TST-001 and TST-002 pass.

| Task ID | Task | Requirements | Status |
| --- | --- | --- | --- |
| P2-T001 | Rewrite v9 policy into prose files (profile, qualification, writing, triage), the evidence register and the settings seed, in the private repository; Chris approves | FR-003, AR-010, SR-010 | WRITTEN, NOT RUN |
| P2-T002 | Claude gateway: structured outputs, caching, refusal fallback, `llm_call` logging, monthly budget | AR-003, AR-004, OR-005 | WRITTEN, NOT RUN |
| P2-T003 | Triage step | FR-003 | WRITTEN, NOT RUN |
| P2-T004 | Detail queue on the detail lane | OR-001, OR-004 | WRITTEN, NOT RUN |
| P2-T005 | Assessment step plus DISP-004 to DISP-011 in the policy engine | FR-003, AR-002 | WRITTEN, NOT RUN |
| P2-T006 | Money math: revenue scenarios, fees, Connects cost, base reserve, boost ceiling BOOST-001 to BOOST-010 | AR-002, FR-011, OR-011 | WRITTEN, NOT RUN |
| P2-T007 | Draft step with strategy selection and application (DEC-023), draft checks, one revise | FR-003, FR-015, SR-006 | WRITTEN, NOT RUN |
| P2-T008 | Read-only Slack job cards N-001 to N-004 with the applied strategy, boost and draft in the thread | FR-004, FR-012 | WRITTEN, NOT RUN |
| P2-T009 | Per-job strategy step creating options | — | SUPERSEDED by P2-T014 (revision 3) |
| P2-T010 | Client-lens review step for score ≥ 80 (DEC-020) | FR-015 | WRITTEN, NOT RUN |
| P2-T011 | Exemplar proposals: weekly fetch of Offered/Hired proposals, cached for drafting (DEC-021) | FR-003 | NOT STARTED |
| P2-T012 | TST-001 and TST-002 (except ANL-004) | TR-003 | WRITTEN, NOT RUN |
| P2-T013 | Drafts record settings and assessment versions and the strategy snapshot for staleness (DR-007, DR-012) | DR-007, DR-012 | WRITTEN, NOT RUN |
| P2-T014 | Strategy applicability filter (STRAT-001, -002) and parameter validation (STRAT-003, -004) in code, with `strategy_facts` computation | FR-015, AR-002 | WRITTEN, NOT RUN |
| P2-T015 | Strategy store: front matter JSON Schema, markdown loader with last-good fallback, reload on change (ANL-011); seed catalog drafted from the v9 commercial policy, competition guidance and application guide, then developed with Chris in a working session | FR-015, DR-011 | RUNNING; all eight strategies accepted |

### Phase 3: Revision Loop, Assisted Submission, Tracking and Cutover

- Goal: Chris works entirely from Slack, from revising to submitting, and the service tracks results.
- Acceptance: Chris walks through every LOOP and SUB case on real jobs; at least one real submission through Prepare and Confirm; TST-003 passes; Chris retires the ChatGPT agent.

| Task ID | Task | Requirements | Status |
| --- | --- | --- | --- |
| P3-T001 | Button and modal actions with identity check: skip with reason and exclusions, provide fact, set interest, mark submitted (manual path), reopen | FR-005, FR-009, SR-005 | WRITTEN, NOT RUN |
| P3-T002 | Redraft flows for facts, strategy switch and terms edits (LOOP-002, -003, -005; STRAT-005) | FR-009, FR-015 | WRITTEN, NOT RUN |
| P3-T003 | Proposal sync to `application` with strategy ID, revision, hash, snapshot, parameters and features | FR-006, DR-012 | RUNNING |
| P3-T004 | Invitation priority path | FR-002 | REBUILT (LOOP-018); FIRST REAL INVITATION ON 2026-12-30, ANSWERED FROM THE CARD SINCE P3-T050 |
| P3-T005 | Summary N-007 | FR-007 | WRITTEN, NOT RUN |
| P3-T006 | Weekly triage recall sample (rejected jobs rechecked by Opus) | DEC-007 | NOT STARTED |
| P3-T007 | Prepare on Upwork: eligibility refresh, `manage_proposals create`, `get_preview`, preview posted with Connects and USD (SUB-001 to SUB-003, SUB-011) | FR-008, SR-007 | WRITTEN, NOT RUN |
| P3-T008 | Confirm submit: bound to the preview, once, unexpired, hash match (SUB-004 to SUB-010) | FR-008, SR-007–SR-009 | WRITTEN, NOT RUN |
| P3-T009 | Submission service isolation and TST-003 | SR-007, TR-003 | WRITTEN, NOT RUN |
| P3-T010 | Thread replies → revise step (LOOP-001, LOOP-010); edit-draft modal (LOOP-004) | FR-009 | WRITTEN, NOT RUN |
| P3-T011 | Settings from the file with re-evaluation of active jobs (LOOP-008), `/upwork` commands, App Home dashboard | FR-012, FR-013 | WRITTEN, NOT RUN |
| P3-T012 | Staleness markers (including STRAT-006 re-apply) | FR-009, DR-007 | NOT STARTED |
| P3-T013 | Split the pipeline into independent workflows with their own pause (AR-014) | AR-014 | RUNNING |
| P3-T014 | AI issue log and its command line (FR-019) | FR-019 | WRITTEN, SELF TEST PASSED |
| P3-T015 | Commands in plain words (FR-020) | FR-020, AR-015, SR-003 | WRITTEN, NOT RUN |
| P3-T016 | Proposal watching and advice (FR-021), TST-005 | FR-021 | WATCHING RUNS; ADVICE NOT RUN YET |
| P3-T017 | Boost for a submitted proposal and planned boosts (FR-022, SUB-014 to SUB-016) | FR-022, SR-007 | WRITTEN, NOT TRIED ON UPWORK (ASM-010) |
| P3-T018 | Job card with folded parts and forms (FR-023, FR-024), sample card, TST-006 | FR-023, FR-024 | REPLACED BY P3-T025 |
| P3-T019 | Development out of Slack, private files applied while running, move to another workspace (DEC-040 to DEC-042) | FR-012, FR-013 | WRITTEN; RUNS AFTER THE NEXT BUILD |
| P3-T020 | Background and voice documents: folders and prompts, first versions from the Upwork profile and past letters, then Chris's originals | FR-025, SRC-016 | WRITTEN FROM CHRIS'S ORIGINALS; TRIED ON TWO STORED JOBS |
| P3-T021 | Home tab with structured status, job table and chart (FR-026) | FR-026 | WRITTEN, ACCEPTED BY SLACK WITH REAL DATA; RUNS AFTER THE NEXT BUILD |
| P3-T022 | Marketplace categories as a source (DEC-043) and the pay limits (DEC-044, DISP-012), TST-001 extended | FR-001, FR-003 | WRITTEN, SEARCHES TRIED BY HAND; RUNS AFTER THE NEXT BUILD |
| P3-T023 | Monthly budget, first pass, team or Chris, price rubric, searches without pay filters (OR-005, DEC-045, DEC-046, FR-027, FR-028), TST-001 extended, TST-007 | SRC-017 | RUNNING |
| P3-T024 | Fewer job pages, going on while Upwork refuses them (DEC-048), TST-008; rule on required proof (DEC-049) | SRC-019 | RUNNING |
| P3-T025 | Messages rebuilt around one question each (FR-029 to FR-033, DEC-050 to DEC-053): card in two steps, windows, results in place, one message per proposal and problem, subject of replies, summary, what waits on the Home tab; never closing a job Chris knows, reopening as it was | SRC-021 | RUNNING; SIMULATED WITH TEMPORARY TABLES, REAL TAPS WAIT FOR CHRIS |
| P3-T026 | Upwork's boost and refund rules from its Help Center in code and prompts ([below](#boost-rules-of-upwork)); refusals stored and used | SRC-021 | RUNNING; UPWORK REFUSED TWO REAL ATTEMPTS, NONE SUCCEEDED YET |
| P3-T027 | No boost without activity of the client, and none at submission (DEC-054): strategies, settings, drafts, previews, offers and advice; migration 004 | SRC-023 | BUILT AND SIMULATED; FIRST REAL OFFER WAITS FOR AN ACTIVE CLIENT |
| P3-T028 | Notes of the issue log: jobs set aside until an invitation (FR-034, DEC-055), confirmed facts as evidence for claims | SRC-024 | BUILT AND SIMULATED |
| P3-T029 | First failed submission and the development notes: SUB-023, SUB-024, DEC-056, DEC-057, calls per day, what is sent apart from the rest (FR-035), advice next to actions (FR-036), standing requests of Chris go to the issue log | SRC-025 | BUILT AND SIMULATED; NO SUBMISSION THROUGH THE SERVICE HAS WORKED YET |
| P3-T030 | Links from the evidence register (FR-037); a proposal sent by hand keeps the strategy of its draft, and its thread says when the service has seen it | SRC-026 | BUILT |
| P3-T031 | Competition rated by code (FR-038, DEC-058), input at any time (FR-039, DEC-059), a place near the client in the letter, a larger share of the daily searches for background work | SRC-027 | BUILT; REPLAYED ON ALL STORED ASSESSMENTS |
| P3-T032 | Work for Chris does not stop at the daily share (DEC-060), several messages at once and the newest word wins (FR-040, DEC-061, LOOP-020, SUB-025), reasons for waiting and a button to stop on the card, notice of a standstill (N-013) | SRC-028 | BUILT; STOPPING A RUNNING REQUEST NOT YET SEEN LIVE |
| P3-T033 | Lower cost of Claude: one-hour cache kept warm (DEC-065), bounds per factor and a sample (DISP-013, DISP-014), short answers for rejected jobs, letter on request (FR-041, DEC-062); weekend mode (DEC-063, DISP-015); migration 007 | SRC-029, SRC-030 | RUNNING; THE RENEWED CACHE IS READ BY THE NEXT ASSESSMENT (CHECKED WITH REAL REQUESTS); SAVINGS NOT YET MEASURED OVER A WEEK |
| P3-T041 | SRC-040: the pause of new job suggestions (DEC-079, FR-050): `suggestions` in the paused list, the steps' filter, expiry in `notify_queued`, Home's tag, alert and buttons, `/upwork pause suggestions` and the action for plain words | SRC-040 | DONE |
| P3-T042 | SRC-041: the review of suggested jobs (DEC-080, FR-051): the stack, its scores refreshed every minute, the review session and its message, the next job on the card being reviewed, the decisions that bring the next card, `/upwork review`, folded details, pause buttons shared by Home and the message, and Home's count and labels for the stack | SRC-041 | DONE |
| P3-T043 | SRC-042: the pace of the day for looks at proposals (DEC-081): the `monitor` lane, `upwork.night_pace`, the pace in the gateway and in the look step, the hour between looks without the recalculation rule, and the pace on Home | SRC-042 | DONE |
| P3-T044 | SRC-043: the threshold from Slack (DEC-082, FR-052): the layer in `SettingsStore`, `policy.apply_threshold_revert_days`, `/upwork threshold`, the window and button on Home, the `set_threshold` action, the end in the sweep, and the threshold in the status | SRC-043 | DONE |
| P3-T045 | SRC-044: independent thresholds for weekdays and weekends (DEC-083): `weekend.apply_threshold` and `weekend.full_assessment_from` in place of `weekend.extra_points`, `jobPolicy`, an override for each part of the week with migration 011, and both in the command, on Home, in the window, the `set_threshold` action and the status | SRC-044 | DONE |
| P3-T046 | SRC-045: one temporary threshold and standard ones that stay (DEC-084): `SettingsStore`, migration 012, the section *Settings* on Home with *Change settings*, *Temporary threshold* among the main buttons, both windows, the command, and the actions `set_temporary_threshold` and `set_standard_thresholds` in place of `set_threshold` | SRC-045 | DONE |
| P3-T047 | SRC-046: whole scores, rounded down, in `scoreOf`, in every message and list, and in the stored scores with migration 013 (DEC-085) | SRC-046 | DONE |
| P3-T048 | SRC-047: unused names, the phase 0 spike, four Upwork reads that nothing used and old rows of `app_value` removed; one `errorText`, `HOUR_MS`, `DAY_MS` and `Json`; `isRequested` in the policy, which imports only types from the store; strict settings (DEC-086); `review` and `threshold` in the hint of `/upwork` | SRC-047 | DONE |
| P3-T049 | SRC-048: `answer_offer` in place of `answer_client`, with migration 014; `taskEnded` in the advice and in the sweep; *No answer needed*, the column *Clear* on Home and the action `clear_task` (DEC-087) | SRC-048 | DONE |
| P3-T050 | SRC-049: `accept_invitation` in the allowlist and in the submission service; the button on the card of an invitation; the client's letter kept with the job (migration 015), on the card and in what Claude reads; `show_job` tells the Slack agent which buttons the card has (DEC-088) | SRC-049 | BUILT AND TESTED; NOT YET USED ON UPWORK |
| P3-T051 | SRC-050: the bidding rule, the maximum on the card (migration 016), the automatic boost, its report and the message when Upwork refuses it (FR-055, DEC-089) | SRC-050 | BUILT AND TESTED; NO BOOST HAS GONE THROUGH ON UPWORK YET (ASM-010) |
| P3-T040 | SRC-039: points off for a short, generic or small posting (DEC-078, FR-049), the fact `generic_posting`, and the first pass's instruction without the client's former minimum | SRC-039 | DONE |
| P3-T039 | SRC-038: `policy.client.history_exponent` in the spend rule instead of a cap on hourly hours (DEC-077) | SRC-038 | DONE |
| P3-T038 | SRC-037: code's part of the client rating instead of the skip (DEC-077, DISP-006, DISP-013, DISP-016); the new client on the card (FR-048); *View* on Home as a link (FR-047); the private weights and client rubric | SRC-037 | DONE |
| P3-T037 | SRC-036: the client rule (DEC-075, DISP-016) and the private client rubric and weights; a job gone at confirmation closes (DEC-076, SUB-027); a skip by rule explains itself; View and Skip on Home (FR-047) | SRC-036 | DONE |
| P3-T036 | SRC-035: Prepare opens the job page, and Chris can paste the questions (DEC-073, SUB-002, SUB-026, migration 010); a summary in the service's words after 30 days (DEC-074, SR-014); a lower private share for fixed prices | SRC-035 | DONE |
| P3-T035 | Development notes 15 to 20 (SRC-034): fixed price (DEC-070), Upwork data after 30 days (DEC-071, SR-014), job pages kept for Chris and shown on Home and in Slack (DEC-072, FR-046, ASM-012), a button per row on Home | SRC-034 | RUNNING |
| P3-T034 | Client messages (FR-042, FR-043, DEC-064, MSG cases, SR-012, SR-013), TST-011, migration 008 | SRC-030 | RUNNING; ROOMS ARE READ; SENDING NOT TRIED ON A REAL CLIENT; AUTOMATIC REPLIES OFF (Q-014) |

### Phase 4: Assisted Submission (SUPERSEDED)

Merged into Phase 3 in revision 2 because Chris wants assisted submission from the start.

| Task ID | Task | Status |
| --- | --- | --- |
| P4-T001 | Prepare on Upwork | SUPERSEDED by P3-T007 |
| P4-T002 | Confirm submit | SUPERSEDED by P3-T008 |
| P4-T003 | Write-path isolation | SUPERSEDED by P3-T009 |

### Phase 5: Strategy Development Workflow, Evaluation and Tuning

- Goal: strategies are developed with Chris in working sessions from evidence; the Claude steps are measured and tuned (revision 10).
- Acceptance: one session on strategies with numbers from the database leads to a change that Chris approves and the next draft uses (AC-015).

| Task ID | Task | Requirements | Status |
| --- | --- | --- | --- |
| P5-T001 | Evaluation set from Chris's decisions and outcomes | — | NOT STARTED |
| P5-T002 | Triage recall and assessment agreement measurements | DEC-007 | NOT STARTED |
| P5-T003 | Model and effort tuning per step; cost review | AR-004 | FULL ASSESSMENT COMPARED ON 2026-12-17 (DEC-066); OTHER STEPS NOT STARTED |
| P5-T004 | Cadence and search-category tuning from source yield | OR-009 | NOT STARTED |
| P5-T005 | Aggregates for analysis: market and outcomes by strategy and features, with sample sizes (ANL-002, -003) | FR-017 | NOT STARTED |
| P5-T006 | Weekly strategy memo | — | SUPERSEDED by P5-T008 (revision 3) |
| P5-T007 | Proposed writing-guide updates from accumulated feedback, applied only after Chris approves | AR-010 | NOT STARTED |
| P5-T008 | Analysis runner producing strategy context versions | — | SUPERSEDED by P5-T009 and P5-T010 (revision 4) |
| P5-T009 | Scheduled analysis runner | — | SUPERSEDED (revision 10, DEC-041) |
| P5-T010 | Strategy development in Slack | — | SUPERSEDED (revision 10, DEC-041) |
| P5-T011 | When Chris asks for it: analyse all proposals together for trends that can go into the strategies, such as price position, age at submission, opening, boost and the answers to news. Likely a working session over the database instead of a workflow. The data is kept: applications with their strategy, drafts and jobs, proposal snapshots and events, previews, and every action of Chris. Proposals whose job is closed are only synced when they were live before; Upwork lists the older ones under the status `Archived`, and the Connects history has every charge and refund | SRC-021 | NOT STARTED, WAITS FOR CHRIS |
| P5-T012 | After a boost auction ends, read the Connects history and say in the proposal's message whether the boost was refunded or kept, and why; mark a charge that the visible activity does not explain | SRC-022 | PROPOSED, WAITS FOR CHRIS |
| P5-T013 | Compare jobs posted on weekends with those of weekdays: pay, client record, score, how many proposals they collect, and what became of the ones Chris applied to. Until then the higher bar rests on Chris's impression. Needs several weekends; two days of data were too few on 2026-12-17. The slower search on weekends does not lose jobs, it only finds them later | SRC-030 | NOT STARTED, WAITS FOR DATA |
| P5-T014 | The first pass underrates the pay of fixed-price jobs, because the cheap model expects more hours. Of 21 invented postings that the full assessment suggests, it stopped five, all with a fixed price. A lower bound for the pay of fixed-price jobs in `policy.full_assessment_from` would keep them, for more full assessments | DEC-068, DISP-013 | DONE by DEC-070 (revision 28) |

File allowlists, denylists and staged steps for Phases 1–5 are written before each phase is authorized, once the repository layout exists (P1-T001).

## Drift Guards

Stop and revise the plan if:

- a step seems to need Claude with tools or an agent loop (including the analysis workflow, ASM-009);
- any Upwork write is needed outside the submission service and the answer to a client (SR-007);
- any interactive call is throttled because of background usage;
- Phase 0 shows OAuth from code does not work, results are not parseable, or the preview flow differs from SUB cases;
- measured Upwork limits are below the planned cadence;
- Claude spend exceeds twice the estimate for three consecutive days;
- policy prose or the strategy catalog needs to change outside the approved flows;
- the observation storage format must change after data exists;
- Slack cannot support a required interaction through Socket Mode;
- anything covered by SR-010 or SR-011 is about to be committed to a repository;
- a strategy would become active without Chris's acceptance.

## Implementation Handoff Protocol

1. Read this document fully before planning the next phase and again before starting it.
2. Confirm the active phase, backlog, test scope and validation commands.
3. Execute only listed tasks; add discovered work to the plan first.
4. Update this plan at each phase boundary and stop for acceptance.

## Final Definition of Done

All phases Chris authorizes are accepted; active requirements are met with evidence; the ChatGPT agent is retired; documentation in `docs/` matches behavior; the runbook exists; the public repository passes the SR-010 check.

## Plan Readiness Checklist (current)

- [x] Requirements consolidated with stable IDs and sources
- [x] Migration-source observations recorded with evidence
- [x] Architecture, decisions and semantics (DISP, STRAT, ANL, BOOST, SUB, LOOP) defined
- [x] Test scope per phase answered (TR-003)
- [x] Questions blocking Phases 0–4 answered
- [x] Q-013 answered
- [ ] Validation commands defined (P1-T001)
- [ ] File allowlists and staged steps per phase (after P1-T001)
- [x] Drift guards and exclusions explicit
- [x] Phase summary table and revision log present

## Appendix: Revision Log

| Revision | Plan Version | Date | Status | Summary | Author/Source |
| --- | --- | --- | --- | --- | --- |
| 1 | 0.1 | 2026-12-14 | DRAFT | Initial architecture, requirements, semantics and phased plan from the v9 migration review and Chris's decisions | Claude, with Chris |
| 2 | 0.2 | 2026-12-14 | DRAFT | Chris's second-round notes and answers: Slack interface; revision loop (LOOP cases); strategy step; boost advice on (BOOST cases); assisted submission in V1 (SUB cases, Phase 4 merged into Phase 3); interactive lane reservation; 30-minute overnight cadence; sleep handling; minimal tests (TST-001 to TST-004); availability deferred; settings editable from Slack. Superseded AR-001, AR-008, SR-002, AC-003, DEC-008, DEC-011, P4-T001 to P4-T003 | Claude, with Chris |
| 3 | 0.3 | 2026-12-14 | DRAFT | Chris's third-round answers and notes: Synaptech Slack with direct messages by default; no boost budget (per-score caps); $15/day cap; public repository created as Chris (SR-010, Q-011 on private content); PC does not sleep; separate strategy analysis workflow with its own versioned state (FR-016, AR-013, DR-009, ANL cases); strategies chosen from the catalog and applied per job, not created (FR-015, STRAT cases, DEC-023); `strategy_queued` stage removed. Superseded FR-010, FR-014, AR-009, AC-011, DEC-016, DEC-019, P2-T009, P5-T006 | Claude, with Chris |
| 4 | 0.4 | 2026-12-14 | READY FOR REVIEW | Chris's fourth-round answers: private companion repository together with the local database, real Upwork data local only (DEC-028, SR-011); strategies developed with Chris, drafted autonomously but raised draft by draft and never activated without their acceptance (FR-017, FR-018, DEC-029, ANL cases rewritten); strategy state as markdown with YAML front matter plus a markdown analysis context instead of JSON (DEC-027, DR-011 to DR-013). Superseded FR-016, DR-009, DR-010, AC-013, DEC-024, DEC-026, P5-T008. New open question Q-013 (service commits to the private clone) | Claude, with Chris |
| 5 | 0.4 | 2026-12-14 | IN PROGRESS | Phase 0 authorized. Q-013 answered yes. Both repositories created as Chris and the local layout set up (P0-T001 in progress). Rate floor, minimum engagement and boost band values replaced by setting names so the plan can be public (DEC-028) | Claude, with Chris |
| 6 | 0.4 | 2026-12-15 | IN PROGRESS | Commits, pushes and continuous progress through the phases authorized (SRC-011). P0-T001 complete | Claude, with Chris |
| 7 | 0.4 | 2026-12-15 | IN PROGRESS | Phase 0 complete with a go ([findings](phase-0-findings.md)). Code for Phases 1 to 3 written but not run end to end: packages, Slack app, Anthropic key and containers wait for Chris. Added DEC-031 to DEC-033, SUB-012 and SUB-013; narrowed SR-007. Not written yet: exemplar proposals (P2-T011), triage recall sample (P3-T006), staleness markers and `/upwork reassess` (P3-T012), accepting invitations, Phase 5 | Claude |
| 8 | 0.5 | 2026-12-15 | IN PROGRESS | Chris's second message of the day (SRC-012): independent workflows (AR-014), AI issue log (FR-019), actions from plain Slack messages (FR-020, AR-015 supersedes AR-003 and AR-012), proposal monitoring (FR-021, MON cases, TST-005) and boosts planned for when the client is active (FR-022, BOOST-011, SUB-014 to SUB-016). SR-003 and SR-007 changed to match. First run of the stack: migrations, Slack, discovery and proposal reading work; the Claude steps wait for an API key | Claude, with Chris |
| 9 | 0.5 | 2026-12-15 | IN PROGRESS | The job card redesigned around what Chris needs to decide, with forms on the card (SRC-013, FR-023, FR-024, DEC-038, DEC-039, LOOP-013, TST-006); LOOP-003 and LOOP-005 changed to match. With the API key set, triage and assessment run. Paging of the proposal list fixed: Upwork filters pages after cutting them and reports more pages forever | Claude, with Chris |
| 10 | 0.5 | 2026-12-15 | IN PROGRESS | Chris's fifth message of the day (SRC-014): development leaves Slack (FR-012, FR-013, FR-017 and FR-018 changed; DEC-040 and DEC-041 supersede DEC-017, DEC-029, DEC-030 and DEC-032; most ANL cases, P5-T009 and P5-T010 superseded), a separate workspace (DEC-042), background and voice documents (FR-025), boosts after submission confirmed (ASM-010, DEC-037), all eight strategies accepted | Claude, with Chris |
| 11 | 0.5 | 2026-12-15 | IN PROGRESS | Chris's answers and requests (SRC-015): experience facts in the private register, pay limits (DEC-044, DISP-012), structured Home tab (FR-026), icons. Discovery measured and widened to whole categories (FR-001, DEC-043). On the first day none of the assessed jobs qualified, mostly because of their pay | Claude, with Chris |
| 12 | 0.5 | 2026-12-15 | IN PROGRESS | Chris's original guides adapted into the background, voice and policy files (SRC-016, P3-T020). Newer decisions win over the guides: pay limits (DEC-044), the AI experience, no availability in drafts. The build of revision 11 runs | Claude, with Chris |
| 13 | 0.5 | 2026-12-15 | IN PROGRESS | Chris's answers and the monthly budget (SRC-017): OR-005 changed, first pass (DEC-045, DISP-013), searches without pay filters (DEC-046), team or Chris per job (FR-027), competitive prices (FR-028), no fixed letter length, measured costs replace the estimate, TST-007. With the new price rubric the first job qualified and got a draft and a card. Revision 12 is running, revision 13 waits for a build | Claude, with Chris |
| 14 | 0.5 | 2026-12-15 | IN PROGRESS | SRC-018: strategies may go down to the rate floor, new evidence entry, no workflow tool inside the service (DEC-047). The build of revision 13 runs. Chris skipped the first qualified job in Slack: too old, and too many required proofs | Claude, with Chris |
| 15 | 0.5 | 2026-12-15 | IN PROGRESS | SRC-019: job pages are opened late and rarely, and a refusal no longer drops jobs (DEC-048, OR-004, job stages, TST-008); rule on required proof (DEC-049). The eight refused jobs were judged again from their search results; none qualified. Built and running since 14:34 ET | Claude, with Chris |
| 16 | 0.5 | 2026-12-15 | IN PROGRESS | SRC-020: one day without the daily share of the Claude budget (OR-005), rule on numbered paragraphs in the writing guide | Claude, with Chris |
| 17 | 0.5 | 2026-12-15 | IN PROGRESS | SRC-021: the Slack messages rebuilt around one question each (FR-029 to FR-033, DEC-050 to DEC-053, P3-T025; FR-005, FR-007 and FR-024 changed; DEC-038 superseded), answered jobs are never closed by the service (DEC-051, LOOP-016), reopening fixed (LOOP-007), Upwork's boost and refund rules (SUB-017 to SUB-019, MON-007 to MON-009, P3-T026). The trend analysis of all proposals is recorded for later (P5-T011). Built and running since 21:03 ET | Claude, with Chris |
| 18 | 0.5 | 2026-12-16 | IN PROGRESS | SRC-022: only jobs that Chris engaged with wait for their word, all others may be skipped or expire by themselves (FR-005, DEC-051, LOOP-008, LOOP-016, LOOP-017); quiet hours from 20:00; settlement of boosts described from the Connects history, P5-T012 proposed. The audit itself is a local report, because it holds real data (SR-011). Built and running since 08:23 ET | Claude, with Chris |
| 19 | 0.5 | 2026-12-16 | IN PROGRESS | SRC-023 and SRC-024: no boost at submission, and none without recent activity of the client (DEC-054 supersedes DEC-031; FR-011, FR-022, SR-007, BOOST, SUB and MON cases changed; SUB-020, MON-010). From the issue log: jobs set aside until an invitation, and invitations that bring back any job (FR-034, DEC-055, LOOP-018, SUB-021, SUB-022), confirmed facts as evidence (P3-T028) | Claude, with Chris |
| 20 | 0.5 | 2026-12-16 | IN PROGRESS | SRC-025: the first submission failed at Upwork, in this service and in ChatGPT. Only jobs whose page was read are submitted here (DEC-056), job pages are kept for new jobs (DEC-057), background calls have a limit per day (OR-004), a failed submission leads to sending by hand (SUB-023). What is sent stands apart on the card (FR-035), advice is stored next to actions (FR-036), availability is resolved (Q-006) | Claude, with Chris |
| 21 | 0.5 | 2026-12-16 | IN PROGRESS | SRC-026: the failed proposal went through on upwork.com unchanged, so the fault lies in Upwork's MCP path (DEC-056 updated). Links to public code in letters (FR-037). Proposals sent by hand keep their strategy (P3-T030) | Claude, with Chris |
| 22 | 0.5 | 2026-12-16 | IN PROGRESS | SRC-027: competition and timing rated by a curve in code and held once a card is out (FR-038, DEC-058, which reverses a rejected alternative of DEC-051), and what Chris says is taken in while a job is worked on (FR-039, DEC-059, LOOP-019). TST-009, P3-T031. Weights and the threshold removed from this public document | Claude, with Chris |
| 23 | 0.5 | 2026-12-16 | IN PROGRESS | SRC-028: a draft that Chris waited for hung, because the daily share of the Claude budget was used (DEC-060, OR-005). Several messages at the same time, and the newest action on a job replaces the one that runs (FR-040, DEC-061 extends DEC-059, LOOP-020, SUB-025, N-013). TST-010, P3-T032 | Claude, with Chris |
| 24 | 0.5 | 2026-12-17 | IN PROGRESS | SRC-029 to SRC-031: Claude costs lowered (DEC-062, DEC-065, DISP-013, DISP-014, P3-T033), with the letter only on request (FR-041, which changes FR-023); weekends slower and stricter (DEC-063, DISP-015, P5-T013 for the evidence); urgent client messages in Slack with answers to choose from (FR-042, MSG cases, TST-011, P3-T034), and automatic replies built but off (FR-043, DEC-064, SR-012, SR-013), an exception to SR-001, SR-007 and XR-001. Upwork's terms for agents read | Claude, with Chris |
| 25 | 0.5 | 2026-12-17 | IN PROGRESS | Comparison of cheaper settings for the full assessment (DEC-066, P5-T003), and the renewed cache checked with real requests (DEC-065) | Claude, with Chris |
| 26 | 0.5 | 2026-12-17 | IN PROGRESS | SRC-032: the full assessment runs on Sonnet (DEC-066). Automatic away messages are on, with their new first line; the client's message stays open for Chris after one, the service's own messages do not count as an answer, and Slack shows when one goes out, or why none does, next to the answer that would have been sent (DEC-064, MSG-008, MSG-010, MSG-011, Q-014). Nothing comes to Slack by itself in quiet hours (FR-044, DEC-067). Documentation for people (FR-045) | Claude, with Chris |
| 27 | 0.5 | 2026-12-17 | IN PROGRESS | SRC-033: away messages also at night, with Slack in the morning (DEC-067, MSG-002, MSG-012); experience fit instead of proof (DEC-068 supersedes DEC-049); a restricted account is reported at once (DEC-069); questions about Upwork's terms moved to the private repository | Claude, with Chris |
| 28 | 0.5 | 2026-12-18 | IN PROGRESS | SRC-034: guessed hours no longer skip a fixed price above a set share of the floor (DEC-070, P5-T014 done); Upwork's data goes after 30 days (DEC-071, SR-014); job pages are kept for Chris, Prepare opens none, and Home and Slack show refusals (DEC-072 supersedes DEC-048, DEC-056 and DEC-057; OR-004, FR-046, ASM-012, SUB-002, SUB-003, TST-008); a button per row on Home | Claude, with Chris |
| 29 | 0.5 | 2026-12-18 | IN PROGRESS | SRC-035: Prepare opens the job page again and takes pasted questions when Upwork refuses it (DEC-073 replaces that part of DEC-072; SUB-002, SUB-003, SUB-026); after 30 days a job keeps a summary, title and skills in the service's own words, because section 8.6 covers Upwork's own (DEC-074 supersedes DEC-071, SR-014); ASM-012 corrected | Claude, with Chris |
| 30 | 0.5 | 2026-12-18 | IN PROGRESS | SRC-036: a client with little spending who asks for many times that is not serious (DEC-075, DISP-016); a job gone at confirmation closes (DEC-076, SUB-027); View and Skip on Home (FR-047); P3-T036 done | Claude, with Chris |
| 31 | 0.5 | 2026-12-18 | IN PROGRESS | SRC-037: a weak client lowers the score instead of skipping the job, and only region with payment not verified skips (DEC-077 supersedes DEC-075; DISP-006, DISP-013, DISP-016); the new client on the card (FR-048); *View* on Home as a link (FR-047) | Claude, with Chris |
| 32 | 0.5 | 2026-12-18 | IN PROGRESS | SRC-038: the client's spending is raised to an exponent in the spend rule, instead of a cap on hourly hours (DEC-077) | Claude, with Chris |
| 33 | 0.5 | 2026-12-18 | IN PROGRESS | SRC-039: a short, generic or small posting costs points (DEC-078, FR-049); the score's definition | Claude, with Chris |
| 34 | 0.5 | 2026-12-18 | IN PROGRESS | SRC-040: new job suggestions can be paused alone, while monitoring goes on (DEC-079, FR-050) | Claude, with Chris |
| 35 | 0.5 | 2026-12-19 | IN PROGRESS | SRC-041: suggested jobs wait on a stack and come one card at a time in a review that Chris starts; details on cards are folded (DEC-080, FR-051) | Claude, with Chris |
| 36 | 0.5 | 2026-12-22 | IN PROGRESS | SRC-042: looks at proposals keep to the pace of the day, so that the other reads last until midnight UTC, and fresh proposals are looked at hourly again instead of every half hour (DEC-081) | Claude, with Chris |
| 37 | 0.5 | 2026-12-22 | IN PROGRESS | SRC-043: the match threshold can be set in Slack for some days and goes back by itself (DEC-082, FR-052) | Claude, with Chris |
| 38 | 0.5 | 2026-12-22 | IN PROGRESS | SRC-044: weekdays and weekends have independent match thresholds, in the settings and in Slack (DEC-083, which changes DEC-063, DISP-015 and FR-052) | Claude, with Chris |
| 39 | 0.5 | 2026-12-23 | IN PROGRESS | SRC-045: one temporary match threshold for every day of the week, standard ones that Chris changes for good in Slack, and a section with the settings on Home (DEC-084, which changes DEC-082, DEC-083, FR-013 and FR-052) | Claude, with Chris |
| 40 | 0.5 | 2026-12-23 | IN PROGRESS | SRC-046: scores are whole numbers, rounded down, everywhere (DEC-085) | Claude, with Chris |
| 41 | 0.5 | 2026-12-23 | IN PROGRESS | SRC-047: a cleanup without a change of behavior, except that the settings file no longer accepts unknown keys (DEC-086) | Claude, with Chris |
| 42 | 0.5 | 2026-12-27 | IN PROGRESS | SRC-048: a task ends when nothing is left to do, by itself or by hand (FR-053, DEC-087, MON-011) | Claude, with Chris |
| 43 | 0.5 | 2026-12-30 | IN PROGRESS | SRC-049: invitations are answered from the card with two taps (FR-054, DEC-088; SR-007 and SUB-022 changed) | Claude, with Chris |
| 44 | 0.5 | 2026-12-31 | IN PROGRESS | SRC-050: Submit approves one automatic boost up to a maximum, with a new rule for the bid (FR-055, DEC-089, SUB-028 to SUB-030, TST-012; FR-022, SR-001, SR-007, DEC-037, BOOST-008, BOOST-011, SUB-014, SUB-015 and MON-005 changed) | Claude, with Chris |
