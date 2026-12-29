import { titlePageActionLabel } from '@citizenrun/cards';

import type { ColorToken } from '@/ui/tokens';

import { FIXTURE_STRINGS } from './__fixtures__/feed-items';
import { fixtureT } from './__fixtures__/fixture-canvas';
import { discussStandIn } from './__fixtures__/discuss-stand-in';
import type { ActionRowProps, RunSlot } from './action-row';
import type { InteractionPreviewState } from './pressable';

/** What every state shares: one fixture office, neither followed nor bookmarked. */
const OFFICE = {
  kind: 'office',
  following: false,
  bookmarked: false,
  onRun: () => undefined,
  onToggleFollow: () => undefined,
  onToggleBookmark: () => undefined,
  itemKey: 'fixture-office',
} as const;

/** What every post state shares: one fixture post with 48 likes, 12 comments and no reposts. */
const POST = {
  kind: 'post',
  liked: false,
  likeCount: 48,
  commentCount: 12,
  reposted: false,
  repostCount: 0,
  canRepost: false,
  onToggleLike: () => undefined,
  onOpenComments: () => undefined,
  onToggleRepost: () => undefined,
  onShare: () => undefined,
  itemKey: 'fixture-post',
} as const;

// Run cannot be taken: the button says why.
const CLOSED = { state: 'unavailable', label: 'Filing closed' } as const satisfies RunSlot;
const NO_ELECTION = {
  state: 'unavailable',
  label: 'No date yet',
} as const satisfies RunSlot;
const PLACEHOLDER = {
  state: 'unavailable',
  label: 'No filing details yet',
} as const satisfies RunSlot;

export const STATES = {
  // Under a card and in a sheet: Run and Follow in two equal slots, then Bookmark.
  rowRunIdle: { ...OFFICE, run: { state: 'idle' }, testID: 'gallery.action-row-row-run-idle' },
  rowRunning: { ...OFFICE, run: { state: 'running' }, testID: 'gallery.action-row-row-running' },
  rowUnavailableClosed: {
    ...OFFICE,
    run: CLOSED,
    testID: 'gallery.action-row-row-unavailable-closed',
  },
  rowUnavailableNoElection: {
    ...OFFICE,
    run: NO_ELECTION,
    testID: 'gallery.action-row-row-unavailable-no-election',
  },
  rowUnavailablePlaceholder: {
    ...OFFICE,
    run: PLACEHOLDER,
    testID: 'gallery.action-row-row-unavailable-placeholder',
  },
  // The office page's bar.
  stickyRunIdle: {
    ...OFFICE,
    layout: 'sticky',
    run: { state: 'idle' },
    testID: 'gallery.action-row-sticky-run-idle',
  },
  stickyRunning: {
    ...OFFICE,
    layout: 'sticky',
    run: { state: 'running' },
    testID: 'gallery.action-row-sticky-running',
  },
  stickyUnavailableClosed: {
    ...OFFICE,
    layout: 'sticky',
    run: CLOSED,
    testID: 'gallery.action-row-sticky-unavailable-closed',
  },
  stickyUnavailableNoElection: {
    ...OFFICE,
    layout: 'sticky',
    run: NO_ELECTION,
    testID: 'gallery.action-row-sticky-unavailable-no-election',
  },
  stickyUnavailablePlaceholder: {
    ...OFFICE,
    layout: 'sticky',
    run: PLACEHOLDER,
    testID: 'gallery.action-row-sticky-unavailable-placeholder',
  },
  // The desktop action card.
  stackedRunIdle: {
    ...OFFICE,
    layout: 'stacked',
    run: { state: 'idle' },
    testID: 'gallery.action-row-stacked-run-idle',
  },
  stackedRunning: {
    ...OFFICE,
    layout: 'stacked',
    run: { state: 'running' },
    testID: 'gallery.action-row-stacked-running',
  },
  stackedUnavailableClosed: {
    ...OFFICE,
    layout: 'stacked',
    run: CLOSED,
    testID: 'gallery.action-row-stacked-unavailable-closed',
  },
  stackedUnavailableNoElection: {
    ...OFFICE,
    layout: 'stacked',
    run: NO_ELECTION,
    testID: 'gallery.action-row-stacked-unavailable-no-election',
  },
  stackedUnavailablePlaceholder: {
    ...OFFICE,
    layout: 'stacked',
    run: PLACEHOLDER,
    testID: 'gallery.action-row-stacked-unavailable-placeholder',
  },
  // The bar on a narrow phone at large text, where Run reads its short label. The gallery draws it
  // in a box as wide as that phone, at that text size.
  stickyTight: {
    ...OFFICE,
    layout: 'sticky',
    run: { state: 'idle' },
    testID: 'gallery.action-row-sticky-tight',
  },
  // The office page's three: Run, Follow and Discuss, with Save beside Share on the hero.
  stickyDiscuss: {
    ...OFFICE,
    layout: 'sticky',
    run: { state: 'idle' },
    onToggleBookmark: null,
    discuss: discussStandIn('gallery.action-row-sticky-discuss-entry'),
    testID: 'gallery.action-row-sticky-discuss',
  },
  stickyDiscussRunning: {
    ...OFFICE,
    layout: 'sticky',
    run: { state: 'running' },
    following: true,
    onToggleBookmark: null,
    discuss: discussStandIn('gallery.action-row-sticky-discuss-running-entry'),
    testID: 'gallery.action-row-sticky-discuss-running',
  },
  // The longest words the bar holds beside the two.
  stickyDiscussClosed: {
    ...OFFICE,
    layout: 'sticky',
    run: CLOSED,
    onToggleBookmark: null,
    discuss: discussStandIn('gallery.action-row-sticky-discuss-closed-entry'),
    testID: 'gallery.action-row-sticky-discuss-closed',
  },
  stackedDiscuss: {
    ...OFFICE,
    layout: 'stacked',
    run: { state: 'idle' },
    onToggleBookmark: null,
    discuss: discussStandIn('gallery.action-row-stacked-discuss-entry'),
    testID: 'gallery.action-row-stacked-discuss',
  },
  // All three done.
  runningFollowingBookmarked: {
    ...OFFICE,
    run: { state: 'running' },
    following: true,
    bookmarked: true,
    testID: 'gallery.action-row-running-following-bookmarked',
  },
  // The ids a screen names for the three parts, as the office page does.
  withPartTestIDs: {
    ...OFFICE,
    run: { state: 'idle' },
    partTestIDs: {
      run: 'office.run-button',
      follow: 'office.follow-button',
      bookmark: 'office.bookmark-button',
    },
    testID: 'office.actions',
  },
  // A post's row: like, comment, repost and share from the left, and the empty slot at the right.
  // Reposting cannot be taken yet, so its control is drawn disabled in its place.
  postIdle: { ...POST, testID: 'gallery.action-row-post-idle' },
  postLiked: { ...POST, liked: true, likeCount: 49, testID: 'gallery.action-row-post-liked' },
  // A count of 0 is not drawn.
  postNoCounts: {
    ...POST,
    likeCount: 0,
    commentCount: 0,
    testID: 'gallery.action-row-post-no-counts',
  },
  // Counts from ten thousand are compact.
  postLargeCounts: {
    ...POST,
    likeCount: 12_400,
    commentCount: 10_250,
    testID: 'gallery.action-row-post-large-counts',
  },
  // The ids the post page names for three of the parts.
  postPagePartIds: {
    ...POST,
    repostCount: 3,
    partTestIDs: {
      like: 'gallery.post-like',
      repost: 'gallery.post-repost-button',
      repostCount: 'gallery.post-repost-count',
    },
    testID: 'gallery.action-row-post-page-part-ids',
  },
  // A title page: one button across the two slots, and the bookmark's slot left empty.
  single: {
    kind: 'single',
    label: titlePageActionLabel({ type: 'issue_spotlight', officeCount: 5 }, fixtureT()),
    onPress: () => undefined,
    testID: 'gallery.action-row-single',
  },
  // The Nationwide story's.
  singleStates: {
    kind: 'single',
    label: titlePageActionLabel({ type: 'nationwide_story', officeCount: 5 }, fixtureT()),
    onPress: () => undefined,
    testID: 'gallery.action-row-single-states',
  },
  // A label too long for one line: the button grows, and the empty slot stays where it is.
  singleLong: {
    kind: 'single',
    label: 'See the 5 offices that decide property taxes and school budgets around Fixture Alder',
    onPress: () => undefined,
    testID: 'gallery.action-row-single-long',
  },
  // A prompt for the viewer's place: two buttons in the two slots, and the empty slot.
  location: {
    kind: 'location',
    primaryLabel: FIXTURE_STRINGS.useMyLocation,
    onPrimary: () => undefined,
    secondaryLabel: FIXTURE_STRINGS.typeAddress,
    onSecondary: () => undefined,
    testID: 'gallery.action-row-location',
  },
  // Reposted by the viewer: the icon on its brand block.
  postReposted: {
    ...POST,
    reposted: true,
    repostCount: 3,
    canRepost: true,
    testID: 'gallery.action-row-post-reposted',
  },
  // Reposts by others on a post the viewer cannot repost: the control in its place, disabled.
  postRepostDisabled: {
    ...POST,
    repostCount: 3,
    canRepost: false,
    testID: 'gallery.action-row-post-repost-disabled',
  },
} as const satisfies Readonly<Record<string, ActionRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
