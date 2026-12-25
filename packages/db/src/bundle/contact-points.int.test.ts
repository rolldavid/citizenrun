import { civicId, contactBodyKey, contactTakedownKey } from '@citizenrun/shared';
import type { BContactPoint } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureVersion,
  getTestDb,
  insertSuppression,
  loadFixture,
  resetStorage,
  snapshotCivic,
  zzBundle,
  zzContactPoint,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureBundleInput, FixtureRows } from '../testing/index.ts';
import { applyContactTakedowns, contactTakedownKeyOf } from './contact-takedown.ts';
import { CONTACT_POINTS_REFUSED_MIN, CONTACT_POINTS_RETIRED_MIN } from './holds.ts';
import { revertBundle } from './revert.ts';
import { clearStaging } from './stage.ts';

// B-contact_points through loadBundle and revertBundle (T-contact_points, D-1125).

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00Z');
const LATER = new Date('2027-01-16T06:00:00Z');
const LATEST = new Date('2027-01-17T06:00:00Z');
const REVERTED_AT = new Date('2027-01-18T06:00:00Z');

const FILES = zzBundle({ today: TODAY, offices: 2 });
for (const unit of FILES.jurisdictions ?? []) {
  unit.website = 'https://unit.example.test/';
}

function rowOf(file: keyof FixtureRows, at: number): Record<string, unknown> {
  const found = FILES[file]?.[at];
  if (found === undefined) {
    throw new Error(`No ${file} row ${String(at)}.`);
  }
  return found;
}

const OFFICE = String(rowOf('offices', 0).source_key);
const UNIT = String(rowOf('offices', 0).jurisdiction_key);
const OTHER_UNIT = String(
  FILES.jurisdictions?.find((row) => row.source_key !== UNIT && row.kind !== 'state')?.source_key,
);
const BODY = contactBodyKey(UNIT, 'county-commission');

function input(
  minute: number,
  points: readonly BContactPoint[] | null,
  edit: (files: FixtureRows) => void = () => undefined,
): FixtureBundleInput {
  const files = structuredClone(FILES);
  if (points !== null) {
    files.contact_points = points.map((row) => ({ ...row }));
  }
  edit(files);
  return {
    version: fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full'),
    files,
    geometry: zzGeometry(),
  };
}

type Stored = {
  source_key: string;
  owner_kind: string;
  unit: string | null;
  office_type_id: string | null;
  office: string | null;
  official_role: string | null;
  kind: string;
  value: string;
  label: string;
  checked_at: string;
  confirmation: string;
  retired: boolean;
};

async function stored(): Promise<Stored[]> {
  return getTestDb().execute<Stored>(
    sql`select c.source_key, c.owner_kind, j.source_key as unit, c.office_type_id,
               o.source_key as office, c.official_role, c.kind, c.value, c.label,
               c.checked_at::text as checked_at, c.confirmation, c.retired_at is not null as retired
        from contact_points c
        left join jurisdictions j on j.id = c.jurisdiction_id
        left join offices o on o.id = c.office_id
        order by c.source_key`,
    'objects',
  );
}

async function live(): Promise<string[]> {
  return (await stored()).filter((row) => !row.retired).map((row) => `${row.label}: ${row.value}`);
}

const unitPhone = zzContactPoint({ owner_key: UNIT });
const bodyPage = zzContactPoint({
  owner_kind: 'body',
  owner_key: BODY,
  kind: 'contact_page',
  value: 'https://unit.example.test/council/contact',
  label: 'contact page',
  confirmation: 'single_source',
});
const officeBox = zzContactPoint({
  owner_kind: 'office',
  owner_key: OFFICE,
  official_role: 'Clerk to the Commission',
  kind: 'office_mailbox',
  value: 'commission@unit.example.test',
  label: 'office mailbox',
});
const ALL = [unitPhone, bodyPage, officeBox];

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

describe('contact points in a full bundle', () => {
  it('are stored under their unit, body and office, and counted', async () => {
    const { result, bundleId } = await loadFixture(getTestDb(), input(0, ALL), { now: NOW });
    expect(result.status).toBe('loaded');
    expect(result.stats.counts.contact_points).toEqual({
      rows: 3,
      inserted: 3,
      updated: 0,
      retired: 0,
    });
    const none = { unit: null, office_type_id: null, office: null, official_role: null };
    const of = (point: BContactPoint) => ({
      ...none,
      source_key: point.source_key,
      owner_kind: point.owner_kind,
      kind: point.kind,
      value: point.value,
      label: point.label,
      checked_at: '2027-01-10',
      confirmation: point.confirmation,
      retired: false,
    });
    expect(await stored()).toEqual([
      { ...of(bodyPage), unit: UNIT, office_type_id: 'county-commission' },
      { ...of(officeBox), office: OFFICE, official_role: 'Clerk to the Commission' },
      { ...of(unitPhone), unit: UNIT },
    ]);
    const ids = await getTestDb().execute<{ id: string }>(
      sql`select c.id from contact_points c where c.source_key = ${unitPhone.source_key}`,
      'objects',
    );
    expect(ids).toEqual([{ id: civicId('contact_points', unitPhone.source_key) }]);
    // What the gate reads and the table does not keep.
    const kept = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from bundle_changes
          where bundle_id = ${bundleId}::uuid and table_name = 'contact_points' and before is not null`,
      'objects',
    );
    expect(kept).toEqual([{ n: 0 }]);
  });

  it('a bundle without the file loads and leaves them as they are', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    const before = await stored();
    const { result } = await loadFixture(db, input(1, null), { now: LATER });
    expect(result.status).toBe('loaded');
    expect(result.stats.counts.contact_points).toBeUndefined();
    expect(await stored()).toEqual(before);
  });

  it('the same file again writes nothing', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    const { result } = await loadFixture(db, input(1, ALL), { now: LATER });
    expect(result.stats.counts.contact_points).toEqual({
      rows: 3,
      inserted: 0,
      updated: 0,
      retired: 0,
    });
  });

  it('a new label is an update, a new number a new row, and a missing row is retired; a revert undoes all three', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    const before = await stored();
    const relabelled = { ...unitPhone, label: 'town hall', checked_at: '2027-01-14' };
    const second = zzContactPoint({
      owner_key: UNIT,
      value: '(336) 555-7000',
      label: 'water office',
    });
    const { result, bundleId } = await loadFixture(db, input(1, [relabelled, second, officeBox]), {
      now: LATER,
    });
    expect(result.stats.counts.contact_points).toEqual({
      rows: 3,
      inserted: 1,
      updated: 1,
      retired: 1,
    });
    expect(await live()).toEqual([
      'office mailbox: commission@unit.example.test',
      ...['town hall: (336) 555-2368', 'water office: (336) 555-7000'].sort((a, b) =>
        (a.startsWith('town') ? unitPhone : second).source_key <
        (b.startsWith('town') ? unitPhone : second).source_key
          ? -1
          : 1,
      ),
    ]);

    await revertBundle(db, bundleId, REVERTED_AT);
    const after = await stored();
    expect(after.filter((row) => row.source_key !== second.source_key)).toEqual(before);
    expect(after.find((row) => row.source_key === second.source_key)?.retired).toBe(true);
  });

  it('two loads reverted one after the other leave what was there before each', async () => {
    const db = getTestDb();
    const first = { ...unitPhone, label: 'town hall' };
    const second = zzContactPoint({ owner_key: UNIT, value: '(336) 555-7000', label: 'dispatch' });
    await loadFixture(db, input(0, [unitPhone, bodyPage]), { now: NOW });
    const start = await live();
    const one = await loadFixture(db, input(1, [first, second]), { now: LATER });
    const between = await live();
    const two = await loadFixture(
      db,
      input(2, [{ ...first, label: 'cell phone' }, second, bodyPage]),
      { now: LATEST },
    );
    expect(two.result.stats.refused_rows).toEqual({ contact_points: { home_line: 1 } });
    await revertBundle(db, two.bundleId, REVERTED_AT);
    expect(await live()).toEqual(between);
    await revertBundle(db, one.bundleId, REVERTED_AT);
    expect(await live()).toEqual(start);
  });

  it('a retired contact point comes back with a file that has it again', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    await loadFixture(db, input(1, [unitPhone]), { now: LATER });
    expect(await live()).toEqual(['main office: (336) 555-2368']);
    await loadFixture(db, input(2, ALL), { now: LATEST });
    expect(await live()).toHaveLength(3);
  });

  it('no office counts as changed for its contact points', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, null), { now: NOW });
    const changed = sql`select id, changed_at::text as changed_at, updated_at::text as updated_at from offices order by id`;
    const before = await db.execute(changed, 'objects');
    await loadFixture(db, input(1, ALL), { now: LATER });
    expect(await db.execute(changed, 'objects')).toEqual(before);
  });
});

describe('a contact point taken down', () => {
  const suppress = (point: BContactPoint, unit = UNIT) =>
    insertSuppression(getTestDb(), {
      targetTable: 'contact_points',
      targetKey: contactTakedownKey(unit, point),
      field: '*',
      reason: 'address_removal',
    });
  const officePhone = zzContactPoint({ owner_kind: 'office', owner_key: OFFICE, label: 'desk' });
  const bodyPhone = zzContactPoint({ owner_kind: 'body', owner_key: BODY, label: 'council' });

  it('goes at once, under every owner of the unit, and other units keep the number', async () => {
    const db = getTestDb();
    const other = zzContactPoint({ owner_key: OTHER_UNIT, label: 'town hall' });
    await loadFixture(db, input(0, [unitPhone, officePhone, bodyPhone, other, officeBox]), {
      now: NOW,
    });
    const gone = await db.transaction(async (tx) => {
      const key = await contactTakedownKeyOf(tx, civicId('contact_points', officePhone.source_key));
      expect(key).toBe(contactTakedownKey(UNIT, unitPhone));
      await suppress(unitPhone);
      return applyContactTakedowns(tx, { now: LATER });
    });
    expect(gone).toBe(3);
    expect((await live()).sort()).toEqual([
      'office mailbox: commission@unit.example.test',
      'town hall: (336) 555-2368',
    ]);
    expect(await db.transaction((tx) => applyContactTakedowns(tx, { now: LATEST }))).toBe(0);
  });

  it('has no key when it is not on file', async () => {
    const key = await getTestDb().transaction((tx) =>
      contactTakedownKeyOf(tx, civicId('contact_points', unitPhone.source_key)),
    );
    expect(key).toBeNull();
  });

  it('is retired by the next load and never comes back, under any label or owner', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    await suppress(unitPhone);
    await loadFixture(
      db,
      input(1, [{ ...unitPhone, label: 'town hall' }, bodyPhone, officePhone, bodyPage, officeBox]),
      { now: LATER },
    );
    expect(await live()).toHaveLength(2);
    expect((await stored()).filter((row) => row.kind === 'phone')).toHaveLength(1);
    await loadFixture(db, input(2, ALL), { now: LATEST });
    expect(await live()).toHaveLength(2);
  });

  it('is retired by a load without the file', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    await suppress(unitPhone);
    await loadFixture(db, input(1, null), { now: LATER });
    expect(await live()).toHaveLength(2);
  });

  it('is not written by the first load that carries it', async () => {
    await suppress(unitPhone);
    await loadFixture(getTestDb(), input(0, ALL), { now: NOW });
    expect((await stored()).map((row) => row.source_key)).not.toContain(unitPhone.source_key);
  });

  it('stays down when the load that retired it is reverted', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    const { bundleId } = await loadFixture(db, input(1, [bodyPage, officeBox]), { now: LATER });
    await suppress(unitPhone);
    await revertBundle(db, bundleId, REVERTED_AT);
    expect(await live()).toHaveLength(2);
  });

  it('comes back with the next load once the takedown is lifted', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    await suppress(unitPhone);
    await loadFixture(db, input(1, ALL), { now: LATER });
    await db.execute(sql`delete from suppressions`);
    await loadFixture(db, input(2, ALL), { now: LATEST });
    expect(await live()).toHaveLength(3);
  });
});

describe('a refused contact point', () => {
  const REASONS = (counts: Record<string, number>) => ({ contact_points: counts });

  it('is left out and counted by its reason, never by its value, and the rest is loaded', async () => {
    const cell = zzContactPoint({ owner_key: OTHER_UNIT, label: 'cell phone' });
    const elsewhere = zzContactPoint({
      owner_key: UNIT,
      kind: 'office_mailbox',
      value: 'fixtureunit@law.example.test',
    });
    const { result } = await loadFixture(getTestDb(), input(0, [...ALL, cell, elsewhere]), {
      now: NOW,
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.refused_rows).toEqual(REASONS({ home_line: 1, host_not_official: 1 }));
    expect(result.stats.counts.contact_points).toMatchObject({ rows: 5, inserted: 3 });
    expect(await live()).toHaveLength(3);
    const [kept] = await getTestDb().execute<{ stats: string }>(
      sql`select stats::text as stats from data_bundles`,
      'objects',
    );
    expect(kept?.stats).toContain('"host_not_official"');
    expect(kept?.stats).not.toContain('fixtureunit');
    expect(kept?.stats).not.toContain('555');
  });

  it('is counted as none when the file has none, and not at all without the file', async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, input(0, ALL), { now: NOW });
    expect(result.stats.refused_rows).toEqual(REASONS({}));
    const { result: without } = await loadFixture(db, input(1, null), { now: LATER });
    expect(without.stats.refused_rows).toBeUndefined();
  });

  it('retires the live row an earlier load wrote, and a revert puts it back', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    const before = await stored();
    const { result, bundleId } = await loadFixture(
      db,
      input(1, [{ ...unitPhone, label: 'office of Jane Q. Roe' }, bodyPage, officeBox]),
      { now: LATER },
    );
    expect(result.status).toBe('loaded');
    expect(result.stats.refused_rows).toEqual(REASONS({ words_not_official: 1 }));
    expect(result.stats.counts.contact_points?.retired).toBe(1);
    expect((await stored()).find((row) => row.retired)).toMatchObject({
      source_key: unitPhone.source_key,
      label: 'main office',
    });
    expect(JSON.stringify(result.stats)).not.toContain('Roe');
    await revertBundle(db, bundleId, REVERTED_AT);
    expect(await stored()).toEqual(before);
  });

  it('does not come back with a revert when the rules refuse it by now', async () => {
    const db = getTestDb();
    const { bundleId: first } = await loadFixture(db, input(0, ALL), { now: NOW });
    // As an earlier rule would have let it in.
    await db.execute(
      sql`update contact_points set label = 'office of Jane Roe'
          where source_key = ${unitPhone.source_key}`,
    );
    const { bundleId } = await loadFixture(db, input(1, [bodyPage]), { now: LATER });
    await revertBundle(db, bundleId, REVERTED_AT);
    expect((await live()).sort()).toEqual([
      'contact page: https://unit.example.test/council/contact',
      'office mailbox: commission@unit.example.test',
    ]);
    await revertBundle(db, first, REVERTED_AT);
    expect(await live()).toEqual([]);
  });

  it('is a street two units use, and a street of a unit without a website', async () => {
    const db = getTestDb();
    const street = (owner_key: string, recipient_title: string | null, label = 'mailing address') =>
      zzContactPoint({
        owner_key,
        recipient_title,
        kind: 'postal_address',
        value: '12 Fixture Street, Fixture, NC 27000',
        label,
      });
    const load = async (minute: number, points: BContactPoint[], website = false) =>
      (
        await loadFixture(
          db,
          input(minute, points, (files) => {
            for (const row of website ? [] : (files.jurisdictions ?? [])) {
              row.website = null;
            }
          }),
          { now: NOW },
        )
      ).result.stats.refused_rows;
    const manager = 'County manager';
    expect(await load(0, [street(UNIT, manager), street(OTHER_UNIT, manager)])).toEqual(
      REASONS({ shared_street: 2 }),
    );
    // A row refused for its own words still shares its street.
    expect(
      await load(1, [street(UNIT, manager), street(OTHER_UNIT, manager, 'home address')]),
    ).toEqual(REASONS({ home_line: 1, shared_street: 1 }));
    expect(await load(2, [street(UNIT, 'Board chair')])).toEqual(REASONS({ home_street: 1 }));
    expect(await load(3, [street(UNIT, null)], true)).toEqual(REASONS({}));
    expect(await live()).toHaveLength(1);
  });

  it('is judged by its unit on file when the bundle has only the contact points', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    const lost = zzContactPoint({ owner_key: 'census:999999' });
    const only = { ...input(1, null), files: { contact_points: [...ALL, lost] } };
    const { result } = await loadFixture(db, only, { now: LATER });
    expect(result.status).toBe('loaded');
    expect(result.stats.refused_rows).toEqual(REASONS({ owner_not_found: 1 }));
    expect(await live()).toHaveLength(3);
  });

  it('never stops the load, whatever is wrong with it', async () => {
    const bad = (change: Record<string, unknown>): BContactPoint => ({ ...unitPhone, ...change });
    const page = (change: Partial<BContactPoint>): BContactPoint =>
      zzContactPoint({
        owner_key: UNIT,
        kind: 'contact_page',
        value: 'https://unit.example.test/contact',
        label: 'contact page',
        ...change,
      });
    const rows: BContactPoint[] = [
      ...ALL,
      bad({ confirmation: 'held' }),
      bad({ owner_kind: 'person' }),
      bad({ source_url: null }),
      bad({ source_url: 'HTTPS://unit.example.test/' }),
      bad({ source_url: 'https://unit.example.test/?to=clerk@fixture.example.test' }),
      bad({ checked_at: '0000-01-01' }),
      bad({ checked_at: '2026-02-30' }),
      bad({ label: 'half \ud800 pair' }),
      bad({ extra: true }),
      bad({ owner_key: `${UNIT}|county-commission` }),
      page({ value: 'HTTPS://unit.example.test/contact' }),
      page({ checked_at: '2027-01-16' }),
      zzContactPoint({ owner_key: 'census:999999' }),
      zzContactPoint({ owner_kind: 'office', owner_key: 'no-such-office' }),
      zzContactPoint({ owner_kind: 'body', owner_key: `${UNIT}|no-such-type` }),
      { ...unitPhone, label: 'water office' },
    ];
    const { result } = await loadFixture(getTestDb(), input(0, rows), { now: NOW });
    expect(result.status).toBe('loaded');
    const reasons = result.stats.refused_rows?.contact_points ?? {};
    expect(reasons).toMatchObject({ day_not_past: 2, owner_not_found: 3, repeated: 1 });
    expect(Object.values(reasons).reduce((sum, n) => sum + n, 0)).toBe(rows.length - ALL.length);
    expect(result.stats.counts.contact_points).toMatchObject({ rows: rows.length, inserted: 3 });
    expect(await live()).toHaveLength(3);
  });
});

describe('a bundle with contact points', () => {
  it('leaves personal_data as strict as it was', async () => {
    const { result } = await loadFixture(
      getTestDb(),
      input(0, ALL, (files) => {
        const [person] = files.people ?? [];
        if (person !== undefined) {
          person.name = 'Fixture 336-555-2368';
        }
      }),
      { now: NOW },
    );
    expect(result.status).toBe('rejected');
    expect(
      result.stats.gates
        .filter((gate) => !gate.passed)
        .map((gate) => `${gate.name}: ${String(gate.detail)}`),
    ).toEqual(['personal_data: people:1 name']);
  });
});

describe('the contact_points_refused hold', () => {
  const pages = (good: number, bad: number): BContactPoint[] =>
    Array.from({ length: good + bad }, (_, at) =>
      zzContactPoint({
        owner_key: UNIT,
        kind: 'contact_page',
        value: `https://unit.example.test/department/${String(at)}`,
        label: at < bad ? 'home address' : 'contact page',
      }),
    );
  const BAD = CONTACT_POINTS_REFUSED_MIN + 1;

  it('holds a file with more than 20 refused rows, over half a percent; an approval loads the rest', async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, input(0, pages(BAD, BAD)), { now: NOW });
    expect(result.status).toBe('held');
    expect(result.stats.holds).toEqual(['contact_points_refused']);
    expect(result.stats.refused_rows).toEqual({ contact_points: { home_line: BAD } });
    expect(await stored()).toEqual([]);
    const { result: approved } = await loadFixture(db, input(1, pages(BAD, BAD)), {
      now: LATER,
      approved: true,
    });
    expect(approved.status).toBe('loaded');
    expect(await live()).toHaveLength(BAD);
  });

  it('lets 20 refused rows through, and half a percent of a large file', async () => {
    const db = getTestDb();
    const few = await loadFixture(db, input(0, pages(1, BAD - 1)), { now: NOW });
    expect(few.result.status).toBe('loaded');
    const large = await loadFixture(db, input(1, pages(BAD * 199, BAD)), { now: LATER });
    expect(large.result.status).toBe('loaded');
    expect(large.result.stats.refused_rows).toEqual({ contact_points: { home_line: BAD } });
  });
});

describe('the contact_points_retired hold', () => {
  const many = (count: number): BContactPoint[] =>
    Array.from({ length: count }, (_, at) =>
      zzContactPoint({
        owner_key: UNIT,
        kind: 'contact_page',
        value: `https://unit.example.test/department/${String(at)}`,
        label: 'contact page',
      }),
    );
  const COUNT = 2 * CONTACT_POINTS_RETIRED_MIN;

  it('holds a file that lost much of what is on file, even an empty one, and an approval loads it', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, many(COUNT)), { now: NOW });
    const before = await snapshotCivic(db);
    for (const [minute, points] of [
      [1, many(COUNT - CONTACT_POINTS_RETIRED_MIN - 1)],
      [2, []],
    ] as const) {
      const { result } = await loadFixture(db, input(minute, points), { now: LATER });
      expect(result.status).toBe('held');
      expect(result.stats.holds).toEqual(['contact_points_retired']);
    }
    expect(await snapshotCivic(db)).toEqual(before);
    const { result } = await loadFixture(db, input(3, [unitPhone]), { now: LATER, approved: true });
    expect(result.status).toBe('loaded');
    expect(await live()).toHaveLength(1);
  });

  it('holds a file with no row left, however few are on file', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, [unitPhone]), { now: NOW });
    for (const [minute, points] of [
      [1, []],
      [2, [{ ...unitPhone, label: 'cell phone' }]],
    ] as const) {
      const { result } = await loadFixture(db, input(minute, points), { now: LATER });
      expect(result.status).toBe('held');
      expect(result.stats.holds).toEqual(['contact_points_retired']);
    }
    expect(await live()).toHaveLength(1);
  });

  it('lets a small loss through', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, many(COUNT)), { now: NOW });
    const { result } = await loadFixture(db, input(1, many(COUNT - CONTACT_POINTS_RETIRED_MIN)), {
      now: LATER,
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.counts.contact_points?.retired).toBe(CONTACT_POINTS_RETIRED_MIN);
  });
});
