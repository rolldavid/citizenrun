import { FEED_CONSTANTS } from '../feed/constants.ts';

// The product limits this module owns (L-limits, D-475). A limit another element owns keeps its one
// constant there and is not repeated here.

export const LIMITS = {
  clientErrorBytes: 4_096, // L-limits
  followsPerDay: { newAccount: 100, established: 400 }, // L-limits
  fieldReportsPerDay: 10, // L-limits
  reportNoteChars: 1_000, // L-limits
  runTapsPerDayNew: 5, // L-limits
  openRunsAtOnce: 3, // L-limits, D-1161
  publicDeclarationsAtOnce: 3, // L-limits
  reminderEmailsPerDay: 5, // L-limits
  notificationsPerActorTargetDay: 1, // L-limits
  postsPerDay: { newAccount: 5, established: 20 }, // L-limits
  commentsPerDay: { newAccount: 30, established: 200 }, // L-limits
  likesPerDay: 1_000, // L-limits
  reportsPerDay: 20, // L-limits
  aiScreensPerDay: 20, // L-limits
  photosPerPost: 10, // L-limits
  videosPerPost: 1, // L-limits
  videoSeconds: 60, // L-limits
  tagsPerPost: 5, // L-limits
  captionChars: 2_200, // L-limits
  slideBoxes: 8, // L-limits, D-1084
  slideStickers: 10, // L-limits, D-1084
  slideStickerChars: 80, // L-limits, D-1084
  slideBoxChars: 400, // L-limits, D-1084
  slideBoxLineBreaks: 10, // L-limits, D-1084
  slideChars: 800, // L-limits, D-1084
  repostNoteChars: 280, // L-limits
  commentChars: 1_000, // L-limits
  followListPage: 50, // L-limits
  followListMaxForOthers: 1_000, // L-limits
  calendarFollowedOffices: 200, // E-CAL-02
  feedSnapshotBuildSeconds: FEED_CONSTANTS.snapshotMinIntervalSeconds, // L-limits
  feedEventsPerBatch: 100, // L-limits
  helpOffersPerDay: 20, // L-limits
  helpNoticePerPairDays: 30, // L-limits
  claimsOpen: 1, // L-limits
  claimsPer30Days: 3, // L-limits
  claimEvidenceChars: 2_000, // L-limits
} as const;
