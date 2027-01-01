import type { UserProfile, UserSummary } from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';
import type {
  BlockFlow,
  Href,
  ItemMenu,
  ReportFlow,
  ShareMenuViewModel,
} from '@/lib/view-models/common.types';

import type { FollowListViewModel, UserProfileViewModel } from './user-profile.types';

type ReadyData = Extract<UserProfileViewModel, { status: 'ready' }>['data'];

export type UserProfileHandlers = {
  toggleFollow: (user: UserSummary) => void; // E-USR-05 / E-USR-06, optimistic
  askToFollow: () => void; // Follow with no session: sign-in, then the follow
  askToMessage: () => void; // Message with no session: sign-in, then the thread
  onUnblock: () => void;
  share: () => void;
  shareMenu: ShareMenuViewModel;
  report: ReportFlow;
  block: BlockFlow;
  followList: FollowListViewModel | null;
  onOpenFollowers: (() => void) | null;
  onOpenFollowing: (() => void) | null;
  onRefresh: () => void;
};

/** The path to replace the route with before drawing: the claimed person's page, or null. */
export function redirectFor(profile: UserProfile): Href | null {
  return profile.claimedPerson === null ? null : `/c/${profile.claimedPerson.slug}`;
}

/** SCR-u-handle's ready data. Running is what the API sends: public open declarations only (INV-18). */
export function buildUserProfile(input: {
  profile: UserProfile;
  viewerId: string | null;
  blockedByViewer: boolean;
  messageHref: Href | null;
  help: ReadyData['help'];
  publicPage: PublicPageChrome | null;
  handlers: UserProfileHandlers;
}): ReadyData {
  const { profile, viewerId, handlers } = input;
  const other = viewerId !== null && !profile.isSelf;
  const menu: ItemMenu = {
    onShare: handlers.share,
    // The server answers a report of somebody the viewer has blocked as missing.
    onReport:
      other && !input.blockedByViewer
        ? () => {
            handlers.report.onOpen({ type: 'user', id: profile.id });
          }
        : null,
    onBlock: other
      ? () => {
          handlers.block.onOpen({ userId: profile.id, handle: profile.handle });
        }
      : null,
  };
  return {
    profile,
    onToggleFollow: profile.isSelf
      ? null
      : viewerId === null
        ? handlers.askToFollow
        : () => {
            handlers.toggleFollow(profile);
          },
    messageHref: input.messageHref,
    onAskToMessage: viewerId === null ? handlers.askToMessage : null,
    help: input.help,
    running: profile.running.map((entry) => ({
      entry,
      officeHref: `/office/${entry.office.slug}`,
    })),
    blockedByViewer: input.blockedByViewer,
    onUnblock: handlers.onUnblock,
    followList: handlers.followList,
    onOpenFollowers: handlers.onOpenFollowers,
    onOpenFollowing: handlers.onOpenFollowing,
    editHref: profile.isSelf ? '/settings/profile' : null,
    share: handlers.share,
    shareMenu: handlers.shareMenu,
    menu,
    report: handlers.report,
    block: handlers.block,
    publicPage: input.publicPage,
    onRefresh: handlers.onRefresh,
  };
}
