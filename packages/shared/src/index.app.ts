// The app's entry: the root's app-facing modules alone. Metro resolves `@citizenrun/shared` here on
// the web and native builds through the export conditions; Node, the tests and tsc read index.ts.
// The server-only modules stay off it so the app's chunks do not carry them (D-960).
export * from './ids.ts';
export * from './errors.ts';
export * from './i18n/index.app.ts';
export * from './brand.ts';
export {
  HANDLE_CHANGE_DAYS,
  HANDLE_HOLD_DAYS,
  HANDLE_MAX,
  HANDLE_MIN,
  RESERVED_HANDLE_WORDS,
  canChangeHandle,
  validateHandle,
} from './policy/handle.ts';
export type { HandleError } from './policy/handle.ts';
export { LIMITS } from './policy/limits.ts';
export {
  LINK_REL,
  SAFE_URL_MAX,
  SOURCE_URL_MAX,
  containsLink,
  emailMatchesSite,
  linkify,
  parseSafeUrl,
} from './policy/links.ts';
export type { TextSegment } from './policy/links.ts';
export { isAbout } from './text/about.ts';
export { deadlineFlag, deadlineLabel } from './text/deadline-label.ts';
export { dealLine } from './text/deal-line.ts';
export {
  electionWindow,
  headlineDispute,
  standingWindow,
  sureWindow,
  trackDispute,
} from './text/disputed-window.ts';
export { districtTitle } from './text/district-title.ts';
export { filledAt } from './text/filled-at.ts';
export { issuesOnFile } from './text/issues-on-file.ts';
export { leanLabel } from './text/lean-label.ts';
export { licenseInCredit } from './text/license-in-credit.ts';
export { noDateText } from './text/no-date.ts';
export { officeHoursLines } from './text/office-hours.ts';
export { partyLabel } from './text/party-label.ts';
export { payMinimum, payMinimumSentence } from './text/pay-minimum.ts';
export { paySetByFallback, paySetByLabel } from './text/pay-set-by.ts';
export { holdersNotKnownText, saysSeatsNotKnown, seatsNotKnown } from './text/seats-known.ts';
export { capitalized, firstSentence } from './text/sentence.ts';
export { sentOrNull } from './text/sent-or-null.ts';
export { formatPartDay, saysWhyUnnamed, unnamedSeatLines } from './text/unnamed-seats.ts';
export { lastDayOf } from './freshness/part-day.ts';
export { formatUsPhone, usPhoneHref } from './text/us-phone.ts';
export { voteResultWords } from './text/vote-result.ts';
export { loadEmojis } from './slide/emoji.ts';
export { PROTECTED_CORE_WORKER_URL } from './protected-core.ts';
export type { DealInput } from './text/deal-line.ts';
export type { WindowConflicts, WindowDispute, WindowTrack } from './text/disputed-window.ts';
export type { UnnamedSeatLine } from './text/unnamed-seats.ts';
export type { PayMinimum, PayMinimumInput } from './text/pay-minimum.ts';
export type { PaySetByInput } from './text/pay-set-by.ts';
// The win path's sentences are drawn only by the pages that show them. Import
// @citizenrun/shared/win-path there.
export * from './web/index.ts';
// encodeQr is not here: the app loads it from `@citizenrun/shared/qr` through a dynamic import, so
// the encoder stays off every route's first load (D-164).
// The data the API inlines in a public page: the web links module checks it (PM-links-handoff).
export { PublicPageDataSchema } from './schemas/web.ts';
export type { OfficeDetailPublic, PersonDetailPublic, PublicPageData } from './schemas/web.ts';
export * from './schemas/common.ts';
export * from './schemas/auth.ts';
// What a browser says of a passkey, as types only: the server alone checks it.
export type * from './schemas/passkey.ts';
export * from './schemas/me.ts';
export type { ChangeIssuesBody, IssuePicks, SetIssuesBody } from './schemas/me-issues.ts';
export * from './schemas/reference.ts';
export * from './schemas/safety.ts';
export * from './schemas/uploads.ts';
export * from './schemas/civic.ts';
export * from './office/index.ts';
// The Explore grid's items moved beside the post shape they embed; the app reads them as types.
export type {
  ExploreItem,
  ExplorePhase,
  ExploreItemPage,
  LandingHighlights,
  LandingOpen,
  LandingStripItem,
  OfficeExploreItem,
  PostExploreItem,
} from './schemas/explore.ts';
export * from './schemas/geo.ts';
export * from './schemas/users.ts';
export type * from './schemas/follow-user.ts';
// The candidate journey reads a help offer's shape; the app calls the help endpoints through the client.
export type { HelpOfferView } from './schemas/help.ts';
// The shapes of the Campaigns page, as types only.
export type * from './schemas/campaigns.ts';
export * from './schemas/run.ts';
export * from './schemas/notifications.ts';
// The live-update frames and their constants: the app's socket reads both. Those of rooms are on
// @citizenrun/shared/rooms.
export * from './schemas/realtime.ts';
export * from './realtime/index.ts';
// The admin web build resolves this entry too and reads the admin action names.
export * from './schemas/admin-actions.ts';
export * from './http/mutator.ts';
export * from './design/tokens.ts';
export * from './design/issues.ts';
export * from './design/levels.ts';
export * from './design/type.ts';
export * from './design/motion.ts';
export * from './design/contrast.ts';
export * from './design/google-mark.ts';
export * from './constants/index.ts';
export * from './legal/index.ts';
export { SOURCE_CREDITS } from './legal/source-credits.ts';
export * from './num/index.ts';
export { FALLBACK_TIME_ZONE, daysUntil, localDateTimeIn } from './time/days-until.ts';
export type { LocalDateTime } from './time/days-until.ts';
export { candidacyTimeline, filingDay, shownStatusDay, statusDay } from './time/status-day.ts';
export { statesTermEnd, termEndOf, termHasRun, termRunOut } from './time/term.ts';
export { filingWindowState } from './time/filing-window.ts';
export type { FilingWindowInput, FilingWindowState, OpeningBasis } from './time/filing-window.ts';
export {
  filingStanding,
  officeFilingStanding,
  officeFilingWindow,
} from './time/filing-standing.ts';
export type { FilingStanding, FilingStandingInput, OfficeFiling } from './time/filing-standing.ts';
export { impactLevel } from './scoring/impact-level.ts';
export type { ImpactLevel } from './scoring/impact-level.ts';
export { nameMatch } from './search/person-name.ts';
export * from './map/index.ts';
export * from './run/steps.ts';
// Filing links are specific to the paperwork screen. Import @citizenrun/shared/filing-links there.
export * from './notifications/settings.ts';
export * from './notifications/deep-links.ts';
export * from './notifications/alert-text.ts';
export * from './party/index.ts';
// The funding and record response shapes, as types only: the app's screens read them and they add
// nothing to the web chunks (D-974).
export type * from './schemas/funding.ts';
export type * from './schemas/race-money.ts';
export type * from './schemas/record.ts';
// The post, comment and profile shapes, as types only: the social screens read them.
export type * from './schemas/posts.ts';
export type * from './schemas/shares.ts';
export { moneyShareKey } from './schemas/share-keys.ts';
export type * from './schemas/create-post.ts';
export type * from './schemas/comments.ts';
export type * from './schemas/user-profile.ts';
// The message shapes, as types only: the messages screens read them.
export type * from './schemas/messages.ts';
// The rooms' shapes, as types only.
export type * from './schemas/discussions.ts';
export type * from './schemas/rooms.ts';
export type * from './schemas/attachments.ts';
export type * from './schemas/room-messages.ts';
export type * from './schemas/chats.ts';
export type * from './schemas/groups.ts';
export { MESSAGE_BODY_MAX_CODE_POINTS, UNREAD_COUNT_CAP } from './messages/constants.ts';
// The feed's shapes as types, and its constants: the card models of `@citizenrun/cards` read both.
export type * from './schemas/feed.ts';
export { FEED_CONSTANTS } from './feed/constants.ts';
export { CARD_TYPES } from './feed/card-types.ts';
export { parseFeedCursor } from './feed/cursor.ts';
export type { CardType } from './feed/card-types.ts';
export { ITEM_KEY_PATTERN } from './feed/item-key-pattern.ts';
