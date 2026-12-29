import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { linksFake } from '@/test/platform/links';
import { sessionFake } from '@/test/platform/session';
import { renderWithProviders, setViewport } from '@/test/render';
import { loadGestureParts } from '@/ui/components/gesture-parts-loader';
import { ToastHost } from '@/ui/components/toast';
import * as actionRowFixtures from '@/ui/components/action-row.fixtures';
import * as addressFieldFixtures from '@/ui/components/address-field.fixtures';
import * as attachmentPreviewFixtures from '@/ui/components/attachment-preview.fixtures';
import * as avatarStackFixtures from '@/ui/components/avatar-stack.fixtures';
import * as accountMenuFixtures from '@/ui/components/account-menu.fixtures';
import * as avatarFixtures from '@/ui/components/avatar.fixtures';
import * as bannerFixtures from '@/ui/components/banner.fixtures';
import * as basisSheetFixtures from '@/ui/components/basis-sheet.fixtures';
import * as bigNumberFixtures from '@/ui/components/big-number.fixtures';
import * as buttonFixtures from '@/ui/components/button.fixtures';
import * as calendarListFixtures from '@/ui/components/calendar-list.fixtures';
import * as cardShellFixtures from '@/ui/components/card-shell.fixtures';
import * as checkboxFixtures from '@/ui/components/checkbox.fixtures';
import * as checklistStepFixtures from '@/ui/components/checklist-step.fixtures';
import * as chipRowFixtures from '@/ui/components/chip-row.fixtures';
import * as chipFixtures from '@/ui/components/chip.fixtures';
import * as codeFieldFixtures from '@/ui/components/code-field.fixtures';
import * as commentRowFixtures from '@/ui/components/comment-row.fixtures';
import * as composerFixtures from '@/ui/components/composer.fixtures';
import * as cropperFixtures from '@/ui/components/cropper.fixtures';
import * as confidenceBadgeFixtures from '@/ui/components/confidence-badge.fixtures';
import * as conversationRowFixtures from '@/ui/components/conversation-row.fixtures';
import * as committeeFactsFixtures from '@/ui/components/committee-facts.fixtures';
import * as committeeHeaderFixtures from '@/ui/components/committee-header.fixtures';
import * as committeeTotalsFixtures from '@/ui/components/committee-totals.fixtures';
import * as countBadgeFixtures from '@/ui/components/count-badge.fixtures';
import * as deadlineBlockFixtures from '@/ui/components/deadline-block.fixtures';
import * as deadlineCardFixtures from '@/ui/components/deadline-card.fixtures';
import * as deadlineLineFixtures from '@/ui/components/deadline-line.fixtures';
import * as deadlineRingFixtures from '@/ui/components/deadline-ring.fixtures';
import * as dealLineFixtures from '@/ui/components/deal-line.fixtures';
import * as dialogFixtures from '@/ui/components/dialog.fixtures';
import * as electionOfficeRowFixtures from '@/ui/components/election-office-row.fixtures';
import * as eligibilityRowFixtures from '@/ui/components/eligibility-row.fixtures';
import * as dropZoneFixtures from '@/ui/components/drop-zone.fixtures';
import * as emptyChairFixtures from '@/ui/components/empty-chair.fixtures';
import * as emptyStateFixtures from '@/ui/components/empty-state.fixtures';
import * as factRowFixtures from '@/ui/components/fact-row.fixtures';
import * as feedRuleFixtures from '@/ui/components/feed-rule.fixtures';
import * as fieldProofSheetFixtures from '@/ui/components/field-proof-sheet.fixtures';
import * as filingCardFixtures from '@/ui/components/filing-card.fixtures';
import * as filingTimelineFixtures from '@/ui/components/filing-timeline.fixtures';
import * as filterSheetFixtures from '@/ui/components/filter-sheet.fixtures';
import * as flagFixtures from '@/ui/components/flag.fixtures';
import * as followButtonFixtures from '@/ui/components/follow-button.fixtures';
import * as formFieldFixtures from '@/ui/components/form-field.fixtures';
import * as fundingFooterFixtures from '@/ui/components/funding-footer.fixtures';
import * as fundingPeriodFixtures from '@/ui/components/funding-period.fixtures';
import * as fundingPointerFixtures from '@/ui/components/funding-pointer.fixtures';
import * as fundingSectionFixtures from '@/ui/components/funding-section.fixtures';
import * as gradientSurfaceFixtures from '@/ui/components/gradient-surface.fixtures';
import * as handleFieldFixtures from '@/ui/components/handle-field.fixtures';
import * as iconButtonFixtures from '@/ui/components/icon-button.fixtures';
import * as iconFixtures from '@/ui/components/icon.fixtures';
import * as issueChipFixtures from '@/ui/components/issue-chip.fixtures';
import * as issueGridFixtures from '@/ui/components/issue-grid.fixtures';
import * as issueTileFixtures from '@/ui/components/issue-tile.fixtures';
import * as leanBarFixtures from '@/ui/components/lean-bar.fixtures';
import * as labelChangeRowFixtures from '@/ui/components/label-change-row.fixtures';
import * as linkFixtures from '@/ui/components/link.fixtures';
import * as listRowFixtures from '@/ui/components/list-row.fixtures';
import * as listFixtures from '@/ui/components/list.fixtures';
import * as meterInputsFixtures from '@/ui/components/meter-inputs.fixtures';
import * as methodSectionFixtures from '@/ui/components/method-section.fixtures';
import * as methodTableFixtures from '@/ui/components/method-table.fixtures';
import * as familyLinesFixtures from '@/ui/components/family-lines.fixtures';
import * as voteRowFixtures from '@/ui/components/vote-row.fixtures';
import * as voteRowDetailFixtures from '@/ui/components/vote-row-detail.fixtures';
import * as zipFieldFixtures from '@/ui/components/zip-field.fixtures';
import * as partyTalliesFixtures from '@/ui/components/party-tallies.fixtures';
import * as largerBillsFixtures from '@/ui/components/larger-bills.fixtures';
import * as ownWordsFixtures from '@/ui/components/own-words.fixtures';
import * as replyBlockFixtures from '@/ui/components/reply-block.fixtures';
import * as repostHeaderFixtures from '@/ui/components/repost-header.fixtures';
import * as suggestedFollowsFixtures from '@/ui/components/suggested-follows.fixtures';
import * as newPostsPillFixtures from '@/ui/components/new-posts-pill.fixtures';
import * as feedEndFixtures from '@/ui/components/feed-end.fixtures';
import * as getAppBarFixtures from '@/ui/components/get-app-bar.fixtures';
import * as getAppCardFixtures from '@/ui/components/get-app-card.fixtures';
import * as deadlineLedgerFixtures from '@/ui/components/deadline-ledger.fixtures';
import * as recordSectionFixtures from '@/ui/components/record-section.fixtures';
import * as recordSummaryFixtures from '@/ui/components/record-summary.fixtures';
import * as recordTopicFixtures from '@/ui/components/record-topic.fixtures';
import * as compositionLineFixtures from '@/ui/components/composition-line.fixtures';
import * as recordFootersFixtures from '@/ui/components/record-footers.fixtures';
import * as recordCoverageFixtures from '@/ui/components/record-coverage.fixtures';
import * as topicMoneyLineFixtures from '@/ui/components/topic-money-line.fixtures';
import * as replyEditorFixtures from '@/ui/components/reply-editor.fixtures';
import * as recordPointerFixtures from '@/ui/components/record-pointer.fixtures';
import * as meterFixtures from '@/ui/components/meter.fixtures';
import * as factTileFixtures from '@/ui/components/fact-tile.fixtures';
import * as featuredCardFixtures from '@/ui/components/featured-card.fixtures';
import * as groupCardFixtures from '@/ui/components/group-card.fixtures';
import * as heldMediaFixtures from '@/ui/components/held-media.fixtures';
import * as heroFixtures from '@/ui/components/hero.fixtures';
import * as mapSheetFixtures from '@/ui/components/map-sheet.fixtures';
import * as mediaCarouselFixtures from '@/ui/components/media-carousel.fixtures';
import * as mediaGridFixtures from '@/ui/components/media-grid.fixtures';
import * as mediaStripFixtures from '@/ui/components/media-strip.fixtures';
import * as menuFixtures from '@/ui/components/menu.fixtures';
import * as messageBubbleFixtures from '@/ui/components/message-bubble.fixtures';
import * as moneyGroupHeadingFixtures from '@/ui/components/money-group-heading.fixtures';
import * as moneyRowDetailFixtures from '@/ui/components/money-row-detail.fixtures';
import * as campaignMoneyFixtures from '@/ui/components/campaign-money.fixtures';
import * as giftFiguresFixtures from '@/ui/components/gift-figures.fixtures';
import * as moneyHistoryFixtures from '@/ui/components/money-history.fixtures';
import * as outsideTotalsFixtures from '@/ui/components/outside-totals.fixtures';
import * as campaignTotalsFixtures from '@/ui/components/campaign-totals.fixtures';
import * as raceMoneyFixtures from '@/ui/components/race-money.fixtures';
import * as seatMoneyFixtures from '@/ui/components/seat-money.fixtures';
import * as raceOutsideFixtures from '@/ui/components/race-outside.fixtures';
import * as trackRecordFixtures from '@/ui/components/track-record.fixtures';
import * as moneyRowFixtures from '@/ui/components/money-row.fixtures';
import * as pillFixtures from '@/ui/components/pill.fixtures';
import * as progressCardFixtures from '@/ui/components/progress-card.fixtures';
import * as progressRingFixtures from '@/ui/components/progress-ring.fixtures';
import * as noticeFixtures from '@/ui/components/notice.fixtures';
import * as nudgeFixtures from '@/ui/components/nudge.fixtures';
import * as notificationRowFixtures from '@/ui/components/notification-row.fixtures';
import * as officeCardFixtures from '@/ui/components/office-card.fixtures';
import * as officeRowFixtures from '@/ui/components/office-row.fixtures';
import * as officeTileFixtures from '@/ui/components/office-tile.fixtures';
import * as pageDotsFixtures from '@/ui/components/page-dots.fixtures';
import * as pendingActionRowFixtures from '@/ui/components/pending-action-row.fixtures';
import * as personRowFixtures from '@/ui/components/person-row.fixtures';
import * as quietRowFixtures from '@/ui/components/quiet-row.fixtures';
import * as petitionTrackerFixtures from '@/ui/components/petition-tracker.fixtures';
import * as photoCreditFixtures from '@/ui/components/photo-credit.fixtures';
import * as popoverFixtures from '@/ui/components/popover.fixtures';
import * as positionSummaryFixtures from '@/ui/components/position-summary.fixtures';
import * as postCardFixtures from '@/ui/components/post-card.fixtures';
import * as postStateBlockFixtures from '@/ui/components/post-state-block.fixtures';
import * as pressableFixtures from '@/ui/components/pressable.fixtures';
import * as candidateHeaderFixtures from '@/ui/components/candidate-header.fixtures';
import * as leavePopoverFixtures from '@/ui/components/leave-popover.fixtures';
import * as mapCardFixtures from '@/ui/components/map-card.fixtures';
import * as profileHeaderFixtures from '@/ui/components/profile-header.fixtures';
import * as progressFixtures from '@/ui/components/progress.fixtures';
import * as promptCardFixtures from '@/ui/components/prompt-card.fixtures';
import * as proseFixtures from '@/ui/components/prose.fixtures';
import * as pullToRefreshFixtures from '@/ui/components/pull-to-refresh.fixtures';
import * as qrCodeFixtures from '@/ui/components/qr-code.fixtures';
import * as qrPopoverFixtures from '@/ui/components/qr-popover.fixtures';
import * as radioGroupFixtures from '@/ui/components/radio-group.fixtures';
import * as radioFixtures from '@/ui/components/radio.fixtures';
import * as receiptLinksFixtures from '@/ui/components/receipt-links.fixtures';
import * as recordReportSheetFixtures from '@/ui/components/record-report-sheet.fixtures';
import * as reportSheetFixtures from '@/ui/components/report-sheet.fixtures';
import * as ruleFixtures from '@/ui/components/rule.fixtures';
import * as screenFixtures from '@/ui/components/screen.fixtures';
import * as searchFieldFixtures from '@/ui/components/search-field.fixtures';
import * as sectionHeaderFixtures from '@/ui/components/section-header.fixtures';
import * as segmentedControlFixtures from '@/ui/components/segmented-control.fixtures';
import * as selectFixtures from '@/ui/components/select.fixtures';
import * as sharedItemCardFixtures from '@/ui/components/shared-item-card.fixtures';
import * as sheetFixtures from '@/ui/components/sheet.fixtures';
import * as runCelebrationFixtures from '@/ui/components/run-celebration.fixtures';
import * as runQuestionFixtures from '@/ui/components/run-question.fixtures';
import * as signUpPromptFixtures from '@/ui/components/sign-up-prompt.fixtures';
import * as skeletonFixtures from '@/ui/components/skeleton.fixtures';
import * as sliderFixtures from '@/ui/components/slider.fixtures';
import * as sourceLinkFixtures from '@/ui/components/source-link.fixtures';
import * as spotlightCarouselFixtures from '@/ui/components/spotlight-carousel.fixtures';
import * as sourcesSheetFixtures from '@/ui/components/sources-sheet.fixtures';
import * as statRowFixtures from '@/ui/components/stat-row.fixtures';
import * as storeBadgesFixtures from '@/ui/components/store-badges.fixtures';
import * as stickyFooterFixtures from '@/ui/components/sticky-footer.fixtures';
import * as swipeRowFixtures from '@/ui/components/swipe-row.fixtures';
import * as switchFixtures from '@/ui/components/switch.fixtures';
import * as systemScreenFixtures from '@/ui/components/system-screen.fixtures';
import * as tableFixtures from '@/ui/components/table.fixtures';
import * as tabsFixtures from '@/ui/components/tabs.fixtures';
import * as tagPickerFixtures from '@/ui/components/tag-picker.fixtures';
import * as tagFixtures from '@/ui/components/tag.fixtures';
import * as textFieldFixtures from '@/ui/components/text-field.fixtures';
import * as textFixtures from '@/ui/components/text.fixtures';
import * as toastFixtures from '@/ui/components/toast.fixtures';
import * as tooltipFixtures from '@/ui/components/tooltip.fixtures';
import * as underReviewFixtures from '@/ui/components/under-review.fixtures';
import * as uploadProgressFixtures from '@/ui/components/upload-progress.fixtures';
import * as videoPlayerFixtures from '@/ui/components/video-player.fixtures';
import * as winPathFixtures from '@/ui/components/win-path.fixtures';
import * as wordmarkFixtures from '@/ui/components/wordmark.fixtures';
import * as appBarFixtures from '@/ui/shells/app-bar.fixtures';
import * as appShellFixtures from '@/ui/shells/app-shell.fixtures';
import * as railFixtures from '@/ui/shells/rail.fixtures';
import * as rightColumnFixtures from '@/ui/shells/right-column.fixtures';
import * as tabBarFixtures from '@/ui/shells/tab-bar.fixtures';
import * as visitorBarFixtures from '@/ui/shells/visitor-bar.fixtures';
import { ISSUE_IDS, color, gutter, issue, size, space } from '@/ui/tokens';

import GalleryRoute from '../../../../app/dev/gallery';

import { GalleryScreen } from './gallery-screen';
import type { GalleryScreenProps } from './gallery-screen';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

/** The query the route reads, set by the cases that draw the route. */
const query = vi.hoisted<{ params: Record<string, string> }>(() => ({ params: {} }));

// A card's media box with an address and a double tap asks the router for the way there. The
// stand-in every test file gets has no router, so this one is that stand-in with one.
vi.mock('expo-router', async () => {
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  const { routerModule } = await import('@/test/router-mock');
  return {
    Link: TestLink,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
    useFocusEffect: (effect: Parameters<typeof routerModule.useFocusEffect>[0]): void => {
      routerModule.useFocusEffect(effect);
    },
    useRouter: (): typeof routerModule.router => routerModule.router,
    useLocalSearchParams: (): Record<string, string> => query.params,
    usePathname: (): string => routerModule.usePathname(),
  };
});

// The image library does not load in this environment: this stands in for the view an avatar draws
// its photo with.
vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement =>
    createElement('div', { 'data-photo': props['recyclingKey'] }),
}));

/** Every state of C-AppShell through each of its three layouts: `signedOut` at compact is `compactSignedOut`. */
const SHELL_STATES: readonly string[] = ['compact', 'medium', 'expanded'].flatMap((layout) =>
  Object.keys(appShellFixtures.STATES).map(
    (state) => `${layout}${state.charAt(0).toUpperCase()}${state.slice(1)}`,
  ),
);

/** The four elevation steps, lowest first, then the three shadows that belong to one component each. */
const ELEVATION_STATES: readonly string[] = [
  'flat',
  'raised',
  'card',
  'overlay',
  'brand',
  'run',
  'featured',
];

/**
 * Every section in the order of the design system, the shells before the components: id, kebab name
 * and the states of its fixtures.
 */
const COMPONENTS: readonly { id: string; slug: string; states: readonly string[] }[] = [
  { id: 'Shells', slug: 'shells', states: SHELL_STATES },
  { id: 'C-TabBar', slug: 'tab-bar', states: Object.keys(tabBarFixtures.STATES) },
  { id: 'C-Rail', slug: 'rail', states: Object.keys(railFixtures.STATES) },
  { id: 'C-VisitorBar', slug: 'visitor-bar', states: Object.keys(visitorBarFixtures.STATES) },
  { id: 'C-AppBar', slug: 'app-bar', states: Object.keys(appBarFixtures.STATES) },
  { id: 'C-RightColumn', slug: 'right-column', states: Object.keys(rightColumnFixtures.STATES) },
  { id: 'C-Text', slug: 'text', states: Object.keys(textFixtures.STATES) },
  { id: 'C-Pressable', slug: 'pressable', states: Object.keys(pressableFixtures.STATES) },
  { id: 'C-Icon', slug: 'icon', states: Object.keys(iconFixtures.STATES) },
  { id: 'C-Link', slug: 'link', states: Object.keys(linkFixtures.STATES) },
  { id: 'C-Rule', slug: 'rule', states: Object.keys(ruleFixtures.STATES) },
  { id: 'C-FeedRule', slug: 'feed-rule', states: Object.keys(feedRuleFixtures.STATES) },
  { id: 'C-Button', slug: 'button', states: Object.keys(buttonFixtures.STATES) },
  { id: 'C-IconButton', slug: 'icon-button', states: Object.keys(iconButtonFixtures.STATES) },
  { id: 'C-Avatar', slug: 'avatar', states: Object.keys(avatarFixtures.STATES) },
  { id: 'C-CountBadge', slug: 'count-badge', states: Object.keys(countBadgeFixtures.STATES) },
  { id: 'C-Wordmark', slug: 'wordmark', states: Object.keys(wordmarkFixtures.STATES) },
  { id: 'C-EmptyChair', slug: 'empty-chair', states: Object.keys(emptyChairFixtures.STATES) },
  { id: 'C-Notice', slug: 'notice', states: Object.keys(noticeFixtures.STATES) },
  { id: 'C-Skeleton', slug: 'skeleton', states: Object.keys(skeletonFixtures.STATES) },
  { id: 'C-EmptyState', slug: 'empty-state', states: Object.keys(emptyStateFixtures.STATES) },
  { id: 'C-Screen', slug: 'screen', states: Object.keys(screenFixtures.STATES) },
  { id: 'C-List', slug: 'list', states: Object.keys(listFixtures.STATES) },
  {
    id: 'C-PullToRefresh',
    slug: 'pull-to-refresh',
    // The band at each distance, then a list that can really be pulled.
    states: [...Object.keys(pullToRefreshFixtures.STATES), 'live'],
  },
  { id: 'C-SystemScreen', slug: 'system-screen', states: Object.keys(systemScreenFixtures.STATES) },
  { id: 'DS-elevation', slug: 'elevation', states: ELEVATION_STATES },
  {
    id: 'C-GradientSurface',
    slug: 'gradient-surface',
    states: Object.keys(gradientSurfaceFixtures.STATES),
  },
  { id: 'C-Sheet', slug: 'sheet', states: Object.keys(sheetFixtures.STATES) },
  { id: 'C-Dialog', slug: 'dialog', states: Object.keys(dialogFixtures.STATES) },
  { id: 'C-Popover', slug: 'popover', states: Object.keys(popoverFixtures.STATES) },
  { id: 'C-Menu', slug: 'menu', states: Object.keys(menuFixtures.STATES) },
  { id: 'C-AccountMenu', slug: 'account-menu', states: Object.keys(accountMenuFixtures.STATES) },
  {
    id: 'C-SignUpPrompt',
    slug: 'sign-up-prompt',
    states: Object.keys(signUpPromptFixtures.STATES),
  },
  { id: 'C-RunQuestion', slug: 'run-question', states: Object.keys(runQuestionFixtures.STATES) },
  {
    id: 'C-RunCelebration',
    slug: 'run-celebration',
    states: Object.keys(runCelebrationFixtures.STATES),
  },
  {
    id: 'C-PendingActionRow',
    slug: 'pending-action-row',
    states: Object.keys(pendingActionRowFixtures.STATES),
  },
  { id: 'C-Tooltip', slug: 'tooltip', states: Object.keys(tooltipFixtures.STATES) },
  { id: 'C-Toast', slug: 'toast', states: Object.keys(toastFixtures.STATES) },
  { id: 'C-FormField', slug: 'form-field', states: Object.keys(formFieldFixtures.STATES) },
  { id: 'C-TextField', slug: 'text-field', states: Object.keys(textFieldFixtures.STATES) },
  { id: 'C-ZipField', slug: 'zip-field', states: Object.keys(zipFieldFixtures.STATES) },
  { id: 'C-SearchField', slug: 'search-field', states: Object.keys(searchFieldFixtures.STATES) },
  { id: 'C-AddressField', slug: 'address-field', states: Object.keys(addressFieldFixtures.STATES) },
  { id: 'C-HandleField', slug: 'handle-field', states: Object.keys(handleFieldFixtures.STATES) },
  { id: 'C-CodeField', slug: 'code-field', states: Object.keys(codeFieldFixtures.STATES) },
  { id: 'C-Select', slug: 'select', states: Object.keys(selectFixtures.STATES) },
  { id: 'C-Checkbox', slug: 'checkbox', states: Object.keys(checkboxFixtures.STATES) },
  { id: 'C-Radio', slug: 'radio', states: Object.keys(radioFixtures.STATES) },
  { id: 'C-RadioGroup', slug: 'radio-group', states: Object.keys(radioGroupFixtures.STATES) },
  { id: 'C-Switch', slug: 'switch', states: Object.keys(switchFixtures.STATES) },
  {
    id: 'C-SegmentedControl',
    slug: 'segmented-control',
    states: Object.keys(segmentedControlFixtures.STATES),
  },
  { id: 'C-Tabs', slug: 'tabs', states: Object.keys(tabsFixtures.STATES) },
  { id: 'C-Chip', slug: 'chip', states: Object.keys(chipFixtures.STATES) },
  { id: 'C-Progress', slug: 'progress', states: Object.keys(progressFixtures.STATES) },
  { id: 'C-StickyFooter', slug: 'sticky-footer', states: Object.keys(stickyFooterFixtures.STATES) },
  {
    id: 'C-SectionHeader',
    slug: 'section-header',
    states: Object.keys(sectionHeaderFixtures.STATES),
  },
  { id: 'C-ListRow', slug: 'list-row', states: Object.keys(listRowFixtures.STATES) },
  { id: 'C-PersonRow', slug: 'person-row', states: Object.keys(personRowFixtures.STATES) },
  { id: 'C-QuietRow', slug: 'quiet-row', states: Object.keys(quietRowFixtures.STATES) },
  { id: 'C-OfficeRow', slug: 'office-row', states: Object.keys(officeRowFixtures.STATES) },
  { id: 'C-FactRow', slug: 'fact-row', states: Object.keys(factRowFixtures.STATES) },
  { id: 'C-Table', slug: 'table', states: Object.keys(tableFixtures.STATES) },
  { id: 'C-Tag', slug: 'tag', states: Object.keys(tagFixtures.STATES) },
  { id: 'C-Flag', slug: 'flag', states: Object.keys(flagFixtures.STATES) },
  {
    id: 'C-ConfidenceBadge',
    slug: 'confidence-badge',
    states: Object.keys(confidenceBadgeFixtures.STATES),
  },
  { id: 'C-SourceLink', slug: 'source-link', states: Object.keys(sourceLinkFixtures.STATES) },
  { id: 'C-SourcesSheet', slug: 'sources-sheet', states: Object.keys(sourcesSheetFixtures.STATES) },
  {
    id: 'C-FieldProofSheet',
    slug: 'field-proof-sheet',
    states: Object.keys(fieldProofSheetFixtures.STATES),
  },
  { id: 'C-Prose', slug: 'prose', states: Object.keys(proseFixtures.STATES) },
  { id: 'C-PhotoCredit', slug: 'photo-credit', states: Object.keys(photoCreditFixtures.STATES) },
  { id: 'C-StatRow', slug: 'stat-row', states: Object.keys(statRowFixtures.STATES) },
  {
    id: 'C-FilingTimeline',
    slug: 'filing-timeline',
    states: Object.keys(filingTimelineFixtures.STATES),
  },
  { id: 'C-BigNumber', slug: 'big-number', states: Object.keys(bigNumberFixtures.STATES) },
  { id: 'C-DealLine', slug: 'deal-line', states: Object.keys(dealLineFixtures.STATES) },
  { id: 'C-Meter', slug: 'meter', states: Object.keys(meterFixtures.STATES) },
  { id: 'C-MeterInputs', slug: 'meter-inputs', states: Object.keys(meterInputsFixtures.STATES) },
  { id: 'C-WinPath', slug: 'win-path', states: Object.keys(winPathFixtures.STATES) },
  {
    id: 'C-PositionSummary',
    slug: 'position-summary',
    states: Object.keys(positionSummaryFixtures.STATES),
  },
  { id: 'C-DeadlineRing', slug: 'deadline-ring', states: Object.keys(deadlineRingFixtures.STATES) },
  {
    id: 'C-DeadlineBlock',
    slug: 'deadline-block',
    states: Object.keys(deadlineBlockFixtures.STATES),
  },
  { id: 'C-DeadlineLine', slug: 'deadline-line', states: Object.keys(deadlineLineFixtures.STATES) },
  { id: 'C-LeanBar', slug: 'lean-bar', states: Object.keys(leanBarFixtures.STATES) },
  // After the states of its fixtures, the strip of every issue's tile.
  {
    id: 'C-IssueTile',
    slug: 'issue-tile',
    states: [...Object.keys(issueTileFixtures.STATES), 'everyIssue'],
  },
  { id: 'C-IssueChip', slug: 'issue-chip', states: Object.keys(issueChipFixtures.STATES) },
  // After the states of its fixtures, `three` again in the column of a wide window.
  {
    id: 'C-IssueGrid',
    slug: 'issue-grid',
    states: [...Object.keys(issueGridFixtures.STATES), 'threeInColumn'],
  },
  { id: 'C-ChipRow', slug: 'chip-row', states: Object.keys(chipRowFixtures.STATES) },
  { id: 'C-OfficeTile', slug: 'office-tile', states: Object.keys(officeTileFixtures.STATES) },
  {
    id: 'C-ProfileHeader',
    slug: 'profile-header',
    states: Object.keys(profileHeaderFixtures.STATES),
  },
  {
    id: 'C-CandidateHeader',
    slug: 'candidate-header',
    states: Object.keys(candidateHeaderFixtures.STATES),
  },
  { id: 'C-MapCard', slug: 'map-card', states: Object.keys(mapCardFixtures.STATES) },
  { id: 'C-LeavePopover', slug: 'leave-popover', states: Object.keys(leavePopoverFixtures.STATES) },
  { id: 'C-CardShell', slug: 'card-shell', states: Object.keys(cardShellFixtures.STATES) },
  { id: 'C-ActionRow', slug: 'action-row', states: Object.keys(actionRowFixtures.STATES) },
  { id: 'C-FollowButton', slug: 'follow-button', states: Object.keys(followButtonFixtures.STATES) },
  { id: 'C-OfficeCard', slug: 'office-card', states: Object.keys(officeCardFixtures.STATES) },
  { id: 'C-DeadlineCard', slug: 'deadline-card', states: Object.keys(deadlineCardFixtures.STATES) },
  { id: 'C-FilingCard', slug: 'filing-card', states: Object.keys(filingCardFixtures.STATES) },
  {
    id: 'C-SpotlightCarousel',
    slug: 'spotlight-carousel',
    states: Object.keys(spotlightCarouselFixtures.STATES),
  },
  { id: 'C-PromptCard', slug: 'prompt-card', states: Object.keys(promptCardFixtures.STATES) },
  { id: 'C-PostCard', slug: 'post-card', states: Object.keys(postCardFixtures.STATES) },
  {
    id: 'C-RepostHeader',
    slug: 'repost-header',
    states: Object.keys(repostHeaderFixtures.STATES),
  },
  {
    id: 'C-SuggestedFollows',
    slug: 'suggested-follows',
    states: Object.keys(suggestedFollowsFixtures.STATES),
  },
  {
    id: 'C-NewPostsPill',
    slug: 'new-posts-pill',
    states: Object.keys(newPostsPillFixtures.STATES),
  },
  { id: 'C-FeedEnd', slug: 'feed-end', states: Object.keys(feedEndFixtures.STATES) },
  {
    id: 'C-MediaCarousel',
    slug: 'media-carousel',
    states: Object.keys(mediaCarouselFixtures.STATES),
  },
  { id: 'C-VideoPlayer', slug: 'video-player', states: Object.keys(videoPlayerFixtures.STATES) },
  { id: 'C-MediaGrid', slug: 'media-grid', states: Object.keys(mediaGridFixtures.STATES) },
  {
    id: 'C-PostStateBlock',
    slug: 'post-state-block',
    states: Object.keys(postStateBlockFixtures.STATES),
  },
  {
    id: 'C-UploadProgress',
    slug: 'upload-progress',
    states: Object.keys(uploadProgressFixtures.STATES),
  },
  { id: 'C-Cropper', slug: 'cropper', states: Object.keys(cropperFixtures.STATES) },
  { id: 'C-DropZone', slug: 'drop-zone', states: Object.keys(dropZoneFixtures.STATES) },
  { id: 'C-MediaStrip', slug: 'media-strip', states: Object.keys(mediaStripFixtures.STATES) },
  { id: 'C-Slider', slug: 'slider', states: Object.keys(sliderFixtures.STATES) },
  { id: 'C-PageDots', slug: 'page-dots', states: Object.keys(pageDotsFixtures.STATES) },
  {
    id: 'C-AttachmentPreview',
    slug: 'attachment-preview',
    states: Object.keys(attachmentPreviewFixtures.STATES),
  },
  { id: 'C-Composer', slug: 'composer', states: Object.keys(composerFixtures.STATES) },
  { id: 'C-CommentRow', slug: 'comment-row', states: Object.keys(commentRowFixtures.STATES) },
  { id: 'C-AvatarStack', slug: 'avatar-stack', states: Object.keys(avatarStackFixtures.STATES) },
  {
    id: 'C-NotificationRow',
    slug: 'notification-row',
    states: Object.keys(notificationRowFixtures.STATES),
  },
  {
    id: 'C-ConversationRow',
    slug: 'conversation-row',
    states: Object.keys(conversationRowFixtures.STATES),
  },
  {
    id: 'C-MessageBubble',
    slug: 'message-bubble',
    // The thread stamp lives in the bubble's file: its states follow the bubble's.
    states: [
      ...Object.keys(messageBubbleFixtures.STATES),
      ...Object.keys(messageBubbleFixtures.THREAD_STAMP_STATES),
    ],
  },
  {
    id: 'C-SharedItemCard',
    slug: 'shared-item-card',
    states: Object.keys(sharedItemCardFixtures.STATES),
  },
  { id: 'C-ReportSheet', slug: 'report-sheet', states: Object.keys(reportSheetFixtures.STATES) },
  { id: 'C-TagPicker', slug: 'tag-picker', states: Object.keys(tagPickerFixtures.STATES) },
  { id: 'C-MapSheet', slug: 'map-sheet', states: Object.keys(mapSheetFixtures.STATES) },
  { id: 'C-FilterSheet', slug: 'filter-sheet', states: Object.keys(filterSheetFixtures.STATES) },
  {
    id: 'C-ChecklistStep',
    slug: 'checklist-step',
    states: Object.keys(checklistStepFixtures.STATES),
  },
  {
    id: 'C-ElectionOfficeRow',
    slug: 'election-office-row',
    states: Object.keys(electionOfficeRowFixtures.STATES),
  },
  {
    id: 'C-EligibilityRow',
    slug: 'eligibility-row',
    states: Object.keys(eligibilityRowFixtures.STATES),
  },
  {
    id: 'C-PetitionTracker',
    slug: 'petition-tracker',
    states: Object.keys(petitionTrackerFixtures.STATES),
  },
  { id: 'C-CalendarList', slug: 'calendar-list', states: Object.keys(calendarListFixtures.STATES) },
  { id: 'C-GetAppBar', slug: 'get-app-bar', states: Object.keys(getAppBarFixtures.STATES) },
  { id: 'C-Nudge', slug: 'nudge', states: Object.keys(nudgeFixtures.STATES) },
  { id: 'C-QrCode', slug: 'qr-code', states: Object.keys(qrCodeFixtures.STATES) },
  { id: 'C-QrPopover', slug: 'qr-popover', states: Object.keys(qrPopoverFixtures.STATES) },
  {
    // No store's artwork is committed yet, and the heading says so.
    id: 'C-StoreBadges (no artwork committed)',
    slug: 'store-badges',
    states: Object.keys(storeBadgesFixtures.STATES),
  },
  { id: 'C-GetAppCard', slug: 'get-app-card', states: Object.keys(getAppCardFixtures.STATES) },
  {
    id: 'C-DeadlineLedger',
    slug: 'deadline-ledger',
    states: Object.keys(deadlineLedgerFixtures.STATES),
  },
  { id: 'C-Banner', slug: 'banner', states: Object.keys(bannerFixtures.STATES) },
  { id: 'C-HeldMedia', slug: 'held-media', states: Object.keys(heldMediaFixtures.STATES) },
  { id: 'C-SwipeRow', slug: 'swipe-row', states: Object.keys(swipeRowFixtures.STATES) },
  { id: 'C-Pill', slug: 'pill', states: Object.keys(pillFixtures.STATES) },
  { id: 'C-Hero', slug: 'hero', states: Object.keys(heroFixtures.STATES) },
  { id: 'C-FeaturedCard', slug: 'featured-card', states: Object.keys(featuredCardFixtures.STATES) },
  { id: 'C-FactTile', slug: 'fact-tile', states: Object.keys(factTileFixtures.STATES) },
  { id: 'GroupCard', slug: 'group-card', states: Object.keys(groupCardFixtures.STATES) },
  { id: 'C-ProgressRing', slug: 'progress-ring', states: Object.keys(progressRingFixtures.STATES) },
  { id: 'C-ProgressCard', slug: 'progress-card', states: Object.keys(progressCardFixtures.STATES) },
  {
    id: 'C-FundingSection',
    slug: 'funding-section',
    states: Object.keys(fundingSectionFixtures.STATES),
  },
  {
    id: 'C-FundingPeriod',
    slug: 'funding-period',
    states: Object.keys(fundingPeriodFixtures.STATES),
  },
  {
    id: 'C-MoneyGroupHeading',
    slug: 'money-group-heading',
    states: Object.keys(moneyGroupHeadingFixtures.STATES),
  },
  { id: 'C-MoneyRow', slug: 'money-row', states: Object.keys(moneyRowFixtures.STATES) },
  {
    id: 'C-MoneyRowDetail',
    slug: 'money-row-detail',
    states: Object.keys(moneyRowDetailFixtures.STATES),
  },
  { id: 'C-ReceiptLinks', slug: 'receipt-links', states: Object.keys(receiptLinksFixtures.STATES) },
  {
    id: 'C-FundingFooter',
    slug: 'funding-footer',
    states: Object.keys(fundingFooterFixtures.STATES),
  },
  {
    id: 'C-CampaignTotals',
    slug: 'campaign-totals',
    states: Object.keys(campaignTotalsFixtures.STATES),
  },
  {
    id: 'C-CampaignMoney',
    slug: 'campaign-money',
    states: Object.keys(campaignMoneyFixtures.STATES),
  },
  { id: 'C-GiftFigures', slug: 'gift-figures', states: Object.keys(giftFiguresFixtures.STATES) },
  { id: 'C-MoneyHistory', slug: 'money-history', states: Object.keys(moneyHistoryFixtures.STATES) },
  {
    id: 'C-OutsideTotals',
    slug: 'outside-totals',
    states: Object.keys(outsideTotalsFixtures.STATES),
  },
  { id: 'C-RaceMoney', slug: 'race-money', states: Object.keys(raceMoneyFixtures.STATES) },
  { id: 'C-SeatMoney', slug: 'seat-money', states: Object.keys(seatMoneyFixtures.STATES) },
  { id: 'C-RaceOutside', slug: 'race-outside', states: Object.keys(raceOutsideFixtures.STATES) },
  { id: 'C-TrackRecord', slug: 'track-record', states: Object.keys(trackRecordFixtures.STATES) },
  {
    id: 'C-FundingPointer',
    slug: 'funding-pointer',
    states: Object.keys(fundingPointerFixtures.STATES),
  },
  { id: 'C-UnderReview', slug: 'under-review', states: Object.keys(underReviewFixtures.STATES) },
  {
    id: 'C-CommitteeHeader',
    slug: 'committee-header',
    states: Object.keys(committeeHeaderFixtures.STATES),
  },
  {
    id: 'C-CommitteeFacts',
    slug: 'committee-facts',
    states: Object.keys(committeeFactsFixtures.STATES),
  },
  {
    id: 'C-CommitteeTotals',
    slug: 'committee-totals',
    states: Object.keys(committeeTotalsFixtures.STATES),
  },
  {
    id: 'C-BasisSheet',
    slug: 'basis-sheet',
    states: Object.keys(basisSheetFixtures.STATES),
  },
  {
    id: 'C-RecordReportSheet',
    slug: 'record-report-sheet',
    states: Object.keys(recordReportSheetFixtures.STATES),
  },
  {
    id: 'C-LabelChangeRow',
    slug: 'label-change-row',
    states: Object.keys(labelChangeRowFixtures.STATES),
  },
  {
    id: 'C-MethodSection',
    slug: 'method-section',
    states: Object.keys(methodSectionFixtures.STATES),
  },
  { id: 'C-MethodTable', slug: 'method-table', states: Object.keys(methodTableFixtures.STATES) },
  { id: 'C-FamilyLines', slug: 'family-lines', states: Object.keys(familyLinesFixtures.STATES) },
  { id: 'C-VoteRow', slug: 'vote-row', states: Object.keys(voteRowFixtures.STATES) },
  {
    id: 'C-VoteRowDetail',
    slug: 'vote-row-detail',
    states: Object.keys(voteRowDetailFixtures.STATES),
  },
  { id: 'C-PartyTallies', slug: 'party-tallies', states: Object.keys(partyTalliesFixtures.STATES) },
  { id: 'C-LargerBills', slug: 'larger-bills', states: Object.keys(largerBillsFixtures.STATES) },
  { id: 'C-OwnWords', slug: 'own-words', states: Object.keys(ownWordsFixtures.STATES) },
  { id: 'C-ReplyBlock', slug: 'reply-block', states: Object.keys(replyBlockFixtures.STATES) },
  {
    id: 'C-RecordSection',
    slug: 'record-section',
    states: Object.keys(recordSectionFixtures.STATES),
  },
  {
    id: 'C-RecordSummary',
    slug: 'record-summary',
    states: Object.keys(recordSummaryFixtures.STATES),
  },
  { id: 'C-RecordTopic', slug: 'record-topic', states: Object.keys(recordTopicFixtures.STATES) },
  {
    id: 'C-CompositionLine',
    slug: 'composition-line',
    states: Object.keys(compositionLineFixtures.STATES),
  },
  {
    id: 'C-RecordFooters',
    slug: 'record-footers',
    states: Object.keys(recordFootersFixtures.STATES),
  },
  {
    id: 'C-RecordCoverage',
    slug: 'record-coverage',
    states: Object.keys(recordCoverageFixtures.STATES),
  },
  {
    id: 'C-TopicMoneyLine',
    slug: 'topic-money-line',
    states: Object.keys(topicMoneyLineFixtures.STATES),
  },
  { id: 'C-ReplyEditor', slug: 'reply-editor', states: Object.keys(replyEditorFixtures.STATES) },
  {
    id: 'C-RecordPointer',
    slug: 'record-pointer',
    states: Object.keys(recordPointerFixtures.STATES),
  },
];

/** The civic components, in the order of the design system, and the still of the mini map after them. */
const CIVIC_SLUGS = [
  'address-field',
  'person-row',
  'fact-row',
  'table',
  'tag',
  'flag',
  'confidence-badge',
  'source-link',
  'sources-sheet',
  'photo-credit',
  'big-number',
  'deal-line',
  'meter',
  'meter-inputs',
  'deadline-ring',
  'deadline-block',
  'deadline-line',
  'office-tile',
  'profile-header',
  'card-shell',
  'action-row',
  'follow-button',
  'office-card',
] as const;

/** The component fixtures files on disk, read as text for their names. */
const FIXTURE_FILES = import.meta.glob('../../../ui/components/*.fixtures.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
});
/** The kebab name of each component that has a fixtures file. */
const FIXTURE_SLUGS = Object.keys(FIXTURE_FILES).map((path) =>
  path.replace(/^.*\/|\.fixtures\.tsx$/g, ''),
);

const DEFAULTS: GalleryScreenProps = {
  initialTheme: 'system',
  initialTextScale: 1,
  initialReducedMotion: null,
  only: null,
};

/** A pressed control: the scale alone (MO-press). */
const MOVED = 'scale(0.96)';
/** A transform that changes nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders the gallery, in place of whatever was drawn before. */
function draw(props: Partial<GalleryScreenProps> = {}): void {
  cleanup();
  renderWithProviders(<GalleryScreen {...DEFAULTS} {...props} />);
}

/** What a specimen draws: everything inside a cell, under the state's name. */
const CELL = '[data-testid^="gallery.cell-"]';

/** True for an element the gallery draws itself, outside every specimen. */
function ownElement(element: HTMLElement): boolean {
  return element.closest(CELL) === null;
}

/**
 * The gallery's own level 2 headings, one for each section, in the order they are drawn. A specimen
 * may draw headings of its own, which are not the gallery's.
 */
function sectionHeadingElements(): HTMLElement[] {
  return screen.queryAllByRole('heading', { level: 2 }).filter(ownElement);
}

/** The text of the gallery's own level 2 headings, in the order they are drawn. */
function sectionHeadings(): (string | null)[] {
  return sectionHeadingElements().map((heading) => heading.textContent);
}

function cells(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(CELL)];
}

/** The box a cell draws its specimen in: the cell's second child, under the state's name. */
function boxOf(testID: string): HTMLElement {
  const box = screen.getByTestId(testID).children[1];
  if (!(box instanceof HTMLElement)) {
    throw new Error(`the cell ${testID} has no box`);
  }
  return box;
}

/** The ground the gallery paints behind everything: the view its own theme provider draws. */
function ground(): string {
  const root = screen.getByTestId('gallery.scroll').parentElement;
  if (root === null) {
    throw new Error('the gallery has no ground');
  }
  return window.getComputedStyle(root).backgroundColor;
}

/** The fill of a button's own box. */
function fillOf(testID: string): string {
  const box = screen.getByTestId(testID).querySelector<HTMLElement>('[style*="min-height"]');
  if (box === null) {
    throw new Error(`the button ${testID} has no box`);
  }
  return box.style.backgroundColor;
}

/** The transforms of a specimen's press target and of everything inside it. */
function transformsOf(testID: string): string[] {
  const target = screen.getByTestId(testID);
  return [target, ...target.querySelectorAll<HTMLElement>('*')].map((part) => part.style.transform);
}

function press(testID: string): void {
  fireEvent.click(screen.getByTestId(testID));
}

// An avatar takes the image library in when its first photo is drawn, and the gallery draws once the
// parts drawn with the gesture library have loaded. Both load here before any case, so every case
// after it draws at once.
beforeAll(async () => {
  await loadGestureParts();
  renderWithProviders(<GalleryScreen {...DEFAULTS} only="avatar" />);
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  cleanup();
});

// Drawing the whole gallery takes several seconds on a hosted runner, past the default limit. A press
// on a control redraws every section drawn, so a case about a control, or about a few specimens,
// draws only the sections it reads.
describe('GalleryScreen', { timeout: 20_000 }, () => {
  it('draws every component in order', () => {
    draw();
    expect(sectionHeadings()).toEqual([
      'Shells',
      'C-TabBar',
      'C-Rail',
      'C-VisitorBar',
      'C-AppBar',
      'C-RightColumn',
      'C-Text',
      'C-Pressable',
      'C-Icon',
      'C-Link',
      'C-Rule',
      'C-FeedRule',
      'C-Button',
      'C-IconButton',
      'C-Avatar',
      'C-CountBadge',
      'C-Wordmark',
      'C-EmptyChair',
      'C-Notice',
      'C-Skeleton',
      'C-EmptyState',
      'C-Screen',
      'C-List',
      'C-PullToRefresh',
      'C-SystemScreen',
      'DS-elevation',
      'C-GradientSurface',
      'C-Sheet',
      'C-Dialog',
      'C-Popover',
      'C-Menu',
      'C-AccountMenu',
      'C-SignUpPrompt',
      'C-RunQuestion',
      'C-RunCelebration',
      'C-PendingActionRow',
      'C-Tooltip',
      'C-Toast',
      'C-FormField',
      'C-TextField',
      'C-ZipField',
      'C-SearchField',
      'C-AddressField',
      'C-HandleField',
      'C-CodeField',
      'C-Select',
      'C-Checkbox',
      'C-Radio',
      'C-RadioGroup',
      'C-Switch',
      'C-SegmentedControl',
      'C-Tabs',
      'C-Chip',
      'C-Progress',
      'C-StickyFooter',
      'C-SectionHeader',
      'C-ListRow',
      'C-PersonRow',
      'C-QuietRow',
      'C-OfficeRow',
      'C-FactRow',
      'C-Table',
      'C-Tag',
      'C-Flag',
      'C-ConfidenceBadge',
      'C-SourceLink',
      'C-SourcesSheet',
      'C-FieldProofSheet',
      'C-Prose',
      'C-PhotoCredit',
      'C-StatRow',
      'C-FilingTimeline',
      'C-BigNumber',
      'C-DealLine',
      'C-Meter',
      'C-MeterInputs',
      'C-WinPath',
      'C-PositionSummary',
      'C-DeadlineRing',
      'C-DeadlineBlock',
      'C-DeadlineLine',
      'C-LeanBar',
      'C-IssueTile',
      'C-IssueChip',
      'C-IssueGrid',
      'C-ChipRow',
      'C-OfficeTile',
      'C-ProfileHeader',
      'C-CandidateHeader',
      'C-MapCard',
      'C-LeavePopover',
      'C-CardShell',
      'C-ActionRow',
      'C-FollowButton',
      'C-OfficeCard',
      'C-DeadlineCard',
      'C-FilingCard',
      'C-SpotlightCarousel',
      'C-PromptCard',
      'C-PostCard',
      'C-RepostHeader',
      'C-SuggestedFollows',
      'C-NewPostsPill',
      'C-FeedEnd',
      'C-MediaCarousel',
      'C-VideoPlayer',
      'C-MediaGrid',
      'C-PostStateBlock',
      'C-UploadProgress',
      'C-Cropper',
      'C-DropZone',
      'C-MediaStrip',
      'C-Slider',
      'C-PageDots',
      'C-AttachmentPreview',
      'C-Composer',
      'C-CommentRow',
      'C-AvatarStack',
      'C-NotificationRow',
      'C-ConversationRow',
      'C-MessageBubble',
      'C-SharedItemCard',
      'C-ReportSheet',
      'C-TagPicker',
      'C-MapSheet',
      'C-FilterSheet',
      'C-ChecklistStep',
      'C-ElectionOfficeRow',
      'C-EligibilityRow',
      'C-PetitionTracker',
      'C-CalendarList',
      'C-GetAppBar',
      'C-Nudge',
      'C-QrCode',
      'C-QrPopover',
      'C-StoreBadges (no artwork committed)',
      'C-GetAppCard',
      'C-DeadlineLedger',
      'C-Banner',
      'C-HeldMedia',
      'C-SwipeRow',
      'C-Pill',
      'C-Hero',
      'C-FeaturedCard',
      'C-FactTile',
      'GroupCard',
      'C-ProgressRing',
      'C-ProgressCard',
      'C-FundingSection',
      'C-FundingPeriod',
      'C-MoneyGroupHeading',
      'C-MoneyRow',
      'C-MoneyRowDetail',
      'C-ReceiptLinks',
      'C-FundingFooter',
      'C-CampaignTotals',
      'C-CampaignMoney',
      'C-GiftFigures',
      'C-MoneyHistory',
      'C-OutsideTotals',
      'C-RaceMoney',
      'C-SeatMoney',
      'C-RaceOutside',
      'C-TrackRecord',
      'C-FundingPointer',
      'C-UnderReview',
      'C-CommitteeHeader',
      'C-CommitteeFacts',
      'C-CommitteeTotals',
      'C-BasisSheet',
      'C-RecordReportSheet',
      'C-LabelChangeRow',
      'C-MethodSection',
      'C-MethodTable',
      'C-FamilyLines',
      'C-VoteRow',
      'C-VoteRowDetail',
      'C-PartyTallies',
      'C-LargerBills',
      'C-OwnWords',
      'C-ReplyBlock',
      'C-RecordSection',
      'C-RecordSummary',
      'C-RecordTopic',
      'C-CompositionLine',
      'C-RecordFooters',
      'C-RecordCoverage',
      'C-TopicMoneyLine',
      'C-ReplyEditor',
      'C-RecordPointer',
    ]);
    expect(COMPONENTS.map((component) => component.id)).toEqual(sectionHeadings());
    // The gallery's own heading is the page's, and the page has one main landmark of its own, which
    // holds every specimen. A specimen of a shell or a screen draws its own landmark, as it ships.
    expect(screen.getByRole('heading', { level: 1, name: 'Gallery' })).toBeDefined();
    const main = screen.getAllByRole('main').filter(ownElement);
    expect(main).toHaveLength(1);
    for (const cell of cells()) {
      expect(main[0]?.contains(cell), cell.dataset.testid).toBe(true);
    }
  });

  it('draws every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    draw();
    const total = COMPONENTS.reduce((sum, component) => sum + component.states.length, 0);
    expect(total).toBeGreaterThan(COMPONENTS.length);
    expect(cells()).toHaveLength(total);
    expect(screen.getByTestId('gallery.cell-button-run-hover')).toBeDefined();
    // One cell for each state of each fixtures file, under the state's own name. The cells are
    // read once into a map: a query of the whole gallery per state is slow on a hosted runner.
    const byId = new Map(cells().map((cell) => [cell.getAttribute('data-testid'), cell]));
    for (const component of COMPONENTS) {
      for (const state of component.states) {
        const id = `gallery.cell-${component.slug}-${kebab(state)}`;
        const cell = byId.get(id);
        expect(cell, id).toBeDefined();
        expect(cell?.firstElementChild?.textContent, `${component.id} ${state}`).toBe(state);
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('every civic component has its section', () => {
    expect(CIVIC_SLUGS).toHaveLength(23);
    // Each has exactly one section, and the 23 stand in this order among the others.
    const slugs = COMPONENTS.map((component) => component.slug);
    for (const slug of CIVIC_SLUGS) {
      expect(
        slugs.filter((name) => name === slug),
        slug,
      ).toHaveLength(1);
    }
    expect(slugs.filter((slug) => (CIVIC_SLUGS as readonly string[]).includes(slug))).toEqual([
      ...CIVIC_SLUGS,
    ]);
    // Drawn alone, each shows its heading and a cell for every state of its fixtures.
    for (const slug of CIVIC_SLUGS) {
      const component = COMPONENTS.find((entry) => entry.slug === slug);
      draw({ only: slug });
      expect(sectionHeadings(), slug).toEqual([component?.id]);
      expect(
        cells().map((cell) => cell.getAttribute('data-testid')),
        slug,
      ).toEqual((component?.states ?? []).map((state) => `gallery.cell-${slug}-${kebab(state)}`));
    }
  });

  it('says how many states each component has', () => {
    draw();
    const headings = sectionHeadingElements();
    expect(headings.map((heading) => heading.nextElementSibling?.textContent)).toEqual(
      COMPONENTS.map(({ states }) =>
        states.length === 1 ? '1 state' : `${String(states.length)} states`,
      ),
    );
  });

  it('shows an interaction state forced and a state on the ground it is made for', () => {
    draw({ only: 'button', initialTheme: 'light' });
    // Hover, press and focus are forced from outside: no pointer is over the specimen.
    expect(fillOf('gallery.button-run')).toBe(written('#D92D3A'));
    expect(fillOf('gallery.button-run-hover')).toBe(written('#C42532'));
    expect(transformsOf('gallery.button-run-pressed')).toContain(MOVED);
    expect(screen.getByTestId('gallery.button-run-focus').style.outlineStyle).toBe('solid');
    expect(screen.getByTestId('gallery.button-run').style.outlineStyle).toBe('');
    // A button of a gradient surface stands on the poster ground.
    const grounds: Readonly<Partial<Record<string, string>>> = buttonFixtures.GROUND;
    for (const state of Object.keys(buttonFixtures.STATES)) {
      expect(boxOf(`gallery.cell-button-${kebab(state)}`).style.backgroundColor, state).toBe(
        written(grounds[state] === 'posterBg' ? color.light.posterBg : '#F6F7FC'),
      );
    }
    // A state with a ground of its own sits on it; every other state sits on the page's ground.
    draw({ only: 'text', initialTheme: 'light' });
    expect(boxOf('gallery.cell-text-inverse').style.backgroundColor).toBe(written('#111433'));
    expect(boxOf('gallery.cell-text-on-accent').style.backgroundColor).toBe(written('#D92D3A'));
    expect(boxOf('gallery.cell-text-body').style.backgroundColor).toBe(written('#F6F7FC'));
    draw({ only: 'icon', initialTheme: 'light' });
    expect(boxOf('gallery.cell-icon-inverse').style.backgroundColor).toBe(written('#111433'));
  });

  it('the right column stands at the start of its cell, where the narrowest window holds it', () => {
    draw({ only: 'right-column' });
    const box = boxOf('gallery.cell-right-column-two-modules');
    const column = [...box.querySelectorAll<HTMLElement>('*')].find(
      (element) => element.style.width === `${String(size.rightColumn + 2 * space.x6)}px`,
    );
    expect(column).toBeDefined();
    // The column brings the gap that parts it from a main column, and a specimen has none beside
    // it: from the box's edge in, the room and the margins on the way come to nothing. The
    // scroller holds room for a card's shadow before its modules.
    let start = Number.parseFloat(box.style.paddingLeft) + space.x6;
    for (let element = column; element !== undefined && element !== box;) {
      start += Number.parseFloat(element.style.marginLeft || '0');
      element = element.parentElement ?? undefined;
    }
    expect(start).toBe(0);
    // So the whole column stands between the gutters of a window 360 wide.
    expect(size.rightColumn).toBeLessThanOrEqual(360 - 2 * gutter.narrow);
    expect(within(box).getByText('Deadlines near you')).toBeDefined();
  });

  it('draws the longest text of a full screen in a frame as high as the smallest phone', () => {
    draw({ only: 'system-screen' });
    const frame = size.listRowMin * 8;
    for (const state of ['blocking', 'noAction', 'withSecondary']) {
      expect(boxOf(`gallery.cell-system-screen-${kebab(state)}`).style.height, state).toBe(
        `${String(frame)}px`,
      );
    }
    // At 360 wide with text at 130% the long text takes more than the short frame holds, and a
    // window never gives it less than the smallest phone does.
    const tall = Number.parseFloat(boxOf('gallery.cell-system-screen-long-text').style.height);
    expect(tall).toBe(size.listRowMin * 13);
    expect(tall).toBeLessThanOrEqual(740);
    expect(tall).toBeGreaterThan(740 - size.listRowMin);
  });

  it('the tile strip holds every issue, each named', () => {
    draw({ only: 'issue-tile', initialTheme: 'light' });
    const strip = boxOf('gallery.cell-issue-tile-every-issue');
    const tiles = within(strip).getAllByRole('img');
    expect(tiles).toHaveLength(ISSUE_IDS.length);
    // Each tile in its issue's tint, in the order of the issues, and no two named alike.
    expect(tiles.map((tile) => tile.style.backgroundColor)).toEqual(
      ISSUE_IDS.map((id) => written(issue[id].tintLight)),
    );
    const names = tiles.map((tile) => tile.getAttribute('aria-label') ?? '');
    expect(new Set(names).size).toBe(ISSUE_IDS.length);
    for (const name of names) {
      expect(name.length).toBeGreaterThan(0);
    }
    // The keylined tile stands on the ground its keyline is for.
    expect(boxOf('gallery.cell-issue-tile-keyline').style.backgroundColor).toBe(written('#E4E8F6'));
  });

  it('the issue grid stands in a phone frame, and once in the column of a wide window', () => {
    const frameOf = (testID: string): HTMLElement => {
      const frame = screen.getByTestId(testID).parentElement;
      if (frame === null) {
        throw new Error(`the grid ${testID} has no frame`);
      }
      return frame;
    };
    // The window this file's other cases are drawn in, put back when this one ends.
    const root = document.documentElement;
    const before = [
      [root, 'clientWidth', root.clientWidth],
      [root, 'clientHeight', root.clientHeight],
      [window, 'innerWidth', window.innerWidth],
      [window, 'innerHeight', window.innerHeight],
    ] as const;
    try {
      setViewport(1440, 900);
      draw({ only: 'issue-grid' });
      // A window 390 points wide, with its gutters, inside a hairline.
      for (const state of ['none', 'three', 'ten']) {
        const frame = frameOf(`gallery.issue-grid-${state}`);
        expect(frame.style.width, state).toBe('392px');
        expect(frame.style.paddingLeft, state).toBe(`${String(gutter.regular)}px`);
        expect(frame.style.paddingRight, state).toBe(`${String(gutter.regular)}px`);
        expect(frame.style.borderWidth, state).toBe('1px');
      }
      // The same three picks in a column 600 points wide.
      const column = frameOf('gallery.issue-grid-three-in-column');
      expect(column.style.width).toBe(`${String(size.feedColumn + 2)}px`);
      expect(size.feedColumn).toBe(600);
      const picked = (testID: string): string[] =>
        within(screen.getByTestId(testID))
          .getAllByRole('checkbox', { checked: true })
          .map((chip) => chip.getAttribute('aria-label') ?? '');
      expect(picked('gallery.issue-grid-three-in-column')).toEqual(
        picked('gallery.issue-grid-three'),
      );

      // On a phone the window itself is the frame: the grid is as wide as the page between its
      // gutters, with no outline round it.
      setViewport(360, 740);
      draw({ only: 'issue-grid' });
      for (const state of ['none', 'three', 'ten', 'three-in-column']) {
        const frame = frameOf(`gallery.issue-grid-${state}`);
        expect(frame.style.width, state).toBe(`${String(360 - gutter.narrow * 2)}px`);
        expect(frame.style.borderWidth, state).toBe('');
        expect(frame.style.paddingLeft, state).toBe('');
      }
    } finally {
      for (const [target, name, value] of before) {
        Object.defineProperty(target, name, { configurable: true, value });
      }
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
    }
  });

  it('a pick and a star in the issue grid are the specimen’s own, and a limit is said', () => {
    draw({ only: 'issue-grid' });
    const cell = screen.getByTestId('gallery.cell-issue-grid-three');
    expect(within(cell).getByText('3 picked, 1 starred')).toBeDefined();
    press('gallery.issue-grid-three-climate');
    expect(within(cell).getByText('4 picked, 1 starred')).toBeDefined();
    expect(
      screen.getByTestId('gallery.issue-grid-three-climate').getAttribute('aria-checked'),
    ).toBe('true');
    press('gallery.issue-grid-three-climate-star');
    expect(within(cell).getByText('4 picked, 2 starred')).toBeDefined();
    // An issue that is no longer picked keeps no star.
    press('gallery.issue-grid-three-climate');
    expect(within(cell).getByText('3 picked, 1 starred')).toBeDefined();
    // The other specimens keep their own picks.
    expect(
      within(screen.getByTestId('gallery.cell-issue-grid-none')).getByText('0 picked, 0 starred'),
    ).toBeDefined();
    // Past a limit nothing changes, and the line says which limit was met.
    const full = screen.getByTestId('gallery.cell-issue-grid-ten');
    press('gallery.issue-grid-ten-schools');
    expect(within(full).getByText('10 picked, 3 starred. 10 is the most.')).toBeDefined();
    press('gallery.issue-grid-ten-utility-bills-star');
    expect(within(full).getByText('10 picked, 3 starred. 3 is the most.')).toBeDefined();
  });

  it('the pull to refresh section ends in a list that can be pulled, where a pull is a gesture', () => {
    // On a phone: the list of C-List's fixtures inside the pull, in a frame a feed column high.
    hapticsFake.setSupported(true);
    draw({ only: 'pull-to-refresh' });
    expect(sectionHeadings()).toEqual(['C-PullToRefresh']);
    expect(boxOf('gallery.cell-pull-to-refresh-live').style.height).toBe(
      `${String(size.feedColumn)}px`,
    );
    const live = screen.getByTestId('gallery.pull-to-refresh-live');
    expect(live.contains(screen.getByTestId('gallery.pull-to-refresh-live-pull'))).toBe(true);
    // At rest its band is out of view.
    expect(screen.getByTestId('gallery.pull-to-refresh-live-pull-content').style.transform).toBe(
      'translateY(0px)',
    );
    // The four specimens before it stand in a list's frame, each open as far as its state says.
    for (const [state, distance] of [
      ['rest', 0],
      ['pulling', 32],
      ['armed', 64],
      ['refreshing', 64],
    ] as const) {
      expect(boxOf(`gallery.cell-pull-to-refresh-${state}`).style.height, state).toBe(
        `${String(size.listRowMin * 6)}px`,
      );
      expect(
        screen.getByTestId(`gallery.pull-to-refresh-${state}-content`).style.transform,
        state,
      ).toBe(`translateY(${String(distance)}px)`);
    }

    // In a browser there is no pull: the same list, with no band round it.
    hapticsFake.setSupported(false);
    draw({ only: 'pull-to-refresh' });
    expect(screen.getByTestId('gallery.pull-to-refresh-live')).toBeDefined();
    expect(screen.queryByTestId('gallery.pull-to-refresh-live-pull')).toBeNull();
    draw({ only: 'list' });
    expect(screen.queryByTestId('gallery.list-with-refresh-pull')).toBeNull();
    hapticsFake.setSupported(true);
    draw({ only: 'list' });
    expect(screen.getByTestId('gallery.list-with-refresh-pull')).toBeDefined();
  });

  it('a search field specimen holds what is typed into it, and one alone takes the slash', () => {
    draw({ only: 'search-field' });
    expect(sectionHeadings()).toEqual(['C-SearchField']);
    const input = screen.getByTestId('gallery.search-field-empty');
    expect(screen.queryByTestId('gallery.search-field-empty-clear')).toBeNull();
    fireEvent.change(input, { target: { value: 'assessor' } });
    expect(input).toHaveProperty('value', 'assessor');
    // Filled, it can be cleared, and the others are not touched.
    press('gallery.search-field-empty-clear');
    expect(input).toHaveProperty('value', '');
    expect(screen.getByTestId('gallery.search-field-filled')).toHaveProperty(
      'value',
      searchFieldFixtures.STATES.filled.value,
    );
    // The key goes to the one specimen that asks for it.
    act(() => {
      linksFake.emitKey({
        key: '/',
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        inTextField: false,
        preventDefault: () => undefined,
      });
    });
    expect(document.activeElement).toBe(screen.getByTestId('gallery.search-field-with-shortcut'));
  });

  it('only shows one section', () => {
    draw({ only: 'button' });
    expect(sectionHeadings()).toEqual(['C-Button']);
    expect(cells()).toHaveLength(Object.keys(buttonFixtures.STATES).length);
    expect(screen.queryByText(/No component named/)).toBeNull();

    draw({ only: 'icon-button' });
    expect(sectionHeadings()).toEqual(['C-IconButton']);

    draw({ only: 'nope' });
    expect(sectionHeadings()).toEqual([]);
    expect(cells()).toHaveLength(0);
    expect(screen.getByText('No component named nope.')).toBeDefined();
    // The controls stay.
    expect(screen.getByTestId('gallery.theme-dark')).toBeDefined();
  });

  it('the attachment preview has its section', () => {
    draw({ only: 'attachment-preview' });
    // Its heading stands alone, with a cell for each of its two states.
    expect(sectionHeadings()).toEqual(['C-AttachmentPreview']);
    expect(cells().map((cell) => cell.getAttribute('data-testid'))).toEqual([
      'gallery.cell-attachment-preview-photo',
      'gallery.cell-attachment-preview-video',
    ]);
    for (const state of ['photo', 'video'] as const) {
      const cell = screen.getByTestId(`gallery.cell-attachment-preview-${state}`);
      const specimen = screen.getByTestId(attachmentPreviewFixtures.STATES[state].testID);
      expect(cell.contains(specimen), state).toBe(true);
    }
    // In the whole gallery it comes right after the strip of chosen photos.
    const ids = COMPONENTS.map((component) => component.id);
    expect(ids[ids.indexOf('C-PageDots') + 1]).toBe('C-AttachmentPreview');
  });

  it('keeps its heading clear of the status bar', () => {
    cleanup();
    renderWithProviders(
      <SafeAreaInsetsContext.Provider value={{ top: 47, right: 0, bottom: 34, left: 0 }}>
        <GalleryScreen {...DEFAULTS} only="rule" />
      </SafeAreaInsetsContext.Provider>,
    );
    // The top inset stands above the page, on its ground, and the page scrolls under it.
    const strip = screen.getByTestId('gallery.scroll').previousElementSibling;
    if (!(strip instanceof HTMLElement)) {
      throw new Error('nothing stands above the page');
    }
    expect(strip.style.height).toBe('47px');
    expect(strip.style.backgroundColor).toBe(written('#F6F7FC'));
    expect(strip.contains(screen.getByRole('heading', { level: 1 }))).toBe(false);

    // With no inset, as on the web, the page is the first thing drawn.
    draw({ only: 'rule' });
    expect(screen.getByTestId('gallery.scroll').previousElementSibling).toBeNull();
  });

  it('the theme control switches the theme', () => {
    draw({ only: 'text', initialTheme: 'light' });
    expect(ground()).toBe(written('#F6F7FC'));
    // The chosen value is the brand button; the others are surface buttons.
    expect(fillOf('gallery.theme-light')).toBe(written(color.light.brand));
    expect(fillOf('gallery.theme-dark')).toBe(written(color.light.surface));
    expect(fillOf('gallery.theme-system')).toBe(written(color.light.surface));

    press('gallery.theme-dark');
    expect(ground()).toBe(written('#0C0F24'));
    expect(boxOf('gallery.cell-text-body').style.backgroundColor).toBe(written('#0C0F24'));
    expect(fillOf('gallery.theme-dark')).toBe(written(color.dark.brand));
    expect(fillOf('gallery.theme-light')).toBe(written(color.dark.surface));

    press('gallery.theme-light');
    expect(ground()).toBe(written('#F6F7FC'));
    expect(boxOf('gallery.cell-text-body').style.backgroundColor).toBe(written('#F6F7FC'));
  });

  it('opens in the theme it is given', () => {
    draw({ only: 'text', initialTheme: 'dark' });
    expect(ground()).toBe(written('#0C0F24'));
    expect(fillOf('gallery.theme-dark')).toBe(written(color.dark.brand));
  });

  it('the text control scales text', () => {
    draw({ only: 'text' });
    const specimen = (state: 'body' | 'title'): HTMLElement =>
      within(screen.getByTestId(`gallery.cell-text-${state}`)).getByText(
        textFixtures.STATES[state].children,
      );
    expect(specimen('body').style.fontSize).toBe('16px');
    expect(specimen('title').style.fontSize).toBe('28px');
    expect(fillOf('gallery.text-100')).toBe(written(color.light.brand));

    press('gallery.text-130');
    expect(specimen('body').style.fontSize).toBe('20.8px');
    expect(specimen('title').style.fontSize).toBe('36.4px');
    expect(fillOf('gallery.text-130')).toBe(written(color.light.brand));
    expect(fillOf('gallery.text-100')).toBe(written(color.light.surface));
    // Text grows; the room around it does not.
    expect(boxOf('gallery.cell-text-body').style.paddingTop).toBe('12px');
    expect(boxOf('gallery.cell-text-body').style.minHeight).toBe('44px');

    press('gallery.text-100');
    expect(specimen('body').style.fontSize).toBe('16px');
  });

  it('opens at the text scale it is given', () => {
    draw({ only: 'text', initialTextScale: 1.3 });
    expect(
      within(screen.getByTestId('gallery.cell-text-body')).getByText(
        textFixtures.STATES.body.children,
      ).style.fontSize,
    ).toBe('20.8px');
    expect(fillOf('gallery.text-130')).not.toBe('');
  });

  it('a toast raised from the gallery follows the gallery’s theme and text size', () => {
    cleanup();
    // The app around the gallery is light, at 100% text.
    renderWithProviders(
      <ToastHost>
        <GalleryScreen {...DEFAULTS} only="toast" initialTheme="dark" initialTextScale={1.3} />
      </ToastHost>,
    );
    press('gallery.show-toast-success');
    const toast = screen.getByTestId('toast');
    const words = within(toast).getByText(toastFixtures.STATES.success.text);
    expect(screen.getAllByTestId('toast')).toHaveLength(1);
    expect(toast.style.backgroundColor).toBe(written('#F2F4FF'));
    expect(words.style.fontSize).toBe('18.2px');

    // The gallery's controls reach the toast that is showing.
    press('gallery.text-100');
    expect(
      within(screen.getByTestId('toast')).getByText(toastFixtures.STATES.success.text).style
        .fontSize,
    ).toBe('14px');
    press('gallery.theme-light');
    expect(screen.getByTestId('toast').style.backgroundColor).toBe(written('#111433'));
  });

  it('the motion control forces reduced motion', () => {
    draw({ only: 'button' });
    // The device asks for no reduced motion, so a pressed button is drawn moved.
    expect(transformsOf('gallery.button-run-pressed')).toContain(MOVED);
    expect(fillOf('gallery.motion-system')).toBe(written(color.light.brand));

    press('gallery.motion-reduced');
    for (const transform of transformsOf('gallery.button-run-pressed')) {
      expect(AT_REST).toContain(transform);
    }
    expect(fillOf('gallery.motion-reduced')).toBe(written(color.light.brand));
    expect(fillOf('gallery.motion-system')).toBe(written(color.light.surface));

    press('gallery.motion-system');
    expect(transformsOf('gallery.button-run-pressed')).toContain(MOVED);
  });

  it('opens with reduced motion when it is given', () => {
    draw({ only: 'button', initialReducedMotion: true });
    for (const transform of transformsOf('gallery.button-run-pressed')) {
      expect(AT_REST).toContain(transform);
    }
    expect(fillOf('gallery.motion-reduced')).not.toBe('');
  });

  // Three full gallery rerenders under the shared DOM runner can exceed its default timeout.
  it('the gallery sends nothing', { timeout: 60_000 }, () => {
    const fetched = vi.spyOn(globalThis, 'fetch');
    draw();
    press('gallery.theme-dark');
    press('gallery.text-130');
    press('gallery.motion-reduced');
    expect(fetched).not.toHaveBeenCalled();
    expect(sessionFake.calls).toEqual([]);
    // The one call is the key subscription of the shortcut provider the test renders around the screen.
    expect(linksFake.calls).toEqual([{ op: 'subscribeKeyDown' }]);
    fetched.mockRestore();
  });

  it('offers the theme, text scale and reduced motion controls', () => {
    draw({ only: 'text', initialTheme: 'dark', initialTextScale: 1.3, initialReducedMotion: true });
    const chosen = (label: string): (string | null)[] => {
      const row = screen.getAllByText(label).find(ownElement)?.parentElement?.parentElement;
      return within(row as HTMLElement)
        .getAllByRole('button', { pressed: true })
        .map((button) => button.getAttribute('data-testid'));
    };
    expect(chosen('Theme')).toEqual(['gallery.theme-dark']);
    expect(chosen('Text')).toEqual(['gallery.text-130']);
    expect(chosen('Motion')).toEqual(['gallery.motion-reduced']);
  });

  it('starts at the text scale the route passes', async () => {
    const drawRoute = async (params: Record<string, string>): Promise<void> => {
      cleanup();
      query.params = { only: 'text', ...params };
      renderWithProviders(<GalleryRoute />);
      // The route asks for the gallery's code when it is opened.
      await screen.findByTestId('gallery.text-130', {}, { timeout: 15_000 });
    };
    const pressed = (testID: string): string | null =>
      screen.getByTestId(testID).getAttribute('aria-pressed');
    await drawRoute({ textScale: '1.3' });
    expect(pressed('gallery.text-130')).toBe('true');
    expect(pressed('gallery.text-100')).toBe('false');
    await drawRoute({});
    expect(pressed('gallery.text-100')).toBe('true');
    expect(pressed('gallery.text-130')).toBe('false');
  });

  it('a proof sheet opens from its button and closes again', async () => {
    draw({ only: 'field-proof-sheet' });
    expect(screen.queryByTestId('gallery.field-proof-sheet-single')).toBeNull();
    press('gallery.open-field-proof-sheet-single');
    expect(screen.getByTestId('gallery.field-proof-sheet-single')).toBeDefined();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    // The sheet stays drawn while it leaves.
    await waitFor(() => {
      expect(screen.queryByTestId('gallery.field-proof-sheet-single')).toBeNull();
    });
  });

  it('a part of the win path and the quotes of a position open and close when pressed', () => {
    draw({ only: 'win-path' });
    const part = screen.getByTestId('gallery.win-path-one-open-record');
    const toggle = part.matches('[aria-expanded]')
      ? part
      : (part.querySelector<HTMLElement>('[aria-expanded]') as HTMLElement);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    draw({ only: 'position-summary' });
    const quotes = screen.getByTestId('gallery.position-summary-model-quotes');
    expect(quotes.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(quotes);
    expect(quotes.getAttribute('aria-pressed')).toBe('true');
  });
});

// The whole gallery once, read into plain names: the files on disk are the list it is held to.
describe('the gallery is complete', () => {
  let headings: (string | null)[] = [];
  let labels = new Map<string | undefined, string | null | undefined>();

  beforeAll(() => {
    setViewport(1440, 900);
    draw();
    headings = sectionHeadings();
    labels = new Map(
      cells().map((cell) => [cell.dataset.testid, cell.firstElementChild?.textContent]),
    );
    cleanup();
  }, 60_000);

  it('shows every component that has a fixtures file', () => {
    expect(FIXTURE_SLUGS.length).toBeGreaterThan(0);
    const missing = FIXTURE_SLUGS.filter((slug) => {
      const component = COMPONENTS.find((entry) => entry.slug === slug);
      return component === undefined || !headings.includes(component.id);
    });
    expect(missing).toEqual([]);
  });

  it('renders every state of every component fixture', () => {
    const missing = FIXTURE_SLUGS.flatMap((slug) => {
      const states = COMPONENTS.find((entry) => entry.slug === slug)?.states ?? [];
      return states.length === 0
        ? [slug]
        : states
            .filter((state) => labels.get(`gallery.cell-${slug}-${kebab(state)}`) !== state)
            .map((state) => `${slug} ${state}`);
    });
    expect(missing).toEqual([]);
  });
});
