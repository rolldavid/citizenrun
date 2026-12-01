import type { Me, OfficeListPage, OfficeSummary } from '@citizenrun/shared';

import type { OfficeToggles, RunOffice } from '@/features/office';
import type { OfficeEntry, Paged } from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';

import type { HomeOfficesData } from './home.types';

type PagedStatus = Paged<unknown>['status'];

const SET_LOCATION_HREF = '/settings/location';

/** The offices Home lists: the viewer's districts once a location is set, else the nation. */
export function homeScopeOf(me: Me): 'mine' | 'nation' {
  return me.location.isSet ? 'mine' : 'nation';
}

/** The list's status from its query, the first rule that applies. */
export function pagedStatusOf(input: {
  hasPages: boolean;
  isFetchingNextPage: boolean;
  nextPageFailed: boolean;
  hasNextPage: boolean;
}): PagedStatus {
  if (!input.hasPages) return 'loading';
  if (input.isFetchingNextPage) return 'loadingMore';
  if (input.nextPageFailed) return 'moreFailed';
  if (input.hasNextPage) return 'ready';
  return 'end';
}

/** One office of the list with its link and its action row. */
export function officeEntryOf(
  office: OfficeSummary,
  toggles: OfficeToggles,
  runOffice: RunOffice['run'],
): OfficeEntry {
  const run = runStateFor(office, true);
  return {
    office,
    href: `/office/${office.slug}`,
    itemKey: `office:${office.id}`,
    actions: {
      runState: run.runState,
      runUnavailable: run.runUnavailable,
      following: office.viewer.following,
      bookmarked: office.viewer.bookmarked,
      onRun: () => {
        runOffice(office, { openPlan: true });
      },
      onToggleFollow: () => {
        toggles.setFollowing(office.id, !office.viewer.following);
      },
      onToggleBookmark: () => {
        toggles.setBookmarked(office.id, !office.viewer.bookmarked);
      },
    },
  };
}

/** The pages' offices in order; an office a later page repeats keeps its first place. */
function uniqueOffices(pages: readonly OfficeListPage[]): OfficeSummary[] {
  const seen = new Set<string>();
  const offices: OfficeSummary[] = [];
  for (const office of pages.flatMap((page) => page.items)) {
    if (seen.has(office.id)) continue;
    seen.add(office.id);
    offices.push(office);
  }
  return offices;
}

/** SCR-home's ready data. */
export function buildHomeOffices(input: {
  me: Me;
  pages: readonly OfficeListPage[];
  status: PagedStatus;
  toggles: OfficeToggles;
  run: RunOffice['run'];
  onEndReached: () => void;
  onRetryMore: () => void;
  onRefresh: () => void;
}): HomeOfficesData {
  return {
    kind: 'offices',
    scope: homeScopeOf(input.me),
    offices: {
      items: uniqueOffices(input.pages).map((office) =>
        officeEntryOf(office, input.toggles, input.run),
      ),
      status: input.status,
      onEndReached: input.onEndReached,
      onRetryMore: input.onRetryMore,
    },
    viewerIssueIds: input.me.issues.map((issue) => issue.issueId),
    setLocationHref: SET_LOCATION_HREF,
    onRefresh: input.onRefresh,
  };
}
