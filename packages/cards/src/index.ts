// The package's public surface for the app and the server; what only the server draws is in
// server/index.ts, the `@citizenrun/cards/server` entry (D-1052), the dev spike screen's hello
// card is the `@citizenrun/cards/hello` entry (D-1053), and the drawings the app's shell draws on
// every route are also the `@citizenrun/cards/shell` entry. Nothing else is imported from outside
// the package.
export { CANVAS, CAP_HEIGHT, PHOTO_BOX } from './canvas.ts';
export { canvasColorsFrom } from './colors.ts';
export type { CanvasColors, CardTheme } from './colors.ts';
export { EmptyChairSvg } from './art/empty-chair.tsx';
export type { EmptyChairSvgProps } from './art/empty-chair.tsx';
export { IssueIconSvg } from './art/issue-icon.tsx';
export type { IssueIconSvgProps } from './art/issue-icon.tsx';
export {
  MARK,
  MARK_BESIDE_NAME,
  MARK_SMALL,
  MARK_SMALL_UNDER,
  MARK_TILE,
  MarkOn,
  MarkSvg,
  markFor,
  markSizeOnTile,
} from './brand/mark.ts';
export type { MarkGradient, MarkOnProps, MarkOutline, MarkSvgProps } from './brand/mark.ts';
export { WORDMARK, WordmarkSvg } from './brand/wordmark.ts';
export type { WordmarkSvgProps } from './brand/wordmark.ts';
export {
  clipText,
  fitNumber,
  fitOneLine,
  fitTitle,
  fitWrapped,
  layoutText,
  measureText,
} from './layout-text.ts';
export { canDraw, foldForCanvas } from './text/fold.ts';
export { officeSourceLines } from './text/source-line.ts';
export { illustrationFor } from './art/illustration.ts';
export { OfficeArtSvg } from './art/office-art.tsx';
export type { OfficeArtSvgProps } from './art/office-art.tsx';
export { LEVEL_GLYPHS } from './art/level-glyph.tsx';
export { OfficeGlyphSvg } from './art/office-glyph.tsx';
export type { OfficeGlyphSvgProps } from './art/office-glyph.tsx';
export { OFFICE_ART_IDS, OFFICE_ART_META } from './generated/office-ids.ts';
export { eligiblePhotoUrl, feedCardCanvases, planStickers } from './feed.ts';
export type { CanvasPage, CardContext, FeedCanvasOptions } from './feed.ts';
export { CardCanvas } from './templates/card-canvas.tsx';
export { ThumbnailCanvas } from './templates/thumbnail.tsx';
export { CandidateThumbnailCanvas } from './templates/thumbnail-candidate.tsx';
export type { CandidateThumbnailCanvasProps } from './templates/thumbnail-candidate.tsx';
export { openSeatLines } from './model/office-text.ts';
export { buildOfficeThumb, nextVoteText, openSeatText, orderValueText } from './model/thumbnail.ts';
export { orderValueOf } from './model/order-value.ts';
export type { OrderValue } from './model/order-value.ts';
export { buildCandidateThumb } from './model/thumbnail-candidate.ts';
export type { ThumbModel } from './model/thumbnail.ts';
export {
  altTextSentences as runAgainstAltTextSentences,
  buildRunAgainstModel,
  drawsMoneyOrRecord,
  runAgainstAltText,
} from './model/run-against.ts';
export type { RunAgainstData, RunAgainstModel } from './model/run-against.ts';
export { LandingCardCanvas } from './templates/landing-card.tsx';
export {
  buildLandingCardModel,
  landingCanvasHeight,
  landingCardSteps,
} from './model/landing-card.ts';
export { buildOfficeHeroModel } from './model/office-hero.ts';
export type { OfficeTopModel } from './model/region-models.ts';
export {
  carouselHeaderLine,
  carouselScopeLine,
  issueMatchLine,
  titlePageActionLabel,
} from './model/header.ts';
export { officeShareHeaderLine, repostHeaderLine } from './model/repost.ts';
export { validOutline } from './art/valid-outline.ts';
export { locatePlace, stateAlone } from './art/locate-place.ts';
export type { LocatedPlace } from './art/locate-place.ts';
export { STATE_BOXES } from './art/state-boxes.ts';
export { loadStatePaths, useStatePaths } from './art/state-path-store.ts';
export { PlaceLocatorSvg } from './art/place-locator.tsx';
export type { PlaceLocatorSvgProps } from './art/place-locator.tsx';
export {
  buildSleeperModel,
  altText as sleeperWinAltText,
  altTextSentences as sleeperWinAltTextSentences,
} from './model/sleeper-win.ts';
export {
  buildResultsModel,
  altText as resultsAltText,
  altTextSentences as resultsAltTextSentences,
} from './model/results.ts';
export {
  buildDeadlineModel,
  altText as deadlineAltText,
  altTextSentences as deadlineAltTextSentences,
} from './model/deadline.ts';
export type { DeadlineModel } from './model/deadline.ts';
export type { PosterModel } from './model/poster-parts.ts';
export type {
  DeadlineData,
  IssueSpotlightData,
  NationwideStoryData,
  NewFilingData,
  PaidOfficesData,
  ResultsData,
  SleeperWinData,
} from './model/card-data.ts';
export type { HeadlineModel } from './model/headline-parts.ts';
export {
  buildSpotlightTitleModel,
  altText as issueSpotlightAltText,
  altTextSentences as issueSpotlightAltTextSentences,
} from './model/issue-spotlight.ts';
export {
  buildPaidTitleModel,
  altText as paidOfficesAltText,
  altTextSentences as paidOfficesAltTextSentences,
} from './model/paid-offices.ts';
export {
  buildNewFilingModel,
  newFilingAltText,
  altTextSentences as newFilingAltTextSentences,
} from './model/new-filing.ts';
export {
  buildStoryModel,
  altText as nationwideStoryAltText,
  altTextSentences as nationwideStoryAltTextSentences,
} from './model/nationwide-story.ts';
export {
  buildSetLocationModel,
  altText as setLocationAltText,
  altTextSentences as setLocationAltTextSentences,
} from './model/set-location.ts';
export {
  buildConfirmDistrictsModel,
  altText as confirmDistrictsAltText,
  altTextSentences as confirmDistrictsAltTextSentences,
} from './model/confirm-districts.ts';
export { isEligiblePhoto } from './model/photo.ts';
