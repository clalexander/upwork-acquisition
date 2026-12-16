# Phase 0 Findings: Upwork MCP From Code

Date: 2026-12-15. Result: **go**. A Node MCP client can sign in, refresh and read everything the service needs. No write operation was called.

| ID | Question | Answer |
| --- | --- | --- |
| U-001 | OAuth from code | Works: dynamic client registration, PKCE, a public client and a `http://localhost:8765/callback` redirect. Access tokens last 24 hours, and a refresh token is issued. A silent refresh was confirmed on 2026-12-15; the refresh token's own lifetime is unknown, so the service alerts when sign-in is needed again |
| U-002 | Result format | One text block with JSON, no structured content. Tool names carry an `upwork__` prefix outside Claude. Client text is wrapped in `<untrusted_participant_content>` tags |
| U-003 | Throttling at about 6 calls a minute | No refusals in a short sequence of seven reads (0.4 to 0.9 s each). Longer behavior is measured in Phase 1 |
| U-004 | Screening questions and attachments in `get` | `get` returns `screening_questions` when the job has them (corrected on 2026-12-15; the first samples had none). The proposal preview returns them too. No attachments appeared |
| U-005 | Proposal counts | `search` gives an exact `proposal_count`; the feed (`smart_search`) gives only a tier; `get` gives neither |
| U-006 | Stable client identifier | Yes: `clientCompanyPublic.id` in `get` |
| U-007 | Organization ID from the old setup | Still valid |
| U-008 | Live boost bids | Yes, in the preview's `boost` block: `current_top_bids`, `recommended_connects` (the lowest bid that takes a top slot), `max_boost_connects` and a recommendation that can be `skip` |
| U-009 | `get_rate_insights` | Returns `rate_low`, `rate_high` and `based_on_jobs` for an experience level and an occupation or project text |
| U-010 | Previews | `manage_proposals create` only prepares; `confirm_preview` submits. Expiry is not documented. `acknowledge_policy` takes no parameters and is needed only when Upwork shows its policy message |

## Rules Upwork adds to submission

- Before `create`, check for an invitation to the same job. When one exists, `create` is refused and only `accept_invitation` works.
- A boost below `recommended_connects` is refused. Confirmation reads the bids again; if the approved bid no longer takes a paid slot, the proposal is not submitted.
- A submitted boost cannot be changed through the MCP server. `list_freelancer_proposals` shows the bid Upwork stored.
- A proposal submitted without a boost can get one through `manage_proposals edit` with `boost_connects`, confirmed with type `proposal_edit_terms`. See [After submission](#after-submission).
- The user must be asked about file attachments before submitting.
- `estimated_duration`, `payment_mode` and `milestones` apply only to fixed-price proposals. Milestones must add up to the price.

## After submission

Found on 2026-12-15 with read-only calls and the tool documentation.

- `list_freelancer_proposals get` returns `insights`: how many proposals the job has, how many the client opened, shortlisted or messaged, and averages of the applicants. Upwork recalculates them about every hour (`computed_at`). `viewedByClient` says whether the client opened this proposal. This is the only sign of client activity; nothing says whether the client is online.
- `find_jobs get` adds the job's invitations, interviews, offers and hires, but no publication date.
- Adding a boost later is documented in two ways. The MCP server allows edits "only for a limited time after a proposal is submitted" without saying how long. The Help Center says a proposal submitted without a boost cannot be boosted later. The first real attempt will show which is right.
- The boost auction has four slots and ends after seven days or at the first hire. Connects are charged to the top bids at the end, or when the client interacts with the proposal while it is boosted.
- Statuses to request are `Accepted` (shown as "Submitted"), `Activated` ("Invitation accepted"), `Offered`, `Hired` and `Declined`.

## Effects on the design

- Until revision 19 of the plan (DEC-054 ended boosts at submission): the boost amount is set from live bids when Chris taps Prepare, within the ceiling. This takes a first preview without a boost and, when a bid fits, a second one with it. Only the last preview can be confirmed.
- Screening questions are answered in the first draft when `get` lists them. When they only appear at the first Prepare, the service drafts the answers, and Chris taps Prepare again.
- The service stops accepting a Confirm 20 minutes after the preview, because Upwork documents no expiry.
- After a Confirm the service reads the proposal list back, so "submitted" never rests on the confirm response alone.
