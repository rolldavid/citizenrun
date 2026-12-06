import { useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';

import { supportHref } from '@/features/record';
import { searchParamOf } from '@/lib/navigation';
import { useIsOnline } from '@/lib/view-models/query';

import { useMoneyMethodQuery } from '../data/money-method';

import { howWeCountStatus, methodAnchor, methodPart, methodReadOf } from './how-we-count.build';
import type { HowWeCountViewModel } from './how-we-count.types';

const CORRECTIONS_HREF = '/corrections';

// SCR-how-we-count: E-FND-04 alone (the record reads join it later).
export function useHowWeCountViewModel(): HowWeCountViewModel {
  const money = useMoneyMethodQuery();
  const online = useIsOnline();
  // The router hands the URL's hash over as the parameter '#', on every platform.
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const anchor = methodAnchor(searchParamOf(params['#']));

  const { refetch } = money;
  const onRefresh = useCallback(() => {
    void refetch();
  }, [refetch]);

  const read = methodReadOf(money);
  const status = howWeCountStatus([read], online);
  switch (status.status) {
    case 'notFound':
      return { status: 'notFound' };
    case 'loading':
      return { status: 'loading' };
    case 'offline':
      return { status: 'offline', onRetry: onRefresh };
    case 'error':
      return { status: 'error', code: status.code, onRetry: onRefresh };
    case 'ready':
      return {
        status: 'ready',
        data: {
          money: methodPart(read, money.data, {
            fetching: money.fetchStatus === 'fetching',
            online,
            onRetry: onRefresh,
          }),
          correctionsHref: CORRECTIONS_HREF,
          supportHref: supportHref(),
          anchor,
          // The public-page chrome comes from the nudges feature, which does not exist yet.
          publicPage: null,
          onRefresh,
        },
        refreshing: money.fetchStatus === 'fetching',
        stale: !online,
      };
  }
}
