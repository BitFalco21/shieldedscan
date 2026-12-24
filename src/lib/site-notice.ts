/** When the Q4 2026 coinholder vote closes, read off the vote itself: 29 Dec 2026, 20:00 UTC. */
export const VOTE_CLOSES_MS = 1_798_574_400_000;

/** This site's own application in the vote. */
export const PROPOSAL_URL =
  "https://forum.zcashcommunity.com/t/retroactive-grant-application-shieldedscan/59181";

export type SiteNoticeKind = "vote" | "donate";

/** The notice above the nav: the vote while it is open, the donation line from then on. */
export function siteNoticeAt(nowMs: number): SiteNoticeKind {
  return nowMs < VOTE_CLOSES_MS ? "vote" : "donate";
}

/** The notice at the moment of a server render. */
export function currentSiteNotice(): SiteNoticeKind {
  return siteNoticeAt(Date.now());
}
