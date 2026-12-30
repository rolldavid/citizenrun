import type { MeasureDetail } from '@citizenrun/shared';
import { useCallback } from 'react';

import { querySource, readApiFailure, useIsOnline, viewStateOf } from '@/lib/view-models/query';

import { useMeasureQuery } from '../data/measure';
import { useRecordLinkShare } from '../data/share';

import { isMeasureSlug, measurePath } from './measure.build';
import type { MeasureViewModel } from './measure.types';
import type { ItemFocus } from './shared.types';

/** True when a request was answered 400 (a slug the API refused) or 404 (no such measure). */
function answeredNoMeasure(error: unknown): boolean {
  const failure = readApiFailure(error);
  return failure.kind === 'api' && (failure.status === 400 || failure.status === 404);
}

/**
 * SCR-measures-slug: one measure with what its labels rest on (E-REC-03). A slug E-REC-03 would
 * refuse is not found with no request; a 400 or a 404 is not found too.
 */
export function useMeasureViewModel(input: { slug: string; focus: ItemFocus }): MeasureViewModel {
  const { slug, focus } = input;
  const valid = isMeasureSlug(slug);
  const query = useMeasureQuery(slug, valid);
  const online = useIsOnline();
  const share = useRecordLinkShare();

  const { refetch } = query;
  const onRefresh = useCallback(() => {
    if (valid) void refetch();
  }, [valid, refetch]);
  const identifier = query.data?.identifier ?? null;
  const { onShare } = share;
  const onSharePage = useCallback(() => {
    if (identifier !== null) onShare(measurePath(slug), identifier);
  }, [identifier, onShare, slug]);

  if (!valid) {
    return { status: 'notFound' };
  }
  if (query.error !== null && answeredNoMeasure(query.error)) {
    return { status: 'notFound' };
  }
  const view = viewStateOf<MeasureDetail | null>(
    [querySource(query)],
    () => query.data ?? null,
    online,
  );
  if (view.status !== 'ready') {
    return view;
  }
  if (view.data === null) {
    return { status: 'loading' };
  }
  return {
    status: 'ready',
    data: {
      measure: view.data,
      focus,
      share: identifier === null ? null : onSharePage,
      shareMenu: share.menu,
      // The public-page chrome comes from the nudges feature, which does not exist yet.
      publicPage: null,
      onRefresh,
    },
    refreshing: view.refreshing,
    stale: view.stale,
  };
}
