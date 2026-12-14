import type { DeclarationView, Me, UserProfile } from '@citizenrun/shared';

import type { Href, OfficeEntry, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

import type { FollowListViewModel, PostCell } from './user-profile.types';

// SCR-profile: supporters and claimed arrive with the candidate tools

export type RunningEntry = {
  declaration: DeclarationView; // open declarations only
  href: Href; // '/office/<slug>/run'
};

export type OwnProfileTab = 'posts' | 'running' | 'bookmarks';

export type OwnProfileViewModel = ViewState<{
  me: Me;
  profile: UserProfile | null; // E-USR-01 for the viewer's own handle: the counts
  tabs: readonly OwnProfileTab[]; // ['posts', 'running', 'bookmarks']
  tab: OwnProfileTab; // default: 'running' when the viewer has an open declaration, else 'posts'
  posts: Paged<PostCell> | null; // E-USR-02; null while another tab is open
  running: Paged<RunningEntry>;
  bookmarks: Paged<OfficeEntry>;
  followList: FollowListViewModel | null; // not null while a list is open
  editHref: Href; // '/settings/profile'
  settingsHref: Href; // '/settings'
  exploreHref: Href; // '/explore'
  createHref: Href; // '/create'
  onTabChange: (tab: OwnProfileTab) => void;
  onOpenFollowers: () => void;
  onOpenFollowing: () => void;
  onRefresh: () => void;
}>;
