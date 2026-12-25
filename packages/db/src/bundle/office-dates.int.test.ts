import { STORED_CHECK_LAG_HOURS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureVersion,
  getTestDb,
  loadFixture,
  resetStorage,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureRows } from '../testing/index.ts';
import { revertBundle } from './revert.ts';

// offices.updated_at rises with every load and revert that changes a date of the office's elections
// or tracks: the calendar takes its sequence from it (L-ics).

const TODAY = '2027-01-15';
const START = Date.parse('2027-01-15T06:00:00.000Z');
const HOUR = 3_600_000;
const NOW = new Date(START);
const LATER = new Date(START + 24 * HOUR);
const REVERTED_AT = new Date(START + 48 * HOUR);
const SEATS = ['zz-fixture-seat-001', 'zz-fixture-seat-002', 'zz-fixture-seat-003'] as const;

type Row = Record<string, unknown>;

function rowsOf(files: FixtureRows, file: keyof FixtureRows): Row[] {
  const found = files[file];
  if (found === undefined) {
    throw new Error(`No ${file} rows.`);
  }
  return found;
}

const proof = (checkedAt: string, sourceUrl = 'https://example.test/fixture-dates') => ({
  source_url: sourceUrl,
  quote: 'Fixture dates quote',
  confidence: 'high',
  checked_at: checkedAt,
});

/** Twenty offices, each with one election and one track far from its deadline, checked at `checkedAt`. */
function edition(checkedAt: string): FixtureRows {
  const files = zzBundle({ today: TODAY, offices: 20, electionsPerOffice: 1 });
  for (const election of rowsOf(files, 'elections')) {
    election.field_meta = { election_date: proof(checkedAt) };
  }
  for (const track of rowsOf(files, 'filing_tracks')) {
    Object.assign(track, {
      opens_on: '2027-05-01',
      closes_on: '2027-06-01',
      checked_at: checkedAt,
      field_meta: { closes_on: proof(checkedAt) },
    });
  }
  return files;
}

function electionOf(files: FixtureRows, slug: string): Row {
  const found = rowsOf(files, 'elections').find((row) => row.office_key === slug);
  if (found === undefined) {
    throw new Error(`No election of ${slug}.`);
  }
  return found;
}

function trackOf(files: FixtureRows, slug: string): Row {
  const key = electionOf(files, slug).source_key;
  const found = rowsOf(files, 'filing_tracks').find((row) => row.election_key === key);
  if (found === undefined) {
    throw new Error(`No track of ${slug}.`);
  }
  return found;
}

async function load(minute: number, files: FixtureRows, now: Date): Promise<string> {
  const version = fixtureVersion(`${TODAY}T06:${String(minute).padStart(2, '0')}:00Z`, 'full');
  const { bundleId, result } = await loadFixture(
    getTestDb(),
    { version, files: structuredClone(files), geometry: zzGeometry() },
    { now, approved: true },
  );
  expect(result.status).toBe('loaded');
  return bundleId;
}

/** The slugs of the offices whose write time is `at`. */
async function writtenAt(at: Date): Promise<string[]> {
  const rows = await getTestDb().execute<{ slug: string }>(
    sql`select slug from offices where updated_at = ${at.toISOString()}::timestamptz order by slug`,
    'objects',
  );
  return rows.map((row) => row.slug);
}

beforeEach(async () => {
  await resetStorage();
});

describe("an office's write time", () => {
  const FIRST = new Date(START - HOUR).toISOString();

  it('rises when a date, a source or a track of its elections changes, and with the revert', async () => {
    await load(0, edition(FIRST), NOW);
    const second = edition(FIRST);
    trackOf(second, SEATS[0]).closes_on = '2027-06-02';
    // Only the source of the proof inside field_meta: the link of the calendar event.
    trackOf(second, SEATS[1]).field_meta = {
      closes_on: proof(FIRST, 'https://example.test/fixture-dates-moved'),
    };
    const gone = trackOf(second, SEATS[2]);
    second.filing_tracks = rowsOf(second, 'filing_tracks').filter((row) => row !== gone);
    const bundleId = await load(1, second, LATER);
    expect(await writtenAt(LATER)).toEqual([...SEATS]);
    await revertBundle(getTestDb(), bundleId, REVERTED_AT);
    expect(await writtenAt(REVERTED_AT)).toEqual([...SEATS]);
  });

  it('stays when the check times are all that is written', async () => {
    await load(0, edition(FIRST), NOW);
    const checked = new Date(START - HOUR + STORED_CHECK_LAG_HOURS * HOUR);
    const now = new Date(checked.getTime() + HOUR);
    const bundleId = await load(1, edition(checked.toISOString()), now);
    const [tracks] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from bundle_changes
          where bundle_id = ${bundleId}::uuid and table_name in ('filing_tracks', 'elections')`,
      'objects',
    );
    expect(tracks?.n).toBe(40);
    expect(await writtenAt(now)).toEqual([]);
  });

  it('rises for every office of a place whose time zone changed', async () => {
    await load(0, edition(FIRST), NOW);
    const second = edition(FIRST);
    const place = rowsOf(second, 'offices').find((row) => row.slug === SEATS[0])?.jurisdiction_key;
    for (const row of rowsOf(second, 'jurisdictions')) {
      if (row.source_key === place) {
        row.timezone = 'America/Denver';
      }
    }
    await load(1, second, LATER);
    const ofPlace = rowsOf(second, 'offices')
      .filter((row) => row.jurisdiction_key === place)
      .map((row) => String(row.slug));
    expect(await writtenAt(LATER)).toEqual(ofPlace.toSorted());
  });

  it('a correction made while a load ran keeps its later change time', async () => {
    await load(0, edition(FIRST), NOW);
    const ahead = new Date(LATER.getTime() + HOUR);
    await getTestDb().execute(
      sql`update offices set updated_at = ${ahead.toISOString()}::timestamptz,
                 changed_at = ${ahead.toISOString()}::timestamptz
          where slug = any(${sql.param([SEATS[0], SEATS[1]])}::text[])`,
    );
    const second = edition(FIRST);
    const office = rowsOf(second, 'offices').find((row) => row.slug === SEATS[0]);
    Object.assign(office ?? {}, { title: 'Fixture seat with a new title' });
    trackOf(second, SEATS[1]).closes_on = '2027-06-02';
    await load(1, second, LATER);
    const rows = await getTestDb().execute<{ slug: string }>(
      sql`select slug from offices
          where greatest(updated_at, changed_at) = ${ahead.toISOString()}::timestamptz
          order by slug`,
      'objects',
    );
    expect(rows.map((row) => row.slug)).toEqual([SEATS[0], SEATS[1]]);
  });

  it('never goes back in a load or a revert that began before the last write', async () => {
    const first = edition(FIRST);
    await load(0, first, NOW);
    // The scoring stamps the write time alone.
    const scored = new Date(REVERTED_AT.getTime() + HOUR);
    const goneBack = async (): Promise<string[]> => {
      const rows = await getTestDb().execute<{ slug: string }>(
        sql`select slug from offices where updated_at < ${scored.toISOString()}::timestamptz order by slug`,
        'objects',
      );
      return rows.map((row) => row.slug);
    };
    // The third has no label yet, so the load writes one.
    await getTestDb().execute(
      sql`update offices set updated_at = ${scored.toISOString()}::timestamptz,
                 completeness = case when slug <> ${SEATS[2]} then completeness end`,
    );
    const second = structuredClone(first);
    const office = rowsOf(second, 'offices').find((row) => row.slug === SEATS[0]);
    Object.assign(office ?? {}, { title: 'Fixture seat with a new title' });
    trackOf(second, SEATS[1]).closes_on = '2027-06-02';
    // Every office's search vector holds the name of its place.
    for (const row of rowsOf(second, 'jurisdictions')) {
      row.name = `${String(row.name)} renamed`;
    }
    // One office leaves the edition.
    const left = 'zz-fixture-seat-020';
    const election = electionOf(second, left).source_key;
    second.filing_tracks = rowsOf(second, 'filing_tracks').filter(
      (row) => row.election_key !== election,
    );
    for (const file of ['elections', 'office_powers', 'officeholders'] as const) {
      second[file] = rowsOf(second, file).filter((row) => row.office_key !== left);
    }
    second.offices = rowsOf(second, 'offices').filter((row) => row.slug !== left);
    const bundleId = await load(1, second, LATER);
    expect(await goneBack()).toEqual([]);
    await revertBundle(getTestDb(), bundleId, REVERTED_AT);
    expect(await goneBack()).toEqual([]);
  });

  it('an election or a track that moves to another office counts for both', async () => {
    const first = edition(FIRST);
    // Dates of their own, so that the moved election meets no other of its new office.
    const election = electionOf(first, SEATS[0]);
    election.election_date = '2027-08-24';
    await load(0, first, NOW);
    const second = structuredClone(first);
    electionOf(second, SEATS[0]).office_key = SEATS[1];
    const moved = await load(1, second, LATER);
    expect(await writtenAt(LATER)).toEqual([SEATS[0], SEATS[1]]);
    await revertBundle(getTestDb(), moved, REVERTED_AT);
    expect(await writtenAt(REVERTED_AT)).toEqual([SEATS[0], SEATS[1]]);

    // A track that keeps its row under another election, as the loader records it.
    const third = structuredClone(first);
    const track = trackOf(third, SEATS[0]);
    Object.assign(track, {
      track: 'independent',
      election_key: electionOf(third, SEATS[1]).source_key,
    });
    const at = new Date(REVERTED_AT.getTime() + HOUR);
    await load(2, third, at);
    expect(await writtenAt(at)).toEqual([SEATS[0], SEATS[1]]);
  });
});
