import { createHash } from 'node:crypto';
import { newId } from '@citizenrun/shared';
import type { BFiling } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import {
  getTestDb,
  insertDataBundle,
  insertElection,
  insertOfficeholder,
  insertPerson,
  insertPersonMerge,
} from '../testing/index.ts';
import { revertBundle } from './load.ts';
import { matchFilings } from './match.ts';
import type { MatchResult } from './match.ts';
import { fixtureFiling, fullSource, stageFilings, zzElection } from './match.fixtures.ts';
import type { FilingSourceEntry } from './match-staged.ts';

// A filing its source no longer lists is gone after the full reads of two days without it, and not
// after one (T-candidacy_filings, D-1140).

const LIST = 'zz-list';

/** The reads of the fixture source, by day of January 2027. */
const read = (day: number, hour = 5): string =>
  new Date(Date.UTC(2027, 0, day, hour)).toISOString();
const load = (day: number, hour = 18): Date => new Date(Date.UTC(2027, 0, day, hour));

let db: Db;

beforeEach(async () => {
  db = getTestDb();
  await zzElection(db, {
    today: '2027-01-15',
    jurisdictionName: 'Fixture County',
    officeTitle: 'Fixture Council',
    electionDate: '2027-11-02',
  });
});

const quiet: Enqueue = () => Promise.resolve(null);

function person(last: string, overrides: Parameters<typeof fixtureFiling>[0] = {}): BFiling {
  return fixtureFiling({
    ...overrides,
    raw: { name: `Fixture ${last}`, first_name: 'Fixture', last_name: last, ...overrides.raw },
  });
}

async function edition(
  rows: readonly BFiling[],
  sources: readonly FilingSourceEntry[],
  now: Date,
  kind: 'full' | 'filings' = 'filings',
): Promise<{ id: string; result: MatchResult }> {
  const bundle = await insertDataBundle(db, { kind, status: 'loaded' });
  await stageFilings(db, bundle.id, rows, sources);
  // The loader stores the rows before their match.
  await db.execute(
    sql`update data_bundles set loaded_at = ${now.toISOString()}::timestamptz where id = ${bundle.id}::uuid`,
  );
  const result = await matchFilings(db, bundle.id, { approved: true, now, enqueue: quiet });
  return { id: bundle.id, result };
}

/** An edition with one read of the list, taken at `at` and loaded at `now`. */
const listed = (rows: readonly BFiling[], at: string, now: Date, kind?: 'full' | 'filings') =>
  edition(rows, [fullSource(LIST, 'ZZ', rows.length, at)], now, kind);

/** As `listed`, of a read that proves nobody absent. */
const listedInPart = (rows: readonly BFiling[], at: string, now: Date) =>
  edition(rows, [{ ...fullSource(LIST, 'ZZ', rows.length, at), complete: false }], now);

type Stored = { status: string; gone: boolean; missed_at: string | null };

async function stored(row: BFiling): Promise<Stored | undefined> {
  const [found] = await db.execute<Stored>(
    sql`select c.status, f.gone_at is not null as gone,
               to_char(f.missed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as missed_at
        from candidacy_filings f join candidacies c on c.id = f.candidacy_id
        where f.filing_key = ${row.filing_key}`,
    'objects',
  );
  return found;
}

const ana = person('Abernathy');
const bo = person('Quillfeather');
const FILED: Stored = { status: 'filed', gone: false, missed_at: null };

describe('a filing the list no longer has', () => {
  beforeEach(async () => {
    await listed([ana, bo], read(15), load(15));
  });

  it('is shown as before after one read and withdrawn after the read of a second day', async () => {
    const first = await listed([ana], read(16), load(16));
    expect(first.result.match.gone).toBe(0);
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(16) });
    const second = await listed([ana], read(17), load(17));
    expect(second.result.match.gone).toBe(1);
    expect(await stored(bo)).toEqual({ status: 'withdrawn', gone: true, missed_at: read(16) });
    expect(await stored(ana)).toEqual(FILED);
  });

  it('counts two editions of one day once, also with two reads', async () => {
    await listed([ana], read(16, 12), load(16, 13));
    await listed([ana], read(16, 20), load(16, 21));
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(16, 12) });
    // Seventeen hours later it is still the same day where the day ends last.
    await listed([ana], read(17, 5), load(17, 6));
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(16, 12) });
  });

  it('counts one read once, also when a full edition carries it on another day', async () => {
    await listed([ana], read(16), load(16));
    const full = await listed([ana], read(16), load(17), 'full');
    expect(full.result.match.gone).toBe(0);
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(16) });
    // The full edition of a later read is as good a proof as a filings edition.
    await listed([ana], read(18), load(18), 'full');
    expect((await stored(bo))?.status).toBe('withdrawn');
  });

  it('takes nothing from a full edition whose read is older than the last sight of the filing', async () => {
    const carl = person('Umberland');
    await listed([ana, bo, carl], read(16), load(16));
    await listed([ana, bo], read(15, 20), load(16, 20), 'full');
    expect(await stored(carl)).toEqual(FILED);
  });

  it('starts again when the filing is seen in between', async () => {
    await listed([ana], read(16), load(16));
    await listed([ana, bo], read(17), load(17));
    expect(await stored(bo)).toEqual(FILED);
    await listed([ana], read(18), load(18));
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(18) });
  });

  it('is brought back by a later read, and not by an edition with an older one', async () => {
    await listed([ana], read(16), load(16));
    await listed([ana, bo], read(15, 20), load(16, 20), 'full');
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(16) });
    await listed([ana], read(17), load(17));
    await listed([ana, bo], read(15, 20), load(17, 20), 'full');
    expect(await stored(bo)).toEqual({ status: 'withdrawn', gone: true, missed_at: read(16) });
    await listed([ana, bo], read(18), load(18));
    expect(await stored(bo)).toEqual(FILED);
  });

  it('is missed by the next read, however late the read that had it was loaded', async () => {
    const carl = person('Umberland');
    await listed([ana, bo, carl], read(16, 9), load(16, 12));
    await listed([ana, bo], read(16, 10), load(16, 13));
    expect(await stored(carl)).toEqual({ ...FILED, missed_at: read(16, 10) });
    // The same for one that was known before.
    await listed([ana, bo], read(17, 9), load(17, 12));
    await listed([ana, carl], read(17, 10), load(17, 13));
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(17, 10) });
  });

  it('is not withdrawn by two reads less than twelve hours apart, on whichever days', async () => {
    // The day of the rule turns at 11:00 UTC, so these two are on two days.
    await listed([ana], read(16, 10), load(16, 10));
    await listed([ana], read(16, 21), load(16, 22));
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(16, 10) });
    await listed([ana], read(16, 22), load(16, 23));
    expect((await stored(bo))?.status).toBe('withdrawn');
  });

  it('starts again when the code before the column saw it', async () => {
    await listed([ana], read(16), load(16));
    // What that code writes for a filing it sees: everything but missed_at.
    await db.execute(
      sql`update candidacy_filings set last_seen_at = ${load(17).toISOString()}::timestamptz
          where filing_key = ${bo.filing_key}`,
    );
    await listed([ana], read(18), load(18));
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(18) });
  });

  it('is not missed by a read that was not complete, which still takes what it has', async () => {
    const carl = person('Umberland');
    const qualified = person('Abernathy', { raw: { status: 'qualified' } });
    for (const day of [16, 17, 18]) {
      const { result } = await listedInPart([qualified, carl], read(day), load(day));
      expect(result).toMatchObject({ holds: [], failedGates: [], match: { gone: 0 } });
      expect(await stored(bo)).toEqual(FILED);
    }
    expect((await stored(ana))?.status).toBe('qualified');
    expect(await stored(carl)).toEqual(FILED);
    // Two complete reads are the proof, whatever was read between them.
    await listed([ana], read(19), load(19));
    await listedInPart([ana], read(20), load(20));
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(19) });
    await listed([ana], read(21), load(21));
    expect((await stored(bo))?.status).toBe('withdrawn');
  });

  it('is seen by a read that was not complete', async () => {
    await listed([ana], read(16), load(16));
    await listedInPart([ana, bo], read(17), load(17));
    expect(await stored(bo)).toEqual(FILED);
    await listed([ana], read(18), load(18));
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(18) });
  });

  it('keeps the status of its newest read, whichever way an older one differs', async () => {
    const withdrew = person('Quillfeather', { raw: { status: 'withdrawn' } });
    await listed([ana, bo], read(16, 20), load(16, 21));
    await listed([ana, withdrew], read(16, 9), load(16, 22), 'full');
    expect(await stored(bo)).toEqual(FILED);
    await listed([ana, withdrew], read(17), load(17));
    await listed([ana, bo], read(16, 20), load(17, 20), 'full');
    expect((await stored(bo))?.status).toBe('withdrawn');
    // The same read again is no older one.
    await listed([ana, bo], read(17), load(17, 21), 'full');
    expect(await stored(bo)).toEqual(FILED);
  });

  it('is withdrawn at once when the source prints it', async () => {
    const withdrew = person('Quillfeather', { raw: { status: 'withdrawn' } });
    expect(withdrew.filing_key).toBe(bo.filing_key);
    await listed([ana, withdrew], read(15, 20), load(15, 21));
    expect(await stored(bo)).toEqual({ status: 'withdrawn', gone: false, missed_at: null });
  });

  it('stays while another filing of the person is listed', async () => {
    const other = person('Quillfeather', { source: 'zz-finance' });
    await edition([other], [fullSource('zz-finance', 'ZZ', 1, read(15, 20))], load(15, 21));
    await listed([ana], read(16), load(16));
    await listed([ana], read(17), load(17));
    expect(await stored(bo)).toMatchObject({ status: 'filed', gone: true });
    // Each source needs its own two days.
    const none = (day: number) =>
      edition([], [fullSource('zz-finance', 'ZZ', 0, read(day))], load(day));
    await none(18);
    expect((await stored(bo))?.status).toBe('filed');
    await none(19);
    expect((await stored(bo))?.status).toBe('withdrawn');
  });

  it('keeps its first miss when two people are merged', async () => {
    await listed([ana], read(16), load(16));
    // What the merge of two people does with a candidacy: it moves, and its filings with it.
    await db.execute(
      sql`update candidacies set person_id = (
            select c.person_id from candidacy_filings f join candidacies c on c.id = f.candidacy_id
            where f.filing_key = ${ana.filing_key}), party = 'moved'
          where id = (select candidacy_id from candidacy_filings where filing_key = ${bo.filing_key})`,
    );
    await listed([ana], read(17), load(17));
    expect(await stored(bo)).toEqual({ status: 'withdrawn', gone: true, missed_at: read(16) });
  });

  it('a revert gives back the miss of the day before, then none', async () => {
    const first = await listed([ana], read(16), load(16));
    const second = await listed([ana], read(17), load(17));
    await revertBundle(db, second.id, load(17, 20));
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(16) });
    await revertBundle(db, first.id, load(17, 21));
    expect(await stored(bo)).toEqual(FILED);
  });
});

describe('the history of a candidate who leaves a list', () => {
  const steps = async (row: BFiling): Promise<string[]> => {
    const [found] = await db.execute<{ history: { status: string; on: string }[] }>(
      sql`select c.status_history as history from candidacy_filings f
          join candidacies c on c.id = f.candidacy_id where f.filing_key = ${row.filing_key}`,
      'objects',
    );
    return (found?.history ?? []).map((step) => `${step.status} ${step.on}`);
  };
  const as = (status: 'qualified' | 'withdrawn') => person('Quillfeather', { raw: { status } });

  beforeEach(async () => {
    await listed([ana, bo], read(15), load(15));
    await listed([ana], read(16), load(16));
    await listed([ana], read(17), load(17));
    expect(await steps(bo)).toEqual(['filed 2027-01-15', 'withdrawn 2027-01-17']);
  });

  it('has no withdrawal once they are listed again', async () => {
    await listed([ana, bo], read(18), load(18));
    expect((await stored(bo))?.status).toBe('filed');
    expect(await steps(bo)).toEqual(['filed 2027-01-15']);
  });

  it('has the step they come back with', async () => {
    await listed([ana, as('qualified')], read(18), load(18));
    expect(await steps(bo)).toEqual(['filed 2027-01-15', 'qualified 2027-01-18']);
  });

  it('keeps a withdrawal the list states, also after an absence', async () => {
    await listed([ana, as('withdrawn')], read(18), load(18));
    expect(await steps(bo)).toEqual(['filed 2027-01-15', 'withdrawn 2027-01-18']);
    await listed([ana, bo], read(19), load(19));
    expect(await steps(bo)).toEqual([
      'filed 2027-01-15',
      'withdrawn 2027-01-18',
      'filed 2027-01-19',
    ]);
  });

  it('is given back by a revert of the edition that had them again', async () => {
    const back = await listed([ana, bo], read(18), load(18));
    await revertBundle(db, back.id, load(18, 20));
    expect(await steps(bo)).toEqual(['filed 2027-01-15', 'withdrawn 2027-01-17']);
  });
});

describe('the rows of a source that was not read in full', () => {
  /** Rows of an earlier edition beside the entry of a later read of their list. */
  const carried = (rows: readonly BFiling[], at: string, now: Date) =>
    edition(rows, [{ ...fullSource(LIST, 'ZZ', rows.length, at), snapshot: 'none' }], now);

  beforeEach(async () => {
    await listed([ana, bo], read(15), load(15));
  });

  it('bring nobody back', async () => {
    await listed([ana], read(16), load(16));
    await listed([ana], read(17), load(17));
    await carried([ana, bo], read(18), load(18));
    expect(await stored(bo)).toEqual({ status: 'withdrawn', gone: true, missed_at: read(16) });
  });

  it('take nobody off on two nights, beside a list that was read in full on both', async () => {
    const elsewhere = person('Umberland', { source: 'zz-other' });
    const both = [ana, bo, elsewhere];
    const other = (rows: number, day: number) => fullSource('zz-other', 'ZZ', rows, read(day));
    await edition(both, [fullSource(LIST, 'ZZ', 2, read(15, 9)), other(1, 15)], load(15, 21));
    for (const day of [16, 17]) {
      const cut = { ...fullSource(LIST, 'ZZ', 1, read(day)), snapshot: 'none' as const };
      await edition([ana], [cut, other(0, day)], load(day));
    }
    expect(await stored(bo)).toEqual(FILED);
    expect((await stored(elsewhere))?.status).toBe('withdrawn');
  });

  it('are no sight of a filing that is missed', async () => {
    await listed([ana], read(16), load(16));
    await carried([ana, bo], read(17), load(17));
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(16) });
    await listed([ana], read(18), load(18));
    expect((await stored(bo))?.status).toBe('withdrawn');
  });

  it('are no miss of a filing they lack', async () => {
    await carried([ana], read(16), load(16));
    await carried([ana], read(17), load(17));
    expect(await stored(bo)).toEqual(FILED);
  });

  it('do not take a status back to what it was', async () => {
    const qualified = person('Quillfeather', { raw: { status: 'qualified' } });
    await listed([ana, qualified], read(16), load(16));
    await carried([ana, bo], read(17), load(17));
    expect((await stored(bo))?.status).toBe('qualified');
  });

  it('take nobody off either, whatever they print', async () => {
    const withdrew = person('Quillfeather', { raw: { status: 'withdrawn' } });
    await carried([ana, withdrew], read(16), load(16));
    expect(await stored(bo)).toEqual(FILED);
    await listed([ana, withdrew], read(17), load(17));
    expect((await stored(bo))?.status).toBe('withdrawn');
  });

  it('bring nobody back either when they are not the rows the entry counts', async () => {
    await listed([ana], read(16), load(16));
    await listed([ana], read(17), load(17));
    await edition([ana, bo], [fullSource(LIST, 'ZZ', 1, read(18))], load(18));
    expect((await stored(bo))?.status).toBe('withdrawn');
  });

  it('are taken for a filing never seen before', async () => {
    const carl = person('Umberland');
    await carried([ana, bo, carl], read(16), load(16));
    expect(await stored(carl)).toEqual(FILED);
  });
});

describe('a filing that was read and has no status', () => {
  const hashed = (row: BFiling) =>
    createHash('sha256').update(row.filing_key).digest('hex').slice(0, 16);
  const without = (
    unstated: readonly string[],
    day: number,
    rows: readonly BFiling[] = [ana],
    more: readonly FilingSourceEntry[] = [],
  ) =>
    edition(
      rows,
      [{ ...fullSource(LIST, 'ZZ', rows.length, read(day)), unstated }, ...more],
      load(day),
    );

  it('is not gone, and its candidate stays as they were', async () => {
    await listed([ana, bo], read(15), load(15));
    for (const day of [16, 17, 18]) {
      const { result } = await without([hashed(bo)], day);
      expect(result.match.gone).toBe(0);
      expect(await stored(bo)).toEqual(FILED);
    }
    // Another list's word says nothing of this one.
    const elsewhere = { ...fullSource('zz-other', 'ZZ', 0, read(19)), unstated: [hashed(bo)] };
    await without([], 19, [ana], [elsewhere]);
    expect(await stored(bo)).toEqual({ ...FILED, missed_at: read(19) });
  });
});

describe('a list that is never read completely', () => {
  const partly = (
    day: number,
    since: string,
    entries: readonly (readonly [string, string])[] = [[LIST, 'ZZ']],
    hour = 18,
  ) =>
    edition(
      [],
      entries.map(([source, state]) => ({
        ...fullSource(source, state, 0, read(day)),
        complete: false,
        incomplete: { since, bad_rows: 20 },
      })),
      load(day, hour),
    );

  it('is told of after seven days with its unread rows, and at most once a week', async () => {
    const told: number[] = [];
    for (let day = 2; day <= 25; day += 1) {
      const { result } = await partly(day, read(2));
      if (result.incomplete.length > 0) {
        told.push(day);
        expect(result.incomplete).toEqual([
          { source: LIST, state: 'ZZ', badRows: 20, days: day - 2 },
        ]);
      }
    }
    expect(told).toEqual([9, 16, 23]);
  });

  it('is told of too when its rows count for nothing, for one of them was left out', async () => {
    const told: number[] = [];
    for (let day = 2; day <= 17; day += 1) {
      const { result } = await edition(
        [ana],
        [
          {
            ...fullSource(LIST, 'ZZ', 1, read(day)),
            snapshot: 'none',
            complete: false,
            incomplete: { since: read(2), bad_rows: 1 },
          },
        ],
        load(day),
      );
      if (result.incomplete.length > 0) {
        told.push(day);
      }
    }
    expect(told).toEqual([9, 16]);
  });

  it('is told of once for one list of many states, and beside another list', async () => {
    const { result } = await partly(12, read(2), [
      [LIST, 'ZY'],
      [LIST, 'ZZ'],
      ['zz-other', 'ZZ'],
    ]);
    expect(result.incomplete.map(({ source, state }) => [source, state])).toEqual([
      [LIST, 'US'],
      ['zz-other', 'ZZ'],
    ]);
  });

  it('is told of also in an edition that is held', async () => {
    await listed([ana, bo, person('Umberland'), person('Yardley')], read(2), load(2));
    const sources = [
      fullSource(LIST, 'ZZ', 0, read(12)),
      {
        ...fullSource('zz-other', 'ZZ', 0, read(12)),
        complete: false,
        incomplete: { since: read(2), bad_rows: 1 },
      },
    ];
    const held = await edition([], sources, load(12));
    expect(held.result.status).toBe('held');
    expect(held.result.incomplete).toHaveLength(1);
    expect((await edition([], sources, load(13))).result.incomplete).toEqual([]);
  });
});

describe('a corrected name', () => {
  const candidates = async () =>
    db.execute<{ name: string; status: string }>(
      sql`select p.name, c.status from candidacies c join people p on p.id = c.person_id order by 1`,
      'objects',
    );

  /** What an admin's rejection of a queued filing writes. */
  const reject = (row: BFiling) =>
    db.execute(
      sql`update unmatched_filings set resolution = 'rejected', resolved_at = now()
          where filing_key = ${row.filing_key}`,
    );
  const both = (status: string) => [
    { name: 'Fixture Abernathy', status: 'filed' },
    { name: 'Fixture Quillfeather', status },
  ];

  it('that the matcher takes for the same person is one candidate from the first read on', async () => {
    await listed([ana, bo], read(15), load(15));
    const corrected = person('Quillfeather', {
      raw: { name: 'Fixture M. Quillfeather', middle_name: 'M.' },
    });
    expect(corrected.filing_key).not.toBe(bo.filing_key);
    for (const day of [16, 17]) {
      await listed([ana, corrected], read(day), load(day));
      expect(await candidates()).toEqual(both('filed'));
    }
    expect((await stored(bo))?.gone).toBe(true);
  });

  it('that it cannot tell keeps the candidate as shown until an admin has answered', async () => {
    await listed([ana, bo], read(15), load(15));
    const unsure = person('Quilfeather');
    for (const day of [16, 17, 18]) {
      await listed([ana, unsure], read(day), load(day));
      expect(await candidates()).toEqual(both('filed'));
    }
    await reject(unsure);
    await listed([ana, unsure], read(19), load(19));
    expect(await candidates()).toEqual(both('withdrawn'));
  });

  it.each([
    ['office', { office_text: 'Fixture Counsel, Ward 3' }, 'no_office'],
    ['election day', { election_date: '2027-05-18' }, 'no_election'],
    [
      'office, beside a name in one piece,',
      { office_text: 'Fixture Counsel, Ward 3', first_name: null, last_name: null },
      'no_office',
    ],
  ])(
    'is nobody gone while their %s is written in a way it cannot place',
    async (_, raw, reason) => {
      await listed([ana, bo], read(15), load(15));
      const moved = person('Quillfeather', { raw });
      const other = person('Umberland', { raw });
      for (const day of [16, 17, 18]) {
        const { result } = await listed([ana, moved], read(day), load(day));
        expect(result.match.gone).toBe(0);
        expect(await candidates()).toEqual(both('filed'));
      }
      const [open] = await db.execute<{ reason: string }>(
        sql`select reason from unmatched_filings where filing_key = ${moved.filing_key}`,
        'objects',
      );
      expect(open?.reason).toBe(reason);
      // A row of someone else keeps nobody.
      await listed([ana, other], read(19), load(19));
      expect(await candidates()).toEqual(both('withdrawn'));
    },
  );

  it('that is no longer listed itself keeps nobody', async () => {
    await listed([ana, bo], read(15), load(15));
    await listed([ana, person('Quilfeather')], read(16), load(16));
    await listed([ana], read(17), load(17));
    expect(await candidates()).toEqual(both('withdrawn'));
  });

  describe('of one last name in the same election', () => {
    const robert = person('Quillfeather', {
      raw: { name: 'Robert Quillfeather', first_name: 'Robert' },
    });
    const bob = person('Quillfeather', { raw: { name: 'Bob Quillfeather', first_name: 'Bob' } });
    const shown = (status: string) => [
      { name: 'Fixture Abernathy', status: 'filed' },
      { name: 'Robert Quillfeather', status },
    ];

    beforeEach(async () => {
      await listed([ana, robert], read(15), load(15));
    });

    it('waits for an admin, and nobody is withdrawn or shown twice', async () => {
      for (const day of [16, 17, 18]) {
        const { result } = await listed([ana, bob], read(day), load(day));
        expect(result.match).toMatchObject({ created: 0, gone: 0, queued: day === 16 ? 1 : 0 });
        expect(await candidates()).toEqual(shown('filed'));
      }
      const [open] = await db.execute<{ reason: string; names: string[]; scored: boolean }>(
        sql`select u.reason, u.resolved_at,
                   (select array_agg(p.name) from jsonb_array_elements(u.suggested) s
                      join people p on p.id = (s ->> 'person_id')::uuid) as names,
                   (u.suggested -> 0 ->> 'score')::float between 0 and 1 as scored
            from unmatched_filings u where u.filing_key = ${bob.filing_key}`,
        'objects',
      );
      expect(open).toMatchObject({ reason: 'queue', names: ['Robert Quillfeather'], scored: true });
      // An admin says that they are two people.
      await reject(bob);
      await listed([ana, bob], read(19), load(19));
      expect(await candidates()).toEqual(shown('withdrawn'));
    });

    it('waits too when the read before it was the first to lack the old name', async () => {
      await listed([ana], read(16), load(16));
      await listed([ana, bob], read(17), load(17));
      expect(await candidates()).toEqual(shown('filed'));
    });

    describe('on a list that is not written as a complete one', () => {
      const SINCE = '2027-01-16T00:00:00.000Z';
      const none = (rows: number, day: number): FilingSourceEntry => ({
        ...fullSource(LIST, 'ZZ', rows, read(day)),
        snapshot: 'none',
        complete: false,
      });
      const cut = (rows: number, day: number): FilingSourceEntry => ({
        ...none(rows, day),
        incomplete: { since: SINCE, bad_rows: 1 },
      });
      const added = { name: 'Bob Quillfeather', status: 'filed' };

      it('waits when rows of the list were left out, also after two complete reads', async () => {
        const { result } = await edition([ana, bob], [cut(2, 16)], load(16));
        expect(result.match).toMatchObject({ created: 0, gone: 0, queued: 1 });
        for (const day of [17, 18]) {
          await listed([ana, bob], read(day), load(day));
          expect(await candidates()).toEqual(shown('filed'));
        }
      });

      it('is a new candidate among the rows of an earlier edition, which lack nobody', async () => {
        await edition([ana, bob], [none(2, 16)], load(16));
        expect(await candidates()).toEqual([added, ...shown('filed')]);
      });

      it('is a new candidate too among other rows than the entry of a read list counts', async () => {
        await edition([ana, bob], [{ ...cut(5, 16), snapshot: 'full' }], load(16));
        expect(await candidates()).toHaveLength(3);
      });

      it('is a new candidate when only the list of another state had rows left out', async () => {
        await edition([ana, bob], [none(2, 16), { ...cut(2, 16), state: 'ZY' }], load(16));
        expect(await candidates()).toHaveLength(3);
      });
    });

    it('is a new candidate while the other is still listed, or no longer runs', async () => {
      await listed([ana, robert, bob], read(16), load(16));
      expect(await candidates()).toHaveLength(3);
      const withdrew = person('Abernathy', { raw: { status: 'withdrawn' } });
      await listed([withdrew, robert, bob], read(17), load(17));
      const other = person('Abernathy', {
        raw: { name: 'Maximilian Abernathy', first_name: 'Maximilian' },
      });
      await listed([robert, bob, other], read(18), load(18));
      expect(await candidates()).toContainEqual({
        name: 'Maximilian Abernathy',
        status: 'filed',
      });
    });

    const queued = async (row: BFiling) => {
      const [found] = await db.execute<{ names: string[] }>(
        sql`select (select array_agg(p.name order by p.name)
                      from jsonb_array_elements(u.suggested) s
                      join people p on p.id = (s ->> 'person_id')::uuid) as names
            from unmatched_filings u where u.filing_key = ${row.filing_key}`,
        'objects',
      );
      return found?.names ?? null;
    };

    it('asks about both when the new name is of someone known who does not run yet', async () => {
      const holder = await insertPerson(db, {
        name: 'Bob Quillfeather',
        firstName: 'Bob',
        lastName: 'Quillfeather',
      });
      const [office] = await db.execute<{ id: string }>(sql`select id from offices`, 'objects');
      await insertOfficeholder(db, { officeId: office?.id ?? '', personId: holder.id });
      await listed([ana, bob], read(16), load(16));
      expect(await queued(bob)).toEqual(['Bob Quillfeather', 'Robert Quillfeather']);
      expect(await candidates()).toEqual(shown('filed'));
    });

    it('asks nothing about someone another list already has as a candidate', async () => {
      const elsewhere = person('Quillfeather', { source: 'zz-finance', raw: bob.raw });
      await edition([elsewhere], [fullSource('zz-finance', 'ZZ', 1, read(15, 20))], load(15, 21));
      expect(await candidates()).toHaveLength(3);
      await listed([ana, bob], read(16), load(16));
      expect(await queued(bob)).toBeNull();
    });

    it('asks nothing of a name an admin has moved away from the other', async () => {
      const [other] = await db.execute<{ id: string }>(
        sql`select id from people where name = 'Robert Quillfeather'`,
        'objects',
      );
      const apart = await insertPerson(db, { name: 'Fixture Apart' });
      await insertPersonMerge(db, {
        id: newId(),
        kind: 'split',
        fromPersonId: other?.id ?? '',
        toPersonId: apart.id,
        moved: {
          candidacy_ids: [],
          officeholder_ids: [],
          aliases: ['Bob Quillfeather'],
          follower_ids: [],
          tag_post_ids: [],
          claim_id: null,
        },
      });
      await listed([ana, bob], read(16), load(16));
      expect(await queued(bob)).toBeNull();
      expect(await candidates()).toHaveLength(3);
    });

    it('is a new candidate of another election of the same office', async () => {
      const [office] = await db.execute<{ id: string }>(sql`select id from offices`, 'objects');
      await insertElection(db, {
        officeId: office?.id ?? '',
        electionDate: '2027-08-03',
        kind: 'primary',
      });
      const primary = person('Quillfeather', {
        election_kind: 'primary',
        raw: { ...bob.raw, election_date: '2027-08-03' },
      });
      await listed([ana, primary], read(16), load(16));
      expect(await queued(primary)).toBeNull();
      expect(await candidates()).toHaveLength(3);
    });

    it('is a new candidate of another office', async () => {
      const other = await zzElection(db, {
        today: '2027-01-15',
        jurisdictionName: 'Fixture Borough',
        officeTitle: 'Fixture Reeve',
        electionDate: '2027-11-02',
      });
      expect(other).toBeDefined();
      const reeve = person('Quillfeather', {
        raw: {
          name: 'Bob Quillfeather',
          first_name: 'Bob',
          jurisdiction_text: 'Fixture Borough',
          office_text: 'Fixture Reeve',
        },
      });
      await listed([ana, reeve], read(16), load(16));
      expect(await candidates()).toHaveLength(3);
    });
  });

  it('that it takes for someone else is a second candidate for the two days', async () => {
    await listed([ana, bo], read(15), load(15));
    const other = person('Umberland', { raw: { first_name: 'Fay', name: 'Fay Umberland' } });
    const added = { name: 'Fay Umberland', status: 'filed' };
    await listed([ana, other], read(16), load(16));
    expect(await candidates()).toEqual([added, ...both('filed')]);
    await listed([ana, other], read(17), load(17));
    expect(await candidates()).toEqual([added, ...both('withdrawn')]);
  });
});

describe('a list that lacks many of the filings it had', () => {
  const HOLD = `missing_filings:${LIST}:ZZ`;
  const everyone = Array.from({ length: 48 }, (_, i) =>
    person('Zorn', {
      source: LIST,
      raw: { name: `Zorn ${String(i)}`, first_name: `Q${String(i)}` },
    }),
  );

  const crowd = everyone.slice(0, 24);

  /** The misses stored, and the withdrawn. */
  async function counts(): Promise<{ missed: number; withdrawn: number }> {
    const [row] = await db.execute<{ missed: number; withdrawn: number }>(
      sql`select (select count(*)::int from candidacy_filings where missed_at is not null) as missed,
                 (select count(*)::int from candidacies where status = 'withdrawn') as withdrawn`,
      'objects',
    );
    return row ?? { missed: -1, withdrawn: -1 };
  }

  const knownBefore = (rows: readonly BFiling[]) =>
    db.execute(
      sql`with e as (select id from elections limit 1),
            k as (select u.key, u.i from unnest(${sql.param(rows.map((row) => row.filing_key))}::text[])
                    with ordinality as u(key, i)),
            p as (insert into people (id, source_key, slug, name)
                  select gen_random_uuid(), 'fixture:' || k.key, 'fixture-crowd-' || left(md5(k.key), 12), 'Fixture ' || k.i
                  from k returning id, source_key),
            c as (insert into candidacies (id, filing_key, source, person_id, election_id, status, raw_name)
                  select gen_random_uuid(), k.key, ${LIST}, p.id, e.id, 'filed', 'Fixture ' || k.i
                  from k join p on p.source_key = 'fixture:' || k.key cross join e
                  returning id, filing_key)
          insert into candidacy_filings (filing_key, candidacy_id, source, status, last_seen_at)
          select filing_key, id, ${LIST}, 'filed', ${read(15)}::timestamptz from c`,
    );

  beforeEach(async () => {
    await knownBefore(crowd);
  });

  it('with fewer rows than its manifest states is no miss', async () => {
    const entry = fullSource(LIST, 'ZZ', 23, read(16));
    const { result } = await edition(crowd.slice(0, 22), [entry], load(16));
    expect(await counts()).toEqual({ missed: 0, withdrawn: 0 });
    expect(result.failedGates).toEqual(['withdrawal:ZZ']);
  });

  it('with the rows of another read is no miss', async () => {
    // A state whose rows come from the edition before keeps the source entry of the new one.
    const entry = fullSource(LIST, 'ZZ', 20, read(16));
    await edition(crowd.slice(0, 22), [entry], load(16));
    expect(await counts()).toEqual({ missed: 0, withdrawn: 0 });
  });

  /** Leaves the first `n` of the crowd known. */
  const only = (n: number) =>
    db.execute(
      sql`delete from candidacy_filings
          where not filing_key = any(${sql.param(crowd.slice(0, n).map((row) => row.filing_key))}::text[])`,
    );

  it('counts the running candidates only, before and after', async () => {
    const withdrew = crowd
      .slice(0, 14)
      .map((row) => ({ ...row, raw: { ...row.raw, status: 'withdrawn' as const } }));
    const keys = sql`any(${sql.param(withdrew.map((row) => row.filing_key))}::text[])`;
    await db.execute(
      sql`with f as (update candidacy_filings set status = 'withdrawn' where filing_key = ${keys})
          update candidacies set status = 'withdrawn' where filing_key = ${keys}`,
    );
    // Six of the ten who still run.
    const { result } = await listed([...withdrew, ...crowd.slice(20)], read(17), load(17));
    expect(result.holds).toEqual([HOLD]);
    await listed([...withdrew, ...crowd.slice(20)], read(18), load(18));
    expect(await counts()).toEqual({ missed: 0, withdrawn: 14 });
    // The withdrawn who leave the list are no sign of a bad one.
    const later = await listed(crowd.slice(14), read(19), load(19));
    expect(later.result).toMatchObject({ holds: [], lacking: [] });
    expect(await counts()).toEqual({ missed: 14, withdrawn: 14 });
  });

  /** The log's row of an admin's action on a bundle (E-ADM-04, E-ADM-05). */
  const adminAction = (action: string, at: Date, id: string, holds?: readonly string[]) =>
    db.execute(
      sql`insert into admin_actions (id, admin_id, action, target, created_at)
          values (gen_random_uuid(), gen_random_uuid(), ${action},
                  ${JSON.stringify({ type: 'data_bundle', id, ...(holds === undefined ? {} : { holds }) })}::jsonb,
                  ${at.toISOString()}::timestamptz)`,
    );
  const approve = (id: string, at: Date, holds: readonly string[] = [HOLD]) =>
    adminAction('bundle.approve', at, id, holds);

  it('more than a quarter counts for nothing on any number of days, and holds one edition a week', async () => {
    for (const day of [16, 17, 22, 24]) {
      const { result } = await listed(crowd.slice(0, 11), read(day), load(day));
      expect(result.failedGates).toEqual([]);
      const holds = day === 16 || day === 24;
      expect(result.holds, String(day)).toEqual(holds ? [HOLD] : []);
      expect(result.status).toBe(holds ? 'held' : 'matched');
      // The filings it does have are taken.
      expect(result.match).toMatchObject({ known: 11, gone: 0 });
    }
    expect(await counts()).toEqual({ missed: 0, withdrawn: 0 });
  });

  it.each([
    // known, listed, shrunk
    [24, 18, false],
    [24, 17, true],
    [24, 14, true],
    [12, 9, false],
    [11, 8, true],
    [8, 6, false],
    [4, 2, false],
    [3, 0, true],
    [2, 0, false],
  ])('of %i filings, %i listed: shrunk %s', async (known, listing, shrunk) => {
    await only(known);
    for (const day of [16, 17]) {
      await listed(crowd.slice(0, listing), read(day), load(day));
    }
    const missing = known - listing;
    const counted = shrunk ? 0 : missing;
    expect(await counts()).toEqual({ missed: counted, withdrawn: counted });
  });

  it.each([
    // known, listed, what the edition tells of
    [24, 22, null],
    [24, 21, { missing: 3, known: 24 }],
    [24, 18, { missing: 6, known: 24 }],
    [24, 17, null],
    [48, 44, null],
    [48, 43, { missing: 5, known: 48 }],
  ])('of %i filings, %i listed: tells of %j', async (known, listing, told) => {
    if (known > 24) {
      await knownBefore(everyone.slice(24));
    }
    const { result } = await listed(everyone.slice(0, listing), read(16), load(16));
    expect(result.lacking).toEqual(told === null ? [] : [{ source: LIST, state: 'ZZ', ...told }]);
    expect(result.holds).toEqual(listing === 17 ? [HOLD] : []);
  });

  const shrunk = (day: number, rows: readonly BFiling[] = crowd.slice(0, 3)) =>
    listed(rows, read(day), load(day));

  it('is accepted by an admin: the next edition with the list withdraws what it lacks at once', async () => {
    const held = await shrunk(16);
    expect(held.result.holds).toEqual([HOLD]);
    await approve(held.id, load(16, 20));
    // More than ten at once, and D-328's gate does not stop what an admin has approved.
    const next = await shrunk(17);
    expect(next.result).toMatchObject({ holds: [], failedGates: [], match: { gone: 21 } });
    expect(await counts()).toEqual({ missed: 21, withdrawn: 21 });
    const after = await shrunk(18);
    expect(after.result).toMatchObject({ status: 'matched', holds: [], match: { gone: 0 } });
  });

  it('keeps no name of what it lacked', async () => {
    const held = await shrunk(16);
    const [row] = await db.execute<{ lacking: Record<string, { at: string; filings: string[] }> }>(
      sql`select stats -> 'lists_lacking' as lacking from data_bundles where id = ${held.id}::uuid`,
      'objects',
    );
    expect(row?.lacking[HOLD]?.at).toBe(read(16));
    expect(row?.lacking[HOLD]?.filings).toHaveLength(21);
    expect(row?.lacking[HOLD]?.filings.every((each) => /^[0-9a-f]{16}$/.test(each))).toBe(true);
  });

  it('an approval covers what its edition lacked and nothing that goes missing later', async () => {
    const held = await shrunk(16, crowd.slice(0, 17));
    await approve(held.id, load(16, 20));
    const next = await shrunk(17, crowd.slice(0, 10));
    // The other seven are more than a quarter of the rest, so an admin is asked about them.
    expect(next.result).toMatchObject({ holds: [HOLD], failedGates: [], match: { gone: 7 } });
    expect(await counts()).toEqual({ missed: 7, withdrawn: 7 });
    for (const row of crowd.slice(10, 17)) {
      expect(await stored(row)).toEqual(FILED);
    }
    await approve(next.id, load(17, 20));
    expect((await shrunk(18, crowd.slice(0, 10))).result.match.gone).toBe(7);
  });

  it('a few more than the approved follow the rule of two days', async () => {
    const held = await shrunk(16, crowd.slice(0, 17));
    await approve(held.id, load(16, 20));
    const next = await shrunk(17, crowd.slice(0, 16));
    expect(next.result).toMatchObject({ holds: [], match: { gone: 7 } });
    expect(await counts()).toEqual({ missed: 8, withdrawn: 7 });
  });

  it('an approval ends once the list is whole again', async () => {
    const held = await shrunk(16);
    await approve(held.id, load(16, 19));
    await listed(crowd, read(16, 20), load(16, 21));
    const next = await shrunk(17);
    expect(next.result).toMatchObject({ holds: [HOLD], match: { gone: 0 } });
    expect(await counts()).toEqual({ missed: 0, withdrawn: 0 });
  });

  it('an approval counts for its own list and edition, for two days, and until a revert', async () => {
    const held = await shrunk(16);
    const gone = async (day: number) => (await shrunk(day)).result.match.gone;
    await approve(held.id, load(16, 19), [`missing_filings:zz-other:ZZ`, 'new_candidacies:ZZ']);
    expect(await gone(17)).toBe(0);
    const other = await insertDataBundle(db, { kind: 'filings', status: 'loaded' });
    await approve(other.id, load(17, 19));
    expect(await gone(18)).toBe(0);
    await approve(held.id, load(18, 19));
    await adminAction('bundle.revert', load(18, 20), other.id);
    expect(await gone(19)).toBe(0);
    await approve(held.id, load(19, 19));
    expect(await gone(22)).toBe(0);
    await approve(held.id, load(22, 19));
    expect(await gone(23)).toBe(21);
  });

  it('a list that moved to a new election withdraws nobody of the one that was held', async () => {
    const [seat] = await db.execute<{ office_id: string }>(
      sql`select office_id from elections limit 1`,
      'objects',
    );
    await db.execute(
      sql`update elections set election_date = '2027-01-15', filing_opens = null, filing_deadline = null`,
    );
    await insertElection(db, {
      officeId: seat?.office_id ?? '',
      kind: 'general',
      electionDate: '2029-11-06',
    });
    const next = person('Umberland', { raw: { election_date: '2029-11-06' } });
    for (const day of [16, 17]) {
      const { result } = await listed([next], read(day), load(day));
      expect(result).toMatchObject({ status: 'matched', failedGates: [], match: { gone: 0 } });
    }
    expect(await counts()).toEqual({ missed: 0, withdrawn: 0 });
    expect(await stored(next)).toEqual(FILED);
  });

  it('without the time of the read is no miss', async () => {
    const entry: FilingSourceEntry = { ...fullSource(LIST, 'ZZ', 20), fetched_at: null };
    await edition(crowd.slice(0, 20), [entry], load(16));
    expect(await counts()).toEqual({ missed: 0, withdrawn: 0 });
  });

  it('the stop on many withdrawals of a state holds on the second day and keeps the first misses', async () => {
    await knownBefore(everyone.slice(24));
    await listed(everyone.slice(0, 36), read(16), load(16));
    const second = await listed(everyone.slice(0, 36), read(17), load(17));
    expect(second.result.failedGates).toEqual(['withdrawal:ZZ']);
    expect(await counts()).toEqual({ missed: 12, withdrawn: 0 });
  });
});
