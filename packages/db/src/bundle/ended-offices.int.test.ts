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
import { ZZ_DISTRICTS } from '../testing/bundle-fixtures.ts';
import type { FixtureRows } from '../testing/index.ts';
import { retireEndedOffices } from './ended-offices.ts';
import { revertBundle } from './load.ts';
import { clearStaging } from './stage.ts';

// The offices of a government that ended (D-1111) leave every list from its last day on: a load that
// comes after the day retires them itself, retireEndedOffices does it on the day where no load does,
// and a revert of the load that carries the change gives them back.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T18:00:00Z');
const LATER = new Date('2027-01-16T18:00:00Z');
const REVERTED_AT = new Date('2027-01-18T18:00:00Z');
const LAST_DAY = '2027-01-10';
const COMING_DAY = '2027-01-20';
const ON_THE_DAY = new Date('2027-01-20T18:00:00Z');
const AFTER_THE_DAY = new Date('2027-01-21T18:00:00Z');
const PROOF = {
  source_url: 'https://example.test/fixture-merger-act',
  quote: 'Fixture act quote.',
  confidence: 'high',
  checked_at: '2027-01-01T00:00:00.000Z',
};

/** The fixture bundle whose first office is the fixture city's, the city ended on `day`. */
function bundle(day: string | null): FixtureRows {
  const files = zzBundle({ today: TODAY });
  const office = files.offices?.[0];
  const place = files.jurisdictions?.find((row) => row.name === 'Fixture Cedar City');
  if (office === undefined || place === undefined) {
    throw new Error('The fixture bundle has no office or no city.');
  }
  office.jurisdiction_key = place.source_key;
  office.district_key = ZZ_DISTRICTS.cedar;
  if (day !== null) {
    place.ended_on = day;
    place.field_meta = { ...(place.field_meta as Record<string, unknown>), ended_on: PROOF };
  }
  return files;
}

function input(minute: number, files: FixtureRows) {
  return {
    version: fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full'),
    files,
    geometry: zzGeometry(),
  };
}

/** Every office, whether its government has a last day, and whether it is retired. */
async function offices(): Promise<{ ends: boolean; retired: boolean }[]> {
  return getTestDb().execute<{ ends: boolean; retired: boolean }>(
    sql`select j.ended_on is not null as ends, o.retired_at is not null as retired
        from offices o join jurisdictions j on j.id = o.jurisdiction_id order by o.slug`,
    'objects',
  );
}

async function changes(): Promise<number> {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from bundle_changes
        where table_name = 'offices' and op = 'retire'`,
    'objects',
  );
  return row?.n ?? 0;
}

/** The office changes a load recorded. */
async function officeChanges(bundleId: string): Promise<number> {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from bundle_changes
        where bundle_id = ${bundleId}::uuid and table_name = 'offices'`,
    'objects',
  );
  return row?.n ?? 0;
}

async function retiredAt(): Promise<{ at: string | null }[]> {
  return getTestDb().execute<{ at: string | null }>(
    sql`select retired_at::text as at from offices order by slug`,
    'objects',
  );
}

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

async function load(minute: number, day: string | null, now: Date): Promise<string> {
  const { result, bundleId } = await loadFixture(getTestDb(), input(minute, bundle(day)), { now });
  expect(result.status, JSON.stringify(result.stats.gates.filter((gate) => !gate.passed))).toBe(
    'loaded',
  );
  return bundleId;
}

describe('retireEndedOffices', () => {
  it('retires the offices of an ended government alone, once, and a second run changes nothing', async () => {
    const db = getTestDb();
    await load(0, COMING_DAY, NOW);
    const loaded = await offices();
    const ending = loaded.filter((row) => row.ends).length;
    expect(ending).toBeGreaterThan(0);
    expect(loaded.every((row) => !row.retired)).toBe(true);

    expect(await retireEndedOffices(db, ON_THE_DAY)).toBe(ending);
    expect((await offices()).every((row) => row.retired === row.ends)).toBe(true);
    expect(await changes()).toBe(ending);

    expect(await retireEndedOffices(db, AFTER_THE_DAY)).toBe(0);
    expect(await changes()).toBe(ending);
  });

  it('waits for the last day itself, on the clock of the last zone to reach it', async () => {
    const db = getTestDb();
    await load(0, COMING_DAY, NOW);
    // 2027-01-20 10:59 in UTC is still the 19th in Pago Pago.
    expect(await retireEndedOffices(db, new Date('2027-01-20T10:59:00Z'))).toBe(0);
    expect(await retireEndedOffices(db, new Date('2027-01-20T11:01:00Z'))).toBeGreaterThan(0);
  });

  it('leaves every office alone where no government ended', async () => {
    const db = getTestDb();
    await load(0, null, NOW);
    expect(await retireEndedOffices(db, NOW)).toBe(0);
    expect((await offices()).every((row) => !row.retired)).toBe(true);
  });

  it('a revert of the load that named the last day gives the offices back', async () => {
    const db = getTestDb();
    await load(0, null, NOW);
    const second = await load(1, LAST_DAY, LATER);
    expect(await retireEndedOffices(db, LATER)).toBe(0);
    expect((await offices()).some((row) => row.retired)).toBe(true);
    await revertBundle(db, second, REVERTED_AT);
    expect(await offices()).toSatisfy((rows: { ends: boolean; retired: boolean }[]) =>
      rows.every((row) => !row.ends && !row.retired),
    );
    expect(await retireEndedOffices(db, REVERTED_AT)).toBe(0);
  });
});

describe('a load after the last day', () => {
  it('retires the offices itself, and an unchanged edition writes no office', async () => {
    const db = getTestDb();
    await load(0, null, NOW);
    const second = await load(1, LAST_DAY, NOW);
    const at = await retiredAt();
    expect((await offices()).every((row) => row.retired === row.ends)).toBe(true);
    expect(await officeChanges(second)).toBeGreaterThan(0);
    expect(await retireEndedOffices(db, NOW)).toBe(0);

    const third = await load(2, LAST_DAY, LATER);
    expect((await offices()).every((row) => row.retired === row.ends)).toBe(true);
    expect(await officeChanges(third)).toBe(0);
    expect(await retiredAt()).toEqual(at);
  });

  it('keeps the offices the nightly step retired, and writes none of them', async () => {
    const db = getTestDb();
    await load(0, COMING_DAY, NOW);
    await retireEndedOffices(db, ON_THE_DAY);
    const at = await retiredAt();
    // The first load after the day closes the holders, which marks their offices as changed.
    await load(1, COMING_DAY, AFTER_THE_DAY);
    expect(await retiredAt()).toEqual(at);
    const next = await load(2, COMING_DAY, AFTER_THE_DAY);
    expect(await officeChanges(next)).toBe(0);
    expect(await retiredAt()).toEqual(at);
  });

  it('gives the offices back when the edition takes the last day back', async () => {
    await load(0, LAST_DAY, NOW);
    expect((await offices()).some((row) => row.retired)).toBe(true);
    await load(1, null, LATER);
    expect((await offices()).every((row) => !row.ends && !row.retired)).toBe(true);
  });
});
