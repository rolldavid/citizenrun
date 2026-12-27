import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { getTestDb, loadFixture, zzBundle, zzGeometry } from '../testing/index.ts';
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
  const loaded = await loadFixture(
    getTestDb(),
    {
      version: `20270115T0${String(step)}0000Z-full`,
      files: structuredClone({ ...files, results: [...(files.results as Row[]), ...results] }),
      geometry: zzGeometry(),
    },
    { now: TIMES[step] ?? new Date() },
  );
  expect(loaded.result.status).toBe('loaded');
  const changes = await query<{ op: string; before: unknown }>(
    sql`select op, before from bundle_changes
        where bundle_id = ${loaded.bundleId}::uuid and table_name = 'results' order by id`,
  );
  return { bundleId: loaded.bundleId, changes };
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
