// Hawaii's template, the folder data/templates/hi/ merged from its family fragments, expanded in
// process with the module composed from its family parts (PIPE-state-unit; D-950): over each
// family's own saved units (the courts family writes no unit kind and saved none). Every expected
// value below is written by hand from the fragments, the captures' listing rows, the cited sections
// and the Hawaii rules module's schedules.
import { join } from 'node:path';
import { hiRules } from '@citizenrun/rules/states/hi';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'hi');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'hi');
const FAMILIES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'party',
] as const;
type Family = (typeof FAMILIES)[number];

const STATE = 'state:HI';
const STATE_DISTRICT = 'tiger:state:15';
const HAWAII_COUNTY = 'census:184856';
const KAUAI_COUNTY = 'census:162013';
const MAUI_COUNTY = 'census:189877';
const HONOLULU = 'census:183701';
const SCHOOLS = 'census:228096';
const KONA_SWCD = 'census:102360';
const OHA = 'census:137838';

type Row = [string, string, number, boolean, string];
type ElectionRow = [string, string, string | null];

const runs = new Map<Family, PilotRun>();

function family(name: Family): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[2] - b[2];
}

function sorted(list: readonly Row[]): Row[] {
  return [...list].sort(byTitle);
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byTitle);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string, seats?: number) {
  const found = officesOf(run, jurisdictionKey).filter(
    (o) => o.title === title && (seats === undefined || o.seats === seats),
  );
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

function datesOf(
  run: PilotRun,
  jurisdictionKey: string,
  title: string,
  seats?: number,
): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title, seats);
  return electionsOf(run, office.slug).map((e): ElectionRow => [e.election_date, e.kind, e.party]);
}

// The window runs from 400 days before 7 December 2026 to 1,095 days after it: the 2026 and 2028
// elections. The primary is the second Saturday of August (HRS § 12-2: 8 August 2026, 12 August
// 2028) and the general the Tuesday after the first Monday of November (3 November 2026, 7
// November 2028); a partisan office has one primary per party of the 2026 manual.
const NONPARTISAN_2026: ElectionRow[] = [
  ['2026-08-08', 'primary', null],
  ['2026-11-03', 'general', null],
];
const NONPARTISAN_2028: ElectionRow[] = [
  ['2028-08-12', 'primary', null],
  ['2028-11-07', 'general', null],
];
const PARTISAN_2026: ElectionRow[] = [
  ['2026-08-08', 'primary', 'democratic'],
  ['2026-08-08', 'primary', 'libertarian'],
  ['2026-08-08', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];

const TRUSTEE = 'Office of Hawaiian Affairs Trustee';
const STATE_ROWS: Row[] = [
  ['Governor of Hawaii', 'governor', 1, false, STATE_DISTRICT],
  ['Lieutenant Governor of Hawaii', 'statewide-executive-other', 1, false, STATE_DISTRICT],
  [
    'Member Trustee, Employees Retirement System of the State of Hawaii',
    'pension-board',
    4,
    false,
    STATE_DISTRICT,
  ],
  [`${TRUSTEE}, At-Large`, 'statewide-executive-other', 1, false, STATE_DISTRICT],
  [`${TRUSTEE}, At-Large`, 'statewide-executive-other', 3, false, STATE_DISTRICT],
  ...['Hawaii', 'Kauai', 'Maui', 'Molokai', 'Oahu'].map((island): Row => [
    `${TRUSTEE}, ${island} Resident`,
    'statewide-executive-other',
    1,
    false,
    STATE_DISTRICT,
  ]),
];

const MAUI_SEATS = [
  'Lanai',
  'Molokai',
  'East Maui',
  'West Maui',
  'Makawao-Haiku-Paia',
  'Upcountry',
  'South Maui',
  'Kahului',
  'Wailuku-Waihee-Waikapu',
];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];
const PARTIES = ['democratic', 'green', 'libertarian', 'republican'] as const;
const LABELS: Readonly<Record<(typeof PARTIES)[number], string>> = {
  democratic: 'Democratic',
  green: 'Green',
  libertarian: 'Libertarian',
  republican: 'Republican',
};

beforeAll(async () => {
  for (const name of FAMILIES) {
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: hiRules,
        units: await loadPilotUnits(join(FIXTURE, name)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 180_000);

describe('Hawaii, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'HI',
      officeTypeIds,
      powerIds,
      rules: hiRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['HI', 'Hawaii', 'hi']);
    // Haw. Const. art. V, §§ 1, 2 and 6; art. XII, § 5: the Governor and Lieutenant Governor, the
    // trustees, and the retirement system's member trustees are the statewide entries.
    expect(template.statewide.map((e) => e.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'oha-trustee-hawaii-resident',
      'oha-trustee-kauai-resident',
      'oha-trustee-maui-resident',
      'oha-trustee-molokai-resident',
      'oha-trustee-oahu-resident',
      'oha-trustee-at-large',
      'oha-trustee-at-large-2024',
      'ers-member-trustee',
    ]);
    expect(template.legislature.map((c) => [c.office_type, c.schedule])).toEqual([
      ['state-senate', 'hi_senate'],
      ['state-house', 'hi_primary_general'],
    ]);
    // The counties' 16 entries; Honolulu's type with the municipal family's 11 entries and the
    // counties family's prosecuting attorney; the appointed school system with none.
    expect(
      template.government_types.map((t) => [t.key, t.kind, t.elected.value, t.offices.length]),
    ).toEqual([
      ['county', 'county', true, 16],
      ['municipality', 'city', true, 12],
      ['school-district', 'school_district', false, 0],
    ]);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['soil-and-water-conservation-district', false],
    ]);
    expect(template.county_pay).toBe('local');
    expect([template.party_committee.selection.value, template.party_committee.unit]).toEqual([
      'party_meeting',
      'county',
    ]);
    const ids = (entries: readonly { schedule: string; track_set: string }[]) =>
      entries.flatMap((e) => [e.schedule, e.track_set]);
    const named = new Set([
      ...ids(template.government_types.flatMap((t) => t.offices)),
      ...ids(template.statewide),
      ...ids(template.legislature),
      ...ids(Object.values(template.federal)),
      ...ids(template.special_districts.flatMap((b) => b.offices)),
      ...ids(template.party_committee.offices),
    ]);
    const exported = new Set([...hiRules.schedules, ...hiRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    // And each id the module exports is named by an entry of the template.
    for (const id of exported) {
      expect(named.has(id), id).toBe(true);
    }
  });

  it('statewide: the state unit and its elections', () => {
    const r = family('statewide');
    expect(rows(r, STATE)).toEqual([...STATE_ROWS].sort(byTitle));
    expect(datesOf(r, STATE, 'Governor of Hawaii')).toEqual(PARTISAN_2026);
    expect(datesOf(r, STATE, 'Lieutenant Governor of Hawaii')).toEqual(PARTISAN_2026);
    expect(datesOf(r, STATE, `${TRUSTEE}, Oahu Resident`)).toEqual(NONPARTISAN_2026);
    expect(datesOf(r, STATE, `${TRUSTEE}, At-Large`, 3)).toEqual(NONPARTISAN_2026);
    expect(datesOf(r, STATE, `${TRUSTEE}, Molokai Resident`)).toEqual(NONPARTISAN_2028);
    expect(datesOf(r, STATE, `${TRUSTEE}, At-Large`, 1)).toEqual(NONPARTISAN_2028);
    expect(
      datesOf(r, STATE, 'Member Trustee, Employees Retirement System of the State of Hawaii'),
    ).toEqual([]);
  });

  it("stage 2's refs hold the chambers and the federal offices", async () => {
    // 25 senators and 51 representatives (Haw. Const. art. III, §§ 2 and 3), 2 representatives in
    // Congress and 2 senators.
    const units = await loadPilotUnits(join(FIXTURE, 'statewide'));
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([25, 51, 2, 2]);
  });

  it('each county takes its charter offices', () => {
    const r = family('counties');
    expect(rows(r, HAWAII_COUNTY)).toEqual(
      sorted([
        ['Hawaii County Mayor', 'county-executive', 1, false, 'tiger:county:15001'],
        ['Hawaii County Prosecuting Attorney', 'district-attorney', 1, false, 'tiger:county:15001'],
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Row => [
          `Hawaii County Council Member, District ${String(n)}`,
          'county-commission',
          1,
          false,
          `parent_fallback:${HAWAII_COUNTY}:district-${String(n)}`,
        ]),
      ] satisfies Row[]),
    );
    expect(rows(r, MAUI_COUNTY)).toEqual(
      sorted([
        ['Maui County Mayor', 'county-executive', 1, false, 'tiger:county:15009'],
        ...MAUI_SEATS.map((seat): Row => [
          `Maui County Council Member, ${seat} Residency Seat`,
          'county-commission',
          1,
          false,
          'tiger:county:15009',
        ]),
      ] satisfies Row[]),
    );
    expect(rows(r, KAUAI_COUNTY)).toEqual(
      sorted([
        ['Kauai County Council Member', 'county-commission', 7, false, 'tiger:county:15007'],
        ['Kauai County Mayor', 'county-executive', 1, false, 'tiger:county:15007'],
        ['Kauai County Prosecuting Attorney', 'district-attorney', 1, false, 'tiger:county:15007'],
      ] satisfies Row[]),
    );
    expect(datesOf(r, HAWAII_COUNTY, 'Hawaii County Mayor')).toEqual(NONPARTISAN_2028);
    expect(datesOf(r, HAWAII_COUNTY, 'Hawaii County Council Member, District 1')).toEqual([
      ...NONPARTISAN_2026,
      ...NONPARTISAN_2028,
    ]);
    expect(datesOf(r, MAUI_COUNTY, 'Maui County Mayor')).toEqual(NONPARTISAN_2026);
    expect(datesOf(r, KAUAI_COUNTY, 'Kauai County Prosecuting Attorney')).toEqual(NONPARTISAN_2028);
  });

  it('Honolulu takes its charter offices by district', () => {
    // The municipal family's mayor, nine council districts I to IX and the neighborhood boards'
    // placeholder entry, and the counties family's prosecuting attorney, on the one type.
    const r = family('municipal');
    const own = 'tiger:place:1571550';
    expect(rows(r, HONOLULU)).toEqual(
      sorted([
        ['Mayor of the City and County of Honolulu', 'mayor', 1, false, own],
        ['Honolulu Neighborhood Board Member', 'city-officer', 1, true, own],
        [
          'Prosecuting Attorney of the City and County of Honolulu',
          'district-attorney',
          1,
          false,
          own,
        ],
        ...ROMAN.map((n): Row => [
          `Honolulu City Council Member, District ${n}`,
          'city-council',
          1,
          false,
          `parent_fallback:${HONOLULU}:district-${n.toLowerCase()}`,
        ]),
      ] satisfies Row[]),
    );
    expect(datesOf(r, HONOLULU, 'Mayor of the City and County of Honolulu')).toEqual(
      NONPARTISAN_2028,
    );
    expect(datesOf(r, HONOLULU, 'Prosecuting Attorney of the City and County of Honolulu')).toEqual(
      NONPARTISAN_2028,
    );
    expect(datesOf(r, HONOLULU, 'Honolulu City Council Member, District II')).toEqual(
      NONPARTISAN_2026,
    );
    expect(datesOf(r, HONOLULU, 'Honolulu City Council Member, District III')).toEqual(
      NONPARTISAN_2028,
    );
    // The neighborhood boards: the third Friday in May of odd years.
    expect(datesOf(r, HONOLULU, 'Honolulu Neighborhood Board Member')).toEqual([
      ['2027-05-21', 'general', null],
      ['2029-05-18', 'general', null],
    ]);
  });

  it('Maui council seats are at large with residency areas', () => {
    // Maui County Charter § 3-1: nine seats, each with its residency area, every voter of the
    // county voting for each; each a contest of its own every two years.
    const r = family('counties');
    for (const seat of MAUI_SEATS) {
      const title = `Maui County Council Member, ${seat} Residency Seat`;
      const office = officeByTitle(r, MAUI_COUNTY, title);
      expect([office.seats, office.body_size, office.district_key], seat).toEqual([
        1,
        9,
        'tiger:county:15009',
      ]);
      expect(datesOf(r, MAUI_COUNTY, title), seat).toEqual([
        ...NONPARTISAN_2026,
        ...NONPARTISAN_2028,
      ]);
    }
  });

  it('statewide trustees by residency seat', () => {
    // Haw. Const. art. XII, § 5: a seat for each of Oahu, Kauai, Maui, Molokai and Hawaii, each
    // elected statewide; the residency is eligibility, not a district.
    const r = family('statewide');
    for (const island of ['Hawaii', 'Kauai', 'Maui', 'Molokai', 'Oahu']) {
      const office = officeByTitle(r, STATE, `${TRUSTEE}, ${island} Resident`);
      expect([office.district_key, office.partisan], island).toEqual([STATE_DISTRICT, false]);
      expect(
        (office.eligibility ?? []).map((e) => e.value),
        island,
      ).toEqual([
        `a resident of the island of ${island}`,
        // The entry's resign-to-run job restriction, listed with the eligibility.
        'an elected public officer resigns before running for another public office whose term begins before the end of the term held',
      ]);
    }
  });

  it('the school system gets no office', () => {
    // Haw. Const. art. X, § 2: the Board of Education is appointed.
    const r = family('schools');
    expect(rows(r, SCHOOLS)).toEqual([]);
  });

  it('a special district of each block gets its board, and an unclassified one a placeholder', () => {
    // HRS § 180-12: the soil and water conservation districts' directors are elected by land
    // occupiers, so the block is not elected and Kona gets no office; the Office of Hawaiian
    // Affairs' listing unit, which no block classifies, gets PIPE-expand step 3's placeholder.
    const r = family('special-districts');
    expect(rows(r, KONA_SWCD)).toEqual([]);
    expect(rows(r, OHA)).toEqual([
      ['Office of Hawaiian Affairs', 'special-district-other', 1, true, `county_approx:${OHA}`],
    ]);
    expect(electionsOf(r, officeByTitle(r, OHA, 'Office of Hawaiian Affairs').slug)).toEqual([]);
  });

  it('party committees per party on each county, with no election', () => {
    // HRS § 11-61(a): every party keeps a county committee in each county other than Kalawao; its
    // officers are the party's own (§ 11-64), so no office has an election.
    const r = family('party');
    for (const [geoid, county] of [
      ['15003', 'Honolulu County'],
      ['15009', 'Maui County'],
    ] as const) {
      for (const party of PARTIES) {
        const key = `party:HI:${geoid}:${party}`;
        const name = `${county} ${LABELS[party]} Party`;
        expect(
          officesOf(r, key).map((o) => [o.title, o.office_type_id, o.party_selection]),
          key,
        ).toEqual([[`${name} Committee Officer`, 'party-committee', 'party_meeting']]);
        for (const office of officesOf(r, key)) {
          expect(electionsOf(r, office.slug)).toEqual([]);
        }
      }
    }
  });

  it('elections follow the schedules', () => {
    // The nomination paper of the 2026 primary: the party filer's and the trustees' due at the
    // Office of Elections, the county filer's at the county clerk, all by 4:30 p.m. on Tuesday 2
    // June (HRS § 12-6); a county paper issued from Monday 2 February (§ 12-2.5).
    const statewide = family('statewide');
    const governor = officeByTitle(statewide, STATE, 'Governor of Hawaii');
    const primary = electionsOf(statewide, governor.slug).find(
      (e) => e.kind === 'primary' && e.party === 'democratic',
    );
    expect(
      tracksOf(statewide, primary?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2026-06-02', '16:30']]);
    const counties = family('counties');
    const mayor = officeByTitle(counties, MAUI_COUNTY, 'Maui County Mayor');
    const countyPrimary = electionsOf(counties, mayor.slug).find((e) => e.kind === 'primary');
    expect(
      tracksOf(counties, countyPrimary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2026-02-02', '2026-06-02', '16:30']]);
  });

  it('every family run passes the expansion checks', () => {
    for (const [name, r] of runs) {
      expect(r.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual([]);
    }
  });
});
