import { NO_DATE_REVISION, UNNAMED_SEATS_REVISION } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { fixtureVersion, getTestDb, loadFixture, zzBundle, zzGeometry } from '../testing/index.ts';
import type { FixtureBundleInput, FixtureRows } from '../testing/index.ts';
import { revertBundle } from './revert.ts';

// T-offices `no_date`: an edition without it loads as before, one with it stores it with its proof, and
// the next one that does not send it clears both. Every law here is invented.

const NOW = new Date('2027-01-15T06:00:00Z');

type Row = Record<string, unknown>;

const REASON = { reason: 'window', from: '05-22', to: '09-08' };
const LAW = {
  source_url: 'https://www.zz.gov/statutes/33',
  quote: 'Each annual meeting is between May 22 and September 8.',
  confidence: 'medium',
  checked_at: '2027-01-10T00:00:00.000Z',
  rule_citation: 'ZZ Stat. 33',
};

function edition(minute: number, revision: number, change: (office: Row) => void) {
  const files: FixtureRows = zzBundle({ today: '2027-01-15' });
  const office = (files.offices ?? []).find((row) => row['placeholder'] === false);
  if (office === undefined) {
    throw new Error('The fixture has an office with details.');
  }
  change(office);
  const input: FixtureBundleInput = {
    version: fixtureVersion(`2027-01-15T05:0${String(minute)}:00Z`, 'full'),
    files,
    geometry: zzGeometry(),
    manifest: { schema_revision: revision },
  };
  return { input, slug: String(office['slug']) };
}

const withReason = (office: Row): void => {
  office['no_date'] = REASON;
  office['field_meta'] = { ...(office['field_meta'] as Row), no_date: LAW };
};
const without = (): void => undefined;

async function load({ input }: { input: FixtureBundleInput }) {
  const { bundleId, result } = await loadFixture(getTestDb(), input, { now: NOW });
  expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
  expect(result.status).toBe('loaded');
  return bundleId;
}

async function stored(slug: string): Promise<unknown> {
  const [row] = await getTestDb().execute(
    sql`select no_date, field_meta -> 'no_date' as proof from offices where slug = ${slug}`,
    'objects',
  );
  return row;
}

describe('no_date', () => {
  it('loads with an old edition, with a new one, and is cleared by the next that does not send it', async () => {
    const old = edition(0, UNNAMED_SEATS_REVISION, without);
    await load(old);
    expect(await stored(old.slug)).toEqual({ no_date: null, proof: null });

    await load(edition(1, NO_DATE_REVISION, withReason));
    expect(await stored(old.slug)).toEqual({ no_date: REASON, proof: LAW });

    await load(edition(2, NO_DATE_REVISION, without));
    expect(await stored(old.slug)).toEqual({ no_date: null, proof: null });
  });

  it('a revert brings back what was there before', async () => {
    const first = edition(0, NO_DATE_REVISION, without);
    await load(first);
    const second = await load(edition(1, NO_DATE_REVISION, withReason));
    await revertBundle(getTestDb(), second, new Date('2027-01-17T06:00:00Z'));
    expect(await stored(first.slug)).toEqual({ no_date: null, proof: null });
  });

  it('gives no office a new score, as no score reads it', async () => {
    await load(edition(0, NO_DATE_REVISION, without));
    await getTestDb().execute(sql`delete from offices_to_score`);
    await load(edition(1, NO_DATE_REVISION, withReason));
    const waiting = await getTestDb().execute(sql`select 1 from offices_to_score`, 'objects');
    expect(waiting).toEqual([]);
  });

  it('refuses an edition whose reason has no law behind it', async () => {
    const { input } = edition(0, NO_DATE_REVISION, (office) => {
      office['no_date'] = REASON;
    });
    const { result } = await loadFixture(getTestDb(), input, { now: NOW });
    expect(result.status).not.toBe('loaded');
  });
});
