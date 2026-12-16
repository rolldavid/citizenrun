import type { Tx } from '@citizenrun/db';
import type { FeedCandidate, Logger } from '@citizenrun/shared';
import { deadlineCards } from './sources/deadlines.ts';
import { newFilingCards } from './sources/new-filings.ts';
import { noticeCandidate } from './sources/notice.ts';
import { officeCards } from './sources/office-cards.ts';
import { followPosts, issuePosts, taggedPosts } from './sources/posts.ts';
import { ruleCards } from './sources/rule-cards.ts';
import { issueSpotlights } from './sources/spotlights.ts';
import { suggestionModule } from './sources/suggestions.ts';
import type { ViewerContext } from './sources/viewer-context.ts';

// The one entry point of L-feed-sources. The sources run one after the other on the one
// transaction, and their candidates are concatenated in source order S1 to S10, because
// L-feed-collapse breaks ties to the earliest source. Nothing is logged here but feed.scan_cap,
// which S4 writes with its scope alone; no candidate field, key or id is ever logged.

export type GatherOptions = {
  now: Date;
  servedOfficeIds: ReadonlySet<string>;
  /** Where S4 writes feed.scan_cap; nothing else is logged. */
  log?: Logger;
};

/** The candidates of S1 to S10 for one viewer, in source order S1..S10; never deduplicated (L-feed-collapse does that). */
export async function gatherFeedCandidates(
  tx: Tx,
  ctx: ViewerContext,
  opts: GatherOptions,
): Promise<FeedCandidate[]> {
  const { now, servedOfficeIds, log } = opts;
  const s1 = await followPosts(tx, ctx, now);
  const s2 = await taggedPosts(tx, ctx, now);
  const s3 = await issuePosts(tx, ctx, now);
  const s4 = await officeCards(tx, ctx, now, servedOfficeIds, log);
  const s5 = await deadlineCards(tx, ctx, now);
  const s6 = await newFilingCards(tx, ctx, now);
  const s7 = await issueSpotlights(tx, ctx, now);
  const s8 = await ruleCards(tx, ctx, now);
  const s9 = await suggestionModule(tx, ctx, now);
  const s10 = noticeCandidate(ctx);
  return [
    ...s1,
    ...s2,
    ...s3,
    ...s4,
    ...s5,
    ...s6,
    ...s7,
    ...s8,
    ...(s9 === null ? [] : [s9]),
    ...(s10 === null ? [] : [s10]),
  ];
}

export { loadViewerContext, type ViewerContext } from './sources/viewer-context.ts';
export { newestStageResults, type StageResult } from './sources/stage-result.ts';
export { loadSuggestionTargets, type SuggestionTargetRow } from './sources/suggestions.ts';
