import { useMemo } from 'react';

import { useOfficeToggles, useRunOffice } from '@/features/office';
import { useMe } from '@/features/system';
import { useIsOnline, viewStateOf } from '@/lib/view-models/query';

import { useHomeOffices } from '../data/use-home-offices';

import { buildHomeOffices, pagedStatusOf } from './home.build';
import type { HomeOfficesData, HomeOfficesViewModel } from './home.types';

/** SCR-home, milestones 2 to 5: the offices of the viewer's districts, or of the nation. */
export function useHomeViewModel(): HomeOfficesViewModel {
  const { me, source } = useMe();
  const list = useHomeOffices();
  const toggles = useOfficeToggles();
  const { run } = useRunOffice();
  const online = useIsOnline();

  const status = pagedStatusOf({
    hasPages: list.pages !== null,
    isFetchingNextPage: list.isFetchingNextPage,
    nextPageFailed: list.nextPageFailed,
    hasNextPage: list.hasNextPage,
  });
  const { pages, fetchNext, retryNext, refetch } = list;
  // Built again only when the pages, Me, the list's status or a callback change, so the entries
  // the list holds keep their identity between renders (D-178).
  const data = useMemo<HomeOfficesData | null>(
    () =>
      me === null || pages === null
        ? null
        : buildHomeOffices({
            me,
            pages,
            status,
            toggles,
            run,
            onEndReached: fetchNext,
            onRetryMore: retryNext,
            onRefresh: refetch,
          }),
    [me, pages, status, toggles, run, fetchNext, retryNext, refetch],
  );

  const view = viewStateOf([source, list.source], () => data, online);
  if (view.status !== 'ready') {
    return view;
  }
  if (view.data === null) {
    return { status: 'loading' };
  }
  return { ...view, data: view.data };
}
