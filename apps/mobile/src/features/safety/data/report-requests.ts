import type { ReportInput } from '@citizenrun/shared';
import { createReport, reportDiscussion } from '@citizenrun/shared/api';

import type { ReportTarget } from '@/lib/view-models/common.types';
import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

function request(
  { type, id }: ReportTarget,
  words: { reason: ReportInput['reason']; note: string | null },
): Promise<unknown> {
  // The answer says nothing of the discussion, not even whether there is one.
  if (type === 'office_discussion') return reportDiscussion('office', id, words);
  if (type === 'person_discussion') return reportDiscussion('person', id, words);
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
