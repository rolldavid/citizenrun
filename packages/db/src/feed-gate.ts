/**
 * Whether the feed and posting are part of the app (D-1176): a constant of the code and no switch, so
 * nothing brings half of them back. While it is false nobody posts, reposts, shares to followers,
 * comments, likes or uploads for a post, nothing of a post is shown to anyone but its author, and no
 * notice about one is written, listed or sent. Taking back stays open, and so do the rows.
 */
const FEED_OPEN: boolean = false;

let open = FEED_OPEN;

/** The one answer the API, the worker and the flag reader ask for. */
export function feedOpen(): boolean {
  return open;
}

/** For tests alone, which reach it through `@citizenrun/db/testing`; null puts the constant back. */
export function setFeedOpen(value: boolean | null): void {
  open = value ?? FEED_OPEN;
}
