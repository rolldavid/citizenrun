import type {
  ErrorCode,
  OfficeRef,
  OfficeSummary,
  PersonSummary,
  PostView,
  ReportInput,
  UserSummary,
} from '@citizenrun/shared';

import type { ShareMenuExtraId } from '@/lib/share-menu';

/** An internal path that passes safeInternalPath. */
export type Href = string;

/** Why Run cannot be taken. Decided by the view-model, never by a component (C-ActionRow). */
export type RunUnavailableReason =
  'placeholder' | 'ended' | 'retired' | 'caucus' | 'partyMeeting' | 'noElection' | 'closed';

export type OfficeActions = {
  runState: 'idle' | 'running' | 'unavailable';
  runUnavailable: RunUnavailableReason | null; // set only when runState is 'unavailable'
  following: boolean;
  bookmarked: boolean;
  onRun: () => void; // idle: asks first, then POST E-RUN-01 and the run plan; running: opens the run plan
  onToggleFollow: () => void; // E-OFF-04 / E-OFF-05, optimistic
  onToggleBookmark: () => void; // E-OFF-06 / E-OFF-07, optimistic
  onShare?: (() => void) | null; // opens the share window, on a card of the feed; its icon is drawn while sharing is open
};

export type OfficeEntry = {
  office: OfficeSummary;
  href: Href; // '/office/<slug>'
  actions: OfficeActions;
  itemKey: string; // 'office:<id>', for once-per-item motion and feed events
};

export type PersonEntry = {
  person: PersonSummary;
  href: Href | null; // '/c/<slug>'; null when person.rosterOnly
  onToggleFollow: (() => void) | null; // null while person follows are not offered and when logged out
};

/** The office a person holds or runs for today. */
export type PersonOffice = { office: OfficeRef; status: 'holds' | 'runs' };

export type UserEntry = {
  user: UserSummary;
  href: Href; // '/u/<handle>', or '/c/<slug>' when user.claimedPerson is set
  onToggleFollow: (() => void) | null; // null for the viewer's own row and when logged out
};

/** A paged list as a view-model hands it over; maps onto C-List's `status`. */
export type Paged<T> = {
  items: readonly T[];
  status: 'loading' | 'ready' | 'loadingMore' | 'moreFailed' | 'end';
  onEndReached: () => void;
  onRetryMore: () => void;
};

/** A suggested account, person or office, with its public reason; offices once they are suggested. */
export type SuggestionEntry =
  | {
      kind: 'user';
      entry: UserEntry;
      reason: 'co_follow' | 'declared_in_district' | 'posts_in_district';
    }
  | { kind: 'person'; entry: PersonEntry; reason: 'candidate_in_district' | 'candidate_on_issue' }
  | { kind: 'office'; entry: OfficeEntry; reason: 'similar_office' };

export type PostEntry = {
  post: PostView; // for a repost, the original (FeedItem.original)
  href: Href; // '/p/<id>'
  authorHref: Href;
  onToggleLike: () => void; // E-POST-04 / E-POST-05, optimistic; acts on the original
  onToggleRepost: (() => void) | null; // on somebody's share it opens the share window on the same thing; null while reposts are not offered, on one's own post and when logged out
  onOpenComments: () => void;
  onShare: (() => void) | null; // opens the share window or the share menu; null for a share whose thing is held or gone
  menu: ItemMenu;
  itemKey: string; // 'post:<id>'
};

/** What the three-dot menu of a feed item, a post, a comment, a profile or a message may offer. */
export type ItemMenu = {
  onShare: (() => void) | null;
  onWhy: (() => void) | null; // feed items only
  onHide: (() => void) | null; // "Not interested": feed items only (E-FEED-03)
  onReport: (() => void) | null; // opens the report flow
  onReportDiscussion?: (() => void) | null; // the discussion about the person of the page
  onBlock: (() => void) | null; // posts, comments, profiles, messages by another user
  onRemoveTag: (() => void) | null; // a post that tags the viewer (E-POST-06)
  onDelete: (() => void) | null; // the viewer's own post or comment, or a comment on the viewer's post
};

export type ReportTarget = {
  // A discussion is reported from outside by the office or person it is about: `id` is theirs.
  type: ReportInput['targetType'] | 'office_discussion' | 'person_discussion';
  id: string;
};
export type ReportFlow = {
  target: ReportTarget | null; // not null: the sheet is open
  status: 'idle' | 'sending' | 'sent' | 'error';
  errorCode: ErrorCode | null;
  onOpen: (target: ReportTarget) => void;
  onSubmit: (input: { reason: ReportInput['reason']; note: string | null }) => void; // E-SAFE-01
  onClose: () => void;
};
export type BlockFlow = {
  target: { userId: string; handle: string } | null; // not null: the confirming dialog is open
  // BlockFlow 'done': E-USR-07 answered 200; target is null again and the overlay shows the block
  // toast once; onClose returns it to 'idle'
  status: 'idle' | 'sending' | 'error' | 'done';
  onOpen: (target: { userId: string; handle: string }) => void;
  onConfirm: () => void; // E-USR-07
  onClose: () => void;
};

/** An item of the share menu's own list, in the menu's order (PM-share). */
export type ShareMenuItemId = 'shareImage' | 'shareLink' | 'copyLink' | 'downloadImage';
/** The share menu, as useShareMenu() of @/lib/share-menu.ts answers it (PM-share). */
export type ShareMenuViewModel = {
  open: boolean;
  items: readonly ShareMenuItemId[]; // what the device can do, in the menu's order
  extraItems: readonly { id: ShareMenuExtraId; onSelect: () => void }[]; // after items: repost, office share, message
  notice: { seq: number; kind: 'copied' | 'failed' } | null; // a new seq is a new toast, shown once
  onSelect: (id: ShareMenuItemId) => void; // runs the item on the share the hook prepared
  onClose: () => void; // closes the menu and releases every prepared share of that opening
};

/** A one-shot message for the visual layer's toast; seq rises by one at each new message. */
export type Notice<K extends string> = { seq: number; kind: K; code: ErrorCode | null } | null;
/** The confirming dialog of a delete; null while it is closed. */
export type ConfirmDelete = {
  kind: 'post' | 'comment';
  status: 'idle' | 'sending' | 'error';
  errorCode: ErrorCode | null;
  onConfirm: () => void; // E-POST-03 for a post, E-CMT-03 for a comment
  onCancel: () => void;
} | null;
