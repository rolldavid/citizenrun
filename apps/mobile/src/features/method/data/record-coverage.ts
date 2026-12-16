import type { ApiError, RecordCoverage } from '@citizenrun/shared';
import { useGetRecordCoverage } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/** E-REC-07 with no scope: every body with its stage as shown. A 404 means records_on is off. */
export function useRecordCoverageQuery(): UseQueryResult<RecordCoverage, ApiError> {
  return useGetRecordCoverage<RecordCoverage>();
}
