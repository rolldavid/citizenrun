import { candidacies, listedNotificationSql } from '@citizenrun/db';
import { insertLoadingBundle } from '@citizenrun/db/bundle';
import {
  fixtureFilingRow,
  fixtureFilingSource,
  fixtureVersion,
  getTestDb,
  insertFollow,
  insertUser,
  resetStorage,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
} from '@citizenrun/db/testing';
import type { CandidacyStatus } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { activityRead } from '../jobs/activity/read.ts';
import { bundleLoad } from '../jobs/bundle/load.ts';
import { runJob, runQueued } from '../testing/job.ts';

// One candidacy from its committee to a corrected withdrawal, through real loads and the jobs after
// them: what Activity holds for who follows the office, the person or neither.

const TODAY = '2027-01-15';
const HOUR_MS = 3_600_000;
const SEAT = 'zz-fixture-seat-001';
const GENERAL = '2027-08-03';

/** What a list of filings can say; how a race ended is not among it. */
type ListedStatus = Exclude<CandidacyStatus, 'won' | 'lost'>;

const clock = new FakeClock(new Date(`${TODAY}T06:00:00Z`));
const wait = (hours: number): void => {
  clock.set(new Date(clock.now().getTime() + hours * HOUR_MS));
};

/** A load in which the list says this of the candidate, or has no list at all, and an hour of its jobs. */
async function load(minute: number, status: ListedStatus | null): Promise<void> {
  const filings =
    status === null
      ? []
      : [
          fixtureFilingRow({
            officeHint: SEAT,
            raw: {
              name: 'Fixture Quill',
              first_name: 'Fixture',
              last_name: 'Quill',
              election_date: GENERAL,
              status,
            },
          }),
        ];
  const version = fixtureVersion(`${TODAY}T06:0${String(minute)}:00Z`, 'full');
  await writeFixtureBundle({
    version,
    files: { ...zzBundle({ today: TODAY, results: 1 }), filings },
    geometry: zzGeometry(),
    filingSources: status === null ? [] : [fixtureFilingSource('zz-list', 1)],
  });
  const bundleId = await getTestDb().transaction((tx) =>
    insertLoadingBundle(tx, { version, kind: 'full' }),
  );
  if (bundleId === null) {
    throw new Error('A bundle of this version already exists.');
  }
  const { outcome, error } = await runJob(bundleLoad, { bundleId, mode: 'new' }, { clock });
  expect(outcome, String(error)).toBe('completed');
  // The job after the load takes the filings in.
  const matched = await runQueued({ queues: ['filings.match'], clock });
  expect(matched.map((run) => run.outcome)).toEqual(['completed']);
  await jobs();
}

async function jobs(): Promise<void> {
  wait(1);
  expect((await runJob(activityRead, {}, { clock })).outcome).toBe('completed');
  // The queue goes by the clock of the database, for which the hour has not passed.
  await getTestDb().execute(sql`update pgboss.job set start_after = now() where state = 'created'`);
  const ran = await runQueued({
    queues: ['notify.event', 'notify.walk'],
    clock,
    max: 500,
  });
  expect(ran.filter(({ outcome }) => outcome === 'failed')).toEqual([]);
}

/** What Activity shows the person, oldest first. */
async function shown(userId: string): Promise<string[]> {
  const rows = await getTestDb().execute<{ said: string }>(
    sql`select n.type || coalesce(':' || (n.target ->> 'news'), '') as said
        from notifications n
        where n.user_id = ${userId}::uuid and ${listedNotificationSql(userId, { hasChats: true })}
        order by n.created_at, n.id`,
    'objects',
  );
  return rows.map(({ said }) => said);
}

async function follower(type: 'office' | 'person', targetId: string | undefined): Promise<string> {
  const { id } = await insertUser(getTestDb());
  await insertFollow(getTestDb(), {
    followerId: id,
    targetType: type,
    targetId: targetId ?? 'missing',
  });
  return id;
}

it('a committee, a filing, a withdrawal and its correction are told once each, in order', async () => {
  const db = getTestDb();
  await resetStorage();
  await db.execute(sql`update app_flags set enabled = true where key = 'activity_reader_on'`);
  await load(1, null);
  const [office] = await db.execute<{ id: string }>(
    sql`select id from offices where slug = ${SEAT}`,
    'objects',
  );
  const ofOffice = await follower('office', office?.id);
  const nobody = (await insertUser(db)).id;

  await load(2, 'committee_registered');
  expect(await shown(ofOffice)).toEqual(['new_registration']);
  const [candidacy] = await db.select().from(candidacies);
  const ofPerson = await follower('person', candidacy?.personId);

  await load(3, 'filed');
  expect(await shown(ofOffice)).toEqual(['new_registration', 'new_filing']);

  await load(4, 'withdrawn');
  // Who has left the race is no longer told of as registered.
  expect(await shown(ofOffice)).toEqual(['new_filing', 'candidacy_changed:withdrawn']);

  await load(5, 'filed');
  // The list took the withdrawal back: the notice of it goes, and the correction is told.
  expect(await shown(ofOffice)).toEqual([
    'new_registration',
    'new_filing',
    'candidacy_changed:again',
  ]);
  expect((await shown(ofPerson)).at(-1)).toBe('candidacy_changed:again');

  // The same list once more, and its jobs again, tell nobody anything.
  const before = [await shown(ofOffice), await shown(ofPerson)];
  await load(6, 'filed');
  await jobs();
  expect([await shown(ofOffice), await shown(ofPerson)]).toEqual(before);
  expect(await shown(nobody)).toEqual([]);
  expect(await db.select().from(candidacies)).toHaveLength(1);
});
