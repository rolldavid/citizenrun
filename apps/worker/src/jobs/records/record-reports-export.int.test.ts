import { gunzipSync } from 'node:zlib';
import type { Db } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  getTestObject,
  FIXTURE_RECORD_ISSUE_ID,
  insertMeasure,
  insertPerson,
  insertRecordReport,
  insertUser,
  listTestKeys,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { RecordReportExportRowSchema } from '@citizenrun/shared/kinds';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import {
  RECORD_REPORTS_PREFIX,
  recordReportsExport,
  recordReportsExportKey,
} from './record-reports-export.ts';

// TEST-record-jobs, J-record-reports.export: open reports leave for the pipeline's dispute loop
// with their target, reason and cited link, never the reporter, the note or a requester detail.

const NOW = '2027-03-05T05:40:00.000Z';
const ROW_KEYS = [
  'created_at',
  'measure_key',
  'reason',
  'report_id',
  'source_url',
  'target_key',
  'target_type',
];

class FixtureUpdateFailure extends Error {
  override readonly name = 'FixtureUpdateFailure';
}

async function exportedAt(id: string): Promise<Date | null> {
  const [row] = await getTestDb().execute<{ exported_at: string | null }>(
    sql`select exported_at::text as exported_at from record_reports where id = ${id}::uuid`,
    'objects',
  );
  return row?.exported_at === null || row?.exported_at === undefined
    ? null
    : new Date(row.exported_at);
}

function lines(bytes: Uint8Array): Record<string, unknown>[] {
  return gunzipSync(bytes)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function objectAt(key: string): Promise<Uint8Array> {
  const bytes = await getTestObject('data', key);
  if (bytes === null) {
    throw new Error('The export file is missing.');
  }
  return bytes;
}

function exportLines(): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'record_reports.export')
    .map((line) => line.parsed);
}

/** The test database, except that its first `update` throws. */
function failingFirstUpdate(): Db {
  const db = getTestDb();
  let failed = false;
  return new Proxy(db, {
    get(target, property): unknown {
      const value: unknown = Reflect.get(target, property);
      if (property === 'update' && !failed) {
        return () => {
          failed = true;
          throw new FixtureUpdateFailure('fixture update failure');
        };
      }
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
    },
  });
}

describe('J-record-reports.export', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it('open unexported reports reach one file', async () => {
    const clock = new FakeClock(NOW);
    const first = await insertRecordReport(getTestDb());
    const second = await insertRecordReport(getTestDb(), {
      reason: 'not_netted',
      targetKey: 'fec:2026:C99999801:C99999902:direct',
    });
    const jobId = newId();
    const result = await runJob(recordReportsExport, {}, { clock, jobId });
    expect(result.outcome).toBe('completed');

    const key = recordReportsExportKey(new Date(NOW), jobId);
    expect(key).toBe(`record-reports/2027-03-05/${jobId}.ndjson.gz`);
    expect(await listTestKeys('data', RECORD_REPORTS_PREFIX)).toEqual([key]);
    const rows = lines(await objectAt(key));
    expect(rows.map((row) => row.report_id)).toEqual([first.id, second.id].sort());
    const byId = new Map(rows.map((row) => [row.report_id, row]));
    expect(byId.get(first.id)).toEqual({
      report_id: first.id,
      target_type: 'money_row',
      target_key: first.targetKey,
      measure_key: null,
      reason: 'wrong_value',
      source_url: first.sourceUrl,
      created_at: first.createdAt.toISOString(),
    });
    expect(byId.get(second.id)).toMatchObject({
      reason: 'not_netted',
      target_key: 'fec:2026:C99999801:C99999902:direct',
    });
    expect(await exportedAt(first.id)).toEqual(new Date(NOW));
    expect(await exportedAt(second.id)).toEqual(new Date(NOW));
    expect(exportLines().at(-1)).toMatchObject({ count: 2, objectKey: key });
  });

  it('the file holds no user id and no note', async () => {
    const report = await insertRecordReport(getTestDb());
    expect(report.note).toContain(marker());
    const result = await runJob(recordReportsExport, {}, { clock: new FakeClock(NOW) });
    expect(result.outcome).toBe('completed');
    const key = recordReportsExportKey(new Date(NOW), result.ctx.job.id);
    const bytes = await objectAt(key);
    const text = gunzipSync(bytes).toString('utf8');
    expect(text).not.toContain(marker());
    expect(text).not.toContain('reporter');
    expect(text).not.toContain('"note"');
    expect(text).not.toContain(report.reporterId ?? marker());
    expect(Buffer.from(bytes).toString('latin1')).not.toContain(marker());
    for (const row of lines(bytes)) {
      expect(Object.keys(row).sort()).toEqual(ROW_KEYS);
    }
    expect(captureLogs().lines.some((line) => line.raw.includes(marker()))).toBe(false);
  });

  it('every row parses with the strict schema', async () => {
    for (const reason of ['wrong_value', 'wrong_person', 'not_theirs', 'missing'] as const) {
      await insertRecordReport(getTestDb(), {
        reason,
        targetKey: `fec:2026:C99999801:C99999901:${reason}`,
      });
    }
    const result = await runJob(recordReportsExport, {}, { clock: new FakeClock(NOW) });
    expect(result.outcome).toBe('completed');
    const rows = lines(await objectAt(recordReportsExportKey(new Date(NOW), result.ctx.job.id)));
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(RecordReportExportRowSchema.parse(row)).toEqual(row);
    }
  });

  it('a decided report is not exported', async () => {
    const decider = await insertUser(getTestDb(), { role: 'admin' });
    const decided = await insertRecordReport(getTestDb(), {
      status: 'rejected',
      decidedAt: new Date('2027-03-01T00:00:00Z'),
      decidedBy: decider.id,
    });
    const open = await insertRecordReport(getTestDb(), {
      targetKey: 'fec:2026:C99999801:C99999903:direct',
    });
    const result = await runJob(recordReportsExport, {}, { clock: new FakeClock(NOW) });
    expect(result.outcome).toBe('completed');
    const rows = lines(await objectAt(recordReportsExportKey(new Date(NOW), result.ctx.job.id)));
    expect(rows.map((row) => row.report_id)).toEqual([open.id]);
    expect(await exportedAt(decided.id)).toBeNull();
  });

  it('a second run writes nothing new', async () => {
    const report = await insertRecordReport(getTestDb());
    const first = await runJob(recordReportsExport, {}, { clock: new FakeClock(NOW) });
    expect(first.outcome).toBe('completed');
    const keys = await listTestKeys('data', RECORD_REPORTS_PREFIX);
    expect(keys).toHaveLength(1);
    const stamped = await exportedAt(report.id);
    expect(stamped).toEqual(new Date(NOW));

    // The same empty payload again, a day later: no new object and the stamp is the first run's.
    const later = new FakeClock('2027-03-06T05:40:00.000Z');
    const second = await runJob(recordReportsExport, {}, { clock: later });
    expect(second.outcome).toBe('completed');
    expect(await listTestKeys('data', RECORD_REPORTS_PREFIX)).toEqual(keys);
    expect(await exportedAt(report.id)).toEqual(stamped);
    expect(exportLines().at(-1)).toMatchObject({ count: 0 });
  });

  it('a retry before the update overwrites the same object', async () => {
    const report = await insertRecordReport(getTestDb());
    const clock = new FakeClock(NOW);
    const jobId = newId();
    const failed = await runJob(
      recordReportsExport,
      {},
      { clock, jobId, db: failingFirstUpdate() },
    );
    expect(failed.outcome).toBe('failed');
    expect(failed.error).toBeInstanceOf(FixtureUpdateFailure);
    const key = recordReportsExportKey(new Date(NOW), jobId);
    expect(await listTestKeys('data', RECORD_REPORTS_PREFIX)).toEqual([key]);
    expect(await exportedAt(report.id)).toBeNull();

    // pg-boss retries with the same job id: the same object is written again, then marked.
    const retried = await runJob(recordReportsExport, {}, { clock, jobId, retryCount: 1 });
    expect(retried.outcome).toBe('completed');
    expect(await listTestKeys('data', RECORD_REPORTS_PREFIX)).toEqual([key]);
    expect(lines(await objectAt(key)).map((row) => row.report_id)).toEqual([report.id]);
    expect(await exportedAt(report.id)).toEqual(new Date(NOW));
  });

  it('a malformed stored row fails permanently', async () => {
    // The table admits a source URL with no host; the strict export schema does not.
    const bad = await insertRecordReport(getTestDb(), { sourceUrl: 'https://' });
    const good = await insertRecordReport(getTestDb(), {
      targetKey: 'fec:2026:C99999801:C99999904:direct',
    });
    const result = await runJob(recordReportsExport, {}, { clock: new FakeClock(NOW) });
    expect(result.outcome).toBe('permanent');
    expect(await listTestKeys('data', RECORD_REPORTS_PREFIX)).toEqual([]);
    expect(await exportedAt(bad.id)).toBeNull();
    expect(await exportedAt(good.id)).toBeNull();
    const invalid = captureLogs().lines.filter(
      (line) => line.parsed.event === 'record_reports.export_row_invalid',
    );
    expect(invalid.map((line) => line.parsed.reportId)).toEqual([bad.id]);
  });

  it('is idempotent', async () => {
    const report = await insertRecordReport(getTestDb());
    const clock = new FakeClock(NOW);
    const jobId = newId();
    expect((await runJob(recordReportsExport, {}, { clock, jobId })).outcome).toBe('completed');
    const key = recordReportsExportKey(new Date(NOW), jobId);
    const before = await objectAt(key);

    // The same job again, as pg-boss runs it after a lost heartbeat: nothing changes.
    expect((await runJob(recordReportsExport, {}, { clock, jobId })).outcome).toBe('completed');
    expect(await listTestKeys('data', RECORD_REPORTS_PREFIX)).toEqual([key]);
    expect(await objectAt(key)).toEqual(before);
    expect(await exportedAt(report.id)).toEqual(new Date(NOW));
  });

  it('nothing to export writes nothing', async () => {
    const result = await runJob(recordReportsExport, {}, { clock: new FakeClock(NOW) });
    expect(result.outcome).toBe('completed');
    expect(await listTestKeys('data', RECORD_REPORTS_PREFIX)).toEqual([]);
    expect(exportLines().at(-1)).toMatchObject({ count: 0 });
  });

  it('a claim report naming a measure carries its measure key', async () => {
    const db = getTestDb();
    const measure = await insertMeasure(db);
    const person = await insertPerson(db);
    const report = await insertRecordReport(db, {
      targetType: 'claim',
      targetId: newId(),
      personId: person.id,
      measureId: measure.id,
      targetKey: `${person.sourceKey}|${FIXTURE_RECORD_ISSUE_ID}`,
      reason: 'wrong_placement',
    });
    const result = await runJob(recordReportsExport, {}, { clock: new FakeClock(NOW) });
    expect(result.outcome).toBe('completed');
    const [row] = lines(await objectAt(recordReportsExportKey(new Date(NOW), result.ctx.job.id)));
    expect(row).toMatchObject({
      report_id: report.id,
      target_type: 'claim',
      measure_key: measure.sourceKey,
    });
    expect(RecordReportExportRowSchema.safeParse(row).success).toBe(true);
  });

  it("a money report's measure key is null", async () => {
    const db = getTestDb();
    // A measure exists, but the money report names none.
    await insertMeasure(db);
    const report = await insertRecordReport(db);
    expect(report.measureId).toBeNull();
    const result = await runJob(recordReportsExport, {}, { clock: new FakeClock(NOW) });
    expect(result.outcome).toBe('completed');
    const rows = lines(await objectAt(recordReportsExportKey(new Date(NOW), result.ctx.job.id)));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ report_id: report.id, measure_key: null });
  });
});
