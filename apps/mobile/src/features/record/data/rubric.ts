import type { Rubric } from '@citizenrun/shared';
import { useGetRubric } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/** E-REC-04: the rubric, for the neutral names of the topics a reply may be started on. */
export function useRubricQuery(enabled: boolean): UseQueryResult<Rubric> {
  return useGetRubric<Rubric, Error>({ query: { enabled, refetchOnWindowFocus: false } });
}
