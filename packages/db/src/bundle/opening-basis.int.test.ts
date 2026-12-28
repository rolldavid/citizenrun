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

// T-filing_tracks: a track says that the law names no first day to file, and a later edition that
// finds the day takes the statement back.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00.000Z');

const proof = {
  source_url: 'https://example.test/fixture-dates',
  quote: 'Fixture dates quote',
  confidence: 'high',
  checked_at: '2027-01-14T06:00:00.000Z',
};

/** Three offices of one track each, and the first track with the given opening. */
function edition(opening: Record<string, unknown>): FixtureRows {
  const files = zzBundle({ today: TODAY, offices: 3, electionsPerOffice: 1 });
  for (const [index, track] of (files.filing_tracks ?? []).entries()) {
    Object.assign(track, {
      opens_on: '2027-05-01',
      closes_on: '2027-06-01',
      field_meta: { closes_on: proof },
      ...(index === 0 ? opening : {}),
    });
  }
  return files;
}

async function load(minute: number, files: FixtureRows): Promise<void> {
  const version = fixtureVersion(`${TODAY}T06:${String(minute).padStart(2, '0')}:00Z`, 'full');
  const { result } = await loadFixture(
    getTestDb(),
    { version, files, geometry: zzGeometry() },
    { now: NOW, approved: true },
  );
  expect(result.status).toBe('loaded');
}

async function openings(): Promise<unknown[]> {
  return getTestDb().execute(
    sql`select opens_on::text as opens_on, opening_basis from filing_tracks order by source_key`,
    'objects',
  );
}

describe('the opening basis of a track', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it('is loaded, is null where nothing says it, and goes with the day that is found', async () => {
    const dated = { opens_on: '2027-05-01', opening_basis: null };
    await load(1, edition({ opens_on: null, opening_basis: 'not_set_by_law' }));
    expect(await openings()).toEqual([
      { opens_on: null, opening_basis: 'not_set_by_law' },
      dated,
      dated,
    ]);
    await load(2, edition({}));
    expect(await openings()).toEqual([dated, dated, dated]);
  });
});
