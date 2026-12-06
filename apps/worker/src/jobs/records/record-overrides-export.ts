import { gzipSync } from 'node:zlib';
import { recordOverrides } from '@citizenrun/db/records';
import { RecordOverrideExportRowSchema } from '@citizenrun/shared/kinds';
import type { RecordOverrideExportRow } from '@citizenrun/shared/kinds';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { putObject } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';

// J-record-overrides.export: the whole set of active overrides goes to the `data` bucket, so the
// pipeline applies them to its next build. No admin id and no note ever leave the table.

/** The one object of the export, overwritten by each run. */
export const RECORD_OVERRIDES_KEY = 'record-overrides/current.ndjson.gz';

/**
 * Selects every active override, parses each as a strict RecordOverrideExportRow and overwrites
 * RECORD_OVERRIDES_KEY with them, the gzip of an empty string when there is none, then marks the
 * rows not yet exported. A stored row that fails the schema is a defect: the job fails for good
 * and the object is left as it was.
 */
export const recordOverridesExport: JobDefinition<'record-overrides.export'> = {
  name: 'record-overrides.export',
  queue: QUEUE_OPTIONS['record-overrides.export'].queue,
  work: QUEUE_OPTIONS['record-overrides.export'].work,
  async handle(_payload, ctx) {
    const now = ctx.now();
    // index: record_overrides_one_target. The columns are named: created_by and withdrawn_by
    // never leave the table.
    const rows = await ctx.db
      .select({
        id: recordOverrides.id,
        targetType: recordOverrides.targetType,
        targetKey: recordOverrides.targetKey,
        value: recordOverrides.value,
        sourceUrl: recordOverrides.sourceUrl,
        createdAt: recordOverrides.createdAt,
        reportId: recordOverrides.reportId,
      })
      .from(recordOverrides)
      .where(eq(recordOverrides.status, 'active'))
      .orderBy(asc(recordOverrides.id));

    const parsed: RecordOverrideExportRow[] = [];
    for (const row of rows) {
      const result = RecordOverrideExportRowSchema.safeParse({
        override_id: row.id,
        target_type: row.targetType,
        target_key: row.targetKey,
        // The stored snake-case value, its action included, unchanged.
        value: row.value,
        source_url: row.sourceUrl,
        created_at: row.createdAt.toISOString(),
        report_id: row.reportId,
      });
      if (!result.success) {
        ctx.log.error('record_overrides.export_row_invalid', { overrideId: row.id });
        throw new PermanentJobError('A stored record override does not parse as an export row.');
      }
      parsed.push(result.data);
    }

    const ndjson = parsed.map((row) => `${JSON.stringify(row)}\n`).join('');
    await putObject(
      ctx.storage.data,
      RECORD_OVERRIDES_KEY,
      gzipSync(ndjson),
      { contentType: 'application/gzip' },
      ctx.signal,
    );

    const ids = parsed.map((row) => row.override_id);
    if (ids.length > 0) {
      await ctx.db
        .update(recordOverrides)
        .set({ exportedAt: now })
        .where(
          and(
            sql`${recordOverrides.id} = any(${sql.param(ids)}::uuid[])`,
            isNull(recordOverrides.exportedAt),
          ),
        );
    }
    ctx.log.info('record_overrides.export', {
      count: parsed.length,
      objectKey: RECORD_OVERRIDES_KEY,
    });
  },
};
