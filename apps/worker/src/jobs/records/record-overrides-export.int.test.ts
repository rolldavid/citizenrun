import { gunzipSync } from 'node:zlib';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertRecordOverride,
  insertRecordReport,
  insertUser,
  resetStorage,
} from '@citizenrun/db/testing';
import { RecordOverrideExportRowSchema } from '@citizenrun/shared/kinds';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import type { Bucket } from '../../lib/storage.ts';
import { RECORD_OVERRIDES_KEY, recordOverridesExport } from './record-overrides-export.ts';

// TEST-record-jobs, J-record-overrides.export: the whole set of active overrides, overwritten on
// each run, with no admin id and no note.

const NOW = '2027-03-05T05:45:00.000Z';
const ROW_KEYS = [
  'created_at',
  'override_id',
  'report_id',
  'source_url',
  'target_key',
  'target_type',
  'value',
];

async function exportedAt(id: string): Promise<Date | null> {
  const [row] = await getTestDb().execute<{ exported_at: string | null }>(
    sql`select exported_at::text as exported_at from record_overrides where id = ${id}::uuid`,
    'objects',
  );
  return row?.exported_at === null || row?.exported_at === undefined
    ? null
    : new Date(row.exported_at);
}

// The data bucket's client with a bucket name that does not exist, so a put throws.
async function missingBucket(): Promise<Bucket> {
  const data = await getTestBucket('data');
  return { client: data.client, bucket: `${data.bucket}_gone` };
}

async function currentText(): Promise<string> {
  const bytes = await getTestObject('data', RECORD_OVERRIDES_KEY);
  if (bytes === null) {
    throw new Error('The export file is missing.');
  }
  return gunzipSync(bytes).toString('utf8');
}

async function currentRows(): Promise<Record<string, unknown>[]> {
  return (await currentText())
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function run(at: string = NOW): Promise<Awaited<ReturnType<typeof runJob>>> {
  return runJob(recordOverridesExport, {}, { clock: new FakeClock(at) });
}

describe('J-record-overrides.export', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it('a new override is in the file after the run', async () => {
    const withdraw = await insertRecordOverride(getTestDb());
    const report = await insertRecordReport(getTestDb());
    const set = await insertRecordOverride(getTestDb(), {
      targetKey: 'fec:2026:C99999801:C99999902:direct',
      action: 'set',
      value: { target_type: 'money_row', action: 'set', amount_net_cents: 450_000, count: 2 },
      sourceUrl: 'https://www.fec.gov/data/committee/C99999902/',
      reportId: report.id,
    });
    expect((await run()).outcome).toBe('completed');
    const rows = await currentRows();
    expect(rows.map((row) => row.override_id)).toEqual([withdraw.id, set.id].sort());
    const byId = new Map(rows.map((row) => [row.override_id, row]));
    expect(byId.get(withdraw.id)).toEqual({
      override_id: withdraw.id,
      target_type: 'money_row',
      target_key: withdraw.targetKey,
      value: { target_type: 'money_row', action: 'withdraw' },
      source_url: null,
      created_at: withdraw.createdAt.toISOString(),
      report_id: null,
    });
    // The stored snake-case value, unchanged.
    expect(byId.get(set.id)).toMatchObject({
      value: { target_type: 'money_row', action: 'set', amount_net_cents: 450_000, count: 2 },
      source_url: 'https://www.fec.gov/data/committee/C99999902/',
      report_id: report.id,
    });
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(ROW_KEYS);
      expect(RecordOverrideExportRowSchema.parse(row)).toEqual(row);
    }
    expect(
      captureLogs()
        .lines.filter((line) => line.parsed.event === 'record_overrides.export')
        .at(-1)?.parsed,
    ).toMatchObject({ count: 2, objectKey: RECORD_OVERRIDES_KEY });
  });

  it('a withdrawn one is gone', async () => {
    const kept = await insertRecordOverride(getTestDb());
    const withdrawn = await insertRecordOverride(getTestDb(), {
      targetKey: 'fec:2026:C99999801:C99999903:direct',
    });
    expect((await run()).outcome).toBe('completed');
    expect((await currentRows()).map((row) => row.override_id)).toEqual(
      [kept.id, withdrawn.id].sort(),
    );

    const admin = await insertUser(getTestDb(), { role: 'admin' });
    await getTestDb().execute(
      sql`update record_overrides
          set status = 'retired', retired_at = now(), retire_reason = 'withdrawn',
              withdrawn_by = ${admin.id}::uuid
          where id = ${withdrawn.id}::uuid`,
    );
    expect((await run('2027-03-06T05:45:00.000Z')).outcome).toBe('completed');
    expect((await currentRows()).map((row) => row.override_id)).toEqual([kept.id]);
  });

  it('with none the file is empty', async () => {
    const result = await run();
    expect(result.outcome).toBe('completed');
    expect(await currentText()).toBe('');
    // A file that held rows is overwritten empty once the last override is retired.
    const only = await insertRecordOverride(getTestDb());
    expect((await run()).outcome).toBe('completed');
    expect(await currentRows()).toHaveLength(1);
    await getTestDb().execute(
      sql`update record_overrides
          set status = 'retired', retired_at = now(), retire_reason = 'withdrawn'
          where id = ${only.id}::uuid`,
    );
    expect((await run()).outcome).toBe('completed');
    expect(await currentText()).toBe('');
  });

  it('no admin id or note is in the file', async () => {
    const admin = await insertUser(getTestDb(), { role: 'admin' });
    // The report's note carries the marker; the override names the report by id only.
    const report = await insertRecordReport(getTestDb());
    expect(report.note).toContain(marker());
    await insertRecordOverride(getTestDb(), { createdBy: admin.id, reportId: report.id });
    expect((await run()).outcome).toBe('completed');
    const text = await currentText();
    expect(text).not.toContain(admin.id);
    expect(text).not.toContain(marker());
    expect(text).not.toContain('created_by');
    expect(text).not.toContain('withdrawn_by');
    expect(text).not.toContain('note');
    expect(captureLogs().lines.some((line) => line.raw.includes(admin.id))).toBe(false);
  });

  it('exported_at is set once', async () => {
    const first = await insertRecordOverride(getTestDb());
    expect((await run()).outcome).toBe('completed');
    expect(await exportedAt(first.id)).toEqual(new Date(NOW));

    const second = await insertRecordOverride(getTestDb(), {
      targetKey: 'fec:2026:C99999801:C99999905:direct',
    });
    const later = '2027-03-06T05:45:00.000Z';
    expect((await run(later)).outcome).toBe('completed');
    expect(await exportedAt(first.id)).toEqual(new Date(NOW));
    expect(await exportedAt(second.id)).toEqual(new Date(later));
    expect((await currentRows()).map((row) => row.override_id)).toEqual(
      [first.id, second.id].sort(),
    );
  });

  it('is idempotent', async () => {
    await insertRecordOverride(getTestDb());
    expect((await run()).outcome).toBe('completed');
    const before = await getTestObject('data', RECORD_OVERRIDES_KEY);
    expect((await run()).outcome).toBe('completed');
    expect(await getTestObject('data', RECORD_OVERRIDES_KEY)).toEqual(before);
  });

  it('a failed write is retried and marks nothing', async () => {
    const override = await insertRecordOverride(getTestDb());
    const result = await runJob(
      recordOverridesExport,
      {},
      { clock: new FakeClock(NOW), storage: { data: await missingBucket() } },
    );
    expect(result.outcome).toBe('failed');
    expect(await exportedAt(override.id)).toBeNull();
  });

  it('a malformed stored row fails permanently', async () => {
    await insertRecordOverride(getTestDb(), {
      value: { target_type: 'money_row', action: 'withdraw', fixture: true },
    });
    const result = await run();
    expect(result.outcome).toBe('permanent');
    expect(await getTestObject('data', RECORD_OVERRIDES_KEY)).toBeNull();
  });
});
