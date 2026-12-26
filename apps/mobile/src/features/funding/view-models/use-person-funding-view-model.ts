import type { PersonDetail } from '@citizenrun/shared';
import { useCallback } from 'react';

import type { ItemFocus } from '@/features/record';
import { useNow } from '@/lib/now';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import type { ViewState } from '@/lib/view-state';

import { usePersonMoneyQuery } from '../data/person-money';
import { usePersonBySlugQuery } from '../data/person';
import { useFundingLinkShare } from '../data/share';

import { answeredNotFound, buildPersonFunding, fundingShownFor } from './person-funding.build';
import type { PersonFundingViewModel } from './person-funding.types';
import { useFundingSection } from './use-funding-section';

/** SCR-c-slug-funding: the person row and the Funding section, with no call to act. */
export function usePersonFundingViewModel(input: {
  slug: string;
  focus: ItemFocus;
  cycle: number | null;
  committees: readonly string[] | null;
}): PersonFundingViewModel {
  const { slug } = input;
  const personQuery = usePersonBySlugQuery(slug);
  const detail = personQuery.data;
  const shown = detail !== undefined && fundingShownFor(detail);
  const personId = detail?.id ?? null;
  const section = useFundingSection({
    personId,
    shown,
    focus: input.focus,
    cycle: input.cycle,
    committees: input.committees,
  });
  // Refresh the person's default scope alongside their profile.
  const moneyQuery = usePersonMoneyQuery(personId, shown, null);
  const share = useFundingLinkShare();
  const now = useNow();
  const online = useIsOnline();

  const { onShare } = share;
  const name = detail?.name ?? null;
  const onSharePage = useCallback(() => {
    if (name !== null) onShare(`/c/${slug}/funding`, name);
  }, [name, onShare, slug]);
  const { refetch: refetchPerson } = personQuery;
  const { refetch: refetchMoney } = moneyQuery;
  const onRefresh = useCallback(() => {
    void refetchPerson();
    if (shown) void refetchMoney();
  }, [refetchPerson, refetchMoney, shown]);

  const view = viewStateOf<PersonDetail | null>(
    [querySource(personQuery)],
    () => detail ?? null,
    online,
  );
  let person: ViewState<PersonDetail> | { status: 'notFound' };
  if (personQuery.error !== null && answeredNotFound(personQuery.error)) {
    person = { status: 'notFound' };
  } else if (view.status !== 'ready') {
    person = view;
  } else if (view.data === null) {
    person = { status: 'loading' };
  } else {
    person = { ...view, data: view.data };
  }
  return buildPersonFunding({
    person,
    section,
    now,
    bind: {
      share: onSharePage,
      shareMenu: share.menu,
      // The public-page chrome comes from the nudges feature, which does not exist yet.
      publicPage: null,
      onRefresh,
    },
  });
}
