import type { ReportInput } from '@citizenrun/shared';
import { createReport } from '@citizenrun/shared/api';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

/** Sends a report (E-SAFE-01); a repeat of the same report answers as the first did. */
export async function sendReport(input: ReportInput): Promise<Outcome<void>> {
  const outcome = await attempt(() => createReport({ ...input, note: input.note ?? null }));
  return outcome.ok ? { ok: true, value: undefined } : outcome;
}
