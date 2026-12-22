import { getGetPersonQueryOptions } from '@citizenrun/shared/api';
import type { GetPersonQueryError, GetPersonQueryResult } from '@citizenrun/shared/api';
import { useQueries } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';

/** The viewer's claim on a person and whether that person can be claimed at all (E-PPL-01). */
export type PersonClaimState = {
  claimStatus: GetPersonQueryResult['viewer']['claimStatus'];
  claimsOn: boolean;
};

// Module-level, so the combined value is kept while the answers do not change.
function combineClaimStates(
  results: readonly UseQueryResult<GetPersonQueryResult, GetPersonQueryError>[],
): (PersonClaimState | null)[] {
  return results.map((result) =>
    result.data === undefined
      ? null
      : { claimStatus: result.data.viewer.claimStatus, claimsOn: result.data.tools.claims },
  );
}

/**
 * The claim state of each person, by id, in the order given: null until E-PPL-01 answers, and
 * while it fails. The person page's claim reads every E-PPL-01 query again, these included.
 */
export function usePersonClaimStates(
  personIds: readonly string[],
): readonly (PersonClaimState | null)[] {
  return useQueries({
    queries: personIds.map((id) => getGetPersonQueryOptions(id)),
    combine: combineClaimStates,
  });
}
