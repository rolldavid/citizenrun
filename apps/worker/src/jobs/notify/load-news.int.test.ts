import { follows, notifications } from '@citizenrun/db';
import {
  getTestDb,
  insertBundleChange,
  insertDataBundle,
  insertFollow,
  insertJurisdiction,
  insertMeasure,
  insertMeasureVersion,
  insertMemberVote,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRecordBody,
  insertResult,
  insertRollCall,
  insertUser,
} from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import type * as Batching from './batching.ts';
import { notifyEvent } from './event.ts';

// The news of a load for more followers than one job tells: the rest goes on in jobs of its own.

vi.mock('./batching.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Batching>()),
  NOTIFY_BATCH_SIZE: 2,
  LOAD_NEWS_PAGES: 2,
}));

const NOW = '2026-12-09T15:00:00.000Z';
const db = () => getTestDb();
const clock = () => new FakeClock(NOW);

beforeEach(async () => {
  await db().execute(
    sql`update app_flags set enabled = true where key in ('activity_reader_on', 'records_on')`,
  );
});

async function office() {
  const place = await insertJurisdiction(db(), { state: 'ZZ', timezone: 'America/New_York' });
  return insertOffice(db(), {
    jurisdictionId: place.id,
    state: 'ZZ',
    officeTypeId: 'us-house',
  });
}

async function followers(count: number, targetType: 'office' | 'person', targetId: string) {
  const ids: string[] = [];
  for (let n = 0; n < count; n += 1) {
    const { id } = await insertUser(db());
    await insertFollow(db(), { followerId: id, targetType, targetId });
    ids.push(id);
  }
  return ids;
}

async function told(): Promise<string[]> {
  const rows = await db().select({ userId: notifications.userId }).from(notifications);
  return rows.map((row) => row.userId);
}

/** Two offices of a body, whose holders voted, with followers of each and of the first holder. */
async function votes() {
  const body = await insertRecordBody(db(), {
    congress: 'us-house',
    stage: 'listed',
    listedOn: '2026-01-05',
  });
  const measure = await insertMeasure(db(), { bodyId: body.id });
  const version = await insertMeasureVersion(db(), { measure });
  const rollCall = await insertRollCall(db(), { body, measure, version, voteDate: '2026-12-01' });
  const all: string[] = [];
  for (const count of [5, 3]) {
    const { id: officeId } = await office();
    const person = await insertPerson(db(), { name: 'Fixture Holder' });
    await insertOfficeholder(db(), { personId: person.id, officeId });
    await insertMemberVote(db(), {
      rollCall: { id: rollCall.id, measureVersionId: version.id },
      person,
      option: 'yes',
    });
    all.push(...(await followers(count, 'office', officeId)));
    all.push(...(await followers(3, 'person', person.id)));
  }
  const bundle = await insertDataBundle(db(), {
    kind: 'records',
    status: 'loaded',
    stats: { new_roll_calls: { 'us-house': [rollCall.id] } },
  });
  const event = { event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' } as const;
  return { event, all };
}

/** A certified result of an office with seven followers. */
async function result() {
  const before = await office();
  const { id: officeId } = await office();
  const row = { electionDate: '2026-11-03', certified: true, sourceUrl: 'https://a.example.test/' };
  await insertResult(db(), { ...row, officeId: before.id, electionDate: '2024-11-05' });
  await insertDataBundle(db(), { loadedAt: new Date('2026-12-01T09:00:00.000Z') });
  const bundle = await insertDataBundle(db(), { loadedAt: new Date('2026-12-09T09:00:00.000Z') });
  const { id } = await insertResult(db(), { ...row, officeId });
  await insertBundleChange(db(), {
    bundleId: bundle.id,
    tableName: 'results',
    rowKey: { id },
    op: 'insert',
    before: null,
  });
  const all = await followers(7, 'office', officeId);
  return { event: { event: 'office_news', bundleId: bundle.id } as const, all };
}

async function run(event: JobPayload<'notify.event'>) {
  const { outcome, error } = await runJob(notifyEvent, event, { clock: clock() });
  expect(outcome, String(error)).toBe('completed');
}

describe('the news of a load for many followers', () => {
  it.each([
    ['votes', votes],
    ['certified results', result],
  ] as const)('%s are told by several jobs, to each follower once', async (_, scene) => {
    const { event, all } = await scene();
    await run(event);
    const first = await told();
    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBeLessThanOrEqual(4);
    // A second run of the job starts no second walk.
    await run(event);
    const [rest, ...more] = await peekQueue('notify.walk');
    expect(more).toEqual([]);
    for (const id of all) {
      expect(JSON.stringify(rest?.data)).not.toContain(id);
    }
    const jobs = await runQueued({ queues: ['notify.walk'], clock: clock() });
    expect(jobs.length).toBeGreaterThan(0);
    expect(jobs.map((job) => job.outcome)).toEqual(jobs.map(() => 'completed'));
    expect((await told()).sort()).toEqual([...all].sort());
  });

  it('who unfollowed before their turn is not told', async () => {
    const { event, all } = await result();
    await run(event);
    const late = all.at(-1) ?? '';
    await db().delete(follows).where(eq(follows.followerId, late));
    await runQueued({ queues: ['notify.walk'], clock: clock() });
    expect((await told()).sort()).toEqual(all.slice(0, -1).sort());
  });

  it('nothing goes on after the load was taken back', async () => {
    const { event } = await votes();
    await run(event);
    const before = await told();
    await db().execute(
      sql`update data_bundles set status = 'reverted' where id = ${event.bundleId}`,
    );
    await runQueued({ queues: ['notify.walk'], clock: clock() });
    expect(await told()).toEqual(before);
  });
});
