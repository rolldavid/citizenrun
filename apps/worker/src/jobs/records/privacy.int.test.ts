import { gunzipSync } from 'node:zlib';
import {
  MONEY_LOAD_NOW,
  baseMoneyRows,
  buildMoneyFixture,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertMoneyWorld,
  insertRecordOverride,
  insertRecordReport,
  insertUser,
  listTestKeys,
  putMoneyFixture,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { JobName, JobPayload } from '@citizenrun/shared';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Bucket } from '../../lib/storage.ts';
import { runJob } from '../../testing/job.ts';
import type { JobDefinition } from '../types.ts';
import { moneyLoad } from './money-load.ts';
import { MONEY_POINTER_KEY, moneyPoll } from './money-poll.ts';
import { RECORD_OVERRIDES_KEY, recordOverridesExport } from './record-overrides-export.ts';
import { RECORD_REPORTS_PREFIX, recordReportsExport } from './record-reports-export.ts';

// TEST-money-privacy, the worker file (INV-86): the money and dispute jobs read, list and write
// nothing under the private prefixes of the data bucket, and the dispute exports carry no user id,
// note or requester detail. J-record-reports.sla joins this file when it is built.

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
