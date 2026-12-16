import type { CommitteeDetail } from '@citizenrun/shared';
import { useCallback } from 'react';

import { useRecordReportFlow } from '@/features/record';
import type { ItemFocus } from '@/features/record';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import type { ViewState } from '@/lib/view-state';
import { links } from '@/platform/links';

import { useCommitteeQuery } from '../data/committee';
import { useFundingLinkShare } from '../data/share';

import { buildCommittee, topicListHref } from './committee.build';
import type { CommitteeViewModel } from './committee.types';

/** SCR-committees-id: one committee's facts and topic lists, with no person named. */
export function useCommitteeViewModel(input: {
  fecId: string;
  focus: ItemFocus;
}): CommitteeViewModel {
  const { fecId } = input;
  const query = useCommitteeQuery(fecId);
  const detail = query.data;
  const online = useIsOnline();
  const share = useFundingLinkShare();
  const { refetch } = query;
  const report = useRecordReportFlow({
    refetch: () => {
      void refetch();
    },
  });

  const { onShare } = share;
  const name = detail?.name ?? null;
  const onSharePage = useCallback(() => {
    if (name !== null) onShare(`/committees/${fecId}`, name);
  }, [name, onShare, fecId]);
  const onOpenLink = useCallback((url: string) => {
    void links.openExternal(url);
  }, []);
  const onRefresh = useCallback(() => {
    void refetch();
  }, [refetch]);

  const view = viewStateOf<CommitteeDetail | null>(
    [querySource(query)],
    () => detail ?? null,
    online,
  );
  let committee: ViewState<CommitteeDetail>;
  if (view.status !== 'ready') {
    committee = view;
  } else if (view.data === null) {
    committee = { status: 'loading' };
  } else {
    committee = { ...view, data: view.data };
  }
  return buildCommittee({
    fecId,
    committee,
    error: query.error,
    bind: {
      focus: input.focus,
      topicListHref,
      report,
      share: onSharePage,
      shareMenu: share.menu,
      // The public-page chrome comes from the nudges feature, which does not exist yet.
      publicPage: null,
      onOpenLink,
      onRefresh,
    },
  });
}
