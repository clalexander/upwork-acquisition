/**
 * Upwork's own rules about Connects and boosts, for the prompts that have to explain them. From its help center
 * (support.upwork.com, articles 4406395531795, 40444834983059, 211060388, 57221525626643, 57221802476179 and
 * 11983621573395), read in December 2026. `proposals.ts` applies the same rules in code.
 */
export const UPWORK_RULES = `# Upwork's rules about Connects and boosts

- A proposal costs the job's own Connects. A boost is a separate bid on top, for one of the four slots at the top of the client's list.
- The job's own Connects come back only when the client cancels the job before any contract, or when Upwork removes the post. They do not come back when the client hires someone else, declines, never looks, or lets the job expire, or when Chris withdraws.
- The auction ends seven days after the job was posted, or at the first hire if that is earlier. After that no boost is possible.
- A boost is charged when it is among the top four at the end of the auction, even if the client never opened any proposal, or when the client acted on the proposal while it was boosted: opened, shortlisted, messaged, archived or declined it, or made an offer. Otherwise the boost Connects come back after the auction. A canceled job alone does not bring back a boost that was charged; a post that Upwork removes does.
- Being outbid brings nothing back at that moment. Upwork settles every boost when the auction ends: the Connects history then shows a return, followed by a charge of the same amount when the boost is kept. Only a return without that charge is a refund.
- Not every act of the client shows, such as shortlisting. So a boost can be charged although the proposal was outbid and looks unread. Only Upwork's support can say which act it was.
- On a few random jobs Upwork tests boosts: the bid is recorded, but no Connects are taken for it.
- A proposal can be boosted once. The bid cannot be changed afterwards. A proposal that was sent without a boost can still get one until the client has accepted or declined it or made an offer.
- A bid below the fourth-highest one is refused. Not every job offers boosts.`;
