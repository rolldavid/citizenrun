// The row types the record targets' dispute loop reads and writes, as the bundle schemas give
// them, and the data-file entries it resolves overrides through.
import type {
  BIssueFamilySchema,
  BLabelChangeSchema,
  BMeasureLabelSchema,
  BMeasureSchema,
  BMemberVoteSchema,
  BOverrideResolutionSchema,
  BPersonQuoteSchema,
  BRecordBodySchema,
  BRecordReportResolutionSchema,
  BRollCallSchema,
  RecordOverrideExportRowSchema,
  RecordReportExportRowSchema,
} from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import type { FundingTopicsFile } from '../lib/data-files-funding.ts';
import type { LabelOverrideEntry, RecordsCorrectionEntry } from '../lib/data-files-records.ts';

export type BodyRow = z.infer<typeof BRecordBodySchema>;
export type FamilyRow = z.infer<typeof BIssueFamilySchema>;
export type MeasureRow = z.infer<typeof BMeasureSchema>;
export type LabelRow = z.infer<typeof BMeasureLabelSchema>;
export type RollCallRow = z.infer<typeof BRollCallSchema>;
export type MemberVoteRow = z.infer<typeof BMemberVoteSchema>;
export type QuoteRow = z.infer<typeof BPersonQuoteSchema>;
export type LabelChangeRow = z.infer<typeof BLabelChangeSchema>;
export type OverrideResolutionRow = z.infer<typeof BOverrideResolutionSchema>;
export type ReportResolutionRow = z.infer<typeof BRecordReportResolutionSchema>;
export type ReportExportRow = z.infer<typeof RecordReportExportRowSchema>;
export type OverrideExportRow = z.infer<typeof RecordOverrideExportRowSchema>;
export type { LabelOverrideEntry };
export type CorrectionEntry = RecordsCorrectionEntry;
export type TopicsFile = FundingTopicsFile;

/** The two repository files a record override resolves through (PC12B-07). */
export type RecordCorrectionFiles = {
  readonly labelOverrides: readonly LabelOverrideEntry[];
  readonly corrections: readonly CorrectionEntry[];
};

/** The record targets a `records` bundle resolves. */
export const RECORD_REPORT_TARGETS: ReadonlySet<string> = new Set([
  'member_vote',
  'measure_label',
  'claim',
  'person_quote',
]);

/** The record targets an override exists for (`OverrideValue` has no claim member). */
export const RECORD_OVERRIDE_TARGETS: ReadonlySet<string> = new Set([
  'measure_label',
  'member_vote',
  'person_quote',
]);

/** The two topic targets the `money` bundle resolves. */
export const TOPIC_TARGETS: ReadonlySet<string> = new Set(['entity_topic_link', 'topic_line']);

/** The host of a URL, lower case; null for none or a URL that does not parse. */
export function hostOf(url: string | null): string | null {
  if (url === null) {
    return null;
  }
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Byte order of two keys. */
export function byKey(a: { source_key: string }, b: { source_key: string }): number {
  return a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0;
}
