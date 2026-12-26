import type { BFiling } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { getTestDb, insertDataBundle } from '../testing/index.ts';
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
  const result = await matchFilings(db, bundle.id, { approved: true, now, enqueue: quiet });
  return { id: bundle.id, result };
}

/** An edition with one read of the list, taken at `at` and loaded at `now`. */
const listed = (rows: readonly BFiling[], at: string, now: Date, kind?: 'full' | 'filings') =>
  edition(rows, [fullSource(LIST, 'ZZ', rows.length, at)], now, kind);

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

describe('a read that is cut short', () => {
  const crowd = Array.from({ length: 24 }, (_, i) =>
    person('Zorn', {
      source: LIST,
      raw: { name: `Zorn ${String(i)}`, first_name: `Q${String(i)}` },
    }),
  );

  /** The misses stored, and the withdrawn. */
  async function counts(): Promise<{ missed: number; withdrawn: number }> {
    const [row] = await db.execute<{ missed: number; withdrawn: number }>(
      sql`select (select count(*)::int from candidacy_filings where missed_at is not null) as missed,
                 (select count(*)::int from candidacies where status = 'withdrawn') as withdrawn`,
      'objects',
    );
    return row ?? { missed: -1, withdrawn: -1 };
  }

  beforeEach(async () => {
    await db.execute(
      sql`with e as (select id from elections limit 1),
            k as (select u.key, u.i from unnest(${sql.param(crowd.map((row) => row.filing_key))}::text[])
                    with ordinality as u(key, i)),
            p as (insert into people (id, source_key, slug, name)
                  select gen_random_uuid(), 'fixture:' || k.key, 'fixture-crowd-' || k.i, 'Fixture ' || k.i
                  from k returning id, source_key),
            c as (insert into candidacies (id, filing_key, source, person_id, election_id, status, raw_name)
                  select gen_random_uuid(), k.key, ${LIST}, p.id, e.id, 'filed', 'Fixture ' || k.i
                  from k join p on p.source_key = 'fixture:' || k.key cross join e
                  returning id, filing_key)
          insert into candidacy_filings (filing_key, candidacy_id, source, status, last_seen_at)
          select filing_key, id, ${LIST}, 'filed', ${read(15)}::timestamptz from c`,
    );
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

  it('without more than half of a long list is no miss, on any number of days', async () => {
    for (const day of [16, 17, 18]) {
      const { result } = await listed(crowd.slice(0, 11), read(day), load(day));
      expect(result.failedGates).toEqual(['withdrawal:ZZ']);
      // The filings it does have are taken.
      expect(result.match).toMatchObject({ known: 11, gone: 0 });
    }
    expect(await counts()).toEqual({ missed: 0, withdrawn: 0 });
  });

  it('without half of it counts', async () => {
    const { result } = await listed(crowd.slice(0, 12), read(16), load(16));
    expect(result.failedGates).toEqual([]);
    expect(await counts()).toEqual({ missed: 12, withdrawn: 0 });
  });

  it('without the time of the read is no miss', async () => {
    const entry: FilingSourceEntry = { ...fullSource(LIST, 'ZZ', 20), fetched_at: null };
    await edition(crowd.slice(0, 20), [entry], load(16));
    expect(await counts()).toEqual({ missed: 0, withdrawn: 0 });
  });

  it('the stop on many withdrawals of a state holds on the second day and keeps the first misses', async () => {
    await listed(crowd.slice(0, 12), read(16), load(16));
    const second = await listed(crowd.slice(0, 12), read(17), load(17));
    expect(second.result.failedGates).toEqual(['withdrawal:ZZ']);
    expect(await counts()).toEqual({ missed: 12, withdrawn: 0 });
  });
});
