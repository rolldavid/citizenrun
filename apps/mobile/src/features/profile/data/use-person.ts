import type { PersonDetail } from '@citizenrun/shared';
import { useGetPerson } from '@citizenrun/shared/api';
import type { getPerson } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/** E-PPL-01's answer as the generated client types it. */
type PersonAnswer = Awaited<ReturnType<typeof getPerson>>;

/**
 * E-PPL-01 by slug; nothing is asked without one. For a merged person the answer is the surviving
 * person's detail. `placeholder` is the page's own data (E-WEB-16): it stands only for this slug,
 * and is never written into the cache.
 */
export function usePerson(
  slug: string | null,
  placeholder: PersonDetail | null = null,
): UseQueryResult<PersonDetail> {
  // The data is typed as the shared PersonDetail, the response's schema: the generated model marks
  // values as nullable that the schema does not. The placeholder is the same body E-PPL-01 sends.
  const pagePlaceholder = placeholder as unknown as PersonAnswer | null;
  return useGetPerson<PersonDetail, Error>(slug ?? '', {
    query: {
      enabled: slug !== null,
      placeholderData: () =>
        slug !== null && pagePlaceholder !== null ? pagePlaceholder : undefined,
    },
  });
}
