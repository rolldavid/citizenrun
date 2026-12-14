import type { Page, PostView } from '@citizenrun/shared';
import { useListPersonPostsInfinite } from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { useMemo } from 'react';

import { querySource } from '@/lib/view-models/query';

import { USER_POSTS_PAGE_SIZE, nextCursorOf, usePagedControls } from './user-queries';
import type { PostPages } from './user-queries';

/** E-PPL-02, page by page: the posts that tag the person; nothing is asked without an id. */
export function usePersonPostPages(personId: string | null): PostPages {
  const query = useListPersonPostsInfinite<InfiniteData<Page<PostView>, string | undefined>, Error>(
    personId ?? '',
    { limit: USER_POSTS_PAGE_SIZE },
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
