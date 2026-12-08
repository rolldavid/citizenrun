import { gunzipSync, gzipSync } from 'node:zlib';
import {
  MONEY_LOAD_NOW,
  RECORDS_LOAD_NOW,
  baseMoneyRows,
  baseRecordsRows,
  buildMoneyFixture,
  buildRecordsFixture,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertMoneyWorld,
  insertPerson,
  insertRecordBody,
  insertRecordBodyMember,
  insertRecordOverride,
  insertRecordReport,
  insertRecordsWorld,
  insertUser,
  listTestKeys,
  putMoneyFixture,
  putRecordsFixture,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { JobName, JobPayload } from '@citizenrun/shared';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { deleteKeys, getObjectBytes, listKeys } from '../../lib/bucket-ops.ts';
import { PrivatePrefixError, guardDataBucket } from '../../lib/storage.ts';
import type { Bucket } from '../../lib/storage.ts';
import { runJob } from '../../testing/job.ts';
import type { JobDefinition } from '../types.ts';
import { moneyLoad } from './money-load.ts';
import { MONEY_POINTER_KEY, moneyPoll } from './money-poll.ts';
import { noticeListKey, recordNoticesSend } from './record-notices-send.ts';
import { RECORD_OVERRIDES_KEY, recordOverridesExport } from './record-overrides-export.ts';
import { RECORD_REPORTS_PREFIX, recordReportsExport } from './record-reports-export.ts';
import { recordReportsSla } from './record-reports-sla.ts';
import { recordsLoad } from './records-load.ts';
import { RECORDS_POINTER_KEY, recordsPoll } from './records-poll.ts';

// TEST-money-privacy, the worker file (INV-86): the money, records and dispute jobs read, list and
// write nothing under the private prefixes of the data bucket, J-record-notices.send reads only
// notices-private/, and the dispute exports carry no user id, note or requester detail. Every job
// here sees the bucket through the guard of lib/storage.ts, so a refused touch also fails its run.

const NOW = '2027-03-02T15:00:00.000Z';
/** The private prefixes of the data bucket; only the pipeline and the job named for each touch them. */
const PRIVATE_PREFIXES = ['raw/fec-filings/', 'funding-private/', 'notices-private/'];

type Access = { command: string; key: string };

/** The data bucket, with every command's key or prefix recorded. */
async function recordingDataBucket(): Promise<{ bucket: Bucket; accesses: Access[] }> {
  const real = await getTestBucket('data');
  const accesses: Access[] = [];
  const client = new Proxy(real.client, {
    get(target, property, receiver): unknown {
      if (property === 'send') {
        return (
          command: { constructor: { name: string }; input?: unknown },
          ...rest: unknown[]
        ) => {
          const input = (command.input ?? {}) as { Key?: unknown; Prefix?: unknown }; // an S3 command's input
          const key = typeof input.Key === 'string' ? input.Key : input.Prefix;
          accesses.push({
            command: command.constructor.name,
            key: typeof key === 'string' ? key : '',
          });
          return (target.send as (...args: unknown[]) => unknown).call(target, command, ...rest);
        };
      }
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
  return { bucket: { client, bucket: real.bucket }, accesses };
}

async function runRecorded<N extends JobName>(
  job: JobDefinition<N>,
  payload: JobPayload<N>,
  data: Bucket,
  now: string | Date = NOW,
): Promise<void> {
  const result = await runJob(job, payload, {
    clock: new FakeClock(now),
    storage: { data },
  });
  expect(result.outcome, String(result.error)).toBe('completed');
}

/** Puts a private object under each prefix, so a job that listed or read one would find it. */
async function seedPrivateObjects(): Promise<void> {
  for (const prefix of PRIVATE_PREFIXES) {
    await putTestObject(
      'data',
      `${prefix}fixture.txt`,
      new TextEncoder().encode('fixture'),
      'text/plain',
    );
  }
}

/** The accesses that reach a private object: a key under a prefix, or a listing that covers one. */
function touchedPrivate(accesses: readonly Access[]): Access[] {
  return accesses.filter((access) =>
    PRIVATE_PREFIXES.some(
      (prefix) =>
        access.key.startsWith(prefix) ||
        (access.command.startsWith('List') && prefix.startsWith(access.key)),
    ),
  );
}

beforeEach(async () => {
  await resetStorage();
  await seedPrivateObjects();
});

describe('the money jobs and the private prefixes', () => {
  it('money.poll and money.load read and list nothing private', async () => {
    const world = await insertMoneyWorld(getTestDb());
    const fixture = buildMoneyFixture(baseMoneyRows(world), { version: '20260601T110001Z-money' });
    await putMoneyFixture(fixture);
    await putTestObject(
      'data',
      MONEY_POINTER_KEY,
      new TextEncoder().encode(
        JSON.stringify({
          kind: 'money',
          version: fixture.version,
          manifest: `bundles/${fixture.version}/manifest.json`,
          published_at: '2026-06-01T11:00:01.000Z',
        }),
      ),
      'application/json',
    );
    const { bucket, accesses } = await recordingDataBucket();
    await runRecorded(moneyPoll, {}, bucket, MONEY_LOAD_NOW);
    expect(accesses.map((access) => access.key)).toContain(MONEY_POINTER_KEY);
    const [loading] = await getTestDb().execute<{ id: string }>(
      sql`select id from data_bundles where kind = 'money' and status = 'loading'`,
      'objects',
    );
    expect(loading).toBeDefined();
    await runRecorded(
      moneyLoad,
      { bundleId: loading?.id ?? '', mode: 'new' },
      bucket,
      MONEY_LOAD_NOW,
    );
    const [loaded] = await getTestDb().execute<{ status: string }>(
      sql`select status from data_bundles where id = ${loading?.id ?? ''}::uuid`,
      'objects',
    );
    expect(loaded?.status).toBe('loaded');
    expect(accesses.length).toBeGreaterThan(1);
    expect(touchedPrivate(accesses)).toEqual([]);
  });

  it('the dispute exports read nothing private and hold no user id, note or requester detail', async () => {
    const db = getTestDb();
    const reporter = await insertUser(db);
    const report = await insertRecordReport(db, { reporterId: reporter.id });
    const decider = await insertUser(db);
    await insertRecordOverride(db, {
      reportId: report.id,
      createdBy: decider.id,
      targetId: newId(),
    });
    // A request's report, from the /support form, with the requester's details in the request.
    const requestId = newId();
    await db.execute(
      sql`insert into removal_requests (id, kind, requester_name, requester_contact, target_url,
                                        description, target_type, target_id, due_at)
          values (${requestId}::uuid, 'money', ${`Fixture ${marker()}`},
                  ${`${marker().toLowerCase()}@example.test`}, 'https://app.example.test/c/x/funding',
                  ${`Fixture description ${marker()}`}, 'record_report', ${report.id}::uuid,
                  now() + interval '5 days')`,
    );
    await db.execute(
      sql`update record_reports set removal_request_id = ${requestId}::uuid
          where id = ${report.id}::uuid`,
    );
    const { bucket, accesses } = await recordingDataBucket();
    await runRecorded(recordReportsExport, {}, bucket);
    await runRecorded(recordOverridesExport, {}, bucket);
    expect(touchedPrivate(accesses)).toEqual([]);

    const keys = [...(await listTestKeys('data', RECORD_REPORTS_PREFIX)), RECORD_OVERRIDES_KEY];
    expect(keys).toHaveLength(2);
    for (const key of keys) {
      const bytes = await getTestObject('data', key);
      expect(bytes, key).not.toBeNull();
      const text = gunzipSync(bytes ?? new Uint8Array()).toString('utf8');
      expect(text.length, key).toBeGreaterThan(0);
      for (const forbidden of [
        reporter.id,
        decider.id,
        requestId,
        marker(),
        marker().toLowerCase(),
      ]) {
        expect(text, key).not.toContain(forbidden);
      }
      for (const name of ['reporter', 'note', 'requester', 'created_by', 'decided_by']) {
        expect(text, key).not.toContain(`"${name}`);
      }
    }
  });
});

describe('the records jobs and the private prefixes', () => {
  it('records.poll, records.load and record-reports.sla read and list nothing private', async () => {
    const world = await insertRecordsWorld(getTestDb());
    const fixture = buildRecordsFixture(baseRecordsRows(world), {
      version: '20260601T110001Z-records',
    });
    await putRecordsFixture(fixture);
    await putTestObject(
      'data',
      RECORDS_POINTER_KEY,
      new TextEncoder().encode(
        JSON.stringify({
          kind: 'records',
          version: fixture.version,
          manifest: `bundles/${fixture.version}/manifest.json`,
          published_at: '2026-06-01T11:00:01.000Z',
        }),
      ),
      'application/json',
    );
    await insertRecordReport(getTestDb());
    const { bucket, accesses } = await recordingDataBucket();
    await runRecorded(recordsPoll, {}, bucket, RECORDS_LOAD_NOW);
    expect(accesses.map((access) => access.key)).toContain(RECORDS_POINTER_KEY);
    const [loading] = await getTestDb().execute<{ id: string }>(
      sql`select id from data_bundles where kind = 'records' and status = 'loading'`,
      'objects',
    );
    expect(loading).toBeDefined();
    await runRecorded(
      recordsLoad,
      { bundleId: loading?.id ?? '', mode: 'new' },
      bucket,
      RECORDS_LOAD_NOW,
    );
    const [loaded] = await getTestDb().execute<{ status: string }>(
      sql`select status from data_bundles where id = ${loading?.id ?? ''}::uuid`,
      'objects',
    );
    expect(loaded?.status).toBe('loaded');
    await runRecorded(recordReportsSla, {}, bucket);
    expect(accesses.length).toBeGreaterThan(1);
    expect(touchedPrivate(accesses)).toEqual([]);
  });

  it('record-notices.send reads only notices-private/', async () => {
    const db = getTestDb();
    const body = await insertRecordBody(db);
    const person = await insertPerson(db);
    await insertRecordBodyMember(db, {
      body: { id: body.id, sourceKey: body.sourceKey },
      person: { id: person.id, sourceKey: person.sourceKey },
    });
    const listRunId = '20270302T140000Z';
    const line = {
      line: 1,
      addressee: 'member',
      person_key: person.sourceKey,
      entity_key: null,
      issue_id: null,
      delivery: 'web_form',
      email: null,
      web_form_url: `https://member.example.test/contact/${marker()}`,
      postal_address: null,
    };
    await putTestObject(
      'data',
      noticeListKey('body_go_live', listRunId),
      gzipSync(`${JSON.stringify(line)}\n`),
      'application/gzip',
    );
    const { bucket, accesses } = await recordingDataBucket();
    await runRecorded(
      recordNoticesSend,
      { runId: newId(), kind: 'body_go_live', listRunId, bodyKey: body.sourceKey },
      bucket,
    );
    const touched = touchedPrivate(accesses);
    expect(touched.length).toBeGreaterThan(0);
    for (const access of touched) {
      expect(access.key.startsWith('notices-private/'), access.command).toBe(true);
      expect(['GetObjectCommand', 'HeadObjectCommand']).toContain(access.command);
    }
    const [row] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from record_notices`,
      'objects',
    );
    expect(row?.n).toBe(1);
  });

  it('only J-record-notices.send reads notices-private', async () => {
    const key = noticeListKey('body_go_live', '20270302T140000Z');
    await putTestObject('data', key, gzipSync('\n'), 'application/gzip');
    const data = await getTestBucket('data');
    for (const job of ['bundle.load', 'records.load', 'money.load', 'cleanup.retention'] as const) {
      await expect(
        getObjectBytes(guardDataBucket(data, job), key, 1000),
        job,
      ).rejects.toBeInstanceOf(PrivatePrefixError);
    }
    expect(
      (await getObjectBytes(guardDataBucket(data, 'record-notices.send'), key, 1000)).byteLength,
    ).toBeGreaterThan(0);
    // The job that reads the list may neither list nor delete there.
    await expect(
      deleteKeys(guardDataBucket(data, 'record-notices.send'), [key]),
    ).rejects.toBeInstanceOf(PrivatePrefixError);
    expect(await getTestObject('data', key)).not.toBeNull();
  });

  it('cleanup.retention may list and delete under notices-private and throws on a read', async () => {
    const key = noticeListKey('committee_listed', '20270302T140000Z');
    await putTestObject('data', key, gzipSync('\n'), 'application/gzip');
    const retention = guardDataBucket(await getTestBucket('data'), 'cleanup.retention');
    await expect(getObjectBytes(retention, key, 1000)).rejects.toBeInstanceOf(PrivatePrefixError);
    const listed: string[] = [];
    for await (const item of listKeys(retention, 'notices-private/')) {
      listed.push(item.key);
    }
    // The other private prefixes stay out of its listing of the whole bucket.
    const everything: string[] = [];
    for await (const item of listKeys(retention, '')) {
      everything.push(item.key);
    }
    expect(listed).toEqual([key, 'notices-private/fixture.txt'].sort());
    expect(everything).toContain(key);
    expect(everything.filter((each) => each.startsWith('funding-private/'))).toEqual([]);
    expect(everything.filter((each) => each.startsWith('raw/fec-filings/'))).toEqual([]);
    expect(await deleteKeys(retention, [key])).toBe(1);
    expect(await getTestObject('data', key)).toBeNull();
  });
});
