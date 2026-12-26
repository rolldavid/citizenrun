import type { Db } from '@citizenrun/db';
import { insertLoadingBundle } from '@citizenrun/db/bundle';
import {
  fixtureFilingRow,
  fixtureFilingSource,
  fixtureSurname,
  fixtureVersion,
  getTestDb,
  insertDeclaration,
  insertFollow,
  insertUser,
  resetStorage,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
} from '@citizenrun/db/testing';
import type { FixtureRows } from '@citizenrun/db/testing';
import {
  censusJurisdictionKey,
  civicId,
  electionKey,
  filingTrackKey,
  stateJurisdictionKey,
} from '@citizenrun/shared';
import type { BFiling, JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import { cleanupRetention } from '../cleanup/retention.ts';
import { notifyEvent } from '../notify/event.ts';
import { filingsMatch } from './filings-match.ts';
import { bundleLoad } from './load.ts';
import { bundleRevert } from './revert.ts';

// The notices of a full bundle its filings match holds (D-1115), through the real jobs: the load
// queues the deadline notices, the match queues the filing notices of the states it commits and
// holds the bundle for the state that crosses its ceiling, and an admin settles it days later.

const TODAY = '2027-01-15';
const START = Date.parse('2027-01-15T06:00:00Z');
const HOUR = 60 * 60 * 1000;
const ZZ_SEAT = 'zz-fixture-seat-001'; // with the crowd its new filing holds ZZ
const ZY_SEAT = 'zy-fixture-seat-001'; // its one new filing matches
const CROWD_SEAT = 'zz-fixture-seat-002';

let db: Db;

function datePlus(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const GENERAL = datePlus(TODAY, 200);
const electionOf = (seat: string): string => electionKey(seat, GENERAL, 'general', null);

/** The first row of a file with a key, copied. */
function copyOf(
  rows: readonly Record<string, unknown>[] | undefined,
  field: string,
  value: string,
): Record<string, unknown> {
  const found = rows?.find((row) => row[field] === value);
  if (found === undefined) {
    throw new Error(`No row with ${field} ${value}.`);
  }
  return structuredClone(found);
}

/** The ZZ fixture bundle with a second state, ZY: one county seat whose filing window is open. */
function twoStates(): FixtureRows {
  const files = zzBundle({ today: TODAY });
  const state = copyOf(files.jurisdictions, 'kind', 'state');
  const seat = copyOf(files.offices, 'source_key', ZZ_SEAT);
  const election = copyOf(files.elections, 'source_key', electionOf(ZZ_SEAT));
  const track = copyOf(files.filing_tracks, 'election_key', electionOf(ZZ_SEAT));
  const county = censusJurisdictionKey('980001');
  files.jurisdictions?.push(
    { ...state, source_key: stateJurisdictionKey('ZY'), state: 'ZY', name: 'Fixture Other State' },
    { ...state, source_key: county, kind: 'county', state: 'ZY', name: 'Fixture Other County' },
  );
  files.offices?.push({
    ...seat,
    source_key: ZY_SEAT,
    slug: ZY_SEAT,
    jurisdiction_key: county,
    title: 'Fixture Other Seat',
  });
  files.elections?.push({ ...election, source_key: electionOf(ZY_SEAT), office_key: ZY_SEAT });
  files.filing_tracks?.push({
    ...track,
    source_key: filingTrackKey(electionOf(ZY_SEAT), 'nonpartisan'),
    election_key: electionOf(ZY_SEAT),
    opens_on: datePlus(TODAY, -10),
    closes_on: datePlus(TODAY, 30),
  });
  return files;
}

function filing(
  state: 'ZZ' | 'ZY',
  seat: string,
  last: string,
  status: BFiling['raw']['status'] = 'filed',
): BFiling {
  return fixtureFilingRow({
    state,
    source: `${state.toLowerCase()}-list`,
    officeHint: seat,
    raw: {
      name: `Fixture ${last}`,
      first_name: 'Fixture',
      last_name: last,
      election_date: GENERAL,
      status,
    },
  });
}

/** The 25 that with one more hold ZZ: committees, whose candidacies count and tell nobody. */
function crowd(): BFiling[] {
  return Array.from({ length: 25 }, (_, i) =>
    filing('ZZ', CROWD_SEAT, fixtureSurname(i), 'committee_registered'),
  );
}

async function publish(minute: number, files: FixtureRows): Promise<string> {
  const version = fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full');
  await writeFixtureBundle({
    version,
    files,
    geometry: zzGeometry(),
    filingSources: ['ZZ', 'ZY'].flatMap((state) => {
      const rows = (files.filings ?? []).filter((row) => row.state === state);
      return rows.length === 0
        ? []
        : [fixtureFilingSource(String(rows[0]?.source), rows.length, { state })];
    }),
  });
  const id = await db.transaction((tx) => insertLoadingBundle(tx, { version, kind: 'full' }));
  if (id === null) {
    throw new Error('A bundle of this version already exists.');
  }
  return id;
}

async function statusOf(bundleId: string): Promise<string | undefined> {
  const [row] = await db.execute<{ status: string }>(
    sql`select status from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  return row?.status;
}

async function settle(bundleId: string, status: 'loading' | 'rejected'): Promise<void> {
  await db.execute(sql`update data_bundles set status = ${status} where id = ${bundleId}::uuid`);
}

/** J-bundle.load and the J-filings.match it queued, at one time. */
async function loadAndMatch(
  bundleId: string,
  mode: 'new' | 'approved' | 'reload',
  at: number,
): Promise<void> {
  const clock = new FakeClock(new Date(at));
  await db.execute(sql`delete from pgboss.job where name = 'filings.match'`);
  const loaded = await runJob(bundleLoad, { bundleId, mode }, { clock });
  expect(loaded.outcome, String(loaded.error)).toBe('completed');
  const queued = await peekQueue('filings.match');
  expect(queued).toHaveLength(1);
  const payload = queued[0]?.data as JobPayload<'filings.match'>;
  expect(payload).toEqual({ bundleId, approved: mode === 'approved' });
  const matched = await runJob(filingsMatch, payload, { clock });
  expect(matched.outcome, String(matched.error)).toBe('completed');
  // The database dated the records of this load by its own clock, which is behind the fake one.
  await db.execute(
    sql`update bundle_changes set created_at = ${new Date(at).toISOString()}::timestamptz
        where bundle_id = ${bundleId}::uuid and created_at < ${new Date(START).toISOString()}::timestamptz`,
  );
}

/**
 * Takes every queued notice off the queue and runs it, as the worker does when its time comes. The
 * events it returns leave out those of the crowd, which tell nobody (`told` would show it).
 */
async function runNotices(at: number): Promise<string[]> {
  const queued = await peekQueue('notify.event');
  await db.execute(sql`delete from pgboss.job where name = 'notify.event'`);
  const clock = new FakeClock(new Date(at));
  for (const job of queued) {
    const ran = await runJob(notifyEvent, job.data as JobPayload<'notify.event'>, { clock });
    expect(ran.outcome, String(ran.error)).toBe('completed');
  }
  const ofCrowd = new Set(crowd().map((row) => civicId('candidacies', row.filing_key)));
  return queued
    .map((job) => job.data as { event: string; candidacyId?: string })
    .filter((data) => data.candidacyId === undefined || !ofCrowd.has(data.candidacyId))
    .map((data) => data.event)
    .sort();
}

/** Every stored row as recipient, type and candidacy. */
async function told(): Promise<string[]> {
  const rows = await db.execute<{ line: string }>(
    sql`select concat_ws(' ', user_id, type, target ->> 'candidacy_id') as line from notifications`,
    'objects',
  );
  return rows.map((row) => row.line).sort();
}

/** The held bundle: ZZ's closing date moved, one new filing in each state, and who hears of it. */
async function heldBundle() {
  await loadBase();
  const officeId = (seat: string) => civicId('offices', seat);
  const runner = await insertUser(db);
  await insertDeclaration(db, {
    userId: runner.id,
    officeId: officeId(ZZ_SEAT),
    electionId: civicId('elections', electionOf(ZZ_SEAT)),
  });
  const followerOf = async (seat: string): Promise<string> => {
    const user = await insertUser(db);
    await insertFollow(db, {
      followerId: user.id,
      targetType: 'office',
      targetId: officeId(seat),
    });
    return user.id;
  };
  const zzFollower = await followerOf(ZZ_SEAT);
  const zyFollower = await followerOf(ZY_SEAT);

  const files = twoStates();
  const track = files.filing_tracks?.find((row) => row.election_key === electionOf(ZZ_SEAT));
  if (track === undefined) {
    throw new Error('No such track.');
  }
  const before = String(track.closes_on);
  track.closes_on = datePlus(before, 5);
  const zz = filing('ZZ', ZZ_SEAT, 'Heldstate');
  const zy = filing('ZY', ZY_SEAT, 'Matchedstate');
  const changed = { ...files, filings: [zz, ...crowd(), zy] };
  const bundleId = await publish(1, changed);
  await loadAndMatch(bundleId, 'new', START + 24 * HOUR);
  expect(await statusOf(bundleId)).toBe('held');
  const candidacyOf = (row: BFiling) => civicId('candidacies', row.filing_key);
  return {
    bundleId,
    changed,
    before,
    closesOn: track.closes_on,
    runnerId: runner.id,
    zzFollower,
    zyFollower,
    zz: candidacyOf(zz),
    zy: candidacyOf(zy),
  };
}

/** The next night's bundle with the same rows, held for ZZ like the first and approved at once. */
async function newerBundle(files: FixtureRows, at: number): Promise<string> {
  const bundleId = await publish(2, files);
  await loadAndMatch(bundleId, 'new', at);
  expect(await statusOf(bundleId)).toBe('held');
  await settle(bundleId, 'loading');
  await loadAndMatch(bundleId, 'approved', at + HOUR);
  expect(await statusOf(bundleId)).toBe('loaded');
  return bundleId;
}

/** What is live of the bundle: ZZ's closing date, and which of the two filings are candidacies. */
async function live(held: { zz: string; zy: string }) {
  const [row] = await db.execute<{ closes_on: string; zz: boolean; zy: boolean }>(
    sql`select (select closes_on::text from filing_tracks
                where election_id = ${civicId('elections', electionOf(ZZ_SEAT))}::uuid) as closes_on,
               exists (select 1 from candidacies where id = ${held.zz}::uuid) as zz,
               exists (select 1 from candidacies where id = ${held.zy}::uuid) as zy`,
    'objects',
  );
  return row;
}

async function loadBase(): Promise<void> {
  const bundleId = await publish(0, twoStates());
  const loaded = await runJob(
    bundleLoad,
    { bundleId, mode: 'new' },
    { clock: new FakeClock(new Date(START)) },
  );
  expect(loaded.outcome, String(loaded.error)).toBe('completed');
  expect(await statusOf(bundleId)).toBe('loaded');
}

beforeEach(async () => {
  db = getTestDb();
  await resetStorage();
  await db.execute(sql`delete from staging.bundle_rows`);
});

/** Every row the held bundle and the match of ZZ owe, each once. */
function everyone(held: Awaited<ReturnType<typeof heldBundle>>): string[] {
  return [
    `${held.runnerId} deadline_changed`,
    // The runner of the seat is asked whether the new filing is theirs.
    `${held.runnerId} claim_prompt ${held.zz}`,
    `${held.zzFollower} new_filing ${held.zz}`,
    `${held.zyFollower} new_filing ${held.zy}`,
  ].sort();
}

describe('the notices of a bundle its filings match holds', () => {
  it('each go out exactly once when an admin approves it more than a day later', async () => {
    const held = await heldBundle();
    const heldAt = START + 24 * HOUR;
    // The changed date of ZZ and the filing of ZY, the state that matched.
    expect(await runNotices(heldAt + HOUR / 2)).toEqual(['deadline_changed', 'new_candidacy']);
    expect(await runNotices(heldAt + 30 * HOUR)).toEqual(['deadline_changed', 'new_candidacy']);
    expect(await told()).toEqual([]);

    // The approval: the row back to loading, the load again, then the match without its hold.
    const approvedAt = heldAt + 50 * HOUR;
    await settle(held.bundleId, 'loading');
    await loadAndMatch(held.bundleId, 'approved', approvedAt);
    expect(await statusOf(held.bundleId)).toBe('loaded');
    // The two still waiting and the filing of ZZ; nothing is raised a second time.
    expect(await runNotices(approvedAt + HOUR / 2)).toEqual([
      'deadline_changed',
      'new_candidacy',
      'new_candidacy',
    ]);
    expect(await told()).toEqual(everyone(held));
    expect(await runNotices(approvedAt + HOUR)).toEqual([]);
  });

  // The newer bundle carries the same rows, so it sees no change and raises only the filing of ZZ.
  it.each(['approved after a newer one has loaded', 'never approved, and a newer one has loaded'])(
    'each go out exactly once when it is %s',
    async (how) => {
      const held = await heldBundle();
      const heldAt = START + 24 * HOUR;
      await runNotices(heldAt + HOUR / 2);
      const newerAt = heldAt + 24 * HOUR;
      await newerBundle(held.changed, newerAt);
      if (how.startsWith('approved')) {
        // Superseded: the approved load is rejected before it does anything.
        await settle(held.bundleId, 'loading');
        const ran = await runJob(
          bundleLoad,
          { bundleId: held.bundleId, mode: 'approved' },
          { clock: new FakeClock(new Date(newerAt + 2 * HOUR)) },
        );
        expect(ran.outcome, String(ran.error)).toBe('completed');
        expect(await statusOf(held.bundleId)).toBe('rejected');
      } else {
        expect(await statusOf(held.bundleId)).toBe('held');
      }
      expect(await runNotices(newerAt + 3 * HOUR)).toEqual([
        'deadline_changed',
        'new_candidacy',
        'new_candidacy',
      ]);
      expect(await told()).toEqual(everyone(held));
      expect(await runNotices(newerAt + 4 * HOUR)).toEqual([]);
    },
  );

  it('each go out exactly once when an admin rejects it after a newer one has loaded', async () => {
    const held = await heldBundle();
    const heldAt = START + 24 * HOUR;
    await runNotices(heldAt + HOUR / 2);
    await newerBundle(held.changed, heldAt + 24 * HOUR);
    await settle(held.bundleId, 'rejected');
    await runNotices(heldAt + 26 * HOUR);
    expect(await told()).toEqual(everyone(held));
  });

  // The changed date and the matched state's filing were committed; the held state's was not.
  const written = (held: Awaited<ReturnType<typeof heldBundle>>) => ({
    closes_on: held.closesOn,
    zz: false,
    zy: true,
  });

  it('wait when an admin rejects it, and each go out exactly once when a newer one has loaded', async () => {
    const held = await heldBundle();
    const heldAt = START + 24 * HOUR;
    await runNotices(heldAt + HOUR / 2);
    expect(await live(held)).toEqual(written(held));
    await settle(held.bundleId, 'rejected');
    expect(await runNotices(heldAt + 30 * HOUR)).toEqual(['deadline_changed', 'new_candidacy']);
    expect(await told()).toEqual([]);
    expect(await live(held)).toEqual(written(held));

    const newerAt = heldAt + 48 * HOUR;
    await newerBundle(held.changed, newerAt);
    await runNotices(newerAt + 2 * HOUR);
    expect(await told()).toEqual(everyone(held));
    expect(await runNotices(newerAt + 3 * HOUR)).toEqual([]);
  });

  it('leave out what the newer one undid when an admin rejected it', async () => {
    const held = await heldBundle();
    const heldAt = START + 24 * HOUR;
    await runNotices(heldAt + HOUR / 2);
    await settle(held.bundleId, 'rejected');

    const newerAt = heldAt + 48 * HOUR;
    const files = { ...twoStates(), filings: held.changed.filings };
    const newerId = await newerBundle(files, newerAt);
    expect((await live(held))?.closes_on).not.toBe(held.closesOn);
    await db.execute(
      sql`delete from pgboss.job
          where name = 'notify.event' and data ->> 'bundleId' = ${newerId}`,
    );
    // The rejected one's own notices: the filing goes out, the date that was put back does not.
    expect(await runNotices(newerAt + 2 * HOUR)).toEqual(['deadline_changed', 'new_candidacy']);
    expect(await told()).toEqual([`${held.zyFollower} new_filing ${held.zy}`]);
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it('send nothing when an admin rejects it and no newer one loads within 7 days', async () => {
    const held = await heldBundle();
    const heldAt = START + 24 * HOUR;
    await runNotices(heldAt);
    await settle(held.bundleId, 'rejected');
    await runNotices(heldAt + 7 * 24 * HOUR - HOUR);
    expect(await peekQueue('notify.event')).toHaveLength(2);
    await runNotices(heldAt + 7 * 24 * HOUR);
    expect(await peekQueue('notify.event')).toEqual([]);
    expect(await told()).toEqual([]);
    expect(await live(held)).toEqual(written(held));
  });
});

describe('a bundle its filings match held', () => {
  async function nightlyCleanup(at: number): Promise<void> {
    const ran = await runJob(
      cleanupRetention,
      { scope: 'nightly' },
      { clock: new FakeClock(new Date(at)) },
    );
    expect(ran.outcome, String(ran.error)).toBe('completed');
  }

  it('is undone whole by a revert after the cleanup ran on it and an admin approved it', async () => {
    const held = await heldBundle();
    const heldAt = START + 24 * HOUR;
    await nightlyCleanup(heldAt + 12 * HOUR);
    const approvedAt = heldAt + 24 * HOUR;
    await settle(held.bundleId, 'loading');
    await loadAndMatch(held.bundleId, 'approved', approvedAt);
    expect(await statusOf(held.bundleId)).toBe('loaded');
    expect(await live(held)).toEqual({ closes_on: held.closesOn, zz: true, zy: true });
    // Loaded again, it is kept like any of the newest loads.
    await nightlyCleanup(approvedAt + 12 * HOUR);

    const reverted = await runJob(
      bundleRevert,
      { bundleId: held.bundleId, adminId: held.runnerId },
      { clock: new FakeClock(new Date(approvedAt + 24 * HOUR)) },
    );
    expect(reverted.outcome, String(reverted.error)).toBe('completed');
    expect(await statusOf(held.bundleId)).toBe('reverted');
    expect(await live(held)).toEqual({ closes_on: held.before, zz: false, zy: false });
  });

  it('is undone whole by a revert after an admin rejected it, the cleanup ran and it was loaded again', async () => {
    const held = await heldBundle();
    const heldAt = START + 24 * HOUR;
    await settle(held.bundleId, 'rejected');
    await nightlyCleanup(heldAt + 12 * HOUR);

    // Loaded again it finds its rows in place, and its match holds it for ZZ as before.
    const reloadedAt = heldAt + 24 * HOUR;
    await settle(held.bundleId, 'loading');
    await loadAndMatch(held.bundleId, 'reload', reloadedAt);
    expect(await statusOf(held.bundleId)).toBe('held');
    await settle(held.bundleId, 'loading');
    await loadAndMatch(held.bundleId, 'approved', reloadedAt + HOUR);
    expect(await statusOf(held.bundleId)).toBe('loaded');
    expect(await live(held)).toEqual({ closes_on: held.closesOn, zz: true, zy: true });

    const reverted = await runJob(
      bundleRevert,
      { bundleId: held.bundleId, adminId: held.runnerId },
      { clock: new FakeClock(new Date(reloadedAt + 24 * HOUR)) },
    );
    expect(reverted.outcome, String(reverted.error)).toBe('completed');
    expect(await statusOf(held.bundleId)).toBe('reverted');
    expect(await live(held)).toEqual({ closes_on: held.before, zz: false, zy: false });
  });
});
