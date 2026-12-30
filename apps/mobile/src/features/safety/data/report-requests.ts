import type { ReportInput } from '@citizenrun/shared';
import { createReport } from '@citizenrun/shared/api';

import type { ReportTarget } from '@/lib/view-models/common.types';
import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

function request(
  { type, id }: ReportTarget,
  words: { reason: ReportInput['reason']; note: string | null },
): Promise<unknown> {
  return createReport({ targetType: type, targetId: id, ...words });
}

/** Sends a report (E-SAFE-01); a repeat of the same report answers as the first did. */
export async function sendReport(
  target: ReportTarget,
  words: { reason: ReportInput['reason']; note: string | null },
): Promise<Outcome<void>> {
  const outcome = await attempt(() => request(target, words));
  return outcome.ok ? { ok: true, value: undefined } : outcome;
}
