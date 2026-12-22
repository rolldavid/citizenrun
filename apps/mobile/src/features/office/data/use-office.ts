import { isIssueId } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import { getGetOfficeQueryKey, useGetOffice } from '@citizenrun/shared/api';
import type { getOffice } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/** E-OFF-01's answer as the generated client types it. */
type OfficeAnswer = Awaited<ReturnType<typeof getOffice>>;

/**
 * E-OFF-01 by slug. In single-issue mode the chosen issue rides in the query, and the page already
 * shown stays on screen while that refetch runs. Another slug never shows the page before it.
 * `placeholder` is the page's own data (E-WEB-15): it stands only for this slug with no issue
 * chosen, and is never written into the cache.
 */
export function useOffice(
  slug: string,
  issueId: string | null,
  placeholder: OfficeDetail | null,
): UseQueryResult<OfficeDetail> {
  const params = issueId !== null && isIssueId(issueId) ? { issue: issueId } : undefined;
  const [path] = getGetOfficeQueryKey(slug);
  // The same body as E-OFF-01 sends; the generated model narrows some values the schema allows.
  const pagePlaceholder = placeholder as unknown as OfficeAnswer | null;
  // The data is typed as the shared OfficeDetail, the response's schema: the generated model marks
  // every PersonSummary it holds as nullable, which the schema does not.
  return useGetOffice<OfficeDetail, Error>(slug, params, {
    query: {
      placeholderData: (previous, previousQuery) => {
        if (params === undefined && pagePlaceholder !== null) {
          return pagePlaceholder;
        }
        return previousQuery?.queryKey[0] === path ? previous : undefined;
      },
    },
  });
}
