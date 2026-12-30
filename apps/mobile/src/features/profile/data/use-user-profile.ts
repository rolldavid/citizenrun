import type { UserProfile } from '@citizenrun/shared';
import { useGetUser } from '@citizenrun/shared/api';
import type { getUser } from '@citizenrun/shared/api';

import { failureCode, querySource, readApiFailure } from '@/lib/view-models/query';
import type { QuerySource } from '@/lib/view-models/query';

import type { UserPage } from './use-user-page-answer';

/** E-USR-01's answer as the generated client types it. */
type UserAnswer = Awaited<ReturnType<typeof getUser>>;

/**
 * E-USR-01 by handle. `notFound`: the read failed with `not_found` (no such user, not active, or a
 * block either way). A null or empty handle asks nothing. `page` is the page's own data (E-WEB-17),
 * the query's initial data as of the page's load time: it is not asked again on mount.
 */
export function useUserProfileQuery(
  handle: string | null,
  page: UserPage | null = null,
): QuerySource & { data: UserProfile | undefined; notFound: boolean } {
  const enabled = handle !== null && handle !== '';
  // The data is typed as the shared UserProfile, the response's schema; the page's data is the same
  // body E-USR-01 sends.
  const query = useGetUser<UserProfile, Error>(handle ?? '', {
    query:
      page === null
        ? { enabled }
        : {
            enabled,
            initialData: page.answer.data as unknown as UserAnswer,
            initialDataUpdatedAt: page.takenAt,
            // Data updated at the load time is stale at once: without this the query asks again on mount.
            refetchOnMount: false,
          },
  });
  const notFound = query.error !== null && failureCode(readApiFailure(query.error)) === 'not_found';
  return { ...querySource(query), data: query.data, notFound };
}
