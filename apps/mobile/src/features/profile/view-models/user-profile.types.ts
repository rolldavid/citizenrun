import type { ErrorCode, PostView, ProfileRunningEntry, UserProfile } from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';

import type {
  BlockFlow,
  Href,
  ItemMenu,
  OfficeEntry,
  Paged,
  PersonEntry,
  ReportFlow,
  ShareMenuViewModel,
  UserEntry,
} from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

// SCR-u-handle

export type FollowListEntry =
  | { kind: 'user'; entry: UserEntry }
  | { kind: 'person'; entry: PersonEntry }
  | { kind: 'office'; entry: OfficeEntry }; // offices and unclaimed people reach the list's owner only (R-112)

export type FollowListViewModel = {
  which: 'followers' | 'following';
  list: Paged<FollowListEntry>;
  capped: boolean; // a non-owner reached the 1,000-entry limit (R-112)
  onClose: () => void;
};

/** A cell of a post grid: a post with a finished first media item, and its page. */
export type PostCell = { post: PostView; href: Href };

export type UserProfileViewModel = ViewState<{
  profile: UserProfile;
  onToggleFollow: (() => void) | null; // null when isSelf; with no session it leads to sign-in
  messageHref: Href | null; // when profile.canMessage: the existing conversation, else '/messages/to-<id>'
  onAskToMessage: (() => void) | null; // with no session: sign-in, then the thread; null when signed in
  help: {
    offered: boolean;
    sending: boolean;
    errorCode: ErrorCode | null; // SCR-u-handle: E-HELP-01's refusal
    onToggle: () => void;
  } | null; // null when profile.help is null (isSelf, or the user cannot receive offers)
  running: readonly { entry: ProfileRunningEntry; officeHref: Href }[];
  posts: Paged<PostCell>;
  blockedByViewer: boolean; // the viewer blocked this user during this visit
  onUnblock: () => void; // E-USR-08
  followList: FollowListViewModel | null;
  onOpenFollowers: (() => void) | null; // null when logged out
  onOpenFollowing: (() => void) | null;
  editHref: Href | null; // '/settings/profile' when isSelf
  share: () => void;
  shareMenu: ShareMenuViewModel; // SCR-u-handle: the share menu (PM-share)
  menu: ItemMenu;
  report: ReportFlow;
  block: BlockFlow;
  publicPage: PublicPageChrome | null; // not null for a web visitor with no session
  onRefresh: () => void;
}>;
