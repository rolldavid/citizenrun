import type { PersonDetail, PersonVoteRow } from '@citizenrun/shared';
import { useCallback, useMemo } from 'react';

import type { Paged } from '@/lib/view-models/common.types';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import type { ViewState } from '@/lib/view-state';
import { links } from '@/platform/links';

import { usePersonBySlugQuery } from '../data/person';
import { usePersonVotesPages } from '../data/votes';

import { answeredNotFound, recordShownFor } from './person-record.build';
import { toPagedStatus } from './record-issue.build';
import { buildRecordVotes, voteItems } from './record-votes.build';
import type { RecordVotesViewModel } from './record-votes.types';
import { useRecordReportFlow } from './use-record-report-flow';

/**
 * SCR-c-slug-record-votes: all of one person's votes (E-REC-16), newest first, 20 at a time, in the
 * order sent, from the vote the address names where the list holds it. The person (E-PPL-01) says
 * whether the page exists. Nothing here sorts, filters or counts the votes.
 */
export function useRecordVotes(input: { slug: string; vote: string | null }): RecordVotesViewModel {
  const personQuery = usePersonBySlugQuery(input.slug);
  const detail = personQuery.data;
  const shown = detail !== undefined && recordShownFor(detail);
  const personId = detail?.id ?? null;
  const online = useIsOnline();
  const pages = usePersonVotesPages({ personId, vote: input.vote, enabled: shown });
  const { data, isPending, isError, isFetchingNextPage, isRefetching, hasNextPage } = pages;
  const { isFetchNextPageError, fetchNextPage, refetch } = pages;

  const items = useMemo(() => voteItems(data), [data]);
  const status = toPagedStatus({
    isPending,
    isError,
    hasData: data !== undefined,
    isFetchingNextPage,
    isRefetching,
    hasNextPage,
    isFetchNextPageError,
  });
  const onEndReached = useCallback(() => {
    if (status === 'ready') void fetchNextPage({ cancelRefetch: false });
  }, [status, fetchNextPage]);
  const onRetryMore = useCallback(() => {
    if (isFetchNextPageError) void fetchNextPage({ cancelRefetch: false });
    else void refetch();
  }, [isFetchNextPageError, fetchNextPage, refetch]);
  const paged = useMemo<Paged<PersonVoteRow>>(
    () => ({ items, status, onEndReached, onRetryMore }),
    [items, status, onEndReached, onRetryMore],
  );

  const report = useRecordReportFlow({
    personId,
    refetch: () => {
      void refetch({ cancelRefetch: false });
    },
  });
  const { refetch: refetchPerson } = personQuery;
  const onRefresh = useCallback(() => {
    void refetchPerson();
    if (shown) void refetch();
  }, [refetchPerson, shown, refetch]);
  const onOpenLink = useCallback((url: string) => {
    void links.openExternal(url);
  }, []);

  let person: ViewState<PersonDetail> | { status: 'notFound' };
  if (personQuery.error !== null && answeredNotFound(personQuery.error)) {
    person = { status: 'notFound' };
  } else {
    const view = viewStateOf<PersonDetail | null>(
      [querySource(personQuery)],
      () => detail ?? null,
      online,
    );
    if (view.status !== 'ready') {
      person = view;
    } else if (view.data === null) {
      return { status: 'loading' };
    } else {
      person = { ...view, data: view.data };
    }
  }
  const list =
    pages.error !== null && answeredNotFound(pages.error)
      ? ({ status: 'notFound' } as const)
      : viewStateOf<null>([querySource(pages)], () => null, online);
  return buildRecordVotes({
    person,
    list,
    vote: input.vote,
    bind: { votes: paged, report, onOpenLink, onRefresh },
  });
}
