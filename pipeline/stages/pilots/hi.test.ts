// Hawaii's template, the folder data/templates/hi/ merged from its family fragments, expanded in
// process with the module composed from its family parts (PIPE-state-unit; D-950): over each
// family's own saved units (the courts family writes no unit kind and saved none). Every expected
// value below is written by hand from the fragments, the captures' listing rows, the cited sections
// and the Hawaii rules module's schedules.
import { join } from 'node:path';
import { hiRules } from '@citizenrun/rules/states/hi';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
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
    // The counties' 16 entries; Honolulu's type with the municipal family's 43 entries (mayor,
    // 9 council districts, 33 neighborhood boards) and the counties family's prosecuting attorney;
    // the appointed school system with none.
    expect(
      template.government_types.map((t) => [t.key, t.kind, t.elected.value, t.offices.length]),
    ).toEqual([
      ['county', 'county', true, 16],
      ['municipality', 'city', true, 44],
      ['school-district', 'school_district', false, 0],
    ]);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['soil-and-water-conservation-district', false],
      ['office-of-hawaiian-affairs', true],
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
    const partisan2030: ElectionRow[] = [
      ['2030-08-10', 'primary', 'democratic'],
      ['2030-08-10', 'primary', 'libertarian'],
      ['2030-08-10', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    const nonpartisan2030: ElectionRow[] = [
      ['2030-08-10', 'primary', null],
      ['2030-11-05', 'general', null],
    ];
    expect(datesOf(r, STATE, 'Governor of Hawaii')).toEqual([...PARTISAN_2026, ...partisan2030]);
    expect(datesOf(r, STATE, 'Lieutenant Governor of Hawaii')).toEqual([
      ...PARTISAN_2026,
      ...partisan2030,
    ]);
    expect(datesOf(r, STATE, `${TRUSTEE}, Oahu Resident`)).toEqual([
      ...NONPARTISAN_2026,
      ...nonpartisan2030,
    ]);
    expect(datesOf(r, STATE, `${TRUSTEE}, At-Large`, 3)).toEqual([
      ...NONPARTISAN_2026,
      ...nonpartisan2030,
    ]);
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
    expect(datesOf(r, MAUI_COUNTY, 'Maui County Mayor')).toEqual([
      ...NONPARTISAN_2026,
      ['2030-08-10', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    expect(datesOf(r, KAUAI_COUNTY, 'Kauai County Prosecuting Attorney')).toEqual(NONPARTISAN_2028);
  });

  it('Honolulu takes its charter offices by district', () => {
    // The municipal family's mayor, nine council districts I to IX and 33 real neighborhood boards
    // (438 seats total), and the counties family's prosecuting attorney, on the one type.
    const r = family('municipal');
    const own = 'tiger:place:1571550';
    const allHonolulu = rows(r, HONOLULU);
    const nonNeighborhood = allHonolulu.filter((row) => row[1] !== 'city-officer');
    const neighborhood = allHonolulu.filter((row) => row[1] === 'city-officer');
    expect(nonNeighborhood).toEqual(
      sorted([
        ['Mayor of the City and County of Honolulu', 'mayor', 1, false, own],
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
    expect(neighborhood).toHaveLength(33);
    expect(neighborhood.reduce((sum, row) => sum + row[2], 0)).toBe(438);
    expect(neighborhood.every((row) => !row[3] && row[4] === own)).toBe(true);
    expect(datesOf(r, HONOLULU, 'Mayor of the City and County of Honolulu')).toEqual(
      NONPARTISAN_2028,
    );
    expect(datesOf(r, HONOLULU, 'Prosecuting Attorney of the City and County of Honolulu')).toEqual(
      NONPARTISAN_2028,
    );
    expect(datesOf(r, HONOLULU, 'Honolulu City Council Member, District II')).toEqual([
      ...NONPARTISAN_2026,
      ['2030-08-10', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    expect(datesOf(r, HONOLULU, 'Honolulu City Council Member, District III')).toEqual(
      NONPARTISAN_2028,
    );
    // The neighborhood boards: the third Friday in May of odd years.
    expect(datesOf(r, HONOLULU, 'Hawaii Kai Neighborhood Board No. 1 Member')).toEqual([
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

  it('no special district gets an office: one block is not elected, the other is statewide', () => {
    // HRS § 180-12: the soil and water conservation districts' directors are elected by land
    // occupiers, so the block is not elected and Kona gets no office; the Office of Hawaiian
    // Affairs' trustees are the statewide entries its block names (D-993 item 4), so its listing
    // unit gets no placeholder beside them.
    const r = family('special-districts');
    expect(rows(r, KONA_SWCD)).toEqual([]);
    expect(rows(r, OHA)).toEqual([]);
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

describe('Hawaii statute pass, merged', () => {
  const HRS = 'https://data.capitol.hawaii.gov/hrscurrent/';
  const CONSTITUTION = 'https://lrb.hawaii.gov/constitution/';
  const HONOLULU_CHARTER =
    'https://www.honolulu.gov/cor/wp-content/uploads/sites/17/2025/09/Charter-FINAL-9-11-25.pdf';
  const KAUAI_CHARTER =
    'https://www.kauai.gov/files/assets/public/v/1/county-council/documents/council-meetings/the-charter-of-the-county-of-kauai-2022.pdf';

  /** The office's power rows of the merged run, by power id. */
  function powersOf(name: Family, jurisdictionKey: string, title: string) {
    const run = family(name);
    const office = officeByTitle(run, jurisdictionKey, title);
    return run.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  function powerRows(name: Family, jurisdictionKey: string, title: string) {
    return powersOf(name, jurisdictionKey, title).map((p) => [
      p.power_id,
      p.relevance,
      p.source_url,
    ]);
  }

  it('statewide: the Governor signs bills and appoints, and the trustees invest the trust', () => {
    // Haw. Const. art. III, § 16 and art. X, § 2; HRS §§ 269-2(a) and 88-24(3): the default
    // state-legislation at 2, and three appointment powers at 1.
    expect(powerRows('statewide', STATE, 'Governor of Hawaii')).toEqual([
      ['pension-investment', 1, `${HRS}Vol02_Ch0046-0115/HRS0088/HRS_0088-0024.htm`],
      ['state-education-policy', 1, CONSTITUTION],
      ['state-legislation', 2, CONSTITUTION],
      ['utility-rates', 1, `${HRS}Vol05_Ch0261-0319/HRS0269/HRS_0269-0002.htm`],
    ]);
    // HRS § 10-5(1): the board manages and invests the trust's proceeds (3).
    expect(
      powersOf('statewide', STATE, `${TRUSTEE}, Oahu Resident`).map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote,
      ]),
    ).toEqual([
      [
        'public-fund-investment',
        3,
        `${HRS}Vol01_Ch0001-0042F/HRS0010/HRS_0010-0005.htm`,
        'The board shall have the power in accordance with law to: (1) Manage, invest, and administer the proceeds from the sale or other disposition of lands, natural resources, minerals, and income derived from whatever sources for native Hawaiians and Hawaiians',
      ],
    ]);
    // Haw. Const. art. V, §§ 1, 2: the Lieutenant Governor elected on 3 November 2026 takes office
    // on the first Monday in December, 7 December 2026.
    const lieutenant = family('statewide').template.template.statewide.find(
      (e) => e.key === 'lieutenant-governor',
    );
    expect(lieutenant?.term_start?.citation).toBe('Haw. Const. art. V, §§ 1, 2');
    expect(lieutenant?.term_start && termStartDate(lieutenant.term_start.value, 2026)).toBe(
      '2026-12-07',
    );
  });

  it("counties: Kauai's prosecutor charges under the charter; the County of Hawaii's keeps the default", () => {
    // Kauai County Charter § 9A.03(A) replaces the default with a quoted row at 3.
    expect(
      powersOf('counties', KAUAI_COUNTY, 'Kauai County Prosecuting Attorney').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote,
      ]),
    ).toEqual([
      [
        'charging-decisions',
        3,
        KAUAI_CHARTER,
        'Attend all courts in the county and conduct on behalf of the people all prosecutions therein for offenses against the laws of the state and the ordinances and regulations of the county.',
      ],
    ]);
    // The County of Hawaii's prosecuting attorney carries its cited HRS § 46-1.5(17) prosecution
    // power.
    expect(
      powersOf('counties', HAWAII_COUNTY, 'Hawaii County Prosecuting Attorney').map((p) => [
        p.power_id,
        p.relevance,
        p.quote,
        p.confidence,
      ]),
    ).toEqual([
      [
        'charging-decisions',
        3,
        'Each county shall have the power to provide by charter for the prosecution of all offenses and to prosecute for offenses against the laws of the State under the authority of the attorney general of the State;',
        'low',
      ],
    ]);
  });

  it('municipal: the Honolulu council carries its eight powers and the boards start on 1 July', () => {
    // Revised Charter of Honolulu §§ 6-1514, 6-1705(1), 9-104(2), 17-106; HRS §§ 46-1.5(20),
    // 89-10(b), 107-28(a); Haw. Const. art. VIII, § 3.
    expect(powerRows('municipal', HONOLULU, 'Honolulu City Council Member, District II')).toEqual([
      ['building-energy-codes', 2, `${HRS}Vol02_Ch0046-0115/HRS0107/HRS_0107-0028.htm`],
      ['local-transport-funding', 2, HONOLULU_CHARTER],
      ['police-jail-budget', 2, HONOLULU_CHARTER],
      ['property-tax-levy', 2, CONSTITUTION],
      ['public-employee-bargaining', 2, `${HRS}Vol02_Ch0046-0115/HRS0089/HRS_0089-0010.htm`],
      ['rent-tenant-rules', 3, `${HRS}Vol02_Ch0046-0115/HRS0046/HRS_0046-0001_0005.htm`],
      ['transit-service-fares', 3, HONOLULU_CHARTER],
      ['zoning-land-use', 3, HONOLULU_CHARTER],
    ]);
    // Neighborhood Plan § 2-14-102(a): all 33 boards elected in May 2027 serve from 1 July 2027
    // and carry their cited Neighborhood Plan powers.
    expect(powerRows('municipal', HONOLULU, 'Hawaii Kai Neighborhood Board No. 1 Member')).toEqual([
      [
        'local-transport-funding',
        1,
        'https://www.honolulu.gov/clerk/wp-content/uploads/sites/43/2024/04/2015-05_FINAL_Web.pdf',
      ],
      [
        'zoning-land-use',
        1,
        'https://www.honolulu.gov/clerk/wp-content/uploads/sites/43/2024/04/2015-05_FINAL_Web.pdf',
      ],
    ]);
    const boards = family('municipal')
      .template.template.government_types.flatMap((t) => t.offices)
      .filter((o) => o.key.startsWith('honolulu-neighborhood-board-'));
    expect(boards).toHaveLength(33);
    expect(boards.reduce((sum, b) => sum + (b.seats.count?.value ?? 0), 0)).toBe(438);
    expect(boards[0]?.term_start?.citation).toBe('Neighborhood Plan § 2-14-102(a)');
    expect(boards[0]?.term_start && termStartDate(boards[0].term_start.value, 2027)).toBe(
      '2027-07-01',
    );
  });

  it('courts: no judge, county set or retention contest reaches the merged runs', () => {
    // Haw. Const. art. VI, § 3: every justice and judge is appointed, and a further term follows
    // the judicial selection commission's decision, not a vote.
    const courtTypes = new Set(['state-appellate-judge', 'trial-judge', 'justice-of-the-peace']);
    for (const name of FAMILIES) {
      const run = family(name);
      expect(run.template.template.county_sets, name).toEqual([]);
      expect(
        run.expand.offices.filter((o) => courtTypes.has(o.office_type_id)),
        name,
      ).toEqual([]);
      expect(
        run.expand.elections.filter((e) => e.kind === 'retention'),
        name,
      ).toEqual([]);
    }
  });
});
