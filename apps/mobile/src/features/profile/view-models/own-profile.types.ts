import type { DeclarationView, Me } from '@citizenrun/shared';

import type { Href, OfficeEntry, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

// SCR-profile, first form: profile, posts, followList, onOpenFollowers, onOpenFollowing, createHref, supporters and claimed arrive later

export type RunningEntry = {
  declaration: DeclarationView; // open declarations only
  href: Href; // '/office/<slug>/run'
};

export type OwnProfileTab = 'posts' | 'running' | 'bookmarks';

export type OwnProfileViewModel = ViewState<{
  me: Me;
  tabs: readonly OwnProfileTab[]; // for now ['running', 'bookmarks']
  tab: OwnProfileTab;
  running: Paged<RunningEntry>;
  bookmarks: Paged<OfficeEntry>;
  editHref: Href; // '/settings/profile'
  settingsHref: Href; // '/settings'
  exploreHref: Href; // '/explore'
  onTabChange: (tab: OwnProfileTab) => void;
  onRefresh: () => void;
}>;
