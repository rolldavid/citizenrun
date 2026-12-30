import { bundleChanges, notifications } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertCandidacy,
  insertDataBundle,
  insertDeclaration,
  insertElection,
  insertFollow,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertPersonMerge,
  insertUser,
} from '@citizenrun/db/testing';
import type { CandidacyStatus } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { asc, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { activityRead } from './read.ts';
import { readChangePage } from './status-changes.ts';

// J-activity.read (D-1180): what a load changed in candidacies somebody follows becomes one notice for
// each person who follows the office, the candidate or both, and none is told twice or told of what a
// list never said.

const START = new Date('2027-03-02T15:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let now = START;

beforeEach(async () => {
  now = START;
  await setReader(true);
});

async function setReader(enabled: boolean): Promise<void> {
  await getTestDb().execute(
    sql`update app_flags set enabled = ${enabled} where key = 'activity_reader_on'`,
  );
}

type Step = { status: CandidacyStatus; absent?: true };

const filed: Step = { status: 'filed' };
const withdrawn: Step = { status: 'withdrawn' };

async function contest(electionDate = '2027-11-02') {
  const db = getTestDb();
  const place = await insertJurisdiction(db, { name: 'Fixture County', state: 'ZZ' });
  const office = await insertOffice(db, { jurisdictionId: place.id, state: 'ZZ' });
  const election = await insertElection(db, { officeId: office.id, electionDate });
  return { officeId: office.id, electionId: election.id };
}

async function candidate(electionId: string, input: { personId?: string; party?: string } = {}) {
  const db = getTestDb();
  const personId = input.personId ?? (await insertPerson(db, { name: 'Fixture Candidate' })).id;
  const candidacy = await insertCandidacy(db, {
    personId,
    electionId,
    party: input.party ?? null,
    status: 'filed',
    statusHistory: [step(filed)],
  });
  return { id: candidacy.id, personId };
}

function step({ status, absent }: Step) {
  return { status, on: '2027-03-01', source_url: null, ...(absent && { absent }) };
}

async function history(candidacyId: string): Promise<Record<string, unknown>[]> {
  const [row] = await getTestDb().execute<{ history: Record<string, unknown>[] }>(
    sql`select status_history as history from candidacies where id = ${candidacyId}::uuid`,
    'objects',
  );
  return row?.history ?? [];
}

/** A load whose match takes each candidacy one step on, as the match writes it. */
async function load(
  changes: readonly (readonly [candidacyId: string, next: Step])[],
  bundleId?: string,
): Promise<string> {
  const db = getTestDb();
  const id = bundleId ?? (await insertDataBundle(db, { kind: 'filings', status: 'loaded' })).id;
  await db.execute(
    sql`update data_bundles
        set status = 'loaded', stats = jsonb_build_object('matched_at', ${now.toISOString()}::text)
        where id = ${id}::uuid`,
  );
  for (const [candidacyId, next] of changes) {
    const before = await history(candidacyId);
    const last = before.at(-1);
    const kept = last?.['absent'] === true ? before.slice(0, -1) : before;
    const after = kept.at(-1)?.['status'] === next.status ? kept : [...kept, step(next)];
    await db.insert(bundleChanges).values({
      bundleId: id,
      tableName: 'candidacies',
      rowKey: { id: candidacyId },
      op: 'update',
      before: { status: last?.['status'], status_history: before },
    });
    await db.execute(
      sql`update candidacies set status = ${next.status}, status_history = ${JSON.stringify(after)}::jsonb
          where id = ${candidacyId}::uuid`,
    );
  }
  return id;
}

async function takeBack(bundleId: string): Promise<void> {
  const db = getTestDb();
  await db.execute(
    sql`update candidacies c set status = b.before ->> 'status', status_history = b.before -> 'status_history'
        from bundle_changes b
        where b.bundle_id = ${bundleId}::uuid and c.id = (b.row_key ->> 'id')::uuid`,
  );
  await db.execute(sql`delete from bundle_changes where bundle_id = ${bundleId}::uuid`);
  await db.execute(
    sql`update data_bundles set status = 'reverted', stats = '{}'::jsonb where id = ${bundleId}::uuid`,
  );
}

async function read() {
  const result = await runJob(activityRead, {}, { clock: new FakeClock(now) });
  expect(result.outcome, String(result.error)).toBe('completed');
}

/** An hour later: the reader, then every notice and every page of followers it gave. */
async function tell() {
  now = new Date(now.getTime() + HOUR);
  await read();
  await runQueued({ queues: ['notify.event', 'notify.walk'], clock: new FakeClock(now) });
}

async function follower(targetType: 'office' | 'person', ...targetIds: string[]): Promise<string> {
  const user = await insertUser(getTestDb());
  for (const targetId of targetIds) {
    await insertFollow(getTestDb(), { followerId: user.id, targetType, targetId });
  }
  return user.id;
}

/** What each user was told, oldest first. */
async function told(userId: string): Promise<string[]> {
  const found = await getTestDb()
    .select({ userId: notifications.userId, target: notifications.target })
    .from(notifications)
    .orderBy(asc(notifications.createdAt), asc(notifications.id));
  return found
    .filter((row) => row.userId === userId)
    .map((row) => (row.target as { news?: string }).news ?? 'other');
}

async function readsOnFile(): Promise<{ done: boolean }[]> {
  return getTestDb().execute<{ done: boolean }>(
    sql`select done_at is not null as done from activity_reads`,
    'objects',
  );
}

describe('the reader', () => {
  it('reads nothing while its switch is off', async () => {
    await setReader(false);
    const { officeId, electionId } = await contest();
    const { id } = await candidate(electionId);
    const fan = await follower('office', officeId);
    await load([[id, withdrawn]]);
    await tell();
    expect(await told(fan)).toEqual([]);
    expect(await readsOnFile()).toEqual([]);
  });

  it('starts silently: what was on file before its first run is told to nobody', async () => {
    const { officeId, electionId } = await contest();
    const { id } = await candidate(electionId);
    const fan = await follower('office', officeId);
    await load([[id, withdrawn]]);
    await tell();
    await tell();
    expect(await told(fan)).toEqual([]);
    expect(await readsOnFile()).toEqual([{ done: true }]);
    await load([[id, filed]]);
    await tell();
    expect(await told(fan)).toEqual(['again']);
  });
});

describe('once it has started', () => {
  beforeEach(async () => {
    await load([]);
    await tell();
  });

  it('tells followers of the office, of the person and of both once each, and who runs for the office', async () => {
    const { officeId, electionId } = await contest();
    const { id, personId } = await candidate(electionId);
    const ofOffice = await follower('office', officeId);
    const ofPerson = await follower('person', personId);
    const ofBoth = await follower('office', officeId);
    await insertFollow(getTestDb(), {
      followerId: ofBoth,
      targetType: 'person',
      targetId: personId,
    });
    const runner = (await insertUser(getTestDb())).id;
    await insertDeclaration(getTestDb(), { userId: runner, officeId });
    const stranger = await follower('office');
    await load([[id, withdrawn]]);
    await tell();
    for (const user of [ofOffice, ofPerson, ofBoth, runner]) {
      expect(await told(user)).toEqual(['withdrawn']);
    }
    expect(await told(stranger)).toEqual([]);
    // Nothing on file says which way a notice came.
    const rows = await getTestDb().select().from(notifications);
    expect(new Set(rows.map((row) => JSON.stringify([row.target, row.dedupeKey]))).size).toBe(1);
  });

  it.each(['qualified', 'on_ballot', 'advanced'] as const)(
    'tells of "%s" only who follows the person',
    async (status) => {
      const { officeId, electionId } = await contest();
      const { id, personId } = await candidate(electionId);
      const ofOffice = await follower('office', officeId);
      const ofPerson = await follower('person', personId);
      await load([[id, { status }]]);
      await tell();
      expect(await told(ofOffice)).toEqual([]);
      expect(await told(ofPerson)).toEqual([status]);
    },
  );

  it('sends no event for a list of a whole ballot that nobody follows a person of', async () => {
    const { officeId, electionId } = await contest();
    await follower('office', officeId);
    const { id } = await candidate(electionId);
    await load([[id, { status: 'on_ballot' }]]);
    now = new Date(now.getTime() + HOUR);
    await read();
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it('tells of a withdrawal, a return and a second withdrawal, and never twice of one', async () => {
    const { officeId, electionId } = await contest();
    const { id } = await candidate(electionId);
    const fan = await follower('office', officeId);
    for (const next of [withdrawn, filed, withdrawn]) {
      await load([[id, next]]);
      await tell();
    }
    expect(await told(fan)).toEqual(['withdrawn', 'again', 'withdrawn']);
    const keys = await getTestDb().select({ key: notifications.dedupeKey }).from(notifications);
    expect(keys.map((row) => row.key).sort()).toEqual([
      `candidacy:${id}:again:1`,
      `candidacy:${id}:withdrawn:1`,
      `candidacy:${id}:withdrawn:2`,
    ]);
    // Read once more, and an edition later that says the same.
    await tell();
    await load([[id, withdrawn]]);
    await tell();
    expect(await told(fan)).toHaveLength(3);
  });

  it('says nothing of an absence, and tells of the withdrawal once a list states it', async () => {
    const { officeId, electionId } = await contest();
    const { id } = await candidate(electionId);
    const fan = await follower('office', officeId);
    await load([[id, { status: 'withdrawn', absent: true }]]);
    await tell();
    expect(await told(fan)).toEqual([]);
    await load([[id, filed]]); // On the list again: they never left.
    await tell();
    expect(await told(fan)).toEqual([]);
    await load([[id, { status: 'withdrawn', absent: true }]]);
    await tell();
    await load([[id, withdrawn]]);
    await tell();
    expect(await told(fan)).toEqual(['withdrawn']);
  });

  it('who withdraws from one party line and stands on another has not left the race', async () => {
    const { officeId, electionId } = await contest();
    const one = await candidate(electionId, { party: 'democratic' });
    const two = await candidate(electionId, { party: 'green', personId: one.personId });
    const fan = await follower('office', officeId);
    await load([[one.id, withdrawn]]);
    await tell();
    expect(await told(fan)).toEqual([]);
    await load([[two.id, withdrawn]]);
    await tell();
    expect(await told(fan)).toEqual(['withdrawn']);
  });

  it('a change of both party lines in one load is one notice', async () => {
    const { officeId, electionId } = await contest();
    const one = await candidate(electionId, { party: 'democratic' });
    const two = await candidate(electionId, { party: 'green', personId: one.personId });
    const fan = await follower('office', officeId);
    await load([
      [one.id, withdrawn],
      [two.id, withdrawn],
    ]);
    await tell();
    expect(await told(fan)).toEqual(['withdrawn']);
  });

  it('is idempotent', async () => {
    const { officeId, electionId } = await contest();
    const { id } = await candidate(electionId);
    const fan = await follower('office', officeId);
    await load([[id, withdrawn]]);
    now = new Date(now.getTime() + HOUR);
    // Twice before anything is sent, and twice after.
    await read();
    await read();
    await runQueued({ queues: ['notify.event', 'notify.walk'], clock: new FakeClock(now) });
    await tell();
    await tell();
    expect(await told(fan)).toEqual(['withdrawn']);
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it('a load taken back and loaded again tells once', async () => {
    const { officeId, electionId } = await contest();
    const { id } = await candidate(electionId);
    const fan = await follower('office', officeId);
    const bundle = await load([[id, withdrawn]]);
    await tell();
    await takeBack(bundle);
    await tell();
    await load([[id, withdrawn]], bundle);
    await tell();
    expect(await told(fan)).toEqual(['withdrawn']);
  });

  it('a load taken back before it was read, and loaded again later, is told then', async () => {
    const { officeId, electionId } = await contest();
    const { id } = await candidate(electionId);
    const fan = await follower('office', officeId);
    const bundle = await load([[id, withdrawn]]);
    await takeBack(bundle);
    await tell();
    expect(await told(fan)).toEqual([]);
    await load([[id, withdrawn]], bundle);
    await tell();
    expect(await told(fan)).toEqual(['withdrawn']);
  });

  it('a load taken back between the reading and the sending tells nobody', async () => {
    const { officeId, electionId } = await contest();
    const { id } = await candidate(electionId);
    const fan = await follower('office', officeId);
    const bundle = await load([[id, withdrawn]]);
    now = new Date(now.getTime() + HOUR);
    await read();
    expect(await peekQueue('notify.event')).toHaveLength(1);
    await takeBack(bundle);
    await runQueued({ queues: ['notify.event', 'notify.walk'], clock: new FakeClock(now) });
    expect(await told(fan)).toEqual([]);
  });

  it('waits half an hour after the match', async () => {
    const { officeId, electionId } = await contest();
    const { id } = await candidate(electionId);
    await follower('office', officeId);
    await load([[id, withdrawn]]);
    now = new Date(now.getTime() + 29 * MINUTE);
    await read();
    expect(await peekQueue('notify.event')).toEqual([]);
    now = new Date(now.getTime() + 2 * MINUTE);
    await read();
    expect(await peekQueue('notify.event')).toHaveLength(1);
  });

  it('after a pause tells what is at most two days old', async () => {
    const { officeId, electionId } = await contest();
    const [old, recent] = [await candidate(electionId), await candidate(electionId)];
    const fan = await follower('office', officeId);
    await setReader(false);
    await load([[old.id, withdrawn]]);
    now = new Date(now.getTime() + 47 * HOUR);
    await load([[recent.id, withdrawn]]);
    now = new Date(now.getTime() + HOUR);
    await tell();
    expect(await told(fan)).toEqual([]);
    await setReader(true);
    await tell();
    expect(await told(fan)).toEqual(['withdrawn']);
    await tell();
    expect(await told(fan)).toHaveLength(1);
  });

  it('a contest that is over, a suspended follower and an unfollowed office give no event', async () => {
    const past = await contest('2027-03-01');
    const gone = await candidate(past.electionId);
    await follower('office', past.officeId);
    const quiet = await contest();
    const other = await candidate(quiet.electionId);
    const suspended = await insertUser(getTestDb(), {
      status: 'suspended',
      suspendedAt: new Date('2027-02-01T00:00:00Z'),
    });
    await insertFollow(getTestDb(), {
      followerId: suspended.id,
      targetType: 'office',
      targetId: quiet.officeId,
    });
    await load([
      [gone.id, withdrawn],
      [other.id, withdrawn],
    ]);
    now = new Date(now.getTime() + HOUR);
    await read();
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it('who follows a record that was joined to the candidate hears of the candidate', async () => {
    const { electionId } = await contest();
    const { id, personId } = await candidate(electionId);
    const earlier = await insertPerson(getTestDb(), { name: 'Fixture Candidate' });
    await insertPersonMerge(getTestDb(), { fromPersonId: earlier.id, toPersonId: personId });
    await getTestDb().execute(
      sql`update people set merged_into = ${personId}::uuid where id = ${earlier.id}::uuid`,
    );
    const parted = await insertPerson(getTestDb(), { name: 'Fixture Other' });
    await insertPersonMerge(getTestDb(), { fromPersonId: parted.id, toPersonId: personId });
    const fan = await follower('person', earlier.id);
    const both = await follower('person', earlier.id, personId);
    const ofParted = await follower('person', parted.id);
    await load([[id, { status: 'on_ballot' }]]);
    await tell();
    expect(await told(fan)).toEqual(['on_ballot']);
    expect(await told(both)).toEqual(['on_ballot']);
    expect(await told(ofParted)).toEqual([]);
  });

  it('reads no load while a thousand notices are due', async () => {
    const { officeId, electionId } = await contest();
    const { id } = await candidate(electionId);
    await follower('office', officeId);
    await load([[id, withdrawn]]);
    const waiting = (count: number) =>
      getTestDb().execute(
        sql`insert into pgboss.job (name, data)
            select 'notify.walk', '{}'::jsonb from generate_series(1, ${count}::int)`,
      );
    await waiting(1000);
    now = new Date(now.getTime() + HOUR);
    await read();
    expect(await peekQueue('notify.event')).toEqual([]);
    await getTestDb().execute(
      sql`delete from pgboss.job where ctid = (select ctid from pgboss.job where name = 'notify.walk' limit 1)`,
    );
    await read();
    expect(await peekQueue('notify.event')).toHaveLength(1);
  });

  it('goes on where it stopped, change by change', async () => {
    const { officeId, electionId } = await contest();
    await follower('office', officeId);
    const all = [
      await candidate(electionId),
      await candidate(electionId),
      await candidate(electionId),
    ];
    const bundleId = await load(all.map(({ id }) => [id, withdrawn] as const));
    const found: string[] = [];
    const pages: number[] = [];
    let cursor: number | null = 0;
    while (cursor !== null) {
      const page = await readChangePage(getTestDb(), { bundleId, cursor, limit: 2, now });
      pages.push(page.changes);
      found.push(...page.events.map((event) => event.candidacyId));
      cursor = page.cursor;
    }
    expect(pages).toEqual([2, 1]);
    expect(found).toEqual(all.map(({ id }) => id));
  });

  it('writes no id of a follower to a log or a queue', async () => {
    const { officeId, electionId } = await contest();
    const { id, personId } = await candidate(electionId);
    const fans = [await follower('office', officeId), await follower('person', personId)];
    await load([[id, withdrawn]]);
    await tell();
    const jobs = await getTestDb().execute<{ data: string }>(
      sql`select data::text as data from pgboss.job where name in ('notify.event', 'notify.walk')`,
      'objects',
    );
    expect(jobs.length).toBeGreaterThan(0);
    const written = JSON.stringify([jobs, captureLogs().lines.map((line) => line.parsed)]);
    for (const fan of fans) {
      expect(written).not.toContain(fan);
    }
  });
});
