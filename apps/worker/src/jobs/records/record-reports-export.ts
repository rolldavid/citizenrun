import { gzipSync } from 'node:zlib';
import { measures, recordReports } from '@citizenrun/db/records';
import { RecordReportExportRowSchema } from '@citizenrun/shared/kinds';
import type { RecordReportExportRow } from '@citizenrun/shared/kinds';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { putObject } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';

// J-record-reports.export: open record reports go to the `data` bucket for the pipeline's dispute
// loop with their target, reason and cited link, never the reporter, the note or a requester
// detail (INV-75).

/** Where the export files live in the `data` bucket; J-cleanup.retention N34 ages its folders. */
export const RECORD_REPORTS_PREFIX = 'record-reports/';

/** `record-reports/<UTC YYYY-MM-DD>/<jobId>.ndjson.gz`: a retry of the job overwrites its own file. */
export function recordReportsExportKey(now: Date, jobId: string): string {
  return `${RECORD_REPORTS_PREFIX}${now.toISOString().slice(0, 10)}/${jobId}.ndjson.gz`;
}

/**
 * Selects the open reports not yet exported, parses each as a strict RecordReportExportRow, writes
 * them as gzipped NDJSON under the job's key and marks them exported. A stored row that fails the
 * schema is a defect: the job fails for good and nothing is written or marked.
 */
export const recordReportsExport: JobDefinition<'record-reports.export'> = {
  name: 'record-reports.export',
  queue: QUEUE_OPTIONS['record-reports.export'].queue,
  work: QUEUE_OPTIONS['record-reports.export'].work,
  async handle(_payload, ctx) {
    // Read once: the key's date and exported_at are the same instant.
    const now = ctx.now();
    // index: record_reports_unexported, measures primary key. The columns are named: reporter_id,
    // note and removal_request_id never leave the table.
    const rows = await ctx.db
      .select({
        id: recordReports.id,
        targetType: recordReports.targetType,
        targetKey: recordReports.targetKey,
        measureKey: measures.sourceKey,
        reason: recordReports.reason,
        sourceUrl: recordReports.sourceUrl,
        createdAt: recordReports.createdAt,
      })
      .from(recordReports)
      .leftJoin(measures, eq(measures.id, recordReports.measureId))
      .where(and(eq(recordReports.status, 'open'), isNull(recordReports.exportedAt)))
      .orderBy(asc(recordReports.id));
    if (rows.length === 0) {
      ctx.log.info('record_reports.export', { count: 0 });
      return;
    }

    const parsed: RecordReportExportRow[] = [];
    for (const row of rows) {
      // The measure's key for a report that names one (D-586 item 7); null on a money report.
      const result = RecordReportExportRowSchema.safeParse({
        report_id: row.id,
        target_type: row.targetType,
        target_key: row.targetKey,
        measure_key: row.measureKey,
        reason: row.reason,
        source_url: row.sourceUrl,
        created_at: row.createdAt.toISOString(),
      });
      if (!result.success) {
        ctx.log.error('record_reports.export_row_invalid', { reportId: row.id });
        throw new PermanentJobError('A stored record report does not parse as an export row.');
      }
      parsed.push(result.data);
    }

    const key = recordReportsExportKey(now, ctx.job.id);
    const ndjson = parsed.map((row) => `${JSON.stringify(row)}\n`).join('');
    await putObject(
      ctx.storage.data,
      key,
      gzipSync(ndjson),
      { contentType: 'application/gzip' },
      ctx.signal,
    );

    const ids = parsed.map((row) => row.report_id);
    await ctx.db
      .update(recordReports)
      .set({ exportedAt: now })
      .where(
        and(
          sql`${recordReports.id} = any(${sql.param(ids)}::uuid[])`,
          isNull(recordReports.exportedAt),
        ),
      );
    ctx.log.info('record_reports.export', { count: parsed.length, objectKey: key });
  },
};
