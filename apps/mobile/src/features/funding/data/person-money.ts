import type { PersonMoney } from '@citizenrun/shared';
import { useGetPersonMoney } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/**
 * E-FND-01 for one person, with no `cycle` and no `scope`: every period of the window in one answer.
 * Typed as the shared PersonMoney, the response's schema: the generated model marks values as
 * nullable that the schema does not.
 */
export function usePersonMoneyQuery(
  personId: string | null,
  enabled: boolean,
): UseQueryResult<PersonMoney> {
  return useGetPersonMoney<PersonMoney, Error>(personId ?? '', undefined, {
    query: { enabled: enabled && personId !== null },
  });
}
