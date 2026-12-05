import type { ErrorCode } from '@citizenrun/shared';
import { useCreateRecordReport } from '@citizenrun/shared/api';
import type { RecordReportCreated, RecordReportInput } from '@citizenrun/shared/api';
import { useCallback, useEffect, useRef } from 'react';

import { failureCode, readApiFailure } from '@/lib/view-models/query';

export type RecordReportAnswer =
  { ok: true; created: RecordReportCreated } | { ok: false; code: ErrorCode };

/**
 * E-REC-05. Never optimistic: no onMutate and no cache patch; the host refetches after a hold. The
 * mutation is reset once it answers and is kept no longer than that, so the report's body (its note)
 * stays in no cache.
 */
export function useCreateRecordReportMutation(): (
  input: RecordReportInput,
) => Promise<RecordReportAnswer> {
  const mutation = useCreateRecordReport({ mutation: { retry: false, gcTime: 0 } });
  const latest = useRef(mutation);
  useEffect(() => {
    latest.current = mutation;
  });

  return useCallback(async (input: RecordReportInput): Promise<RecordReportAnswer> => {
    try {
      const created = await latest.current.mutateAsync({ data: input });
      return { ok: true, created };
    } catch (error) {
      return { ok: false, code: failureCode(readApiFailure(error)) };
    } finally {
      latest.current.reset();
    }
  }, []);
}
