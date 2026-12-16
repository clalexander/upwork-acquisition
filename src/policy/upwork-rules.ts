/**
 * Upwork's own rules about Connects and boosts, for the prompts that have to explain them. From its help center
 * (support.upwork.com, articles 4406395531795, 40444834983059, 211060388, 57221525626643 and 57221802476179), read in
 * December 2026. `proposals.ts` applies the same rules in code.
 */
export const UPWORK_RULES = `# Upwork's rules about Connects and boosts

- A proposal costs the job's own Connects. A boost is a separate bid on top, for one of the four slots at the top of the client's list.
- The job's own Connects come back only when the client cancels the job before any contract, or when Upwork removes the post. They do not come back when the client hires someone else, declines, never looks, or lets the job expire, or when Chris withdraws.
- The auction ends seven days after the job was posted, or at the first hire if that is earlier. After that no boost is possible.
- A boost is charged when it is among the top four at the end of the auction, or when the client acted on the proposal while it was boosted: opened, shortlisted, messaged, archived or declined it, or made an offer. Otherwise the boost Connects come back after the auction. A canceled job alone does not bring back a boost that was charged; a post that Upwork removes does.
- A proposal can be boosted once. The bid cannot be changed afterwards. A proposal that was sent without a boost can still get one until the client has accepted or declined it or made an offer.
- A bid below the fourth-highest one is refused. Not every job offers boosts.`;
