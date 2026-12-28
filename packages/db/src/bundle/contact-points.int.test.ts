import { civicId, contactBodyKey, contactTakedownKeys } from '@citizenrun/shared';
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
import { contactTakedownKeysOf } from './contact-takedown.ts';
import { CONTACT_POINTS_REFUSED_MIN, CONTACT_POINTS_RETIRED_MIN } from './holds.ts';
import { revertBundle } from './revert.ts';
import { clearStaging } from './stage.ts';
import { applyTakedowns, takeDown } from './takedown.ts';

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
const TOWN_IN_UNIT = String(
  FILES.jurisdictions?.find((row) => row.kind === 'city' && row.parent_key === UNIT)?.source_key,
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

const REAL = 'census:37001';
const OTHER_REAL = 'census:37003';

/** Two counties and a town of a real state, for the addresses. */
function withTown(files: FixtureRows): void {
  const county = files.jurisdictions?.find((row) => row.source_key === UNIT);
  for (const [source_key, name, kind] of [
    [REAL, 'Fixture Elder County', 'county'],
    [OTHER_REAL, 'Fixture Fern County', 'county'],
    ['census:3700001', 'Fixture Falls', 'city'],
  ] as const) {
    files.jurisdictions?.push({ ...county, source_key, name, kind, state: 'NC', parent_key: null });
  }
}

type Stored = {
  source_key: string;
  owner_kind: string;
  unit: string | null;
  office_type_id: string | null;
  office: string | null;
  kind: string;
  value: string;
  desk: string;
  checked_at: string;
  confirmation: string;
  retired: boolean;
};

async function stored(): Promise<Stored[]> {
  return getTestDb().execute<Stored>(
    sql`select c.source_key, c.owner_kind, j.source_key as unit, c.office_type_id,
               o.source_key as office, c.kind, c.value, c.desk,
               c.checked_at::text as checked_at, c.confirmation, c.retired_at is not null as retired
        from contact_points c
        left join jurisdictions j on j.id = c.jurisdiction_id
        left join offices o on o.id = c.office_id
        order by c.source_key`,
    'objects',
  );
}

async function live(): Promise<string[]> {
  return (await stored()).filter((row) => !row.retired).map((row) => `${row.desk}: ${row.value}`);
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
  official_role: 'County clerk',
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
    const none = { unit: null, office_type_id: null, office: null };
    const of = (point: BContactPoint) => ({
      ...none,
      source_key: point.source_key,
      owner_kind: point.owner_kind,
      kind: point.kind,
      value: point.value,
      desk: 'main_office',
      checked_at: '2027-01-10',
      confirmation: point.confirmation,
      retired: false,
    });
    expect(await stored()).toEqual([
      { ...of(bodyPage), unit: UNIT, office_type_id: 'county-commission' },
      { ...of(officeBox), office: OFFICE, desk: 'clerk' },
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
    const relabelled = { ...unitPhone, label: 'dispatch', checked_at: '2027-01-14' };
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
    expect((await live()).sort()).toEqual([
      'clerk: commission@unit.example.test',
      'dispatch_non_emergency: (336) 555-2368',
      'water: (336) 555-7000',
    ]);

    await revertBundle(db, bundleId, REVERTED_AT);
    const after = await stored();
    expect(after.filter((row) => row.source_key !== second.source_key)).toEqual(before);
    expect(after.find((row) => row.source_key === second.source_key)?.retired).toBe(true);
  });

  it('two loads reverted one after the other leave what was there before each', async () => {
    const db = getTestDb();
    const first = { ...unitPhone, label: 'dispatch' };
    const second = zzContactPoint({ owner_key: UNIT, value: '(336) 555-7000', label: 'jail' });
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
    // What a load refused stays out; everything else is as it was before each.
    const without = (lines: readonly string[]): string[] =>
      lines.filter((line) => !line.endsWith('(336) 555-2368'));
    await revertBundle(db, two.bundleId, REVERTED_AT);
    expect(await live()).toEqual(without(between));
    await revertBundle(db, one.bundleId, REVERTED_AT);
    expect(await live()).toEqual(without(start));
  });

  it('a retired contact point comes back with a file that has it again', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    await loadFixture(db, input(1, [unitPhone]), { now: LATER });
    expect(await live()).toEqual(['main_office: (336) 555-2368']);
    await loadFixture(db, input(2, ALL), { now: LATEST });
    expect(await live()).toHaveLength(3);
  });

  it('keeps its source as given, and beside it the page that is shown', async () => {
    const given = 'https://unit.example.test/contact/roe?tel=3365557009';
    const plain = 'https://unit.example.test/council/contact';
    await loadFixture(
      getTestDb(),
      input(0, [
        zzContactPoint({ owner_key: UNIT, source_url: given }),
        zzContactPoint({ owner_key: UNIT, value: '(336) 555-7000', source_url: plain }),
      ]),
      { now: NOW },
    );
    const sources = await getTestDb().execute(
      sql`select source_url, source_page from contact_points order by value`,
      'objects',
    );
    expect(sources).toEqual([
      { source_url: given, source_page: 'https://unit.example.test/' },
      { source_url: plain, source_page: plain },
    ]);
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
  /** An admin's decision: the takedown's keys, then what they name goes, in one transaction. */
  const decide = (point: BContactPoint, now = LATER) =>
    getTestDb().transaction(async (tx) => {
      const keys = await contactTakedownKeysOf(tx, civicId('contact_points', point.source_key));
      for (const targetKey of keys ?? []) {
        await tx.execute(
          sql`insert into suppressions (id, target_table, target_key, field, reason)
              values (gen_random_uuid(), 'contact_points', ${targetKey}, '*', 'address_removal')
              on conflict do nothing`,
        );
      }
      return takeDown(tx, { table: 'contact_points', keys: keys ?? [], now });
    });
  const officePhone = zzContactPoint({ owner_kind: 'office', owner_key: OFFICE, label: 'jail' });
  const bodyPhone = zzContactPoint({ owner_kind: 'body', owner_key: BODY, label: 'council' });
  const street = (value: string, change: Partial<BContactPoint> = {}): BContactPoint =>
    zzContactPoint({
      owner_key: REAL,
      kind: 'postal_address',
      label: 'mailing address',
      value,
      quote: `County Courthouse, ${value}`,
      ...change,
    });

  it('goes at once, under every owner of the unit and its county, and other units keep the number', async () => {
    const db = getTestDb();
    const town = zzContactPoint({ owner_key: TOWN_IN_UNIT, label: 'police' });
    const other = zzContactPoint({ owner_key: OTHER_UNIT, label: 'dispatch' });
    await loadFixture(db, input(0, [unitPhone, officePhone, bodyPhone, town, other, officeBox]), {
      now: NOW,
    });
    expect(await decide(officePhone)).toEqual({
      people: 0,
      candidacies: 0,
      officeholders: 0,
      contact_points: 4,
      office_past_terms: 0,
    });
    expect((await live()).sort()).toEqual([
      'clerk: commission@unit.example.test',
      'dispatch_non_emergency: (336) 555-2368',
    ]);
    const again = await db.transaction((tx) => applyTakedowns(tx, { now: LATEST }));
    expect(again.contact_points).toBe(0);
  });

  it('has no keys when it is not on file', async () => {
    const keys = await getTestDb().transaction((tx) =>
      contactTakedownKeysOf(tx, civicId('contact_points', unitPhone.source_key)),
    );
    expect(keys).toBeNull();
  });

  it('never comes back under another desk, another owner or a load without the file', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    await decide(unitPhone);
    await loadFixture(db, input(1, null), { now: LATER });
    expect(await live()).toHaveLength(2);
    const { result } = await loadFixture(
      db,
      input(2, [{ ...unitPhone, label: 'dispatch' }, bodyPhone, officePhone, bodyPage, officeBox]),
      { now: LATEST },
    );
    expect(result.status).toBe('loaded');
    expect(await live()).toHaveLength(2);
    expect((await stored()).filter((row) => row.kind === 'phone')).toHaveLength(1);
  });

  it('never comes back in another spelling, nor its street beside a box', async () => {
    const db = getTestDb();
    const was = street('14 Elm St, Fixture Falls, NC 27000');
    const page = zzContactPoint({
      owner_key: REAL,
      kind: 'contact_page',
      value: 'https://unit.example.test/council/contact',
      label: 'contact page',
    });
    const first = await loadFixture(db, input(0, [was, page], withTown), { now: NOW });
    expect(first.result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(first.result.status).toBe('loaded');
    expect(first.result.stats.refused_rows).toEqual({ contact_points: {} });
    await decide(was);
    await decide(page);
    expect(await live()).toEqual([]);
    const spelled = [
      street('14 Elm Street, Suite 2, Fixture Falls, NC'),
      street('PO Box 9, 14 ELM ST, Fixture Falls, NC 27001'),
      zzContactPoint({
        owner_key: REAL,
        kind: 'contact_page',
        value: 'https://www.unit.example.test/council/contact-us.html',
        label: 'contact page',
      }),
      zzContactPoint({
        owner_key: REAL,
        kind: 'meeting_link',
        value: 'https://www.unit.example.test/Council/Contact/',
        label: 'meeting link',
      }),
      zzContactPoint({
        owner_key: REAL,
        kind: 'contact_page',
        value: 'https://unit.example.test/contact',
        label: 'contact page',
      }),
    ];
    const { result } = await loadFixture(db, input(1, spelled, withTown), { now: LATER });
    expect(result.stats.refused_rows).toEqual({ contact_points: {} });
    expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(result.status).toBe('loaded');
    expect(await live()).toEqual(['main_office: https://unit.example.test/contact']);
  });

  /** The bundle's towns: Fixture Falls and Fixture Ford, in one county, and a unit of each. */
  const twoTowns = (files: FixtureRows): void => {
    withTown(files);
    const county = files.jurisdictions?.find((row) => row.source_key === REAL);
    for (const [source_key, name] of [
      [FALLS, 'Fixture Falls'],
      [FORD, 'Fixture Ford'],
    ] as const) {
      const old = files.jurisdictions?.find((row) => row.source_key === source_key);
      const unit = { ...county, source_key, name, kind: 'city', parent_key: REAL };
      if (old === undefined) {
        files.jurisdictions?.push(unit);
      } else {
        Object.assign(old, unit);
      }
    }
  };
  const FALLS = 'census:3700001';
  const FORD = 'census:3700002';

  it('holds in the county for a numbered road, a long name and a box however they are written', async () => {
    const db = getTestDb();
    const pairs = [
      ['4410 County Road 12', '4410 CR 12'],
      ['5000 US Highway 9', '5000 Hwy 9'],
      ['8 Martin Luther King Jr Blvd', '8 MLK Blvd'],
      ['14 E Elm St', '14 Elm Ave'],
      ['PO Box 12', 'P.O. Box 012'],
    ] as const;
    const at = (index: 0 | 1, owner_key = REAL) =>
      pairs.map((pair) => street(`${pair[index]}, Fixture Falls, NC 27000`, { owner_key }));
    const first = await loadFixture(db, input(0, at(0), twoTowns), { now: NOW });
    expect(first.result.stats.refused_rows).toEqual({ contact_points: {} });
    expect(await live()).toHaveLength(pairs.length);
    for (const point of at(0)) {
      await decide(point);
    }
    const { result } = await loadFixture(db, input(1, at(1, FALLS), twoTowns), { now: LATER });
    expect(result.stats.refused_rows).toEqual({ contact_points: {} });
    expect(await live()).toEqual([]);
  });

  it('takes every street of the unit and a respelled one of its county, never the box of another town', async () => {
    const db = getTestDb();
    const box = (town: string, owner_key: string) =>
      street(`PO Box 1, ${town}, NC 27000`.replace('Ford, NC 27000', 'Ford, NC 27001'), {
        owner_key,
        quote: `PO Box 1, ${town}`,
      });
    const falls = street('PO Box 1, 14 Elm St, Fixture Falls, NC 27000', {
      owner_key: FALLS,
      quote: 'Town Hall, PO Box 1, 14 Elm St, Fixture Falls',
    });
    const fordBox = box('Fixture Ford', FORD);
    const first = await loadFixture(db, input(0, [falls, fordBox], twoTowns), { now: NOW });
    expect(first.result.stats.refused_rows).toEqual({ contact_points: {} });
    expect(await live()).toHaveLength(2);
    await decide(falls);
    expect(await live()).toEqual(['mailing_address: PO Box 1, Fixture Ford, NC 27001']);
    const rows = [
      // The same unit: any street, whatever its number, and its box under another town.
      street('16 Oak Ct, Fixture Falls, NC 27000', { owner_key: FALLS }),
      street('PO Box 1, Fixture Ford, NC 27001', {
        owner_key: FALLS,
        quote: 'PO Box 1, Fixture Ford',
      }),
      // Its county: the same street of the same town, and another street, which stays.
      street('14 E Elm Street, Fixture Falls, NC', { owner_key: REAL }),
      street('20 Oak Ct, Fixture Falls, NC 27000', { owner_key: REAL }),
      fordBox,
    ];
    const { result } = await loadFixture(db, input(1, rows, twoTowns), { now: LATER });
    expect(result.stats.refused_rows).toEqual({ contact_points: {} });
    expect((await live()).sort()).toEqual([
      'mailing_address: 20 Oak Ct, Fixture Falls, NC 27000',
      'mailing_address: PO Box 1, Fixture Ford, NC 27001',
    ]);
  });

  it('holds in a unit of the same name only in one county, or once the old unit is gone', async () => {
    const db = getTestDb();
    const TWIN = 'census:3700003';
    const twins =
      (parent: string) =>
      (files: FixtureRows): void => {
        twoTowns(files);
        const falls = files.jurisdictions?.find((row) => row.source_key === FALLS);
        files.jurisdictions?.push({ ...falls, source_key: TWIN, parent_key: parent });
      };
    const phone = zzContactPoint({ owner_key: FALLS });
    const hours = hoursOf(FALLS, 'Mon-Fri 8-5');
    const twinPhone = zzContactPoint({ owner_key: TWIN });
    const twinHours = hoursOf(TWIN, 'By appointment only');
    await loadFixture(db, input(0, [phone, hours, twinPhone, twinHours], twins(OTHER_REAL)), {
      now: NOW,
    });
    await decide(phone);
    await decide(hours);
    expect((await live()).sort()).toEqual([
      'main_office: (336) 555-2368',
      'main_office: By appointment only',
    ]);
    // The first town goes: its value holds by the name alone, its hours do not.
    const gone = (files: FixtureRows): void => {
      twins(OTHER_REAL)(files);
      const falls = files.jurisdictions?.find((row) => row.source_key === FALLS);
      Object.assign(falls ?? {}, { source_key: 'census:3700004', name: 'Fixture Glen' });
      const twin = files.jurisdictions?.find((row) => row.source_key === TWIN);
      Object.assign(twin ?? {}, { website: 'https://new.example.test/' });
    };
    const from = { source_url: 'https://new.example.test/' };
    const rows = [
      { ...twinPhone, ...from },
      { ...twinHours, ...from },
    ];
    const { result } = await loadFixture(db, input(1, rows, gone), { now: LATEST, approved: true });
    expect(result.stats.refused_rows).toEqual({ contact_points: {} });
    expect(result.status).toBe('loaded');
    expect(await live()).toEqual(['main_office: By appointment only']);
  });

  const hoursOf = (owner_key: string, value: string): BContactPoint =>
    zzContactPoint({ owner_key, kind: 'hours', label: 'office hours', value });

  it('takes all the hours of the unit, and none of another', async () => {
    const db = getTestDb();
    const was = hoursOf(UNIT, 'Mon-Fri 8-5');
    const others = [hoursOf(TOWN_IN_UNIT, 'Mon-Fri 8-5'), hoursOf(OTHER_UNIT, 'Mon-Fri 8-5')];
    await loadFixture(db, input(0, [was, ...others]), { now: NOW });
    expect(await live()).toHaveLength(3);
    await decide(was);
    expect(await live()).toHaveLength(2);
    const now = hoursOf(UNIT, 'By appointment only');
    const { result } = await loadFixture(db, input(1, [now, ...others]), { now: LATER });
    expect(result.stats.refused_rows).toEqual({ contact_points: {} });
    expect((await stored()).filter((row) => !row.retired).map((row) => row.unit)).toEqual(
      expect.not.arrayContaining([UNIT]),
    );
    expect(await live()).toHaveLength(2);
  });

  describe('of a unit that came back with a new key and a new name', () => {
    const NEW_KEY = 'census:999999';
    const NEW_SITE = 'https://new.example.test/';
    /** The bundle after the change; `place` and `website` say what still leads to the unit that is gone. */
    const changed =
      (place: [number, number] | null, website: string) =>
      (files: FixtureRows): void => {
        const text = JSON.stringify({ ...files, contact_points: [] })
          .replaceAll(JSON.stringify(UNIT), JSON.stringify(NEW_KEY))
          .replaceAll(`${UNIT}|`, `${NEW_KEY}|`);
        const points = files.contact_points;
        Object.assign(files, JSON.parse(text) as FixtureRows, { contact_points: points });
        const unit = files.jurisdictions?.find((row) => row.source_key === NEW_KEY);
        Object.assign(unit ?? {}, { name: 'Fixture Consolidated Government', website });
        at(place)(files, NEW_KEY);
      };
    const at =
      (place: [number, number] | null) =>
      (files: FixtureRows, key = UNIT): void => {
        const unit = files.jurisdictions?.find((row) => row.source_key === key);
        Object.assign(unit ?? {}, { label_lng: place?.[0] ?? null, label_lat: place?.[1] ?? null });
      };
    const phone = (source_url: string): BContactPoint =>
      zzContactPoint({ owner_key: NEW_KEY, source_url });
    const newHours = { ...hoursOf(NEW_KEY, 'By appointment only') };

    const cases = [
      ['its website', null, null, 'https://www.unit.example.test', 0],
      ['its place', [-81.5, 36.1], [-81.501, 36.101], NEW_SITE, 0],
      ['nothing: the values hold in the state', null, null, NEW_SITE, 1],
      ['nothing but a far place', [-81.5, 36.1], [-80, 35], NEW_SITE, 1],
    ] as const;
    for (const [what, was, is, website, left] of cases) {
      it(`holds by ${what}`, async () => {
        const db = getTestDb();
        const hours = hoursOf(UNIT, 'Mon-Fri 8-5');
        await loadFixture(db, input(0, [unitPhone, hours], at(was === null ? null : [...was])), {
          now: NOW,
        });
        await decide(unitPhone);
        await decide(hours);
        const source = website === NEW_SITE ? NEW_SITE : 'https://unit.example.test/';
        const { result } = await loadFixture(
          db,
          input(
            1,
            [phone(source), { ...newHours, source_url: source }],
            changed(is === null ? null : [...is], website),
          ),
          { now: LATEST, approved: true },
        );
        expect(result.stats.refused_rows).toEqual({ contact_points: {} });
        expect(result.status).toBe('loaded');
        // Hours are taken whole, so they need a link from the one unit to the other.
        expect(await live()).toHaveLength(left);
        expect((await live()).filter((row) => !row.includes('appointment'))).toEqual([]);
      });
    }
  });

  it('holds for an office that moved to another unit and for a unit whose key changed', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, [unitPhone, officePhone]), { now: NOW });
    await decide(officePhone);
    const moved = await loadFixture(
      db,
      input(1, [officePhone], (files) => {
        for (const row of files.offices ?? []) {
          row.jurisdiction_key = row.source_key === OFFICE ? OTHER_UNIT : row.jurisdiction_key;
        }
      }),
      { now: LATER, approved: true },
    );
    expect(moved.result.stats.refused_rows).toEqual({ contact_points: {} });
    expect(await live()).toEqual([]);
    const NEW_KEY = 'census:999999';
    const rekeyed = input(2, null);
    rekeyed.files = JSON.parse(
      JSON.stringify(rekeyed.files)
        .replaceAll(JSON.stringify(UNIT), JSON.stringify(NEW_KEY))
        .replaceAll(`${UNIT}|`, `${NEW_KEY}|`),
    ) as FixtureRows;
    rekeyed.files.contact_points = [{ ...zzContactPoint({ owner_key: NEW_KEY }) }];
    const again = await loadFixture(db, rekeyed, { now: LATEST, approved: true });
    expect(again.result.status).toBe('loaded');
    expect(await live()).toEqual([]);
  });

  it('is not written by the first load that carries it', async () => {
    for (const targetKey of contactTakedownKeys(UNIT, { ...unitPhone, value_keys: [] })) {
      await insertSuppression(getTestDb(), {
        targetTable: 'contact_points',
        targetKey,
        field: '*',
        reason: 'address_removal',
      });
    }
    await loadFixture(getTestDb(), input(0, ALL), { now: NOW });
    expect((await stored()).map((row) => row.source_key)).not.toContain(unitPhone.source_key);
  });

  it('stays down through the reverts of every load that wrote it', async () => {
    const db = getTestDb();
    const first = await loadFixture(db, input(0, ALL), { now: NOW });
    const second = await loadFixture(
      db,
      input(1, [{ ...unitPhone, label: 'dispatch' }, bodyPage, officeBox]),
      { now: NOW },
    );
    const third = await loadFixture(db, input(2, [bodyPage, officeBox]), { now: LATER });
    await decide(unitPhone);
    for (const { bundleId } of [third, second]) {
      await revertBundle(db, bundleId, REVERTED_AT);
      expect(await live()).toHaveLength(2);
    }
    await revertBundle(db, first.bundleId, REVERTED_AT);
    expect(await live()).toEqual([]);
  });

  it('comes back with the next load once the takedown is lifted', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    await decide(unitPhone);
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
    expect(result.stats.refused_rows).toEqual(REASONS({ home_line: 1, mailbox_not_official: 1 }));
    expect(result.stats.counts.contact_points).toMatchObject({ rows: 5, inserted: 3 });
    expect(await live()).toHaveLength(3);
    const [kept] = await getTestDb().execute<{ stats: string }>(
      sql`select stats::text as stats from data_bundles`,
      'objects',
    );
    expect(kept?.stats).toContain('"mailbox_not_official"');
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

  it('retires the live row an earlier load wrote, and no revert puts it back', async () => {
    const db = getTestDb();
    const one = await loadFixture(db, input(0, ALL), { now: NOW });
    const { result, bundleId } = await loadFixture(
      db,
      input(1, [{ ...unitPhone, label: 'office of Jane Q. Roe' }, bodyPage, officeBox]),
      { now: LATER },
    );
    expect(result.status).toBe('loaded');
    expect(result.stats.refused_rows).toEqual(REASONS({ desk_not_known: 1 }));
    expect(result.stats.counts.contact_points?.retired).toBe(1);
    expect((await stored()).find((row) => row.retired)?.source_key).toBe(unitPhone.source_key);
    expect(JSON.stringify(result.stats)).not.toContain('Roe');
    await revertBundle(db, bundleId, REVERTED_AT);
    expect(await live()).toHaveLength(2);
    // A file that proves it again brings it back, and only then.
    const good = await loadFixture(db, input(2, ALL), { now: REVERTED_AT });
    expect(await live()).toHaveLength(3);
    await revertBundle(db, good.bundleId, REVERTED_AT);
    expect(await live()).toHaveLength(2);
    await revertBundle(db, one.bundleId, REVERTED_AT);
    expect(await live()).toEqual([]);
  });

  it('retires a private value under every owner of its unit, for good', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, ALL), { now: NOW });
    const home = zzContactPoint({
      owner_kind: 'office',
      owner_key: OFFICE,
      label: 'clerk',
      quote: 'Clerk, home 336-555-2368',
    });
    const gone = await loadFixture(db, input(1, [bodyPage, officeBox]), { now: LATER });
    const { result, bundleId } = await loadFixture(db, input(2, [home, bodyPage, officeBox]), {
      now: LATEST,
    });
    expect(result.stats.refused_rows).toEqual(REASONS({ home_line: 1 }));
    await revertBundle(db, bundleId, REVERTED_AT);
    await revertBundle(db, gone.bundleId, REVERTED_AT);
    expect(await live()).toHaveLength(2);
  });

  it('does not come back with a revert when the rules refuse it by now', async () => {
    const db = getTestDb();
    const { bundleId: first } = await loadFixture(db, input(0, ALL), { now: NOW });
    // As an earlier rule would have let it in.
    await db.execute(
      sql`update contact_points set source_url = 'https://people.example.test/roe'
          where source_key = ${unitPhone.source_key}`,
    );
    const { bundleId } = await loadFixture(db, input(1, [bodyPage]), { now: LATER });
    await revertBundle(db, bundleId, REVERTED_AT);
    expect((await live()).sort()).toEqual([
      'clerk: commission@unit.example.test',
      'main_office: https://unit.example.test/council/contact',
    ]);
    await revertBundle(db, first, REVERTED_AT);
    expect(await live()).toEqual([]);
  });

  it("is proven by the .gov name registered to the unit's county, by the load, the next load and a revert, and by no other county's", async () => {
    const db = getTestDb();
    const at = (host: string, value: string): BContactPoint =>
      zzContactPoint({
        owner_key: OTHER_UNIT,
        value,
        source_url: `https://www.${host}/districts`,
      });
    const own = at('wrencounty.gov', '(336) 555-2371');
    const other = at('ferncounty.gov', '(336) 555-2372');
    // The unit names no county: only the registered name says which one is its own.
    const named = (files: FixtureRows): void => {
      const unit = files.jurisdictions?.find((row) => row.source_key === OTHER_UNIT);
      if (unit === undefined) throw new Error('No fixture unit.');
      unit.parent_key = null;
      unit.county_gov_site = 'https://wrencounty.gov/';
    };
    const { result } = await loadFixture(db, input(0, [own, other], named), { now: NOW });
    expect(result.status).toBe('loaded');
    expect(result.stats.refused_rows).toEqual(REASONS({ source_not_official: 1 }));
    expect(await live()).toEqual(['main_office: (336) 555-2371']);

    const again = await loadFixture(db, input(1, [own], named), { now: LATER });
    expect(again.result.stats.refused_rows).toEqual(REASONS({}));
    expect(await live()).toHaveLength(1);
    // Judged by the live unit when the bundle has only the contact points.
    const only = { ...input(2, null), files: { contact_points: [own] } };
    const without = await loadFixture(db, only, { now: LATEST });
    expect(without.result.stats.refused_rows).toEqual(REASONS({}));

    // A load without the row retires it; the revert reads the live unit and brings it back.
    const gone = await loadFixture(db, input(3, [unitPhone], named), { now: LATEST });
    expect(await live()).toEqual([`main_office: ${unitPhone.value}`]);
    await revertBundle(db, gone.bundleId, REVERTED_AT);
    expect(await live()).toEqual(['main_office: (336) 555-2371']);

    // Another county's name on the unit, and the row is proven no more.
    const moved = await loadFixture(
      db,
      input(4, [own], (files) => {
        named(files);
        const unit = files.jurisdictions?.find((row) => row.source_key === OTHER_UNIT);
        if (unit !== undefined) unit.county_gov_site = 'https://ferncounty.gov/';
      }),
      { now: REVERTED_AT },
    );
    expect(moved.result.stats.refused_rows).toEqual(REASONS({ source_not_official: 1 }));
  });

  it('is one whose quote names a holder or a candidate of the unit in the bundle', async () => {
    const named = (value: string, name: string): BContactPoint =>
      zzContactPoint({ owner_key: UNIT, value, label: 'clerk', quote: `Clerk, ${name}, ${value}` });
    const points = [
      named('(336) 555-7001', 'Jordan Fixwell'),
      named('(336) 555-7002', 'Avery Fixmore'),
      named('(336) 555-7003', 'Town Hall'),
    ];
    const { result } = await loadFixture(
      getTestDb(),
      input(0, points, (files) => {
        const holder = files.officeholders?.find((row) => row.office_key === OFFICE);
        const person = files.people?.find((row) => row.source_key === holder?.person_key);
        if (person === undefined) {
          throw new Error('The office has no holder.');
        }
        person.name = 'Jordan Fixwell';
        const past = zzBundle({ today: TODAY, offices: 2, results: 1 }).results ?? [];
        files.results = past.map((row) => ({
          ...row,
          candidates: [
            { name: 'Avery Fixmore', party: null, votes: 600, winner: true },
            { name: 'Fixture Runner', party: null, votes: 400, winner: false },
          ],
          total_votes: 1000,
          winner_votes: 600,
          margin_votes: 200,
        }));
      }),
      { now: NOW },
    );
    expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(result.stats.refused_rows).toEqual(REASONS({ person_named: 2 }));
    expect(await live()).toEqual(['clerk: (336) 555-7003']);
  });

  it('is one whose quote names a candidate only the live results have, of a file short of them', async () => {
    const past = zzBundle({ today: TODAY, offices: 2, results: 1 }).results ?? [];
    const [first] = past;
    if (first === undefined) {
      throw new Error('No results in the fixture.');
    }
    const named = { ...first, office_key: OFFICE };
    const results = [
      {
        ...named,
        candidates: [
          { name: 'Avery Fixmore', party: null, votes: 600, winner: true },
          { name: 'Fixture Runner', party: null, votes: 400, winner: false },
        ],
        total_votes: 1000,
        winner_votes: 600,
        margin_votes: 200,
      },
    ];
    const taken = zzContactPoint({ owner_key: UNIT, value: '(336) 555-7003', label: 'clerk' });
    const clerk = zzContactPoint({
      owner_key: UNIT,
      value: '(336) 555-7002',
      label: 'clerk',
      quote: 'Clerk, Avery Fixmore, (336) 555-7002',
    });
    const load = async (minute: number, points: BContactPoint[], rows: typeof results, now: Date) =>
      (
        await loadFixture(
          getTestDb(),
          input(minute, points, (files) => {
            files.results = rows;
          }),
          { now, approved: true },
        )
      ).result.stats.refused_rows;
    expect(await load(0, [taken], results, NOW)).toEqual(REASONS({}));
    expect(await load(1, [taken, clerk], [], LATER)).toEqual(REASONS({ person_named: 1 }));
    expect(await live()).toEqual(['clerk: (336) 555-7003']);
  });

  it('is one of an office of a judge, a prosecutor or a public defender', async () => {
    for (const [minute, title] of [
      [0, 'County Attorney'],
      [1, 'Public Defender'],
      [2, 'Chancellor'],
    ] as const) {
      const { result } = await loadFixture(
        getTestDb(),
        input(
          minute,
          [unitPhone, zzContactPoint({ owner_kind: 'office', owner_key: OFFICE })],
          (files) => {
            for (const row of files.offices ?? []) {
              row.title = row.source_key === OFFICE ? title : row.title;
            }
          },
        ),
        { now: NOW, approved: true },
      );
      expect(result.stats.refused_rows).toEqual(REASONS({ office_withheld: 1 }));
    }
  });

  it('is a street two units use, and a street with no public building', async () => {
    const db = getTestDb();
    const value = '12 Fixture Street, Fixture Falls, NC 27000';
    const street = (owner_key: string, quote = `County Courthouse, ${value}`) =>
      zzContactPoint({ owner_key, kind: 'postal_address', value, label: 'mailing address', quote });
    const load = async (minute: number, points: BContactPoint[]) =>
      (await loadFixture(db, input(minute, points, withTown), { now: NOW, approved: true })).result
        .stats.refused_rows;
    expect(await load(0, [street(REAL), street(OTHER_REAL)])).toEqual(
      REASONS({ shared_street: 2 }),
    );
    // A row refused for its own words still shares its street.
    expect(await load(1, [street(REAL), street(OTHER_REAL, `Home: ${value}`)])).toEqual(
      REASONS({ home_line: 1, shared_street: 1 }),
    );
    expect(await load(2, [street(REAL, value)])).toEqual(REASONS({ no_public_building: 1 }));
    expect(await load(3, [street(REAL)])).toEqual(REASONS({}));
    expect(await live()).toEqual(['mailing_address: 12 Fixture St, Fixture Falls, NC 27000']);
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
      bad({ label: 'main\u0000office' }),
      bad({ source_key: '__proto__' }),
      bad({ extra: true }),
      bad({ owner_key: `${UNIT}|county-commission` }),
      page({ checked_at: '2027-01-16' }),
      zzContactPoint({ owner_key: 'census:999999' }),
      zzContactPoint({ owner_kind: 'office', owner_key: 'no-such-office' }),
      zzContactPoint({ owner_kind: 'body', owner_key: `${UNIT}|no-such-type` }),
      { ...unitPhone, label: 'water office' },
    ];
    const { result } = await loadFixture(getTestDb(), input(0, rows), { now: NOW });
    expect(result.status).toBe('loaded');
    const reasons = result.stats.refused_rows?.contact_points ?? {};
    expect(reasons).toMatchObject({ day_not_past: 2, owner_not_found: 3, repeated: 2 });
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
        value: `https://unit.example.test/departments/${String(at)}`,
        label: 'contact page',
        quote: at < bad ? 'Home address' : 'Contact page',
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
        value: `https://unit.example.test/departments/${String(at)}`,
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
      [2, [{ ...unitPhone, quote: 'Cell 336-555-2368' }]],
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
