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
  insertCandidacy,
  insertDataBundle,
  insertDeclaration,
  insertElection,
  insertFollow,
  insertGivenNameAlias,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPersonMerge,
  insertPushToken,
  insertResult,
  insertUser,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { notifyEvent } from './event.ts';
import { NEWS_PER_PERSON_MAX } from './office-news-rows.ts';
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
/** A random id: its digits say nothing, and may be any number by chance. */
const ANY_ID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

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

async function office(
  state = 'ZZ',
  seats = 1,
): Promise<{ id: string; slug: string; title: string }> {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, { state, timezone: 'America/New_York' });
  return insertOffice(db, { jurisdictionId: jurisdiction.id, state, seats });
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
      seat_label: row?.seatLabel,
      since: row?.since,
      until: row?.until,
      term_end: row?.termEnd,
      term_ended_on: row?.termEndedOn,
      field_meta: row?.fieldMeta,
    },
  });
}

/** A holder whose term a source says ends on FIRST_DAY. */
const endingTerm = (): Partial<NewOfficeholderRow> => ({
  since: '2022-12-05',
  termEnd: FIRST_DAY,
  fieldMeta: { term_end: proof() },
});

/** A holder who took office on FIRST_DAY, as a source states it. */
const newTerm = (extra: Partial<NewOfficeholderRow> = {}): Partial<NewOfficeholderRow> => ({
  since: FIRST_DAY,
  fieldMeta: { since: proof() },
  ...extra,
});

/** Closes a holder's row on `until`, as the loader does. */
async function closed(rowId: string, until: string, load: string | null = bundleId): Promise<void> {
  const db = getTestDb();
  await db.update(officeholders).set({ until }).where(eq(officeholders.id, rowId));
  if (load !== null) {
    await insertBundleChange(db, {
      bundleId: load,
      tableName: 'officeholders',
      rowKey: { id: rowId },
      before: { until: null },
    });
  }
}

/** The next edition, loaded `days` after LOADED. */
async function nextLoad(days = 1): Promise<{ id: string; at: string }> {
  const loadedAt = new Date(LOADED.getTime() + days * 86_400_000);
  const { id } = await insertDataBundle(getTestDb(), { loadedAt });
  return { id, at: new Date(loadedAt.getTime() + 3_600_000).toISOString() };
}

/** A followed body of `seats` seats with `onFile` members of long standing, whose terms end on FIRST_DAY. */
async function body(seats: number, onFile: number) {
  const { id: officeId } = await office('ZZ', seats);
  const fan = await follower(officeId);
  const members: { person: string; row: string }[] = [];
  for (let n = 0; n < onFile; n += 1) {
    const member = await person(`Member${String.fromCharCode(65 + n)}`, `Sitting${String(n)}`);
    members.push({ person: member, row: await holder(officeId, member, endingTerm()) });
  }
  return { officeId, fan, members };
}

/** A certified general of the office that these people won, there before every bundle of the test. */
async function wonBy(officeId: string, names: string[], electionDate = ELECTION_DAY) {
  await certified(
    officeId,
    {
      electionDate,
      candidates: [
        ...names.map((name) => ({ name, party: null, votes: 10, winner: true })),
        { name: 'Lost Runner', party: null, votes: 1, winner: false },
      ],
    },
    null,
  );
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
  const oldRow = await holder(officeId, before, endingTerm());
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

  it('two seats of one day are one notice, also when the second is certified later', async () => {
    const { officeId } = await resultScene();
    await certified(officeId, { seat: 'ward-1' });
    await certified(officeId, { seat: 'ward-2' });
    await run();
    expect(await told()).toEqual(['result_certified']);
    const later = await nextLoad();
    await certified(officeId, { seat: 'ward-3' }, later.id);
    await run(later.at, later.id);
    expect(await told()).toEqual(['result_certified']);
  });

  it('a certified result that comes back by seat is no news, and one that was not certified is', async () => {
    const db = getTestDb();
    for (const [certifiedBefore, news] of [
      [true, 0],
      [false, 1],
    ] as const) {
      const { officeId, fan } = await resultScene();
      await insertBundleChange(db, {
        bundleId,
        tableName: 'results',
        rowKey: { id: newId() },
        op: 'delete',
        before: {
          office_id: officeId,
          election_date: ELECTION_DAY,
          kind: 'general',
          party: null,
          seat: null,
          certified: certifiedBefore,
        },
      });
      await certified(officeId, { seat: 'ward-1' });
      await certified(officeId, { seat: 'ward-2' });
      await run();
      expect((await rows()).filter((row) => row.userId === fan)).toHaveLength(news);
    }
  });

  it('another seat voted on nearby is news, and the same one under another day is not', async () => {
    const near = { electionDate: '2026-11-17' };
    for (const [before, seat, news] of [
      ['ward-1', 'ward-2', 1],
      ['ward-1', 'ward-1', 0],
      [null, 'ward-1', 0],
    ] as const) {
      const { officeId, fan } = await resultScene();
      await certified(officeId, { ...near, seat: before }, null);
      await certified(officeId, { seat });
      await run();
      expect((await rows()).filter((row) => row.userId === fan)).toHaveLength(news);
    }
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
    // Another state, whose earlier results are not certified, or are of another level.
    const other = await office('XX');
    await follower(other.id);
    await certified(other.id);
    await certified(
      (await office('XX')).id,
      { electionDate: '2024-11-05', certified: false },
      null,
    );
    const county = await insertOffice(db, {
      officeTypeId: 'county-commission',
      jurisdictionId: (await insertJurisdiction(db, { state: 'XX' })).id,
      state: 'XX',
    });
    await certified(county.id, { electionDate: '2024-11-05' }, null);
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

  it('a recorded change that names no row neither silences the news nor lets old news through', async () => {
    const { officeId } = await resultScene();
    await certified(officeId);
    const corrected = (await office()).id;
    await follower(corrected);
    await certified(corrected, { kind: 'primary', party: 'democratic' }, null);
    await certified(corrected, { kind: 'primary', party: 'republican' });
    await insertBundleChange(getTestDb(), {
      bundleId,
      tableName: 'results',
      rowKey: {},
      op: 'insert',
      before: null,
    });
    await run();
    expect((await rows()).map((row) => row.target)).toEqual([
      expect.objectContaining({ id: officeId }),
    ]);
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
    const later = (await office()).id;
    await follower(later);
    await certified(later, {}, next);
    await run();
    // The news of the later load waits for its own run.
    expect((await rows()).map((row) => row.target)).toEqual([
      expect.objectContaining({ id: officeId, bundle_id: bundleId }),
    ]);
    await run(NOW, next);
    expect(await told()).toEqual(['result_certified', 'result_certified']);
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

  /** `count` more offices that this person follows, each with certified results of this load. */
  async function moreNews(fan: string, count: number): Promise<string[]> {
    const ids: string[] = [];
    for (let n = 0; n < count; n += 1) {
      const more = (await office()).id;
      await insertFollow(getTestDb(), { followerId: fan, targetType: 'office', targetId: more });
      await certified(more);
      ids.push(more);
    }
    return ids;
  }

  const cappedLines = () =>
    captureLogs()
      .lines.filter((line) => line.parsed.event === 'notify.event.capped')
      .map((line) => ({ counted: line.parsed['counted'], leftOut: line.parsed['leftOut'] }));

  it('someone with news of five offices is told of each', async () => {
    const { officeId, fan } = await resultScene();
    await certified(officeId, { electionDate: '2026-11-10' });
    await moreNews(fan, NEWS_PER_PERSON_MAX - 1);
    await run();
    await run();
    const targets = (await rows()).map((row) => row.target);
    expect(targets).toHaveLength(NEWS_PER_PERSON_MAX);
    expect(targets[0]).toMatchObject({ id: officeId, election_date: '2026-11-10' });
    expect(cappedLines()).toEqual([]);
  });

  it('someone with news of more offices gets one row with the true number, once', async () => {
    const { officeId, fan } = await resultScene();
    await certified(officeId, { electionDate: '2026-11-10' });
    const others = await moreNews(fan, NEWS_PER_PERSON_MAX + 6);
    // Another follower of one of them is told of that one.
    const [one = ''] = others;
    const single = await follower(one);
    // Someone who turned these off is not counted among those cut.
    const off = await follower(officeId, { result_certified: { push: false } });
    for (const id of others) {
      await insertFollow(getTestDb(), { followerId: off, targetType: 'office', targetId: id });
    }
    await run();
    await run();
    const told = await rows();
    expect(told).toHaveLength(2);
    expect(told.find((row) => row.userId === single)?.target).toEqual(
      resultCertifiedRow({ officeId: one, electionDate: ELECTION_DAY, bundleId }).target,
    );
    expect(told.find((row) => row.userId === fan)?.target).toEqual({
      type: 'office',
      id: officeId,
      election_date: '2026-11-10',
      bundle_id: bundleId,
      summary: {
        office_count: 12,
        keys: [
          `${officeId}:2026-11-10`,
          ...[...others].sort().map((id) => `${id}:${ELECTION_DAY}`),
        ],
      },
    });
    expect(cappedLines()).toEqual([{ counted: 12, leftOut: 0 }]);
    const capped = captureLogs().lines.filter((line) => line.raw.includes('notify.event.capped'));
    expect(capped.map((line) => line.parsed.level)).toEqual(['info']);
  });

  it('what one row counted is not told again by a later load, and new news is', async () => {
    const db = getTestDb();
    const { officeId, fan } = await resultScene();
    await certified(officeId);
    const others = await moreNews(fan, NEWS_PER_PERSON_MAX);
    await run();
    expect(await rows()).toHaveLength(1);
    // The load is undone, and the next edition brings the same results and one more.
    await db.delete(results).where(eq(results.certified, true));
    await db
      .update(dataBundles)
      .set({ status: 'reverted', loadedAt: null })
      .where(eq(dataBundles.id, bundleId));
    await certified((await office()).id, { electionDate: '2024-11-05' }, null);
    const next = await nextLoad();
    for (const id of [officeId, ...others]) {
      await certified(id, {}, next.id);
    }
    const [late = ''] = others;
    await certified(late, { kind: 'general_runoff', electionDate: RUNOFF_DAY }, next.id);
    await run(next.at, next.id);
    expect((await rows()).map((row) => row.target)).toEqual([
      expect.objectContaining({ summary: expect.objectContaining({ office_count: 6 }) }),
      expect.objectContaining({ id: late, election_date: RUNOFF_DAY }),
    ]);
  });

  it('offices followed between two runs never make a second notice of many, and are logged', async () => {
    const { officeId, fan } = await resultScene();
    await certified(officeId);
    await moreNews(fan, NEWS_PER_PERSON_MAX - 2);
    await run();
    expect(await rows()).toHaveLength(NEWS_PER_PERSON_MAX - 1);
    await moreNews(fan, 3);
    await run();
    const targets = (await rows()).map((row) => row.target as { summary?: unknown });
    expect(targets).toHaveLength(NEWS_PER_PERSON_MAX);
    expect(targets.every((target) => target.summary === undefined)).toBe(true);
    expect(cappedLines()).toEqual([{ counted: 0, leftOut: 2 }]);
  });

  it('a load with news of hundreds of offices leaves none of them out', async () => {
    const db = getTestDb();
    const { officeId } = await resultScene();
    const [{ jurisdictionId } = { jurisdictionId: '' }] = await db
      .select({ jurisdictionId: offices.jurisdictionId })
      .from(offices)
      .where(eq(offices.id, officeId));
    await certified(officeId);
    for (let n = 0; n < 501; n += 1) {
      const more = await insertOffice(db, { jurisdictionId, state: 'ZZ' });
      await follower(more.id);
      await certified(more.id);
    }
    await run();
    expect(await rows()).toHaveLength(502);
    expect(cappedLines()).toEqual([]);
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
    const { id: officeId } = await office();
    const oldRow = await holder(officeId, await person('Ada', 'Old'), { since: '2022-12-05' });
    await closed(oldRow, '2026-12-06');
    await follower(officeId);
    await holder(officeId, await person('Ben', 'New'), newTerm(), bundleId);
    const { id: empty } = await office();
    await holder(empty, await person('Cy', 'Past'), { since: '2019-01-01', until: '2026-11-20' });
    await follower(empty);
    await holder(empty, await person('Dee', 'Next'), newTerm(), bundleId);
    await run();
    expect(await told()).toEqual(['holder_changed', 'holder_changed']);
  });

  it('a holder on file before their first day is told when that day has come', async () => {
    const db = getTestDb();
    const { id: officeId } = await office();
    const oldRow = await holder(officeId, await person('Ada', 'Old'), endingTerm());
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
    // Brought again: he held the seat before, and no source says that he left it.
    const third = (await insertDataBundle(db, { loadedAt: new Date('2026-12-09T16:00:00Z') })).id;
    await gone(
      (await db.select().from(officeholders).where(eq(officeholders.officeId, officeId)))[0]?.id ??
        '',
      third,
    );
    await holder(officeId, after, { since: FIRST_DAY, fieldMeta: { since: proof() } }, third);
    await run('2026-12-09T17:00:00.000Z', third);
    expect(await told()).toEqual([]);
  });

  it('a holder whose record was replaced since is not told again', async () => {
    const { officeId } = await turnover();
    await run();
    const other = await person('Cy', 'Else');
    await getTestDb()
      .update(officeholders)
      .set({ personId: other })
      .where(eq(officeholders.officeId, officeId));
    await run();
    expect(await told()).toEqual(['holder_changed']);
  });

  it('several new members of one body are one notice that names one and counts the rest', async () => {
    const { officeId, members } = await body(3, 3);
    await gone(members[0]?.row ?? '');
    await gone(members[1]?.row ?? '');
    await holder(officeId, await person('Ben', 'New'), newTerm(), bundleId);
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

  it('new holders of many offices are one row with the true number, and none is told again', async () => {
    const db = getTestDb();
    const first = await turnover();
    const scenes = [first];
    for (let n = 0; n < NEWS_PER_PERSON_MAX; n += 1) {
      const scene = await turnover();
      await insertFollow(db, {
        followerId: first.fan,
        targetType: 'office',
        targetId: scene.officeId,
      });
      scenes.push(scene);
    }
    await run();
    const mine = async () =>
      (await rows()).filter((row) => row.userId === first.fan).map((row) => row.target);
    expect(await mine()).toEqual([
      expect.objectContaining({
        summary: {
          office_count: 6,
          keys: expect.arrayContaining(
            scenes.map((scene) => `${scene.officeId}:${scene.after}:${FIRST_DAY}`),
          ),
        },
      }),
    ]);
    // Another record of the same holder in the next edition is no news.
    await db
      .update(officeholders)
      .set({ personId: await person('Cy', 'Else') })
      .where(eq(officeholders.officeId, first.officeId));
    await run();
    expect(await mine()).toHaveLength(1);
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

// The first day on file is often the first day of the present term. So a person is new only when the
// seat is known to have changed hands.
describe('office_news: the followers of a person', () => {
  async function personFollower(personId: string): Promise<string> {
    const db = getTestDb();
    const user = await insertUser(db);
    await insertFollow(db, { followerId: user.id, targetType: 'person', targetId: personId });
    return user.id;
  }

  async function open(): Promise<void> {
    await getTestDb().execute(
      sql`update app_flags set enabled = true where key = 'activity_reader_on'`,
    );
  }

  /** The office's certified result of `day`, with these people of its race. */
  async function raceOf(
    officeId: string,
    runners: readonly { personId: string; status: string }[],
    electionDate = ELECTION_DAY,
  ): Promise<void> {
    const db = getTestDb();
    const election = await insertElection(db, { officeId, electionDate });
    for (const { personId, status } of runners) {
      await insertCandidacy(db, { personId, electionId: election.id, status });
    }
    await certified(officeId, { electionDate, electionId: election.id });
  }

  it('hear of the certified result that names the person, and of no other', async () => {
    const db = getTestDb();
    const { officeId, fan } = await resultScene();
    // Nobody follows this office: the news is only of the person.
    const quiet = (await office()).id;
    const winner = await person('Win', 'Ner');
    const loser = await person('Los', 'Er');
    const gone = await person('No', 'Longer');
    const joined = await person('Win', 'Nerr', { mergedInto: winner });
    await insertPersonMerge(db, { fromPersonId: joined, toPersonId: winner });
    await raceOf(quiet, [
      { personId: winner, status: 'won' },
      { personId: loser, status: 'lost' },
      { personId: gone, status: 'withdrawn' },
    ]);
    await certified(officeId);
    const winnerFan = await personFollower(winner);
    const early = await personFollower(joined);
    const loserFan = await personFollower(loser);
    await personFollower(gone);
    const everything = await personFollower(winner);
    await insertFollow(db, { followerId: everything, targetType: 'person', targetId: loser });
    for (const targetId of [quiet, officeId]) {
      await insertFollow(db, { followerId: everything, targetType: 'office', targetId });
    }
    await open();
    await run();
    await run();
    const { target } = resultCertifiedRow({
      officeId: quiet,
      electionDate: ELECTION_DAY,
      bundleId,
    });
    const written = await rows();
    expect(written.filter((row) => row.userId === winnerFan)).toEqual([
      { userId: winnerFan, type: 'result_certified', target },
    ]);
    expect(written.map((row) => row.userId).sort()).toEqual(
      [fan, winnerFan, early, loserFan, everything, everything].sort(),
    );
  });

  it('hear nothing while the switch is closed', async () => {
    await resultScene();
    const quiet = (await office()).id;
    const winner = await person('Win', 'Ner');
    await raceOf(quiet, [{ personId: winner, status: 'won' }]);
    await personFollower(winner);
    await run();
    expect(await rows()).toEqual([]);
  });

  it('hear that the person is new in office, also when another is named to the office', async () => {
    const db = getTestDb();
    const { officeId, fan, members } = await body(2, 2);
    const names = [
      ['Ben', 'New'],
      ['Cay', 'Newer'],
    ] as const;
    for (const member of members) {
      await gone(member.row);
    }
    const taken: string[] = [];
    for (const [first, last] of names) {
      const id = await person(first, last);
      await holder(officeId, id, newTerm(), bundleId);
      taken.push(id);
    }
    const fans = await Promise.all(taken.map(personFollower));
    const both = await personFollower(taken[1] ?? '');
    await insertFollow(db, { followerId: both, targetType: 'office', targetId: officeId });
    await run();
    const whole = (await rows())[0]?.target as { person_id: string; more_count: number };
    expect(whole.more_count).toBe(1);
    expect((await rows()).map((row) => row.userId).sort()).toEqual([fan, both].sort());
    await open();
    await run();
    await run();
    const written = await rows();
    expect(written).toHaveLength(4);
    const named = fans.map((id) => written.find((row) => row.userId === id)?.target);
    expect(named).toEqual(
      taken.map((personId) =>
        personId === whole.person_id
          ? whole
          : expect.objectContaining({ person_id: personId, more_count: 0 }),
      ),
    );
  });
});

describe('office_news: evidence that a seat changed hands', () => {
  it('is silent for a member who was missed until now and arrives with the day of the present term', async () => {
    const { officeId } = await body(7, 6);
    await holder(officeId, await person('Gail', 'Missed'), newTerm(), bundleId);
    // A certified win says who was elected, and not that she was not there before.
    await wonBy(officeId, ['Gail Missed']);
    await run();
    expect(await told()).toEqual([]);
  });

  it('is silent when the missed member arrives as another member leaves', async () => {
    const { officeId, members } = await body(7, 6);
    await closed(members[0]?.row ?? '', '2026-12-06');
    await holder(officeId, await person('Gail', 'Missed'), newTerm(), bundleId);
    await run();
    expect(await told()).toEqual([]);
  });

  it('is silent for a member one load drops and the next brings back', async () => {
    const { officeId, members } = await body(7, 7);
    const [first, second] = members;
    await getTestDb()
      .update(officeholders)
      .set(newTerm())
      .where(eq(officeholders.officeId, officeId));
    await gone(first?.row ?? '');
    const next = await nextLoad();
    await holder(officeId, first?.person ?? '', newTerm(), next.id);
    await run();
    await run(next.at, next.id);
    expect(await told()).toEqual([]);
    // Another leaves as she comes back: she held the seat before all the same.
    const third = await nextLoad(2);
    const [row] = await getTestDb()
      .select()
      .from(officeholders)
      .where(eq(officeholders.personId, first?.person ?? ''));
    await gone(row?.id ?? '', third.id);
    await run(third.at, third.id);
    const fourth = await nextLoad(3);
    await closed(second?.row ?? '', '2026-12-06', fourth.id);
    await holder(officeId, first?.person ?? '', newTerm(), fourth.id);
    await run(fourth.at, fourth.id);
    expect(await told()).toEqual([]);
  });

  it.each([
    ['no end day', { termEnd: null, fieldMeta: {} }],
    ['an end day years away', { termEnd: '2028-12-04' }],
    [
      'an end day that was worked out',
      { fieldMeta: { term_end: proof({ derived: { rule: 'term_length', inputs: [] } }) } },
    ],
    [
      'an end day the sources differ on',
      {
        fieldMeta: {
          term_end: proof({
            conflict: [{ value: '2028-12-04', source_url: SOURCE, checked_at: READ_AT }],
          }),
        },
      },
    ],
    ['an end day with no page', { fieldMeta: {} }],
  ] satisfies [string, Partial<NewOfficeholderRow>][])(
    'is silent when the holder before is gone with %s',
    async (_label, before) => {
      const { id: officeId } = await office();
      const oldRow = await holder(officeId, await person('Ada', 'Old'), {
        ...endingTerm(),
        ...before,
      });
      await follower(officeId);
      await gone(oldRow);
      await holder(officeId, await person('Ben', 'New'), newTerm(), bundleId);
      await run();
      expect(await told()).toEqual([]);
    },
  );

  it('a term that is over by law, with nobody to follow until now, is an end day', async () => {
    const { id: officeId } = await office();
    const oldRow = await holder(officeId, await person('Ada', 'Old'), {
      since: '2022-12-05',
      termEndedOn: '2026-12-06',
      fieldMeta: { term_ended_on: proof() },
    });
    await follower(officeId);
    await gone(oldRow);
    await holder(officeId, await person('Ben', 'New'), newTerm(), bundleId);
    await run();
    expect(await told()).toEqual(['holder_changed']);
  });

  it('is silent when more people are new than people are gone', async () => {
    const { officeId, members } = await body(7, 7);
    await gone(members[0]?.row ?? '');
    await holder(officeId, await person('Ben', 'New'), newTerm(), bundleId);
    await holder(
      officeId,
      await person('Cy', 'Long'),
      { since: '2024-01-08', fieldMeta: { since: proof() } },
      bundleId,
    );
    await run();
    expect(await told()).toEqual([]);
  });

  it('a body whose size nobody states needs a day on which a member left', async () => {
    const db = getTestDb();
    const { officeId, members } = await body(6, 6);
    await db.update(offices).set({ seatsKnown: false }).where(eq(offices.id, officeId));
    await gone(members[0]?.row ?? '');
    await holder(officeId, await person('Ben', 'New'), newTerm(), bundleId);
    await run();
    expect(await told()).toEqual([]);
    const next = await nextLoad();
    await closed(members[1]?.row ?? '', '2026-12-06', next.id);
    await holder(officeId, await person('Cy', 'Next'), newTerm(), next.id);
    await run(next.at, next.id);
    expect(await told()).toEqual(['holder_changed']);
  });

  it('a holder more of a placeholder replaces nobody', async () => {
    const db = getTestDb();
    const { officeId, members } = await body(1, 1);
    await db.update(offices).set({ placeholder: true }).where(eq(offices.id, officeId));
    await gone(members[0]?.row ?? '');
    await holder(officeId, await person('Ben', 'New'), newTerm(), bundleId);
    await run();
    expect(await told()).toEqual([]);
  });

  it('a seat with a name is taken over from the person who held that seat', async () => {
    const { id: officeId } = await office('ZZ', 3);
    await follower(officeId);
    const seat = async (n: number) =>
      holder(officeId, await person(`Member${String(n)}`, `Sitting${String(n)}`), {
        ...endingTerm(),
        seatLabel: `Seat ${String(n)}`,
      });
    const [first] = [await seat(1), await seat(2), await seat(3)];
    await gone(first);
    // The person who left held seat 1, and the new row says seat 2.
    const wrong = await holder(
      officeId,
      await person('Ben', 'New'),
      newTerm({ seatLabel: 'Seat 2' }),
      bundleId,
    );
    await run();
    expect(await told()).toEqual([]);
    await getTestDb()
      .update(officeholders)
      .set({ seatLabel: 'Seat 1' })
      .where(eq(officeholders.id, wrong));
    await run();
    expect(await told()).toEqual(['holder_changed']);
  });

  it('a seat that a source called vacant is filled, and only as many as were vacant', async () => {
    const db = getTestDb();
    const { officeId } = await body(7, 6);
    await db
      .update(offices)
      .set({ seatsUpNext: 3, vacantSeatsUpNext: null })
      .where(eq(offices.id, officeId));
    await insertBundleChange(db, { bundleId, officeId, before: { vacant_seats_up_next: 1 } });
    await holder(officeId, await person('Ben', 'New'), newTerm(), bundleId);
    const late = await holder(officeId, await person('Cy', 'Next'), newTerm(), bundleId);
    await run();
    expect(await told()).toEqual([]);
    await db.delete(officeholders).where(eq(officeholders.id, late));
    await run();
    expect(await told()).toEqual(['holder_changed']);
  });

  it('is silent when more seats have no holder on file than a source calls vacant', async () => {
    const db = getTestDb();
    const { officeId } = await body(7, 5);
    await db
      .update(offices)
      .set({ seatsUpNext: 3, vacantSeatsUpNext: 1 })
      .where(eq(offices.id, officeId));
    await holder(officeId, await person('Gail', 'Missed'), newTerm(), bundleId);
    await run();
    expect(await told()).toEqual([]);
  });

  /** Ada Old leaves the file with no end day, and Ben New arrives. */
  async function replacedWithNoDay() {
    const { id: officeId } = await office();
    const oldRow = await holder(officeId, await person('Ada', 'Old'), {
      since: '2022-12-05',
      fieldMeta: { since: proof({ checked_at: '2026-12-01T10:00:00.000Z' }) },
    });
    await follower(officeId);
    await gone(oldRow);
    await holder(officeId, await person('Ben', 'New'), newTerm(), bundleId);
    return officeId;
  }

  it('a certified win of someone who did not hold the seat is evidence', async () => {
    await wonBy(await replacedWithNoDay(), ['BEN NEW']);
    await run();
    expect(await told()).toEqual(['holder_changed']);
  });

  it.each([
    ['another person won', async (id: string) => wonBy(id, ['Cy Else'])],
    [
      'they lost',
      async (id: string) =>
        certified(
          id,
          {
            candidates: [
              { name: 'Ben New', party: null, votes: 1, winner: false },
              { name: 'Cy Else', party: null, votes: 2, winner: true },
            ],
          },
          null,
        ),
    ],
    ['only the last name is given', async (id: string) => wonBy(id, ['New'])],
    ['the win is over a year old', async (id: string) => wonBy(id, ['Ben New'], '2025-11-04')],
    [
      'the election came after the first day',
      async (id: string) => wonBy(id, ['Ben New'], '2026-12-08'),
    ],
    [
      'a later election before the first day names another',
      async (id: string) => {
        await wonBy(id, ['Ben New'], '2026-05-05');
        await wonBy(id, ['Cy Else']);
      },
    ],
    [
      'the win is not certified',
      async (id: string) =>
        certified(
          id,
          {
            certified: false,
            candidates: [{ name: 'Ben New', party: null, votes: 1, winner: true }],
          },
          null,
        ),
    ],
    [
      'the win is of a primary',
      async (id: string) =>
        certified(
          id,
          {
            kind: 'primary',
            candidates: [{ name: 'Ben New', party: null, votes: 1, winner: true }],
          },
          null,
        ),
    ],
  ] satisfies [string, (id: string) => Promise<unknown>][])(
    'is silent when %s',
    async (_label, results) => {
      await results(await replacedWithNoDay());
      await run();
      expect(await told()).toEqual([]);
    },
  );

  it('is silent for a person who won the office before, whoever was on file', async () => {
    const officeId = await replacedWithNoDay();
    await wonBy(officeId, ['Ben New']);
    await wonBy(officeId, ['Ben New'], '2022-11-08');
    const named = await turnover();
    await wonBy(named.officeId, ['Ben New'], '2022-11-08');
    await run();
    expect(await told()).toEqual([]);
  });

  it('a former holder who left long ago, as a source states it, may be new again', async () => {
    const { officeId, after } = await turnover();
    await holder(officeId, after, { since: '2010-12-06', until: '2014-12-01' });
    await wonBy(officeId, ['Ben New'], '2010-11-02');
    await run();
    expect(await told()).toEqual(['holder_changed']);
  });

  it('is silent for a holder an earlier load dropped, as the next one leaves', async () => {
    const { id: officeId } = await office();
    const ada = await holder(officeId, await person('Ada', 'Old'), endingTerm());
    const ben = await person('Ben', 'New');
    await follower(officeId);
    await gone(await holder(officeId, ben, { since: '2022-12-05' }));
    const next = await nextLoad();
    await gone(ada, next.id);
    await holder(officeId, ben, newTerm(), next.id);
    await run(next.at, next.id);
    expect(await told()).toEqual([]);
  });

  it('is silent for a former holder of this fall', async () => {
    const { officeId, after } = await turnover();
    await holder(officeId, after, { since: '2010-12-06', until: '2026-11-30' });
    await run();
    expect(await told()).toEqual([]);
  });
});

describe('office_news: a holder read on their first day', () => {
  const FIRST_READ = `${FIRST_DAY}T18:00:00.000Z`;

  /** The page is read on the very day Ben New takes office. */
  async function readOnFirstDay() {
    return turnover({ fieldMeta: { since: proof({ checked_at: FIRST_READ }) } });
  }

  /** A later read writes `next` over the holder's row. */
  async function readAgain(rowId: string, load: string, next: Partial<NewOfficeholderRow>) {
    const db = getTestDb();
    const [row] = await db.select().from(officeholders).where(eq(officeholders.id, rowId));
    await db.update(officeholders).set(next).where(eq(officeholders.id, rowId));
    await insertBundleChange(db, {
      bundleId: load,
      tableName: 'officeholders',
      rowKey: { id: rowId },
      before: {
        field_meta: row?.fieldMeta,
        ...(next.since === undefined ? {} : { since: row?.since }),
      },
    });
  }

  it('is told once, when a later read states the same day', async () => {
    const { newRow, after } = await readOnFirstDay();
    await run();
    expect(await told()).toEqual([]);
    // An edition that reads nothing new of it changes nothing.
    const quiet = await nextLoad();
    await run(quiet.at, quiet.id);
    expect(await told()).toEqual([]);
    const next = await nextLoad(3);
    await readAgain(newRow, next.id, { fieldMeta: { since: proof() } });
    await run(next.at, next.id);
    await run(next.at, next.id);
    expect((await rows()).map((row) => row.target)).toEqual([
      expect.objectContaining({ person_id: after, since: FIRST_DAY }),
    ]);
    // A follower who comes later is not told of it by the editions after.
    const later = await nextLoad(5);
    await getTestDb().delete(notifications);
    await run(later.at, later.id);
    expect(await told()).toEqual([]);
  });

  it('is silent when the later read states another day', async () => {
    const { newRow } = await readOnFirstDay();
    const next = await nextLoad(3);
    await readAgain(newRow, next.id, { since: '2026-12-04', fieldMeta: { since: proof() } });
    await run(next.at, next.id);
    const later = await nextLoad(5);
    await run(later.at, later.id);
    expect(await told()).toEqual([]);
  });

  it('needs the same evidence: a member missed until then is not new when read again', async () => {
    const { officeId } = await body(7, 6);
    const row = await holder(
      officeId,
      await person('Gail', 'Missed'),
      { since: FIRST_DAY, fieldMeta: { since: proof({ checked_at: FIRST_READ }) } },
      bundleId,
    );
    const next = await nextLoad(3);
    await readAgain(row, next.id, { fieldMeta: { since: proof() } });
    await run(next.at, next.id);
    expect(await told()).toEqual([]);
  });

  it('is silent when the load that brought the holder was the first one', async () => {
    const { newRow } = await readOnFirstDay();
    await getTestDb().delete(dataBundles).where(eq(dataBundles.loadedAt, LOADED_BEFORE));
    const next = await nextLoad(3);
    await readAgain(newRow, next.id, { fieldMeta: { since: proof() } });
    await run(next.at, next.id);
    expect(await told()).toEqual([]);
  });

  it('a holder put on file before the first day is told when it has come, though nothing else changes', async () => {
    const db = getTestDb();
    const { newRow } = await turnover({
      since: '2026-12-11',
      fieldMeta: { since: proof() },
    });
    await run();
    expect(await told()).toEqual([]);
    const next = await nextLoad(3);
    await run(next.at, next.id);
    expect(await told()).toEqual(['holder_changed']);
    await db.delete(notifications);
    const later = await nextLoad(4);
    await run(later.at, later.id);
    expect(await told()).toEqual([]);
    expect(newRow).not.toBe('');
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
    await certified(officeId, { totalVotes: 7_654_321, winnerVotes: 6_543_210 });
    await run();
    const [row] = await db.select().from(offices).where(eq(offices.id, officeId));
    const [message] = await push(fan, 'result_certified');
    expect(message).toMatchObject({
      title: 'Results are in',
      body: `The Nov 3, 2026 election for ${row?.title ?? ''} has certified results.`,
      channelId: 'civic',
      data: { url: `/office/${row?.slug ?? ''}?section=results`, t: 'result_certified' },
    });
    // All of it but the push token and the random ids. No fixture counts as far as these votes.
    const said = JSON.stringify({ ...message, to: '' }).replaceAll(ANY_ID, '');
    expect(said).toContain('result_certified');
    expect(said).not.toMatch(/7,?654,?321|6,?543,?210|\$/);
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

  it('a row for many offices names none, so a private run on one of them does not hold it back', async () => {
    const db = getTestDb();
    const { officeId, fan } = await resultScene();
    await insertPushToken(db, { userId: fan, timezone: 'America/New_York' });
    // The newest result, which the row would name.
    await certified(officeId, { electionDate: '2026-11-10' });
    await insertDeclaration(db, { userId: fan, officeId });
    for (let n = 0; n < NEWS_PER_PERSON_MAX; n += 1) {
      const more = (await office()).id;
      await insertFollow(db, { followerId: fan, targetType: 'office', targetId: more });
      await certified(more);
    }
    await run();
    const [message] = await push(fan, 'result_certified');
    expect(message).toMatchObject({
      body: 'Certified results for 6 offices.',
      data: { url: '/activity', t: 'result_certified' },
    });
    const [row] = await db.select().from(offices).where(eq(offices.id, officeId));
    expect(JSON.stringify(message)).not.toContain(row?.title ?? officeId);
  });

  it('a row for many offices says how many still stand when it is sent', async () => {
    const db = getTestDb();
    const { officeId, fan } = await resultScene();
    await insertPushToken(db, { userId: fan, timezone: 'America/New_York' });
    const newest = await certified(officeId, { electionDate: '2026-11-10' });
    const others: string[] = [];
    for (let n = 0; n < NEWS_PER_PERSON_MAX; n += 1) {
      const more = (await office()).id;
      await insertFollow(db, { followerId: fan, targetType: 'office', targetId: more });
      await certified(more);
      others.push(more);
    }
    await run();
    await db.update(results).set({ certified: false }).where(eq(results.id, newest));
    const again = () => db.update(notifications).set({ pushedAt: null });
    expect(await push(fan, 'result_certified')).toMatchObject([
      { body: 'Certified results for 5 offices.' },
    ]);
    const [last = '', ...retired] = others;
    await db.update(offices).set({ retiredAt: LOADED }).where(inArray(offices.id, retired));
    await again();
    const [row] = await db.select().from(offices).where(eq(offices.id, last));
    expect(await push(fan, 'result_certified')).toMatchObject([
      {
        body: `The Nov 3, 2026 election for ${row?.title ?? ''} has certified results.`,
        data: { url: `/office/${row?.slug ?? ''}?section=results` },
      },
    ]);
    // Told as one office, it keeps a private run on it off the lock screen.
    await insertDeclaration(db, { userId: fan, officeId: last });
    await again();
    expect(await push(fan, 'result_certified')).toEqual([]);
  });
});
