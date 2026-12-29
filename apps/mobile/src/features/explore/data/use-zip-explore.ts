// D-1088: Explore for a visitor's ZIP code. The code travels in request bodies only. It is no part of a
// query key: each hook numbers the codes it has seen in memory, and its answers are dropped with their
// last observer.
import type { ExploreItemPage, Level, OfficeListPage, ZipPlace } from '@citizenrun/shared';
import { lookupZip, queryExplore, queryOffices } from '@citizenrun/shared/api';
import type { ListOfficesParams, QueryOfficesBody } from '@citizenrun/shared/api';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';

import { noteDailyLimit } from '@/lib/daily-limit';
import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

let lastZip: string | null = null;
let zipNumber = 0;

/** A number that changes with the ZIP code and says nothing about it. */
export function numberOfZip(zip: string | null): number {
  if (zip !== null && zip !== lastZip) {
    lastZip = zip;
    zipNumber += 1;
  }
  return zipNumber;
}

function nextCursorOf(page: { nextCursor: string | null }): string | undefined {
  return page.nextCursor ?? undefined;
}

/** E-EXP-06: the mixed grid from the districts of the ZIP code out; not asked while `zip` is null. */
export function useZipExploreMix(
  zip: string | null,
  issueId: string | null,
): UseInfiniteQueryResult<InfiniteData<ExploreItemPage, string | undefined>> {
  return useInfiniteQuery({
    queryKey: ['explore-zip', 'mix', numberOfZip(zip), issueId],
    queryFn: ({ pageParam, signal }): Promise<ExploreItemPage> =>
      queryExplore(
        {
          zip: zip ?? '',
          ...(issueId === null ? { allIssues: true } : { issue: issueId }),
          ...(pageParam === undefined ? {} : { cursor: pageParam }),
        },
        { signal },
      ) as Promise<ExploreItemPage>, // the generated model marks each person as nullable; the schema does not
    enabled: zip !== null,
    gcTime: 0,
    initialPageParam: undefined as string | undefined, // the first page has no cursor
    getNextPageParam: nextCursorOf,
  });
}

/** The parameters Explore's filters set. */
export type ExploreListParams = Pick<
  ListOfficesParams,
  | 'scope'
  | 'issue'
  | 'minPay'
  | 'fitsDayJob'
  | 'maxHours'
  | 'deadlineWithin'
  | 'openSeat'
  | 'voteWithin'
  | 'minImpact'
  | 'minEase'
  | 'level'
  | 'sort'
  | 'limit'
>;

const LEVELS: readonly Level[] = ['federal', 'state', 'county', 'local', 'special'];

/** The levels of the list query's text, as the body names them. */
function levelsIn(text: string): Level[] {
  const named = text.split(',');
  return LEVELS.filter((level) => named.includes(level));
}

/** Explore's filters as the body of E-EXP-02: what E-EXP-01 takes as text, in its own types. */
export function officesBodyOf(params: ExploreListParams, zip: string): QueryOfficesBody {
  const { issue, level, fitsDayJob, openSeat, minPay, minImpact, minEase, ...same } = params;
  return {
    ...same,
    ...(minPay == null ? {} : { minPay }),
    ...(minImpact == null ? {} : { minImpact }),
    ...(minEase == null ? {} : { minEase }),
    ...(issue === undefined ? {} : { issue: issue.split(',') }),
    ...(level === undefined ? {} : { level: levelsIn(level) }),
    ...(fitsDayJob === undefined ? {} : { fitsDayJob: fitsDayJob === 'true' }),
    ...(openSeat === undefined ? {} : { openSeat: openSeat === 'true' }),
    zip,
  };
}

/** E-EXP-02 with a ZIP code: the filtered grid of offices. */
export function useZipOfficeGrid(
  zip: string | null,
  params: ExploreListParams,
): UseInfiniteQueryResult<InfiniteData<OfficeListPage, string | undefined>> {
  return useInfiniteQuery({
    queryKey: ['explore-zip', 'offices', numberOfZip(zip), params],
    queryFn: ({ pageParam, signal }): Promise<OfficeListPage> =>
      queryOffices(
        {
          ...officesBodyOf(params, zip ?? ''),
          ...(pageParam === undefined ? {} : { cursor: pageParam }),
        },
        { signal },
      ),
    enabled: zip !== null,
    gcTime: 0,
    initialPageParam: undefined as string | undefined, // the first page has no cursor
    getNextPageParam: nextCursorOf,
  });
}

/** The filter sheet's count for a ZIP code (D-518); null while it is asked, or when nothing is asked. */
export function useZipFilterCount(
  zip: string | null,
  params: ExploreListParams | null,
): number | null {
  const isAsked = zip !== null && params !== null;
  const query = useQuery({
    queryKey: ['explore-zip', 'count', numberOfZip(zip), params],
    queryFn: ({ signal }): Promise<OfficeListPage> =>
      queryOffices(officesBodyOf({ ...params, limit: 1 }, zip ?? ''), { signal }),
    enabled: isAsked,
    gcTime: 0,
    retry: false,
  });
  return !isAsked || query.isFetching ? null : (query.data?.total ?? null);
}

/** E-GEO-02: what a ZIP code stands for. Kept by the caller, in memory; nothing here caches it. */
export function useZipPlace(): { find: (zip: string) => Promise<Outcome<ZipPlace>> } {
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );
  const find = useCallback((zip: string) => {
    // A newer code replaces an older one still on its way.
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    return attempt((): Promise<ZipPlace> =>
      lookupZip({ zip }, { signal: current.signal }).catch((error: unknown) => {
        noteDailyLimit(error); // no query runs here, so the root's watch does not see it
        throw error;
      }),
    );
  }, []);
  return { find };
}
