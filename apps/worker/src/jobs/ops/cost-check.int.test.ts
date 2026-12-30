import { randomUUID } from 'node:crypto';
import {
  addUsage,
  aiSpend,
  chatAttachments,
  chatSealedFiles,
  dayPeriod,
  monthPeriod,
} from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  idAt,
  insertAiSpend,
  insertConversation,
  insertMessage,
  insertRoom,
  insertRoomMessageRow,
  insertUpload,
  insertUsageCounter,
  insertUser,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Bucket } from '../../lib/storage.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { costCheckJob, createCostCheckJob } from './cost-check.ts';
import {
  AI_WORKER_ALERT_SHARE,
  STORAGE_THRESHOLD_CENTS,
  aiWorkerCostLine,
  chatAccountStorageCostLine,
  storageLine,
} from './cost-lines.ts';
import type { CostLine } from './cost-lines.ts';

const DAY_SECONDS = 86_400;

// A line that reads nothing and reports a projection over its threshold.
const fixtureOverLine: CostLine = {
  line: 'storage',
  compute: () =>
    Promise.resolve({
      line: 'storage',
      value: 700_000_000_000,
      projected: 1_050,
      threshold: STORAGE_THRESHOLD_CENTS,
      over: true,
    }),
};

// The storage line over a bucket that does not exist, so its listing fails.
const missingBucketLine: CostLine = {
  line: 'storage',
  async compute(ctx) {
    return storageLine.compute({
      ...ctx,
      storage: {
        backups: { client: ctx.storage.backups.client, bucket: 'fixture-bucket-that-is-missing' },
        media: ctx.storage.media,
        data: ctx.storage.data,
        legal: ctx.storage.legal,
      },
    });
  },
};

// pg-boss aligns throttle slots to the epoch; a run across the top of a slot may send once more.
function slotsSpanned(startedMs: number, endedMs: number, seconds: number): number {
  const slotMs = seconds * 1000;
  return Math.floor(endedMs / slotMs) - Math.floor(startedMs / slotMs) + 1;
}

describe('J-cost.check', () => {
  beforeEach(async () => {
    await getTestBucket('backups');
    await resetStorage();
  });

  it('a small bucket raises no alert', async () => {
    const bytes = new TextEncoder().encode('fixture object');
    await putTestObject('backups', 'pg/2027/03/a.dump.enc', bytes, 'application/octet-stream');
    await putTestObject('backups', 'replay/2027/03/b.json', bytes, 'application/json');
    const result = await runJob(costCheckJob, {});
    expect(result.outcome).toBe('completed');
    expect(await peekQueue('ops.alert')).toEqual([]);
    expect(
      captureLogs().lines.find((line) => line.parsed.event === 'cost.check.done')?.parsed,
    ).toMatchObject({ lines: 11, alerts: 0 });
  });

  it('the storage line sums every object of the backups bucket', async () => {
    const bytes = new TextEncoder().encode('fixture object');
    await putTestObject('backups', 'pg/2027/03/a.dump.enc', bytes, 'application/octet-stream');
    await putTestObject('backups', 'replay/2027/03/b.json', bytes, 'application/json');
    const { ctx } = await runJob(costCheckJob, {});
    expect(await storageLine.compute(ctx)).toEqual({
      line: 'storage',
      value: 2 * bytes.length,
      projected: 1,
      threshold: 1_000,
      over: false,
    });
  });

  it('an over line raises one cost_projection alert', async () => {
    const result = await runJob(createCostCheckJob([fixtureOverLine]), {});
    expect(result.outcome).toBe('completed');
    const alerts = await peekQueue('ops.alert');
    expect(alerts.map((alert) => alert.data)).toEqual([
      {
        kind: 'cost_projection',
        values: { line: 'storage', value: 700_000_000_000, projected: 1_050, threshold: 1000 },
      },
    ]);
    expect(alerts[0]?.singletonKey).toBe('cost:storage');
    expect(
      captureLogs().lines.find((line) => line.parsed.event === 'cost.check.done')?.parsed,
    ).toMatchObject({ lines: 1, alerts: 1 });
  });

  it('is idempotent', async () => {
    const job = createCostCheckJob([fixtureOverLine]);
    const started = Date.now();
    const first = await runJob(job, {});
    const second = await runJob(job, {});
    const ended = Date.now();
    expect([first.outcome, second.outcome]).toEqual(['completed', 'completed']);
    const alerts = await peekQueue('ops.alert');
    expect(alerts.length).toBeGreaterThanOrEqual(1);
    expect(alerts.length).toBeLessThanOrEqual(slotsSpanned(started, ended, DAY_SECONDS));
  });

  it('a failed bucket listing throws and sends no partial alert', async () => {
    const result = await runJob(createCostCheckJob([fixtureOverLine, missingBucketLine]), {});
    expect(result.outcome).toBe('failed');
    expect(await peekQueue('ops.alert')).toEqual([]);
  });

  // Permanent path: none. The payload is empty and a failed line is always retried.
});

// Day 10 of a 30-day month; the job reads every line against this instant.
const DAY_10 = '2027-04-10T09:50:00Z';
const HOUR_MS = 60 * 60 * 1000;

type Readings = { uploadBytes: number; month: number; day: number; signin: number };

// One upload made an hour ago with `uploadBytes`, this month's email count, and yesterday's email
// and sign-in email counts.
async function writeReadings(clock: FakeClock, readings: Readings): Promise<void> {
  const createdAt = new Date(clock.now().getTime() - HOUR_MS);
  await insertUpload(getTestDb(), {
    id: idAt(createdAt),
    createdAt,
    bytes: readings.uploadBytes,
  });
  await insertUsageCounter(getTestDb(), {
    name: 'email.month',
    period: '2027-04-01',
    count: readings.month,
  });
  await insertUsageCounter(getTestDb(), {
    name: 'email.day',
    period: '2027-04-09',
    count: readings.day,
  });
  await insertUsageCounter(getTestDb(), {
    name: 'email.signin.day',
    period: '2027-04-09',
    count: readings.signin,
  });
}

// Readings each just over its line's threshold at the default quotas (3000 and 100).
const OVER: Readings = { uploadBytes: 3_333_333_334, month: 800, day: 80, signin: 1000 };
// Readings each just under.
const UNDER: Readings = { uploadBytes: 3_333_333_333, month: 799, day: 79, signin: 999 };

// The media bucket under a name no bucket can have, so its listing fails.
async function missingMediaBucket(): Promise<Bucket> {
  const media = await getTestBucket('media');
  return { client: media.client, bucket: `${media.bucket}_gone` };
}

describe('J-cost.check, upload, email and sign-in lines', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it('alerts on each upload, email and sign-in line', async () => {
    const clock = new FakeClock(DAY_10);
    await writeReadings(clock, OVER);
    const result = await runJob(costCheckJob, {}, { clock });
    expect(result.outcome).toBe('completed');
    const alerts = await peekQueue('ops.alert');
    expect(alerts.map((alert) => ({ data: alert.data, key: alert.singletonKey }))).toEqual([
      {
        data: {
          kind: 'cost_projection',
          values: {
            line: 'upload_growth',
            value: 3_333_333_334,
            projected: 100_000_000_020,
            threshold: 100_000_000_000,
          },
        },
        key: 'cost:upload_growth',
      },
      {
        // 800 on day 10 of 30 projects 2,400, at 80% of 3,000.
        data: {
          kind: 'cost_projection',
          values: { line: 'email_month', value: 800, projected: 2400, threshold: 2400 },
        },
        key: 'cost:email_month',
      },
      {
        data: {
          kind: 'cost_projection',
          values: { line: 'email_day', value: 80, projected: 80, threshold: 80 },
        },
        key: 'cost:email_day',
      },
      {
        data: {
          kind: 'cost_projection',
          values: { line: 'signin_ceiling', value: 1000, projected: 1000, threshold: 1000 },
        },
        key: 'cost:signin_ceiling',
      },
    ]);
    expect(
      captureLogs().lines.find((line) => line.parsed.event === 'cost.check.done')?.parsed,
    ).toMatchObject({ lines: 11, alerts: 4 });
  });

  it('stays quiet under the thresholds', async () => {
    const clock = new FakeClock(DAY_10);
    await writeReadings(clock, UNDER);
    const result = await runJob(costCheckJob, {}, { clock });
    expect(result.outcome).toBe('completed');
    expect(await peekQueue('ops.alert')).toEqual([]);
  });

  it('counts only the uploads of the last 24 hours', async () => {
    const clock = new FakeClock(DAY_10);
    const createdAt = new Date(clock.now().getTime() - 25 * HOUR_MS);
    await insertUpload(getTestDb(), { id: idAt(createdAt), createdAt, bytes: 10_000_000_000 });
    const result = await runJob(costCheckJob, {}, { clock });
    expect(result.outcome).toBe('completed');
    expect(await peekQueue('ops.alert')).toEqual([]);
  });

  it('turns the daily email line off at quota 0', async () => {
    const clock = new FakeClock(DAY_10);
    await writeReadings(clock, { ...UNDER, day: 500 });
    const result = await runJob(costCheckJob, {}, { clock, env: { EMAIL_DAILY_QUOTA: 0 } });
    expect(result.outcome).toBe('completed');
    expect(await peekQueue('ops.alert')).toEqual([]);

    // The same count alerts at the default quota.
    const counted = await runJob(costCheckJob, {}, { clock });
    expect(counted.outcome).toBe('completed');
    expect((await peekQueue('ops.alert')).map((alert) => alert.singletonKey)).toEqual([
      'cost:email_day',
    ]);
  });

  it('reads the quotas from the environment', async () => {
    const clock = new FakeClock(DAY_10);
    await writeReadings(clock, UNDER);
    // 79 a day is 80% of a quota of 98.75; 799 projects 2,397, 80% of 2,996.25.
    const result = await runJob(
      costCheckJob,
      {},
      {
        clock,
        env: { EMAIL_MONTHLY_QUOTA: 2_996, EMAIL_DAILY_QUOTA: 98 },
      },
    );
    expect(result.outcome).toBe('completed');
    expect((await peekQueue('ops.alert')).map((alert) => alert.singletonKey)).toEqual([
      'cost:email_month',
      'cost:email_day',
    ]);
  });

  it('counts the media bucket in storage', async () => {
    const bytes = new TextEncoder().encode('fixture object');
    await putTestObject('backups', 'pg/2027/04/a.dump.enc', bytes, 'application/octet-stream');
    const { ctx } = await runJob(costCheckJob, {});
    const backupsOnly = await storageLine.compute(ctx);
    expect(backupsOnly.value).toBe(bytes.length);

    await putTestObject('media', 'avatars/fixture/a/small.webp', bytes, 'image/webp');
    await putTestObject('media', 'exports/fixture/b.json', bytes, 'application/json');
    const withMedia = await storageLine.compute(ctx);
    expect(withMedia).toEqual({
      line: 'storage',
      value: 3 * bytes.length,
      projected: 1,
      threshold: 1_000,
      over: false,
    });
  });

  it('sends no partial alert when a listing fails', async () => {
    const clock = new FakeClock(DAY_10);
    await writeReadings(clock, OVER);
    const result = await runJob(costCheckJob, {}, { clock, media: await missingMediaBucket() });
    expect(result.outcome).toBe('failed');
    expect(await peekQueue('ops.alert')).toEqual([]);
  });
});

// The data bucket under a name no bucket can have, so its listing fails.
async function missingDataBucket(): Promise<Bucket> {
  const data = await getTestBucket('data');
  return { client: data.client, bucket: `${data.bucket}_gone` };
}

// This month's and yesterday's geocoding counters, as the address proxy writes them.
async function writeGeocoding(clock: FakeClock, month: number, yesterday: number): Promise<void> {
  const now = clock.now();
  await addUsage(getTestDb(), 'geo.month', monthPeriod(now), month);
  await addUsage(
    getTestDb(),
    'geo.day',
    dayPeriod(new Date(now.getTime() - DAY_SECONDS * 1000)),
    yesterday,
  );
}

describe('J-cost.check, geocoding lines and the data bucket', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it('alerts on the geocoding lines', async () => {
    // 70,000 this month projects at least 70,000 on any day, over 80% of 85,000 (68,000); 2,240
    // yesterday is 80% of 2,800.
    const clock = new FakeClock();
    await writeGeocoding(clock, 70_000, 2_240);
    const result = await runJob(costCheckJob, {}, { clock });
    expect(result.outcome).toBe('completed');
    const alerts = await peekQueue('ops.alert');
    expect(alerts.map((alert) => alert.singletonKey)).toEqual([
      'cost:geocoding',
      'cost:geocoding_day',
    ]);
    expect(alerts[0]?.data).toMatchObject({
      kind: 'cost_projection',
      values: { line: 'geocoding', value: 70_000, threshold: 68_000 },
    });
    expect(alerts[1]?.data).toEqual({
      kind: 'cost_projection',
      values: { line: 'geocoding_day', value: 2_240, projected: 2_240, threshold: 2_240 },
    });
  });

  it('reads the geocoding caps from the environment', async () => {
    const clock = new FakeClock(DAY_10);
    // 2,240 a day is under 80% of a cap of 2,801 (2,240.8); 22,666 projects 67,998, over 80% of
    // 84,997 (67,997.6).
    await writeGeocoding(clock, 22_666, 2_240);
    const result = await runJob(
      costCheckJob,
      {},
      { clock, env: { GEO_MONTHLY_CAP: 84_997, GEO_DAILY_CAP: 2_801 } },
    );
    expect(result.outcome).toBe('completed');
    expect((await peekQueue('ops.alert')).map((alert) => alert.singletonKey)).toEqual([
      'cost:geocoding',
    ]);
  });

  it('no geocoding alert without counters', async () => {
    const result = await runJob(costCheckJob, {}, { clock: new FakeClock(DAY_10) });
    expect(result.outcome).toBe('completed');
    const keys = (await peekQueue('ops.alert')).map((alert) => alert.singletonKey);
    expect(keys).not.toContain('cost:geocoding');
    expect(keys).not.toContain('cost:geocoding_day');
  });

  it('counts the data bucket in storage', async () => {
    const bytes = new TextEncoder().encode('fixture object');
    await putTestObject('backups', 'pg/2027/04/a.dump.enc', bytes, 'application/octet-stream');
    const { ctx } = await runJob(costCheckJob, {});
    expect((await storageLine.compute(ctx)).value).toBe(bytes.length);

    await putTestObject(
      'data',
      'bundles/20270101T000000Z-full/manifest.json',
      bytes,
      'application/json',
    );
    await putTestObject(
      'data',
      'field-reports/2027-01-01/fixture.ndjson.gz',
      bytes,
      'application/gzip',
    );
    expect(await storageLine.compute(ctx)).toEqual({
      line: 'storage',
      value: 3 * bytes.length,
      projected: 1,
      threshold: 1_000,
      over: false,
    });
  });

  it('sends no partial alert when the data listing fails', async () => {
    const clock = new FakeClock(DAY_10);
    await writeGeocoding(clock, 70_000, 2_240);
    const result = await runJob(
      costCheckJob,
      {},
      { clock, storage: { data: await missingDataBucket() } },
    );
    expect(result.outcome).toBe('failed');
    expect(await peekQueue('ops.alert')).toEqual([]);
  });
});

describe('J-cost.check, the tile build line', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it('alerts on the tile_builds line', async () => {
    const clock = new FakeClock(DAY_10);
    const yesterday = dayPeriod(new Date(clock.now().getTime() - DAY_SECONDS * 1000));
    await insertUsageCounter(getTestDb(), {
      name: 'tiles.build.day',
      period: yesterday,
      count: 50_001,
    });
    const result = await runJob(costCheckJob, {}, { clock });
    expect(result.outcome).toBe('completed');
    const alerts = (await peekQueue('ops.alert')).filter(
      (alert) => alert.singletonKey === 'cost:tile_builds',
    );
    expect(alerts.map((alert) => alert.data)).toEqual([
      {
        kind: 'cost_projection',
        values: { line: 'tile_builds', value: 50_001, projected: 50_001, threshold: 50_000 },
      },
    ]);
  });

  it("today's builds do not count", async () => {
    const clock = new FakeClock(DAY_10);
    await insertUsageCounter(getTestDb(), {
      name: 'tiles.build.day',
      period: dayPeriod(clock.now()),
      count: 60_000,
    });
    const result = await runJob(costCheckJob, {}, { clock });
    expect(result.outcome).toBe('completed');
    const keys = (await peekQueue('ops.alert')).map((alert) => alert.singletonKey);
    expect(keys).not.toContain('cost:tile_builds');
  });

  it('50,000 builds yesterday raise no alert', async () => {
    const clock = new FakeClock(DAY_10);
    await insertUsageCounter(getTestDb(), {
      name: 'tiles.build.day',
      period: dayPeriod(new Date(clock.now().getTime() - DAY_SECONDS * 1000)),
      count: 50_000,
    });
    expect((await runJob(costCheckJob, {}, { clock })).outcome).toBe('completed');
    const keys = (await peekQueue('ops.alert')).map((alert) => alert.singletonKey);
    expect(keys).not.toContain('cost:tile_builds');
  });
});

// This month's (April 2027) screening spend: a settled row counts its cost, an unsettled one its
// reservation, and a March row counts nothing.
async function writeAiSpend(settledMicroUsd: number, reservedMicroUsd: number): Promise<void> {
  const db = getTestDb();
  await insertAiSpend(db, {
    month: '2027-04-01',
    settled: true,
    reservedMicroUsd: settledMicroUsd,
  });
  // Settled below its reservation: the cost counts, not the reservation.
  const below = await insertAiSpend(db, { month: '2027-04-01', reservedMicroUsd: 900_000 });
  await db
    .update(aiSpend)
    .set({ costMicroUsd: 0, settledAt: new Date('2027-04-09T00:00:00Z') })
    .where(eq(aiSpend.id, below.id));
  if (reservedMicroUsd > 0) {
    await insertAiSpend(db, { month: '2027-04-01', reservedMicroUsd });
  }
  await insertAiSpend(db, { month: '2027-03-01', settled: true, reservedMicroUsd: 50_000_000 });
}

describe('J-cost.check, the worker AI line', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it('ai_worker just under and just over 80% of AI_BUDGET_USD', async () => {
    const clock = new FakeClock(DAY_10);
    // AI_BUDGET_USD=8 puts the threshold at $6.40. 2,133,333 micro-USD on day 10 of 30 projects
    // 6,399,999, just under it.
    await writeAiSpend(2_000_000, 133_333);
    expect((await runJob(costCheckJob, {}, { clock })).outcome).toBe('completed');
    expect(await peekQueue('ops.alert')).toEqual([]);

    // One micro-dollar more projects 6,400,002, just over.
    await insertAiSpend(getTestDb(), { month: '2027-04-01', reservedMicroUsd: 1 });
    expect((await runJob(costCheckJob, {}, { clock })).outcome).toBe('completed');
    const alerts = await peekQueue('ops.alert');
    expect(alerts.map((alert) => ({ data: alert.data, key: alert.singletonKey }))).toEqual([
      {
        // The values are dollars rounded to cents.
        data: {
          kind: 'cost_projection',
          values: { line: 'ai_worker', value: 2.13, projected: 6.4, threshold: 6.4 },
        },
        key: 'cost:ai_worker',
      },
    ]);
  });

  it('a month with 10 of 30 days elapsed projects × 3', async () => {
    const clock = new FakeClock(DAY_10);
    await writeAiSpend(3_000_000, 0);
    const { ctx } = await runJob(costCheckJob, {}, { clock });
    expect(await aiWorkerCostLine.compute(ctx)).toEqual({
      line: 'ai_worker',
      value: 3,
      projected: 9,
      threshold: 6.4,
      over: true,
    });
    expect(AI_WORKER_ALERT_SHARE).toBe(0.8);
  });

  it('ai_worker is skipped without a budget', async () => {
    const clock = new FakeClock(DAY_10);
    await writeAiSpend(50_000_000, 50_000_000);
    // 800 emails on day 10 of 30 project 2,400, 80% of the default 3,000.
    await insertUsageCounter(getTestDb(), {
      name: 'email.month',
      period: '2027-04-01',
      count: 800,
    });

    const result = await runJob(
      costCheckJob,
      {},
      { clock, env: { AI_BUDGET_USD: null, aiBudgetMicroUsd: null } },
    );

    expect(result.outcome).toBe('completed');
    const lines = (await peekQueue('ops.alert')).map(
      (alert) => (alert.data as { values: { line: string } }).values.line,
    );
    expect(lines).not.toContain('ai_worker');
    // Every other line still runs: the email line alerts.
    expect(lines).toEqual(['email_month']);
    const skipped = captureLogs().lines.filter(
      (line) => line.parsed.event === 'cost.check.line_skipped',
    );
    expect(skipped.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ level: 'debug', line: 'ai_worker', reason: 'no_budget' }),
    ]);
    expect(
      captureLogs().lines.find((line) => line.parsed.event === 'cost.check.done')?.parsed,
    ).toMatchObject({ lines: 10, alerts: 1 });
  });
});

describe('J-cost.check, the lines of what chats store', () => {
  const GB = 1_000_000_000;

  async function store(messageId: string, sizeBytes: number, gone = false): Promise<void> {
    await getTestDb()
      .insert(chatAttachments)
      .values({
        id: newId(),
        roomMessageId: messageId,
        kind: 'file',
        state: 'ready',
        objectKey: `chats/${newId()}/file`,
        name: 'fixture-secret.pdf',
        contentType: 'application/pdf',
        sizeBytes,
        objectDeletedAt: gone ? new Date() : null,
      });
  }

  it('names the account that stores the most, and nothing of what it sent', async () => {
    const db = getTestDb();
    const [one, two] = [(await insertUser(db)).id, (await insertUser(db)).id];
    const room = await insertRoom(db, { members: [one, two] });
    const sent = async (senderId: string | null): Promise<string> =>
      (await insertRoomMessageRow(db, { roomId: room.id, senderId })).id;
    await store(await sent(one), 2 * GB);
    // Whose account is gone counts in all, for nobody. What was deleted counts nowhere.
    await store(await sent(null), 197 * GB);
    // An encrypted file counts until its object is gone.
    await db.insert(chatSealedFiles).values({
      id: randomUUID(),
      state: 'gone',
      objectKey: `sealed/${randomUUID()}`,
      sealedBytes: GB,
    });
    await store(await sent(two), 50 * GB, true);
    expect((await runJob(costCheckJob, {})).outcome).toBe('completed');
    expect(await peekQueue('ops.alert')).toEqual([]);

    await store(await sent(one), 1);
    await store(await sent(two), 3 * GB);
    expect((await runJob(costCheckJob, {})).outcome).toBe('completed');
    expect((await peekQueue('ops.alert')).map((alert) => alert.data)).toEqual([
      {
        kind: 'cost_projection',
        values: {
          line: 'chat_storage',
          value: 203 * GB + 1,
          projected: 203 * GB + 1,
          threshold: 200 * GB,
        },
      },
      {
        kind: 'cost_projection',
        values: {
          line: 'chat_account_storage',
          value: 3 * GB,
          projected: 3 * GB,
          threshold: 2 * GB,
          userId: two,
          accounts: 2,
        },
      },
    ]);
    expect(captureLogs().lines.some((line) => line.raw.includes('secret'))).toBe(false);
  });

  it('counts what an account sent in direct messages with it', async () => {
    const db = getTestDb();
    const conversation = await insertConversation(db);
    const message = await insertMessage(db, {
      conversationId: conversation.id,
      senderId: conversation.userA,
    });
    await db.insert(chatAttachments).values({
      id: newId(),
      messageId: message.id,
      kind: 'video',
      state: 'ready',
      objectKey: `chats/${newId()}/720.mp4`,
      contentType: 'video/mp4',
      sizeBytes: 5 * GB,
    });
    const { ctx } = await runJob(costCheckJob, {});
    expect(await chatAccountStorageCostLine.compute(ctx)).toMatchObject({
      value: 5 * GB,
      over: true,
      more: { userId: conversation.userA, accounts: 1 },
    });
  });
});
