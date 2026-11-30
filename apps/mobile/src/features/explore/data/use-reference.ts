import type { Issue, IssuePage, OfficeType, OfficeTypePage } from '@citizenrun/shared';
import { useListIssues, useListOfficeTypes } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

function issuesOf(page: IssuePage): readonly Issue[] {
  return page.items;
}

function officeTypesOf(page: OfficeTypePage): readonly OfficeType[] {
  return page.items;
}

/** E-REF-01: every issue, in sort order. Reference data: never stale. */
export function useExploreIssues(): UseQueryResult<readonly Issue[]> {
  return useListIssues<readonly Issue[], Error>({
    query: { select: issuesOf, staleTime: Infinity },
  });
}

/** E-REF-02: every office type, for the map's glyph names. Reference data: never stale. */
export function useOfficeTypes(): UseQueryResult<readonly OfficeType[]> {
  return useListOfficeTypes<readonly OfficeType[], Error>({
    query: { select: officeTypesOf, staleTime: Infinity },
  });
}
