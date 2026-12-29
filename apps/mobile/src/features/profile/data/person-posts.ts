import type { Page, PostView } from '@citizenrun/shared';
import { useListPersonPostsInfinite } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { useMemo } from 'react';

import type { Paged } from '@/lib/view-models/common.types';
import { querySource } from '@/lib/view-models/query';
import type { QuerySource } from '@/lib/view-models/query';

import { nextCursorOf, usePagedControls } from './user-queries';

const POSTS_PAGE_SIZE = 24; // E-PPL-02's default for a three-column grid (PC3C-48)

type PostPages = {
  posts: readonly PostView[];
  status: Paged<never>['status'];
  onEndReached: () => void;
  onRetryMore: () => void;
  source: QuerySource;
};

/** E-PPL-02, page by page: the posts that tag the person; nothing is asked without an id. */
export function usePersonPostPages(personId: string | null): PostPages {
  const query = useListPersonPostsInfinite<InfiniteData<Page<PostView>, string | undefined>, Error>(
    personId ?? '',
    { limit: POSTS_PAGE_SIZE },
    {
      query: {
        enabled: personId !== null,
        initialPageParam: undefined,
        getNextPageParam: nextCursorOf,
      },
    },
  );
  const posts = useMemo<readonly PostView[]>(
    () => (query.data?.pages ?? []).flatMap((page) => page.items),
    [query.data],
  );
  const controls = usePagedControls(query);
  return { posts, ...controls, source: querySource(query) };
}
