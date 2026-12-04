import { z } from 'zod';
import { IsoInstantSchema, SafeUrlSchema, SourceKeySchema } from './common.ts';
import { RecordTargetTypeSchema } from './kinds-common.ts';

/** One row per open report, written by J-record-reports.export; strict, so an unknown field fails. */
export const RecordReportExportRowSchema = z.strictObject({
  report_id: z.uuid(),
  target_type: RecordTargetTypeSchema,
  target_key: SourceKeySchema,
  measure_key: SourceKeySchema.nullable(), // member_vote, measure_label, and a claim report that names a measure
  reason: z.enum([
    'wrong_value',
    'wrong_person',
    'wrong_placement',
    'not_netted',
    'not_theirs',
    'newer_statement',
    'missing',
  ]),
  source_url: SafeUrlSchema,
  created_at: IsoInstantSchema,
}); // no user id, no note, no requester detail
export type RecordReportExportRow = z.infer<typeof RecordReportExportRowSchema>;
