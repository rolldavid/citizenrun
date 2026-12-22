import {
  getGetPersonQueryKey,
  getGetUserQueryKey,
  getListConversationsInfiniteQueryKey,
  getListConversationsQueryKey,
} from '@citizenrun/shared/api';
import type { PersonDetail } from '@citizenrun/shared';
import type { Query, QueryFilters } from '@tanstack/react-query';

// The cached reads a candidate action changes, by the paths the generated query keys hold. Every
// path is read from a key function, never written by hand.
const PERSON_PREFIX = getGetPersonQueryKey('')[0];
const USER_PREFIX = getGetUserQueryKey('')[0];
const INBOX_PATH = getListConversationsQueryKey()[0];
const INFINITE_MARKER = getListConversationsInfiniteQueryKey()[0];

/** A key of one path segment right under the prefix: '/v1/people/<slug>', not '/v1/people/<id>/posts'. */
function oneSegmentUnder(prefix: string): (query: Pick<Query, 'queryKey'>) => boolean {
  return (query) => {
    const [first] = query.queryKey;
    if (query.queryKey.length !== 1 || typeof first !== 'string' || !first.startsWith(prefix)) {
      return false;
    }
    const rest = first.slice(prefix.length);
    return rest !== '' && !rest.includes('/');
  };
}

/** Every E-PPL-01 read, whichever slug or id it names. */
export const PERSON_DETAIL_QUERIES: QueryFilters = { predicate: oneSegmentUnder(PERSON_PREFIX) };

/** Every E-USR-01 read, whichever handle it names. */
export const USER_PROFILE_QUERIES: QueryFilters = { predicate: oneSegmentUnder(USER_PREFIX) };

/** The inbox (E-MSG-01), paged or not. */
export const INBOX_QUERIES: QueryFilters = {
  predicate: (query) => {
    const [first, second] = query.queryKey;
    return (first === INFINITE_MARKER ? second : first) === INBOX_PATH;
  },
};

/** The E-PPL-01 read of this slug alone. */
export function personDetailQuery(slug: string): QueryFilters {
  return { queryKey: getGetPersonQueryKey(slug), exact: true };
}

/** A cached or answered value that is a person's detail (E-PPL-01's shape). */
export function isPersonDetail(data: unknown): data is PersonDetail {
  return (
    typeof data === 'object' &&
    data !== null &&
    'id' in data &&
    'slug' in data &&
    'viewer' in data &&
    'followerCount' in data
  );
}
