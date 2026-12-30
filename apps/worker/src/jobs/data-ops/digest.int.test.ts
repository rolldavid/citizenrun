import { appFlags, dataOwnerUploads, ingestSnapshot, insertRunRecords } from '@citizenrun/db';
import { captureLogs, getTestDb, insertUser } from '@citizenrun/db/testing';
import { JOB_PAYLOADS, newId } from '@citizenrun/shared';
import type { Blocker, JobPayload, OpsSnapshot, RunRecord } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { CaptureMailer } from '../../testing/fakes/mailer.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import {
  fixtureBlocker,
  fixtureRunRecord,
  fixtureSchedule,
  fixtureSnapshot,
} from './data-ops.fixtures.ts';
import { dataOpsDigest, digestLine } from './digest.ts';

// Monday 13:05 UTC; the week starts Monday 2027-01-04 at 13:05.
const NOW = new Date('2027-01-11T13:05:00.000Z');
const LINK = 'https://admin.example.test/admin/data';

function at(iso: string): Date {
  return new Date(iso);
}

async function ingest(generatedAt: Date, parts: Parameters<typeof fixtureSnapshot>[1]) {
  await getTestDb().transaction((tx) =>
    ingestSnapshot(tx, fixtureSnapshot(generatedAt, parts), generatedAt),
  );
}

const OWNER_ITEMS: Blocker[] = [1, 2, 3, 4, 5, 6, 7].map((n) =>
  fixtureBlocker(`owner_file:zz-item${String(n)}`, { title: `Fixture item ${String(n)}` }),
);

function ownerSaves(savedAt: string): NonNullable<OpsSnapshot['owner_saves']> {
  return {
    version: 1,
    generated_at: '2027-01-10T10:43:00.000Z',
    previous_generated_at: null,
    new_since_previous: 1,
    saves: [
      {
        version: 1,
        save_id: 'f-0123456789abcdef01234567',
        folder: 'zz',
        name: 'fixture.pdf',
        sha256: 'a'.repeat(64),
        bytes: 10,
        content_type: 'application/pdf',
        saved_at: savedAt,
        via: 'folder',
        item_id: 'zz-item1',
        seeded: null,
        seed_error: null,
      },
    ],
    unmatched_local: [],
  };
}

async function digestPayload(): Promise<JobPayload<'ops.alert'>> {
  const jobs = await peekQueue('ops.alert');
  expect(jobs).toHaveLength(1);
  return JOB_PAYLOADS['ops.alert'].parse(jobs[0]?.data);
}

describe('J-data-ops.digest', () => {
  it("the week's lines", async () => {
    const schedule = fixtureSchedule({ crons: ['0 6 * * *'], timeout_minutes: 30 });
    await ingest(at('2027-01-03T10:43:00.000Z'), {
      blockers: [fixtureBlocker('policy:gone.example.test'), ...OWNER_ITEMS],
      schedules: [schedule],
    });
    await ingest(at('2027-01-10T10:43:00.000Z'), {
      blockers: [
        fixtureBlocker('technical:new.example.test', { state: null, title: 'Fixture new source' }),
        ...OWNER_ITEMS,
      ],
      schedules: [schedule],
      ownerSaves: ownerSaves('2027-01-09T08:00:00.000Z'),
    });
    // The daily job ran every day but 2027-01-08; on 2027-01-10 one of its two shards failed.
    const records: RunRecord[] = [];
    for (const day of ['05', '06', '07', '09', '10', '11']) {
      records.push(
        fixtureRunRecord(at(`2027-01-${day}T06:03:00.000Z`), { run_id: `fixture-run-${day}` }),
      );
    }
    records.push(
      fixtureRunRecord(at('2027-01-10T06:04:00.000Z'), {
        run_id: 'fixture-run-10',
        outcome: 'failure',
        exit_code: 1,
        error_class: 'FixtureError',
      }),
    );
    await insertRunRecords(getTestDb(), records);
    // One upload copied this week.
    await getTestDb()
      .insert(dataOwnerUploads)
      .values({
        id: newId(),
        folder: 'zz',
        fileName: 'fixture.pdf',
        contentType: 'application/pdf',
        declaredBytes: 10,
        mediaKey: `owner-saves/u-${newId()}.pdf`,
        createdAt: at('2027-01-09T09:00:00.000Z'),
        completedAt: at('2027-01-09T09:01:00.000Z'),
        copiedAt: at('2027-01-09T09:02:00.000Z'),
      });

    const clock = new FakeClock(NOW);
    const result = await runJob(dataOpsDigest, {}, { clock });
    expect(result.outcome).toBe('completed');
    const payload = await digestPayload();
    expect(payload).toEqual({
      kind: 'data_digest',
      values: {
        since: '2027-01-04',
        failures: 2,
        failure1: 'pipeline-fixture.yml · fixture: failure 2027-01-10',
        failure2: 'pipeline-fixture.yml · fixture: missed 2027-01-08',
        newBlockers: 1,
        newBlocker1: 'US · Fixture new source',
        cleared: 1,
        cleared1: 'ZZ · Fixture blocker policy:gone.example.test',
        received: 2,
        ownerOpen: 7,
        ownerEmailed: 0,
        ownerReceived: 0,
        owner1: 'ZZ · Fixture item 1',
        owner2: 'ZZ · Fixture item 2',
        owner3: 'ZZ · Fixture item 3',
        owner4: 'ZZ · Fixture item 4',
        owner5: 'ZZ · Fixture item 5',
        link: LINK,
      },
    });

    // The alert renders five owner lines and the two left out.
    const mailer = new CaptureMailer();
    await runQueued({ queues: ['ops.alert'], clock, mailer });
    expect(mailer.sent).toHaveLength(1);
    const text = mailer.sent[0]?.text ?? '';
    expect(text).toContain('Waiting on you: 7 open');
    expect(text).toContain('- ZZ · Fixture item 5\n- and 2 more');
    expect(text).not.toContain('Fixture item 6');
    expect(text).toContain(`Everything is on the Data page: ${LINK}`);

    // A second run in the same week sends nothing more.
    const again = await runJob(dataOpsDigest, {}, { clock });
    expect(again.outcome).toBe('completed');
    expect(await peekQueue('ops.alert')).toEqual([]);
    expect(
      captureLogs()
        .lines.filter((line) => line.parsed.event === 'data_ops.digest.done')
        .map((line) => line.parsed.queued),
    ).toEqual([true, false]);
  });

  it('is idempotent', async () => {
    const clock = new FakeClock(NOW);
    expect((await runJob(dataOpsDigest, {}, { clock })).outcome).toBe('completed');
    expect((await runJob(dataOpsDigest, {}, { clock, retryCount: 1 })).outcome).toBe('completed');
    expect(await peekQueue('ops.alert')).toHaveLength(1);
  });

  it('an empty week still sends, with none lines', async () => {
    const clock = new FakeClock(NOW);
    expect((await runJob(dataOpsDigest, {}, { clock })).outcome).toBe('completed');
    expect(await digestPayload()).toEqual({
      kind: 'data_digest',
      values: {
        since: '2027-01-04',
        failures: 0,
        newBlockers: 0,
        cleared: 0,
        received: 0,
        ownerOpen: 0,
        ownerEmailed: 0,
        ownerReceived: 0,
        link: LINK,
      },
    });
    const mailer = new CaptureMailer();
    await runQueued({ queues: ['ops.alert'], clock, mailer });
    expect(mailer.sent[0]?.text.match(/^Nothing new\.$/gm)).toHaveLength(5);
  });

  it('no fire is missed until scheduled runs report', async () => {
    await ingest(at('2027-01-10T10:43:00.000Z'), {
      schedules: [fixtureSchedule({ crons: ['0 6 * * *'] })],
    });
    await insertRunRecords(getTestDb(), [
      fixtureRunRecord(at('2027-01-09T06:00:00.000Z'), { trigger: 'hand' }),
    ]);
    expect((await runJob(dataOpsDigest, {}, { clock: new FakeClock(NOW) })).outcome).toBe(
      'completed',
    );
    expect((await digestPayload()).values).toMatchObject({ failures: 0 });
  });

  it('what did not run while the engine was off was not missed, and one line says so', async () => {
    await ingest(at('2027-01-10T10:43:00.000Z'), {
      schedules: [fixtureSchedule({ crons: ['0 6 * * *'], timeout_minutes: 30 })],
    });
    await insertRunRecords(getTestDb(), [fixtureRunRecord(at('2027-01-05T06:03:00.000Z'))]);
    const { id: admin } = await insertUser(getTestDb());
    const digestOf = async (
      enabled: boolean,
      changed: string,
      updatedBy: string | null = admin,
    ) => {
      await getTestDb().execute(sql`delete from pgboss.job where name = 'ops.alert'`);
      await getTestDb()
        .update(appFlags)
        .set({ enabled, updatedAt: at(changed), updatedBy })
        .where(eq(appFlags.key, 'data_engine_on'));
      const { outcome } = await runJob(dataOpsDigest, {}, { clock: new FakeClock(NOW) });
      expect(outcome).toBe('completed');
      return (await digestPayload()).values;
    };
    // Nobody has set the switch yet: whatever its row's date, all six were missed.
    expect(await digestOf(true, '2027-01-10T00:00:00.000Z', null)).toMatchObject({ failures: 6 });
    // Off since the 7th: only the 6th and the 7th were missed.
    expect(await digestOf(false, '2027-01-07T12:00:00.000Z')).toMatchObject({
      failures: 2,
      engine: 'off',
      engineSince: '2027-01-07',
    });
    // On again since the 10th: only the 10th and the 11th were missed.
    const again = await digestOf(true, '2027-01-10T00:00:00.000Z');
    expect(again).toMatchObject({ failures: 2 });
    expect(again).not.toHaveProperty('engine');
  });

  it('a long line is cut at 100 characters', () => {
    const line = digestLine(`ZZ · ${'x'.repeat(150)}`);
    expect(line).toHaveLength(100);
    expect(line.endsWith('…')).toBe(true);
    expect(digestLine('ZZ · short')).toBe('ZZ · short');
  });
});
