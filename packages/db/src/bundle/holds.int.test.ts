import { officeholderKey } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  HOLD_FAULTS,
  fixtureJobs,
  fixtureVersion,
  getTestDb,
  listTestKeys,
  loadFixture,
  resetStorage,
  snapshotCivic,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureRows, HoldFault } from '../testing/index.ts';
import { clearStaging } from './stage.ts';
import { BundleStatsSchema } from './stats.ts';

// TEST-bundle-loader `suspicious loads are held`: each HOLD_FAULTS entry after a first load.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00Z');
const LATER = new Date('2027-01-16T06:00:00Z');

function entry(label: string): HoldFault {
  const found = HOLD_FAULTS.find((candidate) => candidate.label === label);
  if (found === undefined) {
    throw new Error(`No hold fault ${label}.`);
  }
  return found;
}

function input(minute: number, files: FixtureRows) {
  return {
    version: fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full'),
    files: structuredClone(files),
    geometry: zzGeometry(),
  };
}

async function stagedRows(): Promise<number> {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`select (select count(*) from staging.bundle_rows)::int + (select count(*) from staging.district_geometry)::int as n`,
    'objects',
  );
  return row?.n ?? -1;
}

/** Loads the entry's first rows, then its second bundle; asserts held with nothing written, or loaded. */
async function check(label: string): Promise<void> {
  const db = getTestDb();
  const fault = entry(label);
  const files = fault.first(TODAY);
  const first = await loadFixture(db, input(0, files), { now: NOW });
  expect(first.result.status).toBe('loaded');
  const before = await snapshotCivic(db);
  const jobs = (await fixtureJobs(db, 'score.issues')).length;
  const keys = await listTestKeys('media', 'civic/');

  const { bundleId, result } = await loadFixture(db, fault.build(input(1, files), files), {
    now: LATER,
  });
  if (fault.hold === null) {
    expect(result.status).toBe('loaded');
    expect(result.stats.holds).toEqual([]);
    return;
  }
  expect(result.status).toBe('held');
  expect(result.stats.holds).toEqual([fault.hold]);
  const [row] = await db.execute<{ status: string; stats: unknown }>(
    sql`select status, stats from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  expect(row?.status).toBe('held');
  const stats = BundleStatsSchema.parse(row?.stats);
  expect(stats.holds).toEqual([fault.hold]);
  expect(stats.gates.length).toBeGreaterThan(0);
  expect(stats.gates.every((gate) => gate.passed)).toBe(true);
  expect(await snapshotCivic(db)).toEqual(before);
  expect(await stagedRows()).toBe(0);
  expect((await fixtureJobs(db, 'score.issues')).length).toBe(jobs);
  expect(await listTestKeys('media', 'civic/')).toEqual(keys);
}

// Each case loads two bundles of up to 600 elections: about two seconds alone, past the project's
// 20 seconds on a loaded machine.
const TWO_LOADS_MS = 60_000;

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

describe('the holds', { timeout: TWO_LOADS_MS }, () => {
  it('lists each side of each hold', () => {
    expect(HOLD_FAULTS.map((fault) => [fault.label, fault.hold])).toEqual([
      ['future-deadlines-over', 'future_deadlines'],
      ['future-deadlines-few', null],
      ['future-deadlines-share', 'future_deadlines'],
      ['future-deadlines-share-at', null],
      ['offices-over', 'offices_changed:ZZ'],
      ['offices-at', null],
    ]);
  });

  it('future_deadlines just over: 11 of 400', async () => {
    await check('future-deadlines-over');
  });

  it('future_deadlines just under: 10 of 400 is not more than 10', async () => {
    await check('future-deadlines-few');
  });

  it('future_deadlines just over: 13 of 600', async () => {
    await check('future-deadlines-share');
  });

  it('future_deadlines just under: 12 of 600 is not over 2%', async () => {
    await check('future-deadlines-share-at');
  });

  it('offices_changed just over: 5 of 20', async () => {
    await check('offices-over');
  });

  it('offices_changed just under: 4 of 20', async () => {
    await check('offices-at');
  });
});

const HOLDER_PROOF = {
  source_url: 'https://example.test/fixture-holders',
  quote: 'Fixture term of office',
  confidence: 'high',
  checked_at: '2027-01-15T05:00:00.000Z',
  second_source_url: 'https://example.test/fixture-constitution',
};

/** Four ZZ offices, so one changed office is 1 of 4: over 20%. */
function fourOffices(): FixtureRows {
  return zzBundle({ today: TODAY, offices: 4 });
}

/** The material-change hold of a second load of `edit(rows)` after a first load of four offices. */
async function secondLoad(edit: (rows: FixtureRows) => void) {
  const db = getTestDb();
  const files = fourOffices();
  expect((await loadFixture(db, input(0, files), { now: NOW })).result.status).toBe('loaded');
  const next = structuredClone(files);
  edit(next);
  return (await loadFixture(db, input(1, next), { now: LATER })).result;
}

describe('the material change of an officeholder', { timeout: TWO_LOADS_MS }, () => {
  it('filling since and term_end is not a material change', async () => {
    const result = await secondLoad((rows) => {
      for (const holder of rows.officeholders ?? []) {
        holder.since = '2023-01-02';
        holder.term_end = '2027-01-04';
        holder.field_meta = { since: HOLDER_PROOF, term_end: HOLDER_PROOF };
      }
    });
    // Every one of the four offices has its holder's dates filled: 4 of 4 if they counted.
    expect(result.status).toBe('loaded');
    expect(result.stats.holds).toEqual([]);
    const rows = await getTestDb().execute<{ since: string; term_end: string; proof: string[] }>(
      sql`select since::text, term_end::text,
                 array(select jsonb_object_keys(field_meta) order by 1) as proof
          from officeholders order by source_key`,
      'objects',
    );
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row).toEqual({
        since: '2023-01-02',
        term_end: '2027-01-04',
        proof: ['since', 'term_end'],
      });
    }
  });

  it('a new person is', async () => {
    const result = await secondLoad((rows) => {
      const holder = rows.officeholders?.[0];
      const person = rows.people?.[0];
      if (holder === undefined || person === undefined) {
        throw new Error('No holder in the fixture.');
      }
      const personKey = `${String(person.source_key)}-successor`;
      rows.people?.push({
        ...person,
        source_key: personKey,
        slug: `${String(person.slug)}-successor`,
        name: 'Fixture Successor',
        photo: null,
        origin: { created_by: 'bundle', key: personKey, datasets: ['census-gus'] },
      });
      holder.person_key = personKey;
      holder.source_key = officeholderKey(String(holder.office_key), personKey, null);
    });
    // One office of four: 1 of 4.
    expect(result.status).toBe('held');
    expect(result.stats.holds).toEqual(['offices_changed:ZZ']);
  });

  it('a changed seat label is', async () => {
    const result = await secondLoad((rows) => {
      const holder = rows.officeholders?.[0];
      if (holder === undefined) {
        throw new Error('No holder in the fixture.');
      }
      holder.seat_label = 'Fixture Seat B';
    });
    expect(result.status).toBe('held');
    expect(result.stats.holds).toEqual(['offices_changed:ZZ']);
  });

  it('an ended holding is', async () => {
    const result = await secondLoad((rows) => {
      const holder = rows.officeholders?.[0];
      if (holder === undefined) {
        throw new Error('No holder in the fixture.');
      }
      holder.until = '2027-01-10';
    });
    expect(result.status).toBe('held');
    expect(result.stats.holds).toEqual(['offices_changed:ZZ']);
  });
});
