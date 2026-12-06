import { parseSafeUrl } from '@citizenrun/shared';
import type { RecordReportInput, RecordReportReason } from '@citizenrun/shared/api';

import { REPORT_SOURCE_MAX } from './constants';
import type { ReportSheetTarget } from './shared.types';

/** null when the link passes parseSafeUrl (https, no IP literal, no credentials, at most 200 characters); else 'link_invalid'. */
export function checkSource(sourceUrl: string): 'link_invalid' | null {
  // A pattern check of the text: the link is never opened, fetched or previewed (E-REC-05).
  return parseSafeUrl(sourceUrl, REPORT_SOURCE_MAX) === null ? 'link_invalid' : null;
}

/** The note as sent: trimmed; empty gives null. */
export function noteForRequest(note: string): string | null {
  const trimmed = note.trim();
  return trimmed === '' ? null : trimmed;
}

/** E-REC-05's body: the target's type and key exactly as the item carried them. */
export function toReportInput(
  target: ReportSheetTarget,
  input: { reason: RecordReportReason; sourceUrl: string; note: string | null },
): RecordReportInput {
  return {
    targetType: target.targetType,
    targetKey: target.targetKey,
    sourceUrl: input.sourceUrl,
    reason: input.reason,
    note: input.note,
  };
}
