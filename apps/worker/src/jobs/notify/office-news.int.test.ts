import {
  dataBundles,
  follows,
  holderChangedRow,
  notifications,
  officeholders,
  offices,
  people,
  resultCertifiedRow,
  results,
  users,
} from '@citizenrun/db';
import type { NewOfficeholderRow, NewPersonRow, NewResultRow } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertBookmark,
  insertBundleChange,
  insertDataBundle,
  insertDeclaration,
  insertFollow,
  insertGivenNameAlias,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPushToken,
  insertResult,
  insertUser,
} from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { notifyEvent } from './event.ts';
import { NEWS_OFFICES_MAX, NEWS_PER_PERSON_MAX } from './office-news.ts';
import { notifyPush } from './push.ts';

// J-notify.event `office_news`: the certified results and the new holders of a full load, told once
// to the followers of the office, and every case in which nothing may be told.

const LOADED_BEFORE = new Date('2026-12-01T09:00:00.000Z');
const LOADED = new Date('2026-12-09T09:00:00.000Z');
const NOW = '2026-12-09T15:00:00.000Z';
const ELECTION_DAY = '2026-11-03';
const RUNOFF_DAY = '2026-12-01';
const FIRST_DAY = '2026-12-07';
const READ_AT = '2026-12-08T10:00:00.000Z';
const SOURCE = 'https://results.example.test/fixture';

type OfficeNewsEvent = Extract<JobPayload<'notify.event'>, { event: 'office_news' }>;

let bundleId: string;

beforeEach(async () => {
  const db = getTestDb();
  await insertDataBundle(db, { loadedAt: LOADED_BEFORE });
  bundleId = (await insertDataBundle(db, { loadedAt: LOADED })).id;
});

async function run(at: string = NOW, of: string = bundleId) {
  const payload: OfficeNewsEvent = { event: 'office_news', bundleId: of };
  const result = await runJob(notifyEvent, payload, { clock: new FakeClock(at) });
  expect(result.outcome, String(result.error)).toBe('completed');
  return result;
}

async function rows(): Promise<{ userId: string; type: string; target: unknown }[]> {
  return getTestDb()
    .select({
      userId: notifications.userId,
      type: notifications.type,
      target: notifications.target,
    })
    .from(notifications)
    .orderBy(notifications.id);
}

async function told(): Promise<string[]> {
  return (await rows()).map((row) => row.type);
}

async function office(state = 'ZZ'): Promise<{ id: string; slug: string; title: string }> {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, { state, timezone: 'America/New_York' });
  return insertOffice(db, { jurisdictionId: jurisdiction.id, state });
}

async function follower(officeId: string, settings: Record<string, unknown> = {}): Promise<string> {
  const db = getTestDb();
  const user = await insertUser(db, { notificationSettings: settings });
  await insertFollow(db, { followerId: user.id, targetType: 'office', targetId: officeId });
  return user.id;
}

/** A certified result; `load` null: it was there before every bundle of the test. */
async function certified(
  officeId: string,
  overrides: Partial<NewResultRow> = {},
  load: string | null = bundleId,
): Promise<string> {
  const db = getTestDb();
  const row = await insertResult(db, {
    officeId,
    electionDate: ELECTION_DAY,
    certified: true,
    sourceUrl: SOURCE,
    ...overrides,
  });
  if (load !== null) {
    await insertBundleChange(db, {
      bundleId: load,
      tableName: 'results',
      rowKey: { id: row.id },
      op: 'insert',
      before: null,
    });
  }
  return row.id;
}

/** A state whose offices had certified results before, and one followed office of it. */
async function resultScene(): Promise<{ officeId: string; fan: string }> {
  const officeId = (await office()).id;
  await certified((await office()).id, { electionDate: '2024-11-05' }, null);
  return { officeId, fan: await follower(officeId) };
}

const proof = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  source_url: 'https://council.example.test/members',
  quote: null,
  confidence: 'medium',
  checked_at: READ_AT,
  ...extra,
});

async function person(first: string, last: string, extra: Partial<NewPersonRow> = {}) {
  return (
    await insertPerson(getTestDb(), {
      name: `${first} ${last}`,
      firstName: first,
      lastName: last,
      ...extra,
    })
  ).id;
}

/** A holder's row; `load` null: it was there before every bundle of the test. */
async function holder(
  officeId: string,
  personId: string,
  overrides: Partial<NewOfficeholderRow> = {},
  load: string | null = null,
): Promise<string> {
  const db = getTestDb();
  const row = await insertOfficeholder(db, { officeId, personId, ...overrides });
  if (load !== null) {
    await insertBundleChange(db, {
      bundleId: load,
      tableName: 'officeholders',
      rowKey: { id: row.id },
      op: 'insert',
      before: null,
    });
  }
  return row.id;
}

/** Takes a holder's row away as the loader does: the row is deleted, and recorded whole. */
async function gone(rowId: string, load: string = bundleId): Promise<void> {
  const db = getTestDb();
  const [row] = await db.delete(officeholders).where(eq(officeholders.id, rowId)).returning();
  await insertBundleChange(db, {
    bundleId: load,
    tableName: 'officeholders',
    rowKey: { id: rowId },
    op: 'delete',
    before: {
      id: rowId,
      office_id: row?.officeId,
      person_id: row?.personId,
      since: row?.since,
      until: row?.until,
      term_ended_on: row?.termEndedOn,
      field_meta: row?.fieldMeta,
    },
  });
}

/** An office whose holder the load replaced: Ada Old by Ben New, who took office on FIRST_DAY. */
async function turnover(
  next: Partial<NewOfficeholderRow> = {},
  names: { before: [string, string]; after: [string, string] } = {
    before: ['Ada', 'Old'],
    after: ['Ben', 'New'],
  },
) {
  const { id: officeId, slug, title } = await office();
  const before = await person(...names.before);
  const oldRow = await holder(officeId, before, { since: '2022-12-05' });
  const fan = await follower(officeId);
  await gone(oldRow);
  const after = await person(...names.after);
  const newRow = await holder(
    officeId,
    after,
    { since: FIRST_DAY, fieldMeta: { since: proof() }, ...next },
    bundleId,
  );
  return { officeId, slug, title, fan, before, after, newRow };
}

describe('office_news: certified results', () => {
  it('tells each follower of the office once, and nobody else', async () => {
    const db = getTestDb();
    const { officeId, fan } = await resultScene();
    await certified(officeId);
    // A bookmark and a private run are no follow, and a suspended account gets nothing.
    await insertBookmark(db, { officeId });
    await insertDeclaration(db, { officeId });
    const suspended = await follower(officeId);
    await db
      .update(users)
      .set({ status: 'suspended', suspendedAt: LOADED })
      .where(eq(users.id, suspended));
    await run();
    const { target } = resultCertifiedRow({ officeId, electionDate: ELECTION_DAY, bundleId });
    expect(await rows()).toEqual([{ userId: fan, type: 'result_certified', target }]);
    expect((await peekQueue('notify.push')).map((job) => job.singletonKey)).toEqual([
      `${fan}:result_certified`,
    ]);
    expect(await peekQueue('notify.email')).toEqual([]);
  });

  it('a second run, a load that is undone and repeated, and a later load tell nothing twice', async () => {
    const db = getTestDb();
    const { officeId } = await resultScene();
    const resultId = await certified(officeId);
    await run();
    await run();
    expect(await told()).toEqual(['result_certified']);
    // Undone: the revert takes the row away; the next edition brings it back.
    await db.delete(results).where(eq(results.id, resultId));
    await db
      .update(dataBundles)
      .set({ status: 'reverted', loadedAt: null })
      .where(eq(dataBundles.id, bundleId));
    const again = (await insertDataBundle(db, { loadedAt: new Date('2026-12-10T09:00:00Z') })).id;
    await certified(officeId, {}, again);
    await run('2026-12-10T15:00:00.000Z', again);
    expect(await told()).toEqual(['result_certified']);
  });

  it('a load that was undone before the notice went out tells nothing', async () => {
    const { officeId } = await resultScene();
    await certified(officeId);
    await getTestDb()
      .update(dataBundles)
      .set({ status: 'reverted', loadedAt: null })
      .where(eq(dataBundles.id, bundleId));
    await run();
    expect(await told()).toEqual([]);
  });

  it('waits while the bundle is loading', async () => {
    const { officeId } = await resultScene();
    await certified(officeId);
    await getTestDb()
      .update(dataBundles)
      .set({ status: 'loading' })
      .where(eq(dataBundles.id, bundleId));
    await run();
    expect(await told()).toEqual([]);
    expect(await peekQueue('notify.event')).toHaveLength(1);
  });

  it('a result that was there and is certified now is news; one certified before is not', async () => {
    const db = getTestDb();
    const { officeId } = await resultScene();
    const waiting = await certified(officeId, {}, null);
    await insertBundleChange(db, {
      bundleId,
      tableName: 'results',
      rowKey: { id: waiting },
      before: { certified: false },
    });
    const other = (await office()).id;
    await follower(other);
    const corrected = await certified(other, {}, null);
    await insertBundleChange(db, {
      bundleId,
      tableName: 'results',
      rowKey: { id: corrected },
      before: { total_votes: 10, checked_at: READ_AT },
    });
    await run();
    expect((await rows()).map((row) => row.target)).toEqual([
      expect.objectContaining({ id: officeId }),
    ]);
  });

  it('tells nothing on a first load: of all, of a state, or of a new office', async () => {
    const db = getTestDb();
    // A state with no certified result before this load.
    const first = await office('YY');
    await follower(first.id);
    await certified(first.id);
    await certified((await office('YY')).id, { electionDate: '2024-11-05' });
    // An office this load brought, and one it brought back.
    const { officeId: known } = await resultScene();
    await insertBundleChange(db, { bundleId, officeId: known, op: 'insert', before: null });
    await certified(known);
    const back = (await office()).id;
    await follower(back);
    await insertBundleChange(db, {
      bundleId,
      officeId: back,
      before: { retired_at: '2026-01-01T00:00:00Z' },
    });
    await certified(back);
    await run();
    expect(await told()).toEqual([]);
  });

  it('tells nothing when there is no edition before', async () => {
    const db = getTestDb();
    const { officeId } = await resultScene();
    await certified(officeId);
    await db.delete(dataBundles).where(eq(dataBundles.loadedAt, LOADED_BEFORE));
    await insertDataBundle(db, { loadedAt: LOADED_BEFORE, version: 'sample-20261201T000000Z' });
    await run();
    expect(await told()).toEqual([]);
    expect(
      captureLogs().lines.filter((line) => line.parsed['reason'] === 'first_load'),
    ).toHaveLength(1);
  });

  it('the first edition tells nothing, though a later one was loaded before its turn', async () => {
    const { officeId } = await resultScene();
    const db = getTestDb();
    await certified(officeId);
    await db
      .update(dataBundles)
      .set({ loadedAt: new Date('2026-12-09T12:00:00.000Z') })
      .where(eq(dataBundles.loadedAt, LOADED_BEFORE));
    await run();
    expect(await told()).toEqual([]);
  });

  it('tells nothing of a day over 60 days ago or to come, or of a result with no source', async () => {
    const { officeId } = await resultScene();
    await certified(officeId, { electionDate: '2026-10-09' });
    await certified(officeId, { electionDate: '2026-12-15' });
    await certified(officeId, { sourceUrl: null });
    await certified(officeId, { electionDate: RUNOFF_DAY, certified: false });
    await run();
    expect(await told()).toEqual([]);
    // The last day that counts.
    await certified(officeId, { electionDate: '2026-10-10', kind: 'special' });
    await run();
    expect(await told()).toEqual(['result_certified']);
  });

  it('a corrected day is not a second election', async () => {
    const { officeId } = await resultScene();
    await certified(officeId, { electionDate: '2026-11-02' }, null);
    await certified(officeId);
    await run();
    expect(await told()).toEqual([]);
  });

  it('one more party of a day already told of is not told again', async () => {
    const { officeId } = await resultScene();
    await certified(officeId, { kind: 'primary', party: 'democratic' }, null);
    await certified(officeId, { kind: 'primary', party: 'republican' });
    await run();
    expect(await told()).toEqual([]);
  });

  it('the parties of one day are one notice, and a runoff after the general is its own', async () => {
    const { officeId } = await resultScene();
    await certified(officeId, { kind: 'primary', party: 'democratic' });
    await certified(officeId, { kind: 'primary', party: 'republican' });
    await run();
    expect(await told()).toEqual(['result_certified']);
    const next = (await insertDataBundle(getTestDb(), { loadedAt: new Date(NOW) })).id;
    await certified(officeId, { kind: 'general_runoff', electionDate: RUNOFF_DAY }, next);
    await run('2026-12-09T16:00:00.000Z', next);
    expect(
      (await rows()).map((row) => (row.target as { election_date: string }).election_date),
    ).toEqual([ELECTION_DAY, RUNOFF_DAY]);
  });

  it('a load right after this one does not silence it', async () => {
    const { officeId } = await resultScene();
    await certified(officeId, { kind: 'primary', party: 'democratic' });
    const next = (await insertDataBundle(getTestDb(), { loadedAt: new Date(NOW) })).id;
    await certified(officeId, { kind: 'primary', party: 'republican' }, next);
    await run();
    expect(await told()).toEqual(['result_certified']);
    await run(NOW, next);
    expect(await told()).toEqual(['result_certified']);
  });

  it('tells nothing of a retired office, and nobody who has unfollowed or turned it off', async () => {
    const db = getTestDb();
    const { officeId, fan } = await resultScene();
    await certified(officeId);
    await follower(officeId, { result_certified: { push: false } });
    await follower(officeId, { new_filing: { push: false } });
    await db.delete(follows).where(and(eq(follows.followerId, fan)));
    const retired = (await office()).id;
    await follower(retired);
    await certified(retired);
    await db.update(offices).set({ retiredAt: LOADED }).where(eq(offices.id, retired));
    await run();
    expect(await told()).toEqual([]);
  });

  it('a person gets at most five of a type from one load, the newest first, over a retry too', async () => {
    const db = getTestDb();
    const { officeId, fan } = await resultScene();
    await certified(officeId, { electionDate: '2026-11-10' });
    for (let n = 0; n < NEWS_PER_PERSON_MAX + 2; n += 1) {
      const more = (await office()).id;
      await insertFollow(db, { followerId: fan, targetType: 'office', targetId: more });
      await certified(more);
    }
    await run();
    await run();
    const targets = (await rows()).map((row) => row.target);
    expect(targets).toHaveLength(NEWS_PER_PERSON_MAX);
    expect(targets[0]).toMatchObject({ id: officeId, election_date: '2026-11-10' });
  });

  it('one load tells of at most 500 offices and logs how many it left out', async () => {
    const db = getTestDb();
    const { officeId } = await resultScene();
    const [{ jurisdictionId } = { jurisdictionId: '' }] = await db
      .select({ jurisdictionId: offices.jurisdictionId })
      .from(offices)
      .where(eq(offices.id, officeId));
    await certified(officeId);
    for (let n = 0; n < NEWS_OFFICES_MAX + 1; n += 1) {
      const more = await insertOffice(db, { jurisdictionId, state: 'ZZ' });
      await follower(more.id);
      await certified(more.id);
    }
    await run();
    expect(await rows()).toHaveLength(NEWS_OFFICES_MAX);
    expect(
      captureLogs()
        .lines.filter((line) => line.parsed.event === 'notify.event.capped')
        .map((line) => line.parsed['leftOut']),
    ).toEqual([2]);
  }, 120_000);
});

describe('office_news: new holders', () => {
  it('tells the follower who is new in the office', async () => {
    const { officeId, fan, after } = await turnover();
    await run();
    const { target } = holderChangedRow({
      officeId,
      personId: after,
      since: FIRST_DAY,
      moreCount: 0,
      bundleId,
    });
    expect(await rows()).toEqual([{ userId: fan, type: 'holder_changed', target }]);
    await run();
    expect(await rows()).toHaveLength(1);
  });

  it('a holder who left by an end date, and an empty seat now filled, are changes too', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    const oldRow = await holder(officeId, await person('Ada', 'Old'), { since: '2022-12-05' });
    await db.update(officeholders).set({ until: '2026-12-06' }).where(eq(officeholders.id, oldRow));
    await insertBundleChange(db, {
      bundleId,
      tableName: 'officeholders',
      rowKey: { id: oldRow },
      before: { until: null },
    });
    await follower(officeId);
    await holder(
      officeId,
      await person('Ben', 'New'),
      { since: FIRST_DAY, fieldMeta: { since: proof() } },
      bundleId,
    );
    const { id: empty } = await office();
    await holder(empty, await person('Cy', 'Past'), { since: '2019-01-01', until: '2025-01-01' });
    await follower(empty);
    await holder(
      empty,
      await person('Dee', 'Next'),
      { since: FIRST_DAY, fieldMeta: { since: proof() } },
      bundleId,
    );
    await run();
    expect(await told()).toEqual(['holder_changed', 'holder_changed']);
  });

  it('a holder on file before their first day is told when that day has come', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    const oldRow = await holder(officeId, await person('Ada', 'Old'), { since: '2022-12-05' });
    // The edition before knew the day to come.
    await holder(officeId, await person('Ben', 'New'), {
      since: FIRST_DAY,
      fieldMeta: { since: proof({ checked_at: '2026-11-30T10:00:00.000Z' }) },
    });
    await follower(officeId);
    await gone(oldRow);
    await run();
    expect(await told()).toEqual(['holder_changed']);
    // The next edition knew it already.
    const next = (await insertDataBundle(db, { loadedAt: new Date(NOW) })).id;
    await db.delete(notifications);
    await run(NOW, next);
    expect(await told()).toEqual([]);
  });

  it.each([
    ['the same person in a new term', ['Ada', 'Old'], ['Ada', 'Old']],
    ['a nickname', ['Robert', 'Old'], ['Bob', 'Old']],
    ['an initial', ['R', 'Old'], ['Robert', 'Old']],
    ['a new last name', ['Ada', 'Old'], ['Ada', 'Old-Newer']],
    ['accents and case', ['Zoë', 'NUÑEZ'], ['Zoe', 'Nunez']],
  ] as const)('is silent for %s', async (_label, before, after) => {
    await insertGivenNameAlias(getTestDb(), { canonical: 'robert', alias: 'bob' });
    await turnover({}, { before: [...before], after: [...after] });
    await run();
    expect(await told()).toEqual([]);
  });

  it('is silent for a person who was merged', async () => {
    const { before, after } = await turnover();
    await getTestDb().update(people).set({ mergedInto: after }).where(eq(people.id, before));
    await run();
    expect(await told()).toEqual([]);
  });

  it('is silent when only the first day of the same holder was corrected', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    const row = await holder(officeId, await person('Ada', 'Same'), {
      since: FIRST_DAY,
      fieldMeta: { since: proof() },
    });
    await insertBundleChange(db, {
      bundleId,
      tableName: 'officeholders',
      rowKey: { id: row },
      before: { since: '2022-12-05', field_meta: {} },
    });
    await follower(officeId);
    await run();
    expect(await told()).toEqual([]);
  });

  it('is silent when a wrong holder of the same days is replaced', async () => {
    const { id: officeId } = await office();
    const wrong = await holder(officeId, await person('Ada', 'Wrong'), { since: '2026-11-30' });
    await follower(officeId);
    await gone(wrong);
    await holder(
      officeId,
      await person('Ben', 'Right'),
      { since: '2026-11-30', fieldMeta: { since: proof() } },
      bundleId,
    );
    await run();
    expect(await told()).toEqual([]);
  });

  it.each([
    ['no first day', { since: null }],
    ['a first day over 60 days ago', { since: '2026-10-09' }],
    ['a first day to come', { since: '2026-12-10' }],
    ['a first day with no proof', { fieldMeta: {} }],
    ['a first day that is the day of our read', { since: '2026-12-08' }],
    ['an unsure first day', { fieldMeta: { since: proof({ confidence: 'low' }) } }],
    [
      'a first day that was worked out',
      { fieldMeta: { since: proof({ derived: { rule: 'term_length', inputs: [] } }) } },
    ],
    [
      'a name the sources differ on',
      {
        fieldMeta: {
          since: proof(),
          person: proof({
            conflict: [{ value: 'Cy Other', source_url: SOURCE, checked_at: READ_AT }],
          }),
        },
      },
    ],
    ['a term that has ended', { termEndedOn: '2026-12-08' }],
  ] satisfies [string, Partial<NewOfficeholderRow>][])('is silent for %s', async (_label, next) => {
    await turnover(next);
    await run();
    expect(await told()).toEqual([]);
  });

  it('a first day is compared with the read in the time of the office too', async () => {
    // 03:00 UTC on the 8th is the evening of the 7th at the office.
    await turnover({
      fieldMeta: { since: proof({ checked_at: '2026-12-08T03:00:00.000Z' }) },
    });
    await run();
    expect(await told()).toEqual([]);
  });

  it('a first day is compared with the read in UTC as well', async () => {
    // 02:00 UTC on the 7th is still the 6th at the office.
    await turnover({
      fieldMeta: { since: proof({ checked_at: '2026-12-07T02:00:00.000Z' }) },
    });
    await run();
    expect(await told()).toEqual([]);
  });

  it('a member of long standing who was only now written down is not counted as new', async () => {
    const { officeId } = await turnover();
    await holder(
      officeId,
      await person('Cy', 'Long'),
      { since: '2024-01-08', fieldMeta: { since: proof() } },
      bundleId,
    );
    await run();
    expect((await rows()).map((row) => row.target)).toEqual([
      expect.objectContaining({ since: FIRST_DAY, more_count: 0 }),
    ]);
  });

  it('is silent for an office with no holder on file before, and for a new or retired office', async () => {
    const db = getTestDb();
    const { id: first } = await office();
    await follower(first);
    await holder(
      first,
      await person('Ben', 'New'),
      { since: FIRST_DAY, fieldMeta: { since: proof() } },
      bundleId,
    );
    const brought = await turnover();
    await insertBundleChange(db, {
      bundleId,
      officeId: brought.officeId,
      op: 'insert',
      before: null,
    });
    const retired = await turnover();
    await db.update(offices).set({ retiredAt: LOADED }).where(eq(offices.id, retired.officeId));
    await run();
    expect(await told()).toEqual([]);
  });

  it('is silent for a person with no page', async () => {
    const db = getTestDb();
    const retired = await turnover();
    await db.update(people).set({ retiredAt: LOADED }).where(eq(people.id, retired.after));
    const rostered = await turnover();
    await db.update(people).set({ rosterOnly: true }).where(eq(people.id, rostered.after));
    await run();
    expect(await told()).toEqual([]);
  });

  it('is silent when a later load took the change back, and when a load is repeated', async () => {
    const db = getTestDb();
    const { officeId, before, newRow, after } = await turnover();
    const next = (await insertDataBundle(db, { loadedAt: new Date(NOW) })).id;
    await gone(newRow, next);
    await holder(officeId, before, { since: '2022-12-05' }, next);
    await run();
    await run(NOW, next);
    expect(await told()).toEqual([]);
    // Brought again, told once; under a new record of the same person, not again.
    const third = (await insertDataBundle(db, { loadedAt: new Date('2026-12-09T16:00:00Z') })).id;
    await gone(
      (await db.select().from(officeholders).where(eq(officeholders.officeId, officeId)))[0]?.id ??
        '',
      third,
    );
    await holder(officeId, after, { since: FIRST_DAY, fieldMeta: { since: proof() } }, third);
    await run('2026-12-09T17:00:00.000Z', third);
    await run('2026-12-09T17:00:00.000Z', third);
    expect(await told()).toEqual(['holder_changed']);
    const other = await person('Cy', 'Else');
    await db
      .update(officeholders)
      .set({ personId: other })
      .where(eq(officeholders.officeId, officeId));
    await run('2026-12-09T17:30:00.000Z', third);
    expect(await told()).toEqual(['holder_changed']);
  });

  it('several new members of one body are one notice that names one and counts the rest', async () => {
    const { officeId } = await turnover();
    await holder(
      officeId,
      await person('Cy', 'Next'),
      { since: '2026-12-08', fieldMeta: { since: proof({ checked_at: NOW }) } },
      bundleId,
    );
    await run();
    expect((await rows()).map((row) => row.target)).toEqual([
      expect.objectContaining({ since: '2026-12-08', more_count: 1 }),
    ]);
  });

  it('a load with no change of a holder tells nothing', async () => {
    const { id: officeId } = await office();
    await holder(officeId, await person('Ada', 'Old'), {
      since: '2026-11-25',
      fieldMeta: { since: proof() },
    });
    await follower(officeId);
    await run();
    expect(await told()).toEqual([]);
  });
});

describe('office_news: the push', () => {
  const DAY = '2026-12-09T18:00:00.000Z';
  const NIGHT = '2026-12-10T05:00:00.000Z';

  async function push(userId: string, type: 'result_certified' | 'holder_changed', at = DAY) {
    const fake = new FakePush();
    await runJob(
      notifyPush,
      { kind: 'group', userId, type, sessionIds: null },
      { clock: new FakeClock(at), push: fake },
    );
    return fake.messages;
  }

  it('says that results are in, with no name, no votes and no money', async () => {
    const db = getTestDb();
    const { officeId, fan } = await resultScene();
    await insertPushToken(db, { userId: fan, timezone: 'America/New_York' });
    await certified(officeId, { totalVotes: 1234, winnerVotes: 987 });
    await run();
    const [row] = await db.select().from(offices).where(eq(offices.id, officeId));
    const [message] = await push(fan, 'result_certified');
    expect(message).toMatchObject({
      title: 'Results are in',
      body: `The Nov 3, 2026 election for ${row?.title ?? ''} has certified results.`,
      channelId: 'civic',
      data: { url: `/office/${row?.slug ?? ''}?section=results`, t: 'result_certified' },
    });
    expect(JSON.stringify(message)).not.toMatch(/1234|987|\$/);
  });

  it('names the new holder and the office, and waits for the morning', async () => {
    const { fan, slug, title } = await turnover();
    await insertPushToken(getTestDb(), { userId: fan, timezone: 'America/New_York' });
    await run();
    expect(await push(fan, 'holder_changed', NIGHT)).toEqual([]);
    expect(await push(fan, 'holder_changed')).toEqual([
      expect.objectContaining({
        title: 'New in office',
        body: `Ben New, ${title}.`,
        data: expect.objectContaining({ url: `/office/${slug}` }),
      }),
    ]);
  });

  it('is not sent once the news was taken back, the office retired or the switch turned off', async () => {
    const db = getTestDb();
    const { fan, newRow, officeId } = await turnover();
    await insertPushToken(db, { userId: fan, timezone: 'America/New_York' });
    await run();
    await db
      .update(users)
      .set({ notificationSettings: { holder_changed: { push: false } } })
      .where(eq(users.id, fan));
    expect(await push(fan, 'holder_changed')).toEqual([]);
    await db.update(users).set({ notificationSettings: {} }).where(eq(users.id, fan));
    await db.update(offices).set({ retiredAt: LOADED }).where(eq(offices.id, officeId));
    expect(await push(fan, 'holder_changed')).toEqual([]);
    await db.update(offices).set({ retiredAt: null }).where(eq(offices.id, officeId));
    await db.delete(officeholders).where(eq(officeholders.id, newRow));
    expect(await push(fan, 'holder_changed')).toEqual([]);
  });

  it('is not sent once the results are no longer certified, or the first day was years ago', async () => {
    const db = getTestDb();
    const { officeId, fan } = await resultScene();
    await insertPushToken(db, { userId: fan, timezone: 'America/New_York' });
    const resultId = await certified(officeId);
    const holders = await turnover();
    await insertPushToken(db, { userId: holders.fan, timezone: 'America/New_York' });
    await run();
    await db.update(results).set({ certified: false }).where(eq(results.id, resultId));
    expect(await push(fan, 'result_certified')).toEqual([]);
    await db
      .update(officeholders)
      .set({ since: '2018-12-03' })
      .where(eq(officeholders.id, holders.newRow));
    expect(await push(holders.fan, 'holder_changed')).toEqual([]);
    // Put right again, both are sent: nothing else kept them back.
    await db.update(results).set({ certified: true }).where(eq(results.id, resultId));
    await db
      .update(officeholders)
      .set({ since: FIRST_DAY })
      .where(eq(officeholders.id, holders.newRow));
    expect(await push(fan, 'result_certified')).toHaveLength(1);
    expect(await push(holders.fan, 'holder_changed')).toHaveLength(1);
  });

  it('keeps an office with a private run off the lock screen', async () => {
    const db = getTestDb();
    const { fan, officeId } = await turnover();
    await insertPushToken(db, { userId: fan, timezone: 'America/New_York' });
    await insertDeclaration(db, { userId: fan, officeId });
    await run();
    expect(await rows()).toHaveLength(1);
    expect(await push(fan, 'holder_changed')).toEqual([]);
  });
});
