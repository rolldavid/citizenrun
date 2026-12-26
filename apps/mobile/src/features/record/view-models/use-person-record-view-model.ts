import type { PersonDetail } from '@citizenrun/shared';
import { useCallback } from 'react';

import { useNow } from '@/lib/now';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import type { ViewState } from '@/lib/view-state';

import { usePersonBySlugQuery } from '../data/person';
import { usePersonRecordQuery } from '../data/person-record';
import { useRecordLinkShare } from '../data/share';

import { answeredNotFound, buildPersonRecord, recordShownFor } from './person-record.build';
import type { PersonRecordViewModel } from './person-record.types';
import { useRecordSection } from './use-record-section';

/** SCR-c-slug-record: the person row and the Record section, with no call to act. */
export function usePersonRecordViewModel(input: { slug: string }): PersonRecordViewModel {
  const { slug } = input;
  const personQuery = usePersonBySlugQuery(slug);
  const detail = personQuery.data;
  const shown = detail !== undefined && recordShownFor(detail);
  const personId = detail?.id ?? null;
  const name = detail?.name ?? null;
  const section = useRecordSection({
    personId,
    slug,
    personName: name ?? '',
    shown,
    // The route has no focus parameter: every item link points to the votes screen or a measure.
    focus: null,
    isOwner: detail?.viewer.isOwner ?? false,
  });
  // The section's own read, the same cache entry, so a refresh reads it again too.
  const recordQuery = usePersonRecordQuery(personId, shown);
  const share = useRecordLinkShare();
  const now = useNow();
  const online = useIsOnline();

  const { onShare } = share;
  const onSharePage = useCallback(() => {
    if (name !== null) onShare(`/c/${slug}/record`, name);
  }, [name, onShare, slug]);
  const { refetch: refetchPerson } = personQuery;
  const { refetch: refetchRecord } = recordQuery;
  const onRefresh = useCallback(() => {
    void refetchPerson();
    if (shown) void refetchRecord();
  }, [refetchPerson, refetchRecord, shown]);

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
  return buildPersonRecord({
    person,
    section,
    now,
    bind: {
      share: name === null ? null : onSharePage,
      shareMenu: share.menu,
      // The public-page chrome comes from the nudges feature, which does not exist yet.
      publicPage: null,
      onRefresh,
    },
  });
}
