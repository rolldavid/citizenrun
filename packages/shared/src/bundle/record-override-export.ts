import { z } from 'zod';
import { IsoInstantSchema, SafeUrlSchema, SourceKeySchema } from './common.ts';
import { OverrideValueRowSchema, RecordTargetTypeSchema } from './kinds-common.ts';

/** Every active override, written by J-record-overrides.export; strict, so an unknown field fails. */
export const RecordOverrideExportRowSchema = z
  .strictObject({
    override_id: z.uuid(),
    target_type: RecordTargetTypeSchema,
    target_key: SourceKeySchema,
    value: z.record(z.string(), z.unknown()), // record_overrides.value, which carries the action
    source_url: SafeUrlSchema.nullable(),
    created_at: IsoInstantSchema,
    report_id: z.uuid().nullable(),
  }) // no admin id, no note
  .superRefine((row, ctx) => {
    const value = OverrideValueRowSchema.safeParse(row.value);
    if (!value.success) {
      ctx.addIssue({ code: 'custom', message: 'value is not an override value', path: ['value'] });
    } else if (value.data.target_type !== row.target_type) {
      ctx.addIssue({
        code: 'custom',
        message: 'value.target_type must equal target_type',
        path: ['value'],
      });
    }
  });
export type RecordOverrideExportRow = z.infer<typeof RecordOverrideExportRowSchema>;
