import type { FollowListItemPage } from '@citizenrun/shared';
import { useListUserFollowing } from '@citizenrun/shared/api';
import { useMemo } from 'react';

import { followedTags } from '../view-models/create.build';
import type { TagResult } from '../view-models/create.types';

/** One page of the list: the newest follows come first. */
export const FOLLOWED_LIMIT = 50;

const NONE: readonly TagResult[] = [];

/**
 * Whom the author follows (E-USR-04), as results a mention can pick before a name is typed. Asked
 * for once `wanted`; a list that did not come is an empty one, and the search is there beside it.
 */
export function useFollowedTags(handle: string | null, wanted: boolean): readonly TagResult[] {
  const { data } = useListUserFollowing<FollowListItemPage>(
    handle ?? '',
    { limit: FOLLOWED_LIMIT },
    { query: { enabled: wanted && handle !== null, retry: false } },
  );
  return useMemo(() => (data === undefined ? NONE : followedTags(data.items)), [data]);
}
