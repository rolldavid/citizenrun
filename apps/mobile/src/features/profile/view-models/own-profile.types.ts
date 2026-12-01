import type { DeclarationView, Me } from '@citizenrun/shared';

import type { Href, OfficeEntry, Paged } from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

// SCR-profile, milestone 4 form: profile, posts, followList, onOpenFollowers, onOpenFollowing and createHref arrive in milestone 5; supporters and claimed in milestone 8

export type RunningEntry = {
  declaration: DeclarationView; // open declarations only (R-041)
  href: Href; // '/office/<slug>/run'
};

export type OwnProfileTab = 'posts' | 'running' | 'bookmarks';

export type OwnProfileViewModel = ViewState<{
  me: Me;
  tabs: readonly OwnProfileTab[]; // milestone 4: ['running', 'bookmarks']
  tab: OwnProfileTab;
  running: Paged<RunningEntry>;
  bookmarks: Paged<OfficeEntry>;
  editHref: Href; // '/settings/profile'
  settingsHref: Href; // '/settings'
  exploreHref: Href; // '/explore'
  onTabChange: (tab: OwnProfileTab) => void;
  onRefresh: () => void;
}>;
