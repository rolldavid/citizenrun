import { declarations, follows, notifications } from '@citizenrun/db';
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
  insertPushToken,
  insertUser,
} from '@citizenrun/db/testing';
import type { FollowedEvent, JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { NOTIFY_BATCH_SIZE } from './batching.ts';
import { notifyEvent } from './event.ts';
import { notifyPush } from './push.ts';
import { notifyWalk } from './walk.ts';

// J-notify.walk: the followers of an office and of a person are told of a candidacy a page at a time,
// each once, and what is sent of it says no more than Activity does.

const NOW = '2027-03-02T16:00:00.000Z';
// Before any row's id time, so the group read finds the rows (as push.int.test), and by day.
const PUSH_DAY = '2026-03-02T18:00:00.000Z';
const FIRST_WITH_CHATS = { ios: '2.0.0', android: '2.0.0', web: null };

async function setReader(enabled: boolean): Promise<void> {
  await getTestDb().execute(
    sql`update app_flags set enabled = ${enabled} where key = 'activity_reader_on'`,
  );
}

beforeEach(async () => {
  await setReader(true);
});

async function scene(status: 'filed' | 'committee_registered' | 'withdrawn' = 'filed') {
  const db = getTestDb();
  const place = await insertJurisdiction(db, { state: 'ZZ', timezone: 'America/New_York' });
  const office = await insertOffice(db, { jurisdictionId: place.id, title: 'Fixture Clerk' });
  const election = await insertElection(db, { officeId: office.id, electionDate: '2027-11-02' });
  const person = await insertPerson(db, { name: 'Fixture Filer' });
  const steps = status === 'withdrawn' ? ['filed', 'withdrawn'] : [status];
  const candidacy = await insertCandidacy(db, {
    personId: person.id,
    electionId: election.id,
    status,
    statusHistory: steps.map((one) => ({ status: one, on: '2027-03-01', source_url: null })),
  });
  const bundleId = (await insertDataBundle(db, { kind: 'filings', status: 'loaded' })).id;
  return { officeId: office.id, personId: person.id, candidacyId: candidacy.id, bundleId };
}

type Scene = Awaited<ReturnType<typeof scene>>;

const filing = ({ candidacyId, bundleId }: Scene): FollowedEvent => ({
  event: 'new_candidacy',
  candidacyId,
  bundleId,
});
const withdrawal = ({ candidacyId, bundleId }: Scene): FollowedEvent => ({
  event: 'candidacy_changed',
  candidacyId,
  bundleId,
  news: 'withdrawn',
  step: 1,
});

async function follower(targets: { office?: string; person?: string }): Promise<string> {
  const db = getTestDb();
  const user = await insertUser(db);
  for (const targetType of ['office', 'person'] as const) {
    const targetId = targets[targetType];
    if (targetId !== undefined) {
      await insertFollow(db, { followerId: user.id, targetType, targetId });
    }
  }
  return user.id;
}

async function start(event: FollowedEvent) {
  const { outcome, error } = await runJob(notifyEvent, event, { clock: new FakeClock(NOW) });
  expect(outcome, String(error)).toBe('completed');
}

async function walk() {
  const pages = await runQueued({ queues: ['notify.walk'], clock: new FakeClock(NOW) });
  expect(pages.map((page) => page.outcome)).toEqual(pages.map(() => 'completed'));
  return pages;
}

async function told(): Promise<{ userId: string; type: string }[]> {
  return getTestDb()
    .select({ userId: notifications.userId, type: notifications.type })
    .from(notifications);
}

/** The bodies and links of what one user's devices get for a type. */
async function pushed(userId: string, type: 'new_filing' | 'candidacy_changed') {
  const push = new FakePush();
  const { outcome, error } = await runJob(
    notifyPush,
    { kind: 'group', userId, type, sessionIds: null },
    { clock: new FakeClock(PUSH_DAY), push, chatsClientMin: FIRST_WITH_CHATS },
  );
  expect(outcome, String(error)).toBe('completed');
  return push.messages.map((message) => ({ body: message.body, url: message.data['url'] }));
}

describe('the followers a filing goes to', () => {
  it('are those of the office, of the person and of a record joined to them, each once', async () => {
    const db = getTestDb();
    const s = await scene();
    const joined = await insertPerson(db, { name: 'Fixture Filer', mergedInto: s.personId });
    await insertPersonMerge(db, { fromPersonId: joined.id, toPersonId: s.personId });
    const everyone = [
      await follower({ office: s.officeId }),
      await follower({ person: s.personId }),
      await follower({ person: joined.id }),
      await follower({ office: s.officeId, person: s.personId }),
    ];
    const other = await insertPerson(db);
    await follower({ person: other.id });
    await start(filing(s));
    await walk();
    expect((await told()).map((row) => row.userId).sort()).toEqual([...everyone].sort());
    expect(new Set((await told()).map((row) => row.type))).toEqual(new Set(['new_filing']));
    // Nothing on the row or in the log says which way it came.
    const targets = await db.execute(
      sql`select distinct target::text, group_key from notifications`,
      'objects',
    );
    expect(targets).toHaveLength(1);
    const logged = JSON.stringify(captureLogs().lines);
    for (const id of [...everyone, s.officeId, s.personId, joined.id]) {
      expect(logged).not.toContain(id);
    }
  });

  it('are those of the office alone while the switch is closed', async () => {
    await setReader(false);
    const s = await scene();
    const fan = await follower({ office: s.officeId });
    await follower({ person: s.personId });
    await start(filing(s));
    await walk();
    expect((await told()).map((row) => row.userId)).toEqual([fan]);
  });

  it('are told a page at a time, also when many followed at one moment, and no job names one', async () => {
    const db = getTestDb();
    const s = await scene();
    const count = NOTIFY_BATCH_SIZE + 5;
    await db.execute(sql`
      insert into users (id, email, email_status, status)
      select gen_random_uuid(), 'walk' || n || '@example.test', 'ok', 'active'
      from generate_series(1, ${count}::int) n`);
    // The follows of one moment are never split, and the last ones are older.
    await db.execute(sql`
      insert into follows (follower_id, target_type, target_id, created_at)
      select id, 'person', ${s.personId}::uuid,
             timestamptz '2027-01-01' - (case when row_number() over (order by id) <= ${NOTIFY_BATCH_SIZE - 2}::int
                                              then 0 when row_number() over (order by id) <= ${NOTIFY_BATCH_SIZE + 2}::int
                                              then 1 else 2 end) * interval '1 hour'
      from users where email like 'walk%'`);
    await start(filing(s));
    const pages = await walk();
    expect(await told()).toHaveLength(count);
    // The office, the first page with its whole last moment, and the rest.
    expect(pages).toHaveLength(3);
    const [someone] = await db.select().from(follows).limit(1);
    expect(JSON.stringify(pages)).not.toContain(someone?.followerId);
  });

  it('is idempotent', async () => {
    const s = await scene();
    await follower({ office: s.officeId });
    await follower({ person: s.personId });
    await start(filing(s));
    const [first] = await peekQueue('notify.walk');
    const page = first?.data as JobPayload<'notify.walk'>;
    // A page that runs again tells nobody twice, and sends the next page once.
    await runJob(notifyWalk, page, { clock: new FakeClock(NOW) });
    await runJob(notifyWalk, page, { clock: new FakeClock(NOW) });
    expect(await peekQueue('notify.walk')).toHaveLength(2); // the page itself, and the next one
    await walk();
    expect(await told()).toHaveLength(2);
  });

  it('hear nothing of what was undone between two pages', async () => {
    const db = getTestDb();
    const s = await scene();
    const early = await follower({ office: s.officeId });
    await follower({ person: s.personId });
    await start(filing(s));
    const [first] = await peekQueue('notify.walk');
    await runJob(notifyWalk, first?.data as JobPayload<'notify.walk'>, {
      clock: new FakeClock(NOW),
    });
    await db.execute(
      sql`update candidacies set status = 'withdrawn' where id = ${s.candidacyId}::uuid`,
    );
    await walk();
    expect((await told()).map((row) => row.userId)).toEqual([early]);
  });
});

describe('the push', () => {
  it('of a change goes to a device whose app draws it, and of a filing to every one', async () => {
    const db = getTestDb();
    const s = await scene('withdrawn');
    const fan = await follower({ person: s.personId });
    const device = await insertPushToken(db, { userId: fan, timezone: 'America/New_York' });
    await start(withdrawal(s));
    await walk();
    // An app that never told its version is an older one: Activity does not list the row there either.
    for (const version of [null, '1.9.9']) {
      await db.execute(
        sql`update push_tokens set client_version = ${version} where token = ${device.token}`,
      );
      expect(await pushed(fan, 'candidacy_changed'), String(version)).toEqual([]);
    }
    await db.execute(
      sql`update push_tokens set client_version = '2.0.0' where token = ${device.token}`,
    );
    expect(await pushed(fan, 'candidacy_changed')).toEqual([
      {
        body: 'Fixture Filer is no longer running for Fixture Clerk.',
        url: expect.stringMatching(/^\/c\//),
      },
    ]);
    const other = await scene();
    const older = await follower({ person: other.personId });
    await insertPushToken(db, { userId: older, timezone: 'America/New_York' });
    await start(filing(other));
    await walk();
    expect(await pushed(older, 'new_filing')).toHaveLength(1);
  });

  it('is nameless for a private run, open or ended, however the recipient came to it', async () => {
    const db = getTestDb();
    for (const ended of [false, true]) {
      const s = await scene('withdrawn');
      const runner = await follower({ person: s.personId });
      await insertPushToken(db, {
        userId: runner,
        timezone: 'America/New_York',
        clientVersion: '2.0.0',
      });
      await insertDeclaration(db, {
        userId: runner,
        officeId: s.officeId,
        public: false,
        createdAt: new Date('2027-01-05T12:00:00Z'),
      });
      await start(withdrawal(s));
      await walk();
      if (ended) {
        await db
          .update(declarations)
          .set({ endedAt: new Date(NOW) })
          .where(and(eq(declarations.userId, runner), eq(declarations.officeId, s.officeId)));
      }
      expect(await pushed(runner, 'candidacy_changed')).toEqual([
        {
          body: ended
            ? "A candidate's status changed for one of your offices."
            : "A candidate's status changed for an office you're running for.",
          url: '/profile',
        },
      ]);
    }
  });

  it('is still sent to a follower of the person once their own run has ended, and to nobody else', async () => {
    const db = getTestDb();
    const s = await scene('withdrawn');
    const runners = [await follower({ person: s.personId }), await follower({})];
    for (const userId of runners) {
      await insertPushToken(db, {
        userId,
        timezone: 'America/New_York',
        clientVersion: '2.0.0',
      });
      await insertDeclaration(db, {
        userId,
        officeId: s.officeId,
        public: true,
        createdAt: new Date('2027-01-05T12:00:00Z'),
      });
    }
    await start(withdrawal(s));
    await walk();
    expect(await told()).toHaveLength(2);
    await db.update(declarations).set({ endedAt: new Date(NOW) });
    expect(await pushed(runners[0] ?? '', 'candidacy_changed')).toEqual([
      {
        body: 'Fixture Filer is no longer running for Fixture Clerk.',
        url: expect.stringMatching(/^\/c\//),
      },
    ]);
    expect(await pushed(runners[1] ?? '', 'candidacy_changed')).toEqual([]);
  });

  it('is not sent once the change was taken back', async () => {
    const db = getTestDb();
    const s = await scene('withdrawn');
    const fan = await follower({ person: s.personId });
    await insertPushToken(db, { userId: fan, clientVersion: '2.0.0' });
    await start(withdrawal(s));
    await walk();
    await db.execute(
      sql`update candidacies set status = 'filed' where id = ${s.candidacyId}::uuid`,
    );
    expect(await pushed(fan, 'candidacy_changed')).toEqual([]);
  });
});
