import type { DeclarationView, OfficeSummary } from '@citizenrun/shared';

import type { OfficeActions, OfficeEntry, Paged } from '@/lib/view-models/common.types';

import type { OwnProfileTab, RunningEntry } from './own-profile.types';

// SCR-profile

export const OWN_PROFILE_TABS: readonly OwnProfileTab[] = ['posts', 'running', 'bookmarks'];

/** 06b: 'running' when the viewer has an open declaration, else the first tab. */
export function defaultTab(
  tabs: readonly OwnProfileTab[],
  hasOpenDeclaration: boolean,
): OwnProfileTab {
  if (hasOpenDeclaration && tabs.includes('running')) return 'running';
  return tabs[0] ?? 'running';
}

export function runningEntry(declaration: DeclarationView): RunningEntry {
  return { declaration, href: `/office/${declaration.office.slug}/run` };
}

/** A retired office and a placeholder stay: E-OFF-11 sends them so they can be removed. */
export function bookmarkEntry(office: OfficeSummary, actions: OfficeActions): OfficeEntry {
  return { office, href: `/office/${office.slug}`, actions, itemKey: `office:${office.id}` };
}

export type PagedQueryFacts = {
  hasData: boolean;
  isError: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
};

/** A paged list's status; a failed first page is `moreFailed`, so its tab offers "Try again". */
export function pagedStatus(q: PagedQueryFacts): Paged<never>['status'] {
  if (!q.hasData) return q.isError ? 'moreFailed' : 'loading';
  if (q.isFetchingNextPage) return 'loadingMore';
  if (q.isFetchNextPageError) return 'moreFailed';
  if (!q.hasNextPage) return 'end';
  return 'ready';
}
