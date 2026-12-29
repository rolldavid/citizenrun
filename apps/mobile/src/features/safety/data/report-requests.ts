import type { ReportInput } from '@citizenrun/shared';
import { createReport } from '@citizenrun/shared/api';

import type { ReportTarget } from '@/lib/view-models/common.types';
import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

/** Sends a report (E-SAFE-01); a repeat of the same report answers as the first did. */
export async function sendReport(
  input: Omit<ReportInput, 'targetType'> & { targetType: ReportTarget['type'] },
): Promise<Outcome<void>> {
  const targetType = input.targetType as ReportInput['targetType']; // the shared list gains the rooms with their server
  const outcome = await attempt(() =>
    createReport({ ...input, targetType, note: input.note ?? null }),
  );
  return outcome.ok ? { ok: true, value: undefined } : outcome;
}
