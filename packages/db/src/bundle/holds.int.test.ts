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

/**
 * The material-change hold of a second load of `edit(rows)` after a first load of four offices,
 * whose rows `first` edits before they load.
 */
async function secondLoad(
  edit: (rows: FixtureRows) => void,
  first: (rows: FixtureRows) => void = () => undefined,
) {
  const db = getTestDb();
  const files = fourOffices();
  first(files);
  expect((await loadFixture(db, input(0, files), { now: NOW })).result.status).toBe('loaded');
  const next = structuredClone(files);
  edit(next);
  return (await loadFixture(db, input(1, next), { now: LATER })).result;
}

describe("the material change of an office's number of seats", { timeout: TWO_LOADS_MS }, () => {
  it('losing it is', async () => {
    const edit = (known: boolean) => (rows: FixtureRows) => {
      for (const office of rows.offices ?? []) {
        Object.assign(office, {
          seats: 1,
          body_size: null,
          seats_up_next: null,
          seats_known: known,
        });
      }
    };
    expect((await secondLoad(edit(false), edit(true))).stats.holds).toEqual(['offices_changed:ZZ']);
  });

  it('naming it as known is not', async () => {
    const result = await secondLoad((rows) => {
      for (const office of rows.offices ?? []) {
        office.seats_known = true;
      }
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.holds).toEqual([]);
  });
});

type FixtureCandidate = { winner: boolean; person_key?: string };

describe('the person key beside a winner', { timeout: TWO_LOADS_MS }, () => {
  /** A second load after one of four offices with a result each, whose candidates `edit` changes. */
  async function secondResults(edit: (candidate: FixtureCandidate) => void) {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY, offices: 4, results: 1 });
    expect((await loadFixture(db, input(0, files), { now: NOW })).result.status).toBe('loaded');
    const next = structuredClone(files);
    for (const row of next.results ?? []) {
      (row.candidates as FixtureCandidate[]).forEach(edit);
    }
    return (await loadFixture(db, input(1, next), { now: LATER })).result;
  }

  it('is stored with the result, and holds nothing', async () => {
    const result = await secondResults((candidate) => {
      if (candidate.winner) {
        candidate.person_key = 'fixture:person-1';
      }
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.holds).toEqual([]);
    const stored = await getTestDb().execute<{ winner: boolean; key: string | null }>(
      sql`select (c ->> 'winner')::boolean as winner, c ->> 'person_key' as key
          from results, jsonb_array_elements(candidates) as c`,
      'objects',
    );
    expect(stored.some((row) => row.winner)).toBe(true);
    expect(stored.every((row) => (row.key === 'fixture:person-1') === row.winner)).toBe(true);
  });
});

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

describe('the many holders of one state whose old terms went', { timeout: TWO_LOADS_MS }, () => {
  /** Twenty offices with a holder each, the last of them a chamber of a hundred more. */
  function chamber(): FixtureRows {
    const files = zzBundle({ today: TODAY, offices: 20 });
    const office = files.offices?.[19];
    const [holder] = files.officeholders ?? [];
    const [person] = files.people ?? [];
    if (office === undefined || holder === undefined || person === undefined) {
      throw new Error('No office in the fixture.');
    }
    Object.assign(office, { seats: 101, body_size: 101 });
    for (let at = 1; at <= 100; at += 1) {
      const key = `${String(person.source_key)}-member-${String(at)}`;
      const seat = `Seat ${String(at)}`;
      files.people?.push({
        ...person,
        source_key: key,
        slug: `${String(person.slug)}-member-${String(at)}`,
        photo: null,
        origin: { created_by: 'bundle', key, datasets: ['census-gus'] },
      });
      files.officeholders?.push({
        ...holder,
        source_key: officeholderKey(String(office.source_key), key, null),
        office_key: office.source_key,
        person_key: key,
        seat_label: seat,
      });
    }
    return files;
  }

  /** The second load, without the holders of the first `gone` offices and with their people. */
  async function without(gone: number) {
    const db = getTestDb();
    const files = chamber();
    expect((await loadFixture(db, input(0, files), { now: NOW })).result.status).toBe('loaded');
    const next = structuredClone(files);
    next.officeholders?.splice(0, gone);
    const { result } = await loadFixture(db, input(1, next), { now: LATER });
    const [row] = await db.execute<{ retired: number; seatless: number }>(
      sql`select count(*) filter (where p.retired_at is not null)::int as retired,
                 count(*) filter (where not exists (
                   select 1 from officeholders h where h.person_id = p.id))::int as seatless
          from people p where p.origin ->> 'created_by' = 'bundle'`,
      'objects',
    );
    return { result, people: row };
  }

  it('loads up to a fifth of its offices, and retires none of the people', async () => {
    const { result, people } = await without(4);
    expect(result.status).toBe('loaded');
    expect(result.stats.holds).toEqual([]);
    expect(people).toEqual({ retired: 0, seatless: 4 });
  });

  it('waits for a decision over a fifth, and changes nothing before', async () => {
    const { result, people } = await without(5);
    expect(result.status).toBe('held');
    expect(result.stats.holds).toEqual(['offices_changed:ZZ']);
    expect(people).toEqual({ retired: 0, seatless: 0 });
  });

  it('is refused over a twentieth of all holders', async () => {
    const { result, people } = await without(7);
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([
      { name: 'shrink:officeholders', passed: false, detail: 'rows 113 of live 120' },
    ]);
    expect(people).toEqual({ retired: 0, seatless: 0 });
  });
});

/** A re-check's proof, dated the day of the second load. */
const RECHECK_PROOF = {
  source_url: 'https://example.test/fixture-notice',
  quote: 'Fixture notice',
  confidence: 'high',
  checked_at: '2027-01-16T05:00:00.000Z',
};

/** A deadline conflict of the fixture's nonpartisan track, read at `checkedAt`. */
function deadlineConflict(checkedAt: string) {
  return [
    {
      track: 'nonpartisan',
      field: 'closes_on',
      computed: { value: '2027-03-01', rule_citation: 'Fixture Code 1-1' },
      scraped: {
        value: '2027-02-28',
        source_url: 'https://example.test/fixture-notice',
        quote: 'Fixture notice',
        checked_at: checkedAt,
      },
    },
  ];
}

function withConflicts(checkedAt: string) {
  return (rows: FixtureRows): void => {
    for (const election of rows.elections ?? []) {
      election.deadline_conflict = deadlineConflict(checkedAt);
    }
  };
}

describe('the material change of an election or a filing track', { timeout: TWO_LOADS_MS }, () => {
  it('a re-check that changes only the proof and its date holds nothing', async () => {
    const result = await secondLoad((rows) => {
      withConflicts('2027-01-16T05:00:00.000Z')(rows);
      for (const election of rows.elections ?? []) {
        election.field_meta = { election_date: RECHECK_PROOF };
      }
      for (const track of rows.filing_tracks ?? []) {
        track.basis = 'both';
        track.source_url = RECHECK_PROOF.source_url;
        track.quote = RECHECK_PROOF.quote;
        track.rule_citation = 'Fixture Code 1-1';
        track.confidence = 'high';
        track.checked_at = RECHECK_PROOF.checked_at;
        track.field_meta = { closes_on: RECHECK_PROOF };
      }
    }, withConflicts('2027-01-15T05:00:00.000Z'));
    // Every election and track of the four offices is re-checked: 4 of 4 if they counted.
    expect(result.status).toBe('loaded');
    expect(result.stats.holds).toEqual([]);
    const tracks = await getTestDb().execute<{ checked_at: string; proof: string[] }>(
      sql`select checked_at::text,
                 array(select jsonb_object_keys(field_meta) order by 1) as proof
          from filing_tracks`,
      'objects',
    );
    expect(tracks.length).toBeGreaterThan(0);
    for (const track of tracks) {
      expect(track.proof).toEqual(['closes_on']);
      expect(new Date(track.checked_at).toISOString()).toBe(RECHECK_PROOF.checked_at);
    }
  });

  it('a moved filing deadline is', async () => {
    const result = await secondLoad((rows) => {
      const track = rows.filing_tracks?.[0];
      if (track === undefined) {
        throw new Error('No track in the fixture.');
      }
      // One day later than the first load's deadline.
      const moved = new Date(`${String(track.closes_on)}T00:00:00Z`);
      moved.setUTCDate(moved.getUTCDate() + 1);
      track.closes_on = moved.toISOString().slice(0, 10);
      track.checked_at = RECHECK_PROOF.checked_at;
    });
    // One office of four: 1 of 4.
    expect(result.status).toBe('held');
    expect(result.stats.holds).toEqual(['offices_changed:ZZ']);
  });

  it('a changed turnout class is', async () => {
    const result = await secondLoad((rows) => {
      const election = rows.elections?.[0];
      if (election === undefined) {
        throw new Error('No election in the fixture.');
      }
      election.turnout_class = 'presidential_general';
      election.field_meta = { election_date: RECHECK_PROOF };
    });
    expect(result.status).toBe('held');
    expect(result.stats.holds).toEqual(['offices_changed:ZZ']);
  });
});
