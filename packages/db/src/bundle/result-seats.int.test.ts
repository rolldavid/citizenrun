import { createLogger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { captureLogs, getTestDb, loadFixture, zzBundle, zzGeometry } from '../testing/index.ts';
import type { FixtureRows } from '../testing/index.ts';
import { revertBundle } from './revert.ts';

// PIPE-loader: a board that filled two seats on one day in two contests has a result for each, told
// apart by the fifth part of the source key (T-results).

const TODAY = '2027-01-15';
const TIMES = [15, 16, 17, 18].map((day) => new Date(`2027-01-${String(day)}T06:00:00Z`));
const ON = '2026-11-03';

type Row = Record<string, unknown>;

async function query<T extends Row>(statement: SQL): Promise<T[]> {
  return getTestDb().execute<T>(statement, 'objects');
}

function base(): { files: FixtureRows; model: Row; office: string } {
  const files = zzBundle({ today: TODAY, results: 1 });
  const model = (files.results as Row[] | undefined)?.[0];
  if (model === undefined) {
    throw new Error('No fixture result.');
  }
  return { files, model, office: String(model.office_key) };
}

function contest(model: Row, seat: string | null, winner: string, change: Row = {}): Row {
  const party = typeof change.party === 'string' ? change.party : null;
  const kind = typeof change.kind === 'string' ? change.kind : 'general';
  const key = `${String(model.office_key)}|${ON}|${kind}|${party ?? ''}`;
  return {
    ...model,
    source_key: seat === null ? key : `${key}|${seat}`,
    election_key: null,
    election_date: ON,
    kind,
    party,
    total_votes: 1000,
    winner_votes: 600,
    margin_votes: 200,
    contested: true,
    certified: true,
    candidates: [
      { name: winner, party: null, votes: 600, winner: true },
      { name: `Not ${winner}`, party: null, votes: 400, winner: false },
    ],
    ...change,
  };
}

async function load(step: number, files: FixtureRows, results: readonly Row[]) {
  const before = captureLogs().lines.length;
  const loaded = await loadFixture(
    getTestDb(),
    {
      version: `20270115T0${String(step)}0000Z-full`,
      files: structuredClone({ ...files, results: [...(files.results as Row[]), ...results] }),
      geometry: zzGeometry(),
    },
    {
      now: TIMES[step] ?? new Date(),
      log: createLogger({ service: 'worker', level: 'info', sink: captureLogs().sink }),
    },
  );
  expect(loaded.result.status).toBe('loaded');
  const kept = captureLogs()
    .lines.slice(before)
    .filter((line) => line.parsed.step === 'results_without_seat_kept')
    .map((line) => line.parsed.contests);
  const changes = await query<{ op: string; before: unknown }>(
    sql`select op, before from bundle_changes
        where bundle_id = ${loaded.bundleId}::uuid and table_name = 'results' order by id`,
  );
  return { bundleId: loaded.bundleId, changes, kept };
}

const stored = (office: string) =>
  query<{ seat: string | null; votes: number; winner: string }>(
    sql`select r.seat, r.winner_votes as votes, r.candidates -> 0 ->> 'name' as winner
        from results r join offices o on o.id = r.office_id
        where o.source_key = ${office} and r.election_date = ${ON}::date
        order by r.party nulls first, r.seat nulls first`,
  );

describe('two contests of one office on one day', () => {
  it('load, stay as they are, are corrected one at a time, and are undone', async () => {
    const { files, model, office } = base();
    const first = contest(model, 'ward-1', 'Fern Okafor');
    const second = contest(model, 'ward-2', 'Teo Reyes');
    await load(0, files, [first, second]);
    const both = [
      { seat: 'ward-1', votes: 600, winner: 'Fern Okafor' },
      { seat: 'ward-2', votes: 600, winner: 'Teo Reyes' },
    ];
    expect(await stored(office)).toEqual(both);
    // A row of four parts keeps no seat.
    expect(await query(sql`select 1 from results where seat is null`)).toHaveLength(20);

    expect((await load(1, files, [first, second])).changes).toEqual([]);

    const corrected = await load(2, files, [first, { ...second, winner_votes: 590 }]);
    expect(corrected.changes).toEqual([{ op: 'update', before: { winner_votes: 600 } }]);
    expect(await stored(office)).toEqual([both[0], { ...both[1], votes: 590 }]);
    await revertBundle(getTestDb(), corrected.bundleId, TIMES[3] ?? new Date());
    expect(await stored(office)).toEqual(both);
  });

  it('one that the next edition no longer names stays on file', async () => {
    const { files, model, office } = base();
    const first = contest(model, 'ward-1', 'Fern Okafor');
    await load(0, files, [first, contest(model, 'ward-2', 'Teo Reyes')]);
    expect((await load(1, files, [first])).changes).toEqual([]);
    expect((await stored(office)).map((row) => row.seat)).toEqual(['ward-1', 'ward-2']);
  });

  it('of one party, and one with a seat beside one without', async () => {
    const { files, model, office } = base();
    const primary = { kind: 'primary', party: 'democratic' };
    await load(0, files, [
      contest(model, null, 'Ada Lund'),
      contest(model, 'short-term', 'Bo Ekwall'),
      contest(model, 'ward-1', 'Fern Okafor', primary),
      contest(model, 'ward-2', 'Teo Reyes', primary),
    ]);
    expect((await stored(office)).map((row) => [row.seat, row.winner])).toEqual([
      [null, 'Ada Lund'],
      ['short-term', 'Bo Ekwall'],
      ['ward-1', 'Fern Okafor'],
      ['ward-2', 'Teo Reyes'],
    ]);
  });
});

describe('a contest on file without a seat that comes back by seat', () => {
  const entry = (name: string, votes: number, winner = false) => ({
    name,
    party: null,
    votes,
    winner,
  });
  const seats = (rows: { seat: string | null }[]) => rows.map((row) => row.seat);

  it('gives way in the same load, once, and a revert brings it back', async () => {
    const { files, model, office } = base();
    const old = contest(model, null, 'Fern Okafor');
    const next = [contest(model, 'ward-1', 'FERN OKAFOR'), contest(model, 'ward-2', 'Teo Reyes')];
    await load(0, files, [old]);
    const changed = await load(1, files, next);
    expect(seats(await stored(office))).toEqual(['ward-1', 'ward-2']);
    expect(changed.changes.map(({ op }) => op).sort()).toEqual(['delete', 'insert', 'insert']);
    expect(changed.changes.find(({ op }) => op === 'delete')?.before).toMatchObject({
      source_key: old.source_key,
      winner_votes: 600,
      seat: null,
    });
    expect(changed.kept).toEqual([]);
    expect((await load(2, files, next)).changes).toEqual([]);
    await revertBundle(getTestDb(), changed.bundleId, TIMES[3] ?? new Date());
    expect(await stored(office)).toEqual([{ seat: null, votes: 600, winner: 'Fern Okafor' }]);
  });

  it('gives way as well where the edition carries it beside its seats, in every load', async () => {
    const { files, model, office } = base();
    // One row of both wards, as a source that knows no wards writes it.
    const both = contest(model, null, 'Fern Okafor', {
      candidates: [entry('Fern Okafor', 601, true), entry('Teo Reyes', 600)],
    });
    const next = [
      both,
      contest(model, 'ward-1', 'Fern Okafor'),
      contest(model, 'ward-2', 'Teo Reyes'),
    ];
    await load(0, files, [both]);
    await load(1, files, next);
    expect(seats(await stored(office))).toEqual(['ward-1', 'ward-2']);
    expect((await load(2, files, next)).changes).toEqual([]);
  });

  it('stays as the full term beside a short term, also with the same people on both ballots', async () => {
    const { files, model, office } = base();
    const people = (fern: number, teo: number) => ({
      candidates: [entry('Fern Okafor', fern, true), entry('Teo Reyes', teo)],
    });
    const full = contest(model, null, 'Fern Okafor', people(600, 400));
    const short = contest(model, 'short-term', 'Fern Okafor', people(590, 410));
    await load(0, files, [full]);
    expect((await load(1, files, [full, short])).kept).toEqual([]);
    expect(seats(await stored(office))).toEqual([null, 'short-term']);
    // The next edition has lost the full term: nothing says that the short term was it.
    await load(2, files, [short]);
    expect(seats(await stored(office))).toEqual([null, 'short-term']);
  });

  it('gives way to a short term with the same votes', async () => {
    const { files, model, office } = base();
    await load(0, files, [contest(model, null, 'Fern Okafor')]);
    await load(1, files, [contest(model, 'short-term', 'Fern Okafor')]);
    expect(seats(await stored(office))).toEqual(['short-term']);
  });

  it('stays, and is counted, beside a seat of any other name whose votes differ', async () => {
    const { files, model, office } = base();
    const people = (fern: number, teo: number) => ({
      candidates: [entry('Fern Okafor', fern, true), entry('Teo Reyes', teo)],
    });
    const full = contest(model, null, 'Fern Okafor', people(600, 400));
    await load(0, files, [full]);
    for (const [step, seat] of [
      [1, 'unexpired'],
      [2, 'seat-2-year'],
    ] as const) {
      // On file alone, and beside it in the edition too.
      const other = contest(model, seat, 'Fern Okafor', people(590, 410));
      expect((await load(step, files, step === 1 ? [other] : [full, other])).kept).toEqual([1]);
    }
    expect(seats(await stored(office))).toEqual([null, 'seat-2-year', 'unexpired']);
  });

  it.each([
    ['chancellor', 600],
    ['district-12', 590],
    ['position-3a', 590],
    ['seat-b', 590],
  ])('gives way to %s with %i votes', async (seat, votes) => {
    const { files, model, office } = base();
    await load(0, files, [contest(model, null, 'Fern Okafor')]);
    const part = contest(model, seat, 'Fern Okafor', {
      candidates: [entry('Fern Okafor', votes, true), entry('Not Fern Okafor', 1000 - votes)],
    });
    expect((await load(1, files, [part])).kept).toEqual([]);
    expect(seats(await stored(office))).toEqual([seat]);
  });

  it('stays, and is counted, where a candidate stands for no named seat', async () => {
    const { files, model, office } = base();
    const old = contest(model, null, 'Ada Lund');
    await load(0, files, [old]);
    for (const [step, rows] of [
      [1, [contest(model, 'ward-1', 'Fern Okafor')]],
      [2, [old, contest(model, 'ward-1', 'Fern Okafor')]],
    ] as const) {
      expect((await load(step, files, rows)).kept).toEqual([1]);
      expect(seats(await stored(office))).toEqual([null, 'ward-1']);
    }
  });

  it('certified, it stays until the seats are', async () => {
    const { files, model, office } = base();
    const seat = (certified: boolean) => [contest(model, 'ward-1', 'Fern Okafor', { certified })];
    await load(0, files, [contest(model, null, 'Fern Okafor')]);
    expect((await load(1, files, seat(false))).kept).toEqual([1]);
    expect(seats(await stored(office))).toEqual([null, 'ward-1']);
    expect((await load(2, files, seat(true))).kept).toEqual([]);
    expect(seats(await stored(office))).toEqual(['ward-1']);
  });

  it('a retention with no names gives way to the seat with its numbers', async () => {
    const { files, model, office } = base();
    const kept = (yes: number) => ({
      kind: 'retention',
      winner_votes: null,
      margin_votes: null,
      contested: null,
      candidates: null,
      yes_votes: yes,
      no_votes: 1000 - yes,
      retained: true,
    });
    await load(0, files, [contest(model, null, '', kept(700))]);
    await load(1, files, [contest(model, 'seat-1', '', kept(650))]);
    expect(seats(await stored(office))).toEqual([null, 'seat-1']);
    await load(2, files, [
      contest(model, 'seat-1', '', kept(650)),
      contest(model, 'seat-2', '', kept(700)),
    ]);
    expect(seats(await stored(office))).toEqual(['seat-1', 'seat-2']);
  });

  it('a contest that loses its seat again keeps both rows', async () => {
    const { files, model, office } = base();
    await load(0, files, [contest(model, 'ward-1', 'Fern Okafor')]);
    await load(1, files, [contest(model, null, 'Fern Okafor')]);
    expect(seats(await stored(office))).toEqual([null, 'ward-1']);
  });
});
