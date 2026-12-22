import type { ExecutiveActionRow, PersonDetail } from '@citizenrun/shared';
import { useCallback, useMemo } from 'react';

import type { Paged } from '@/lib/view-models/common.types';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import type { ViewState } from '@/lib/view-state';
import { links } from '@/platform/links';

import { useExecutiveActionsPages } from '../data/executive-actions';
import { usePersonBySlugQuery } from '../data/person';

import { answeredNotFound, recordShownFor } from './person-record.build';
import { actionItems, buildRecordActions } from './record-actions.build';
import type { RecordActionsViewModel } from './record-actions.types';
import { toPagedStatus } from './record-issue.build';
import { useRecordReportFlow } from './use-record-report-flow';

/**
 * SCR-c-slug-record-actions: one person's executive actions (E-REC-12), newest first, 20 at a time,
 * in the order sent. The person (E-PPL-01) says whether the page exists. Nothing here sorts, filters
 * or counts the actions.
 */
export function useRecordActions(input: {
  slug: string;
  issueId: string | null;
}): RecordActionsViewModel {
  const personQuery = usePersonBySlugQuery(input.slug);
  const detail = personQuery.data;
  const shown = detail !== undefined && recordShownFor(detail);
  const personId = detail?.id ?? null;
  const online = useIsOnline();
  const pages = useExecutiveActionsPages({ personId, enabled: shown });
  const { data, isPending, isError, isFetchingNextPage, isRefetching, hasNextPage } = pages;
  const { isFetchNextPageError, fetchNextPage, refetch } = pages;

  const items = useMemo(() => actionItems(data), [data]);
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
  const paged = useMemo<Paged<ExecutiveActionRow>>(
    () => ({ items, status, onEndReached, onRetryMore }),
    [items, status, onEndReached, onRetryMore],
  );

  const report = useRecordReportFlow({
    personId,
    refetch: () => {
      void refetch({ cancelRefetch: false });
    },
  });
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
  return buildRecordActions({
    person,
    list,
    bind: { items: paged, issueId: input.issueId, report, onOpenLink },
  });
}
