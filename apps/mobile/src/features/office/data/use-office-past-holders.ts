import { sentOrNull } from '@citizenrun/shared';
import type { OfficeDetail, PastHolderView } from '@citizenrun/shared';
import { useListOfficePastHoldersInfinite } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { PAST_PAGE, pastHolderEntry } from '@/lib/view-models/over-time';
import type { PastHolders } from '@/lib/view-models/over-time.types';

type PastHolderPage = { items: readonly PastHolderView[]; nextCursor: string | null };

/**
 * Who held the office before. The office brings the first of them; a press reads on from where those
 * end, a page a press.
 */
export function useOfficePastHolders(
  office: Pick<OfficeDetail, 'id' | 'pastHolders'> | null,
): PastHolders {
  // An answer from before past holders were sent has no such key.
  const first = office === null ? null : sentOrNull(office.pastHolders);
  const from = first?.nextCursor ?? null;
  // Where the reading on began; another office, or a new list of this one, starts over.
  const [readFrom, setReadFrom] = useState<string | null>(null);
  const active = office !== null && from !== null && readFrom === from;
  const { data, hasNextPage, isError, isFetching, fetchNextPage, refetch } =
    useListOfficePastHoldersInfinite<InfiniteData<PastHolderPage, string | undefined>, Error>(
      office?.id ?? '',
      { limit: PAST_PAGE, ...(from === null ? {} : { cursor: from }) },
      {
        query: {
          enabled: active,
          initialPageParam: from ?? undefined,
          getNextPageParam: (page) => page.nextCursor ?? undefined,
        },
      },
    );
  const pages = active ? data?.pages : undefined;

  const entries = useMemo(
    () =>
      [...(first?.items ?? []), ...(pages ?? []).flatMap((page) => page.items)].map(
        pastHolderEntry,
      ),
    [first, pages],
  );

  let onShowMore: (() => void) | null = null;
  if (from !== null && !active) {
    onShowMore = () => {
      setReadFrom(from);
    };
  } else if (active && (pages === undefined || hasNextPage)) {
    onShowMore = () => {
      if (!isFetching) {
        // The first further page is on its way, or it failed: a press tries again.
        void (pages === undefined ? refetch() : fetchNextPage());
      }
    };
  }
  return {
    entries,
    total: first?.count ?? 0,
    onShowMore,
    more: !active ? 'idle' : isFetching ? 'loading' : isError ? 'failed' : 'idle',
  };
}
