import type { ApiError, Rubric } from '@citizenrun/shared';
import { useGetRubric } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/** E-REC-04: the rubric, the motion rules and the counting thresholds. A 404 means records_on is off. */
export function useRubricQuery(): UseQueryResult<Rubric, ApiError> {
  return useGetRubric<Rubric>();
}
