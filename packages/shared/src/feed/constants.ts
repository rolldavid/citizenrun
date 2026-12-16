// The feed's numbers (L-feed-constants). Each line names the element or decision that fixes it.

export const FEED_CONSTANTS = {
  snapshotMaxItems: 300, // L-feed-constants
  pageSize: 12, // L-feed-constants
  snapshotReuseHours: 24, // L-feed-constants
  snapshotMinIntervalSeconds: 30, // L-feed-constants: one build per user per 30 seconds
  weightR: 3, // L-feed-constants
  weightI: 2, // L-feed-constants
  // L-feed-constants
  relationship: {
    followedAccount: 1.0,
    followedOffice: 0.8,
    district: 0.7,
    state: 0.4,
    nation: 0.2,
  },
  starredIssueWeight: 2, // L-feed-constants
  otherIssueWeight: 1, // L-feed-constants
  urgencyDays: 30, // L-feed-constants
  postFreshnessHours: 48, // L-feed-constants
  cardFreshnessDays: 14, // L-feed-constants
  repetitionStep: 0.5, // L-feed-constants
  repetitionWindow: 10, // L-feed-constants
  affinityClamp: 0.3, // L-feed-constants
  followSlots: 3, // L-feed-constants
  maxGeneratedInARow: 2, // L-feed-constants
  carouselEvery: 8, // L-feed-constants
  suggestionsAt: 15, // L-feed-constants: one module per snapshot
  issueWindow: 6, // L-feed-constants
  issueMaxInWindow: 3, // L-feed-constants
  posterWindow: 5, // D-533: at most one poster canvas in any five items
  posterMaxInWindow: 1, // D-533
  pinnedDeadlineDays: 7, // L-feed-constants
  pinnedMax: 2, // L-feed-constants
  pinnedWithinFirst: 5, // L-feed-constants
  exploreEvery: 10, // L-feed-constants: one slot in ten
  exploreMinRank: 50, // L-feed-constants: greedy rank 51 or worse
  carouselMinOffices: 3, // L-feed-constants
  carouselMaxOffices: 5, // L-feed-constants
  sources: {
    followPostsDays: 14, // L-feed-constants
    followPostsCap: 200, // L-feed-constants
    taggedPostsCap: 100, // L-feed-constants
    issuePostsDays: 14, // L-feed-constants
    issuePostsCap: 50, // L-feed-constants
    stateOfficesCap: 100, // L-feed-constants
    nationOfficesCap: 100, // L-feed-constants
    sleeperCap: 20, // L-feed-constants
    sleeperMarginRatio: 0.05, // L-feed-constants
    deadlineWithinDays: 45, // L-feed-constants
    deadlineOpenedWithinDays: 7, // L-feed-constants
    deadlineCap: 20, // L-feed-constants
    newFilingDays: 7, // L-feed-constants
    newFilingCap: 30, // L-feed-constants
    spotlightCap: 10, // L-feed-constants
    ruleCardsCap: 10, // L-feed-constants
    resultsWithinDays: 30, // L-feed-constants
    paidMinAnnualCents: 4_000_000, // L-feed-constants: $40,000
    storyMinStates: 3, // L-feed-constants
    storyMax: 2, // L-feed-constants
    suggestionsCap: 3, // L-feed-constants
    setLocationEveryDays: 7, // L-feed-constants
    officeSeenDays: 7, // L-feed-constants
  },
  logFeaturesOneIn: 5, // L-feed-constants
  holdoutOneIn: 10, // L-feed-constants
} as const;

/** FEED_CONSTANTS' shape with every numeric literal type widened to number, so a fixture can pass other values. */
export type FeedPaceConstants = Widen<typeof FEED_CONSTANTS>;
type Widen<T> = T extends number
  ? number
  : T extends object
    ? { readonly [K in keyof T]: Widen<T[K]> }
    : T;
