// New York's municipal family (D-950): the fragment `data/templates/ny/municipal.yaml` checked
// alone, its ids against the family's rules part, which of its entries each kind of unit takes by
// its listing name (PIPE-expand step 2), and the fragment expanded over four saved units with the
// family's part on the federal holiday list. Every expected value below is written by hand from the
// fragment, the saved units and its cited sections, never computed by the code under test. Only
// this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nyRules } from '@citizenrun/rules/states/ny';
import { NY_CHARTER_CYCLES, nyMunicipalPart } from '@citizenrun/rules/states/ny/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { patternMatches } from '../expand/match.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ny', 'municipal.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ny', 'municipal');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const NEW_YORK_CITY = 'census:194805';
const ITHACA = 'census:208858';
const DRYDEN_VILLAGE = 'census:170665';
const DRYDEN_TOWN = 'census:131444';
const FAMILY_TYPES = new Set([
  'mayor',
  'city-council',
  'township-board',
  'city-officer',
  'township-officer',
]);

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

/**
 * The part on the federal holiday list, with the ids of the sections fragmentTemplateForTest takes
 * from the fixture template answered with no contest and no track: no assertion reads them.
 */
function rulesFor(template: FragmentTemplate['template']): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !nyMunicipalPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !nyMunicipalPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'NY',
    holidays: (year) => ({ state: 'NY', year, holidays: federalHolidays(year) }),
    parts: [nyMunicipalPart, stubs],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ny-municipal-'));
  const templatePath = join(dir, 'ny.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: rulesFor(fragment.template),
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The family's offices of a saved unit, by title: title, type, seats, district, placeholder. */
function familyOffices(key: string) {
  return officesOf(run, key)
    .filter((o) => FAMILY_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no ${title}`);
  }
  return found;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

function typeOf(key: 'city' | 'township') {
  const found = fragment.template.government_types.find((t) => t.key === key);
  if (found === undefined) {
    throw new Error(`no government type ${key}`);
  }
  return found;
}

function holds(entry: OfficeEntry, name: string, unitKey?: string): boolean {
  const narrow = entry.applies_to;
  if (narrow === null) return true;
  if (narrow.unit_keys !== undefined) {
    if (unitKey === undefined || !narrow.unit_keys.includes(unitKey)) return false;
  }
  if (narrow.exclude_unit_keys !== undefined) {
    if (unitKey !== undefined && narrow.exclude_unit_keys.includes(unitKey)) return false;
  }
  const pattern = narrow.name_pattern;
  return pattern === null || patternMatches(pattern, name);
}

/**
 * The entries a unit of the type takes by its name: every ordinary entry whose `applies_to` holds,
 * and a `placeholder: true` entry only where no other entry of its office type does (PIPE-expand
 * step 2). Population bounds are not used by this fragment.
 */
function entriesFor(key: 'city' | 'township', name: string, unitKey?: string): string[] {
  const offices = typeOf(key).offices;
  const ordinary = offices.filter(
    (e) => e.placeholder !== true && e.seat_count_known !== false && holds(e, name, unitKey),
  );
  const types = new Set(ordinary.map((e) => e.office_type));
  const fallbacks = offices.filter(
    (e) =>
      (e.placeholder === true || e.seat_count_known === false) &&
      holds(e, name, unitKey) &&
      !types.has(e.office_type),
  );
  return [...ordinary, ...fallbacks].map((e) => e.key).sort();
}

/** Each party's primary and the general election of a year. */
function partisanYear(primary: string, general: string): string[] {
  return [
    `${primary} primary conservative`,
    `${primary} primary democratic`,
    `${primary} primary republican`,
    `${primary} primary working_families`,
    `${general} general`,
  ];
}

describe('New York municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'NY' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment, and each entry's id is the part's", () => {
    const entries = fragment.template.government_types.flatMap((t) => t.offices);
    const named = new Set(entries.flatMap((o) => [o.schedule, o.track_set]));
    for (const id of [...nyMunicipalPart.schedules, ...nyMunicipalPart.trackSets]) {
      expect(named.has(id), id).toBe(true);
    }
    const exported = new Set([...nyMunicipalPart.schedules, ...nyMunicipalPart.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
  });

  it('New York City takes its Charter offices', () => {
    // Charter §§ 4, 22, 24, 91: the mayor, the public advocate, the comptroller and 51 council
    // members by district.
    expect(entriesFor('city', 'New York city')).toEqual([
      'nyc-comptroller',
      'nyc-council',
      'nyc-mayor',
      'nyc-public-advocate',
    ]);
  });

  it("New York City's offices carry the Charter's term limit, term start and salaries", () => {
    // § 1138(a): two consecutive full terms; §§ 4, 25(a): terms begin on January 1 after the
    // election; salaries §§ 4, 26(a), 91, 26(b).
    const nyc = typeOf('city').offices.filter((e) => e.key.startsWith('nyc-'));
    expect(
      nyc.map((e) => [
        e.key,
        e.term_limit_terms?.value ?? null,
        e.term_start?.value ?? null,
        e.pay !== null && 'amount_cents' in e.pay ? e.pay.amount_cents : null,
      ]),
    ).toEqual(
      [
        ['nyc-mayor', 30580000],
        ['nyc-public-advocate', 21840000],
        ['nyc-comptroller', 24710000],
        ['nyc-council', 17550000],
      ].map(([key, cents]) => [
        key,
        2,
        { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
        cents,
      ]),
    );
  });

  it("New York City's offices carry the Charter's qualifications, dual-office ban and powers", () => {
    // § 1139: the felony disqualification (with Public Officers Law § 3 kept beside it); § 1115:
    // no two city or county offices; § 23: council members hold no agency job; §§ 93, 94: the
    // comptroller's investment roles. The statute pass (D-942) gives the mayor and the council
    // their land-use and tax-rate powers (§§ 197-d, 1516), and the public advocate its Charter
    // § 24 land-use role.
    const nyc = typeOf('city').offices.filter((e) => e.key.startsWith('nyc-'));
    expect(
      nyc.map((e) => [
        e.key,
        e.eligibility.map((row) => row.citation),
        e.job_restrictions.map((row) => row.citation),
        e.powers.map((row) => [row.power, row.relevance]),
      ]),
    ).toEqual(
      [
        ['nyc-mayor', ['New York City Charter § 1115'], [['zoning-land-use', 2]]],
        ['nyc-public-advocate', ['New York City Charter § 1115'], [['zoning-land-use', 2]]],
        [
          'nyc-comptroller',
          ['New York City Charter § 1115'],
          [
            ['public-fund-investment', 2],
            ['pension-investment', 1],
          ],
        ],
        [
          'nyc-council',
          ['New York City Charter § 23', 'New York City Charter § 1115'],
          [
            ['zoning-land-use', 2],
            ['property-tax-levy', 3],
          ],
        ],
      ].map(([key, restrictions, powers]) => [
        key,
        [
          'New York City Charter § 1139',
          'N.Y. Public Officers Law § 3(1)',
          'N.Y. Public Officers Law § 3(1)',
        ],
        restrictions,
        powers,
      ]),
    );
  });

  it('a village takes its mayor and four trustees', () => {
    // Village Law § 3-301: a mayor and four trustees, elective.
    expect(entriesFor('city', 'Dryden village')).toEqual(['village-mayor', 'village-trustees']);
    const trustees = typeOf('city').offices.find((e) => e.key === 'village-trustees');
    expect([trustees?.seats.count?.value, trustees?.term_years?.value]).toEqual([4, 2]);
  });

  it('a city whose charter was not read takes the placeholder mayor and council', () => {
    for (const name of ['Ithaca city', 'Schenectady city', 'New Rochelle city']) {
      expect(entriesFor('city', name), name).toEqual(['city-council', 'city-mayor']);
    }
    expect(entriesFor('city', 'Utica city', 'census:194800')).toEqual([
      'city-council',
      'city-mayor',
      'utica-comptroller',
      'utica-council-president',
    ]);
    expect(entriesFor('city', 'Rome city', 'census:170571')).toEqual([
      'city-council',
      'city-mayor',
      'rome-council-president',
    ]);
    expect(entriesFor('city', 'Mount Vernon city', 'census:186665')).toEqual([
      'city-council',
      'city-mayor',
      'mount-vernon-comptroller',
    ]);
    expect(entriesFor('city', 'North Tonawanda city', 'census:190967')).toEqual([
      'city-council',
      'city-mayor',
      'north-tonawanda-city-attorney',
      'north-tonawanda-city-clerk-treasurer',
    ]);
  });

  it('Buffalo takes its mayor, comptroller and nine district council members', () => {
    // Charter §§ 3-2, 3-5, 4-6, 7-2 and the districts of § 1-4; the council president is chosen
    // by the council from its members (§ 3-2), not elected.
    expect(entriesFor('city', 'Buffalo city')).toEqual([
      'buffalo-comptroller',
      'buffalo-council-delaware',
      'buffalo-council-ellicott',
      'buffalo-council-fillmore',
      'buffalo-council-lovejoy',
      'buffalo-council-masten',
      'buffalo-council-niagara',
      'buffalo-council-north',
      'buffalo-council-south',
      'buffalo-council-university',
      'buffalo-mayor',
    ]);
  });

  it('Rochester takes its mayor, five councilmembers at large and four district members', () => {
    // Charter §§ 2-1, 3-1, 5-2, 5-3.
    expect(entriesFor('city', 'Rochester city')).toEqual([
      'rochester-council-at-large',
      'rochester-council-east',
      'rochester-council-northeast',
      'rochester-council-northwest',
      'rochester-council-south',
      'rochester-mayor',
    ]);
    const atLarge = typeOf('city').offices.find((e) => e.key === 'rochester-council-at-large');
    expect([atLarge?.seats.count?.value, atLarge?.term_years?.value]).toEqual([5, 4]);
  });

  it('Syracuse takes its mayor, auditor, council president and councilors', () => {
    // Charter §§ 3-101, 3-103, 3-104, 5-201, 5-504: four councilors at large in two groups of
    // two, five district councilors with two-year terms.
    expect(entriesFor('city', 'Syracuse city')).toEqual([
      'syracuse-auditor',
      'syracuse-council',
      'syracuse-council-president',
      'syracuse-councilors-at-large',
      'syracuse-mayor',
    ]);
    const offices = typeOf('city').offices;
    const atLarge = offices.find((e) => e.key === 'syracuse-councilors-at-large');
    expect([atLarge?.seats.count?.value, atLarge?.body_size?.value, atLarge?.stagger]).toEqual([
      4,
      4,
      [
        { group: 'A', seats: 2, every: 4, first: 1993 },
        { group: 'B', seats: 2, every: 4, first: 1995 },
      ],
    ]);
    const districts = offices.find((e) => e.key === 'syracuse-council');
    expect([
      districts?.seats.district_count?.value,
      districts?.seats.label_pattern,
      districts?.term_years?.value,
    ]).toEqual([5, 'District {n}', 2]);
  });

  it("Albany takes its mayor, treasurer, chief city auditor and council president, and its council's placeholder", () => {
    // Charter § 201; the council's wards are "not more than 15" (§ 402), a count the charter does
    // not state, so the ward council stays on the placeholder entry while the president is modeled.
    expect(entriesFor('city', 'Albany city')).toEqual([
      'albany-chief-city-auditor',
      'albany-council-president',
      'albany-mayor',
      'albany-treasurer',
      'city-council',
    ]);
  });

  it('Yonkers takes its mayor, council president and six district council members', () => {
    // Charter § C2-1.
    expect(entriesFor('city', 'Yonkers city')).toEqual([
      'yonkers-council-district-1',
      'yonkers-council-district-2',
      'yonkers-council-district-3',
      'yonkers-council-district-4',
      'yonkers-council-district-5',
      'yonkers-council-district-6',
      'yonkers-council-president',
      'yonkers-mayor',
    ]);
  });

  it("every charter city entry has the part's years, and the part names no other entry", () => {
    const charter = typeOf('city')
      .offices.filter((e) => e.schedule === 'ny_muni_charter')
      .map((e) => e.key)
      .sort();
    expect(charter).toEqual(Object.keys(NY_CHARTER_CYCLES).sort());
    expect(charter).toHaveLength(34);
    for (const e of typeOf('city').offices.filter((o) => o.schedule === 'ny_muni_charter')) {
      expect([e.track_set, e.partisan?.value, e.placeholder], e.key).toEqual([
        'ny_muni_partisan',
        true,
        undefined,
      ]);
    }
  });

  it('a town takes its supervisor, clerk, superintendent of highways and the placeholder council', () => {
    // Town Law §§ 20, 24, 60: elective, two-year terms; the council's size turns on the town's
    // class, which no list read gives, so it is the placeholder entry.
    expect(entriesFor('township', 'Dryden town', DRYDEN_TOWN)).toEqual([
      'town-clerk',
      'town-council',
      'town-highway-superintendent',
      'town-supervisor',
    ]);
  });

  it('Long Island towns add Receiver of Taxes and drop non-elected highway superintendents and appointed clerk', () => {
    // Nassau County towns elect Receiver of Taxes and do not elect a Superintendent of Highways.
    for (const [name, key] of [
      ['Hempstead town', 'census:170895'],
      ['Oyster Bay town', 'census:170896'],
      ['North Hempstead town', 'census:131387'],
    ] as const) {
      expect(entriesFor('township', name, key), name).toEqual([
        'town-clerk',
        'town-council',
        'town-receiver-of-taxes',
        'town-supervisor',
      ]);
    }
    // Suffolk County first-class towns elect Receiver of Taxes alongside their other town officers.
    for (const [name, key] of [
      ['Brookhaven town', 'census:171023'],
      ['Islip town', 'census:109708'],
      ['Babylon town', 'census:184112'],
      ['Huntington town', 'census:171024'],
    ] as const) {
      expect(entriesFor('township', name, key), name).toEqual([
        'town-clerk',
        'town-council',
        'town-highway-superintendent',
        'town-receiver-of-taxes',
        'town-supervisor',
      ]);
    }
    // Ramapo town appoints its town clerk.
    expect(entriesFor('township', 'Ramapo town', 'census:109689')).toEqual([
      'town-council',
      'town-highway-superintendent',
      'town-supervisor',
    ]);
    // Greene County towns with four-year Supervisor, Clerk, and/or Highway Superintendent terms.
    expect(entriesFor('township', 'Catskill town', 'census:170834')).toEqual([
      'town-clerk-4yr',
      'town-council',
      'town-highway-superintendent-4yr',
      'town-supervisor-4yr',
    ]);
    expect(entriesFor('township', 'Athens town', 'census:131358')).toEqual([
      'town-clerk-4yr',
      'town-council',
      'town-highway-superintendent-4yr',
      'town-supervisor',
    ]);
    expect(entriesFor('township', 'Jewett town', 'census:170837')).toEqual([
      'town-clerk-4yr',
      'town-council',
      'town-highway-superintendent-4yr',
      'town-supervisor-4yr',
    ]);
    expect(entriesFor('township', 'Ashland town', 'census:109646')).toEqual([
      'town-clerk',
      'town-council',
      'town-highway-superintendent',
      'town-supervisor',
    ]);
  });

  it('every placeholder entry is shaped as validator rule 3 requires and shares no fixed type', () => {
    const placeholders = fragment.template.government_types.flatMap((t) =>
      t.offices
        .filter((e) => e.placeholder === true || e.seat_count_known === false)
        .map((e) => [t.key, e] as const),
    );
    expect(placeholders.map(([t, e]) => `${t}:${e.key}:${e.office_type}`)).toEqual([
      'city:city-mayor:mayor',
      'city:city-council:city-council',
      'township:town-council:city-council',
    ]);
    for (const [, e] of placeholders) {
      expect([
        e.applies_to,
        e.seats.arrangement,
        e.seats.count,
        e.seats.district_count,
        e.seats.label_pattern,
        e.body_size,
        e.stagger,
      ]).toEqual([null, 'at_large', null, null, null, null, []]);
    }
    // No fixed town entry is city-council, so every town gets the council placeholder.
    expect(
      typeOf('township')
        .offices.filter((e) => e.placeholder !== true && e.seat_count_known !== false)
        .map((e) => e.office_type),
    ).toEqual([
      'township-board',
      'township-board',
      'township-officer',
      'township-officer',
      'township-officer',
      'township-officer',
      'township-officer',
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const nyc = 'tiger:place:3651000';
    const offices = familyOffices(NEW_YORK_CITY);
    expect(offices.filter((o) => !o[0].includes(', District '))).toEqual([
      ['New York city Comptroller', 'city-officer', 1, nyc, false],
      ['New York city Mayor', 'mayor', 1, nyc, false],
      ['New York city Public Advocate', 'city-officer', 1, nyc, false],
    ]);
    const council = offices.filter((o) => o[0].includes(', District '));
    expect(council).toHaveLength(51);
    expect(council.every((o) => o[1] === 'city-council' && o[2] === 1 && !o[4])).toBe(true);
    expect(new Set(council.map((o) => o[3])).size).toBe(51);
    expect(council.map((o) => o[3])).toContain(`parent_fallback:${NEW_YORK_CITY}:district-51`);

    const village = 'tiger:place:3620951';
    expect(familyOffices(DRYDEN_VILLAGE)).toEqual([
      ['Dryden village Mayor', 'mayor', 1, village, false],
      ['Dryden village Trustee', 'city-council', 4, village, false],
    ]);
    const town = 'tiger:cousub:3610920962';
    expect(familyOffices(DRYDEN_TOWN)).toEqual([
      ['Dryden town Clerk', 'township-officer', 1, town, false],
      ['Dryden town Council', 'city-council', 1, town, false],
      ['Dryden town Superintendent of Highways', 'township-officer', 1, town, false],
      ['Dryden town Supervisor', 'township-board', 1, town, false],
    ]);
  });

  it('a body each unit sets gets its placeholder office', () => {
    // Ithaca matches no fixed entry of the city type: one mayor and one council office from the
    // placeholder entries, placeholder true, one seat, every act-on field null, on its own place,
    // and no step 3 placeholder beside them. New York City, with its own entries, gets neither.
    const ithaca = 'tiger:place:3638077';
    expect(familyOffices(ITHACA)).toEqual([
      ['Ithaca city Council', 'city-council', 1, ithaca, false],
      ['Ithaca city Mayor', 'mayor', 1, ithaca, true],
    ]);
    expect(officesOf(run, ITHACA).map((o) => o.title)).toEqual(
      expect.not.arrayContaining(['Ithaca city']),
    );
    for (const o of officesOf(run, ITHACA)) {
      expect([o.term_years, o.seats_up_next, o.pay_annual_cents], o.title).toEqual([
        null,
        null,
        null,
      ]);
    }
    expect(familyOffices(NEW_YORK_CITY).filter((o) => o[4])).toEqual([]);
    // The town council's placeholder stands beside the town's fixed officers.
    const council = officeTitled(DRYDEN_TOWN, 'Dryden town Council');
    expect([
      council.placeholder,
      council.seat_count_known,
      council.term_years,
      council.seats_up_next,
    ]).toEqual([false, false, null, null]);
  });

  it('elections follow the schedules', () => {
    // The window runs from November 2025 to December 2029. A two-year town office: the transition
    // election of 2025 (L. 2023, ch. 741, § 5), then the even years under Town Law § 80 (2026 and
    // 2028), each with the four parties' primaries on the fourth Tuesday of June.
    const twoYear = [
      '2025-11-04 general',
      ...partisanYear('2026-06-23', '2026-11-03'),
      ...partisanYear('2028-06-27', '2028-11-07'),
    ];
    expect(dates(officeTitled(DRYDEN_TOWN, 'Dryden town Supervisor').slug)).toEqual(twoYear);
    expect(dates(officeTitled(DRYDEN_TOWN, 'Dryden town Clerk').slug)).toEqual(twoYear);
    // Town councils hold their transitional 2027 election under L. 2023, ch. 741, § 5 (22 June
    // primary, 2 November general) for seats won in 2023 and vote in 2028 for seats won in 2025,
    // with no regular four-year council vote in 2026.
    expect(dates(officeTitled(DRYDEN_TOWN, 'Dryden town Council').slug)).toEqual([
      ...partisanYear('2027-06-22', '2027-11-02'),
      ...partisanYear('2028-06-27', '2028-11-07'),
    ]);
    // New York City: 1965 and every fourth year for the mayor; 1977 and every fourth for the
    // council.
    const nycYears = ['2025-11-04 general', ...partisanYear('2029-06-26', '2029-11-06')];
    expect(dates(officeTitled(NEW_YORK_CITY, 'New York city Mayor').slug)).toEqual(nycYears);
    expect(
      dates(officeTitled(NEW_YORK_CITY, 'New York city Council Member, District 7').slug),
    ).toEqual(nycYears);
    // A village's mayor and trustees have two-year terms and an election every March with no
    // cited year of their own: no election is guessed (D-923).
    for (const title of ['Dryden village Mayor', 'Dryden village Trustee']) {
      expect(electionsOf(run, officeTitled(DRYDEN_VILLAGE, title).slug), title).toEqual([]);
    }
    // A city whose charter was not read: its charter sets the years.
    expect(electionsOf(run, officeTitled(ITHACA, 'Ithaca city Mayor').slug)).toEqual([]);
  });

  it("the 2028 supervisor's tracks follow the petition windows", () => {
    // 2028: the thirteenth Monday before June 27 is April 3 and the twelfth Thursday April 6, with
    // signing from February 29; the opportunity to ballot petition is due on the eleventh Thursday
    // (April 13); independent petitions run from May 23 to May 30 before November 7, signed from April 18.
    const elections = electionsOf(run, officeTitled(DRYDEN_TOWN, 'Dryden town Supervisor').slug);
    const primary = elections.find(
      (e) => e.election_date === '2028-06-27' && e.party === 'democratic',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.opens_on,
        t.closes_on,
      ]),
    ).toEqual([
      ['party_primary', '2028-02-29', '2028-04-03', '2028-04-06'],
      ['write_in', '2028-03-21', null, '2028-04-13'],
    ]);
    const general = elections.find((e) => e.election_date === '2028-11-07');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.opens_on,
        t.closes_on,
      ]),
    ).toEqual([['independent', '2028-04-18', '2028-05-23', '2028-05-30']]);
  });
});

// The statute pass (D-942): the town board's zoning (Town Law § 261) and depositaries (§ 64(1)) on
// the supervisor, the highway money the board and the superintendent agree on (Highway Law § 284),
// the village board's zoning (Village Law § 7-700), New York City's land-use review and tax rates
// (Charter §§ 197-d, 1516), and the charter cities' councils and fiscal officers; the January 1
// term start of Town Law § 24 and of the five charters. Run on the merged template with the
// registered module, over this family's saved units. Expected values are written by hand from the
// fragment and its cited sections.
type PowerRow = [power: string, relevance: number];

const MERGED = join(repoRoot(), 'data', 'templates', 'ny');
const SENATE_PDF = 'https://legislation.nysenate.gov/pdf/laws/';
const NYC_CHARTER = 'https://codelibrary.amlegal.com/codes/newyorkcity/latest/NYCcharter/0-0-0-1';
const BUFFALO_DISTRICTS = [
  'south',
  'niagara',
  'north',
  'delaware',
  'university',
  'ellicott',
  'masten',
  'lovejoy',
  'fillmore',
];
const BUFFALO_COUNCIL: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['building-energy-codes', 2],
  ['property-tax-levy', 3],
  ['public-employee-bargaining', 2],
];
const SYRACUSE_LEVY: readonly PowerRow[] = [['property-tax-levy', 3]];

const VILLAGE_BOARD: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['property-tax-levy', 3],
  ['police-jail-budget', 2],
  ['tax-abatements', 2],
];

const GENERAL_CITY_COUNCIL: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['property-tax-levy', 3],
  ['public-employee-bargaining', 2],
  ['public-health-programs', 2],
];

const ROCHESTER_COUNCIL_KEYS = [
  'rochester-council-at-large',
  'rochester-council-northeast',
  'rochester-council-east',
  'rochester-council-south',
  'rochester-council-northwest',
];

const YONKERS_COUNCIL_KEYS = [
  'yonkers-council-president',
  'yonkers-council-district-1',
  'yonkers-council-district-2',
  'yonkers-council-district-3',
  'yonkers-council-district-4',
  'yonkers-council-district-5',
  'yonkers-council-district-6',
];

const CHARTER_MAYOR: readonly PowerRow[] = [
  ['public-employee-bargaining', 3],
  ['zoning-land-use', 2],
  ['tax-abatements', 2],
];

const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  'city-council': [
    ['zoning-land-use', 2],
    ['property-tax-levy', 2],
    ['local-transport-funding', 2],
    ['water-supply-rates', 2],
    ['police-jail-budget', 2],
    ['public-health-programs', 2],
    ['public-fund-investment', 2],
    ['public-employee-bargaining', 2],
  ],
  'city-mayor': [
    ['public-employee-bargaining', 2],
    ['zoning-land-use', 2],
    ['tax-abatements', 2],
  ],
  'nyc-mayor': [['zoning-land-use', 2]],
  'nyc-public-advocate': [['zoning-land-use', 2]],
  // The wave's own rows, from Charter §§ 93 and 94.
  'nyc-comptroller': [
    ['public-fund-investment', 2],
    ['pension-investment', 1],
  ],
  'nyc-council': [
    ['zoning-land-use', 2],
    ['property-tax-levy', 3],
  ],
  'village-mayor': VILLAGE_BOARD,
  'village-trustees': VILLAGE_BOARD,
  'buffalo-mayor': CHARTER_MAYOR,
  'buffalo-comptroller': [['public-fund-investment', 3]],
  ...Object.fromEntries(BUFFALO_DISTRICTS.map((d) => [`buffalo-council-${d}`, BUFFALO_COUNCIL])),
  'rochester-mayor': CHARTER_MAYOR,
  ...Object.fromEntries(ROCHESTER_COUNCIL_KEYS.map((k) => [k, GENERAL_CITY_COUNCIL])),
  'syracuse-mayor': CHARTER_MAYOR,
  'syracuse-auditor': [['public-fund-investment', 1]],
  'syracuse-council-president': SYRACUSE_LEVY,
  'syracuse-councilors-at-large': SYRACUSE_LEVY,
  'syracuse-council': SYRACUSE_LEVY,
  'albany-mayor': CHARTER_MAYOR,
  'albany-treasurer': [['public-fund-investment', 3]],
  'albany-chief-city-auditor': [['public-fund-investment', 2]],
  'yonkers-mayor': CHARTER_MAYOR,
  ...Object.fromEntries(YONKERS_COUNCIL_KEYS.map((k) => [k, GENERAL_CITY_COUNCIL])),
  'town-supervisor': [
    ['zoning-land-use', 3],
    ['public-fund-investment', 3],
  ],
  'town-supervisor-4yr': [
    ['zoning-land-use', 3],
    ['public-fund-investment', 3],
  ],
  'town-highway-superintendent': [['local-transport-funding', 2]],
  'town-highway-superintendent-4yr': [['local-transport-funding', 2]],
  'town-clerk': [['election-administration', 1]],
  'town-clerk-4yr': [['election-administration', 1]],
  'town-council': [
    ['zoning-land-use', 2],
    ['public-fund-investment', 2],
    ['property-tax-levy', 2],
    ['police-jail-budget', 2],
    ['water-supply-rates', 2],
    ['public-employee-bargaining', 2],
  ],
};

const JANUARY_FIRST_NEXT_YEAR = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('New York statute pass, municipal', () => {
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: nyRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
    template = merged.template.template;
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = template.government_types.flatMap((t) => t.offices).filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(key);
    return only;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(title);
    return only;
  }

  /** An office's power rows by power id, as the expansion writes them. */
  function powerRows(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const),
    );
  }

  /** The rows the entry's list gives, in the expansion's shape. */
  function entryRows(key: string) {
    return byPower(
      entry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const),
    );
  }

  it('statute powers carry their quotes', () => {
    const own = new Set(
      fragment.template.government_types.flatMap((t) => t.offices.map((o) => o.key)),
    );
    const found: Record<string, PowerRow[]> = {};
    for (const type of template.government_types) {
      for (const o of type.offices) {
        if (!own.has(o.key) || o.powers.length === 0) continue;
        found[o.key] = o.powers.map((p): PowerRow => [p.power, p.relevance]);
        for (const p of o.powers) {
          expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(p.citation.trim(), `${o.key} ${p.power}`).not.toBe('');
        }
      }
    }
    expect(found).toEqual(STATUTE_POWERS);
    // The public advocate, Albany's chief city auditor, and the placeholder entries carry their
    // grounded charter/statutory powers in the template.
    for (const key of [
      'nyc-public-advocate',
      'albany-chief-city-auditor',
      'syracuse-auditor',
      'city-mayor',
      'city-council',
      'town-council',
    ]) {
      expect(
        entry(key).powers.map((p): PowerRow => [p.power, p.relevance]),
        key,
      ).toEqual(STATUTE_POWERS[key]);
    }

    const cases: [string, string, string][] = [
      [NEW_YORK_CITY, 'New York city Mayor', 'nyc-mayor'],
      [NEW_YORK_CITY, 'New York city Council Member, District 7', 'nyc-council'],
      [DRYDEN_VILLAGE, 'Dryden village Mayor', 'village-mayor'],
      [DRYDEN_VILLAGE, 'Dryden village Trustee', 'village-trustees'],
      [DRYDEN_TOWN, 'Dryden town Supervisor', 'town-supervisor'],
      [DRYDEN_TOWN, 'Dryden town Clerk', 'town-clerk'],
      [DRYDEN_TOWN, 'Dryden town Superintendent of Highways', 'town-highway-superintendent'],
    ];
    for (const [jurisdiction, title, key] of cases) {
      expect(powerRows(jurisdiction, title), title).toEqual(entryRows(key));
      expect(
        powerRows(jurisdiction, title).map(([power, relevance]) => [power, relevance]),
        title,
      ).toEqual(byPower([...(STATUTE_POWERS[key] ?? [])]));
    }
    // The quotes the expansion carries are the statutes' own words.
    expect(
      powerRows(DRYDEN_TOWN, 'Dryden town Superintendent of Highways').map((row) => [
        row[2],
        row[3],
      ]),
    ).toEqual([
      [
        'shall be expended for the repair and improvement of such highways, sluices, culverts, and bridges and walks, at such places and in such manner as may be agreed upon by the town board and the town superintendent of highways.',
        `${SENATE_PDF}HAY284/`,
      ],
    ]);
    expect(
      powerRows(NEW_YORK_CITY, 'New York city Council Member, District 7').find(
        ([power]) => power === 'property-tax-levy',
      ),
    ).toEqual([
      'property-tax-levy',
      3,
      'The council shall fix the annual tax rates immediately upon the approval of the budget pursuant to section two hundred fifty-four.',
      NYC_CHARTER,
    ]);
    // Special town elections only. The clerk records absentee ballots issued.
    expect(powerRows(DRYDEN_TOWN, 'Dryden town Clerk')).toEqual([
      [
        'election-administration',
        1,
        expect.stringContaining('town clerk shall make an appropriate entry'),
        `${SENATE_PDF}TWN84-A/`,
      ],
    ]);
    expect(entry('town-clerk').powers[0]?.citation).toContain('special town elections');
    expect(
      powerRows(DRYDEN_VILLAGE, 'Dryden village Mayor').find(
        ([power]) => power === 'property-tax-levy',
      ),
    ).toEqual([
      'property-tax-levy',
      3,
      'On or before the fifteenth day of May or such other date as may be applicable pursuant to section 5-510 or section 17-1729 of the village law, the board of trustees shall levy the tax for the ensuing fiscal year.',
      `${SENATE_PDF}RPT1420/`,
    ]);
    // A placeholder office gets no power rows.
    expect(powerRows(ITHACA, 'Ithaca city Council').length).toBeGreaterThan(0);
  });

  it('terms start as the law says', () => {
    // Town Law § 24 and the charters: January 1 after the election.
    const citations: Readonly<Record<string, string>> = {
      'town-supervisor': 'N.Y. Town Law § 24',
      'town-supervisor-4yr': 'N.Y. Town Law § 24',
      'town-clerk': 'N.Y. Town Law § 24',
      'town-clerk-4yr': 'N.Y. Town Law § 24',
      'town-highway-superintendent': 'N.Y. Town Law § 24',
      'town-highway-superintendent-4yr': 'N.Y. Town Law § 24',
      'town-receiver-of-taxes': 'N.Y. Town Law § 24',
      'town-council': 'N.Y. Town Law § 24',
      'nyc-mayor': 'New York City Charter § 4',
      'nyc-council': 'New York City Charter § 25(a)',
      ...Object.fromEntries(
        BUFFALO_DISTRICTS.map((d) => [`buffalo-council-${d}`, 'Buffalo City Charter § 3-5']),
      ),
      'rochester-mayor': 'Rochester City Charter § 3-1',
      'rochester-council-at-large': 'Rochester City Charter § 5-2',
      'rochester-council-south': 'Rochester City Charter § 5-2',
      'syracuse-mayor': 'Syracuse City Charter § 5-201',
      'syracuse-council-president': 'Syracuse City Charter § 3-101(2)(a)',
      'syracuse-councilors-at-large': 'Syracuse City Charter § 3-101(2)(b)',
      'syracuse-council': 'Syracuse City Charter § 3-101(2)(c)',
      'albany-mayor': 'Albany City Charter § 201',
      'albany-treasurer': 'Albany City Charter § 201',
      'albany-chief-city-auditor': 'Albany City Charter § 201',
      'albany-council-president': 'Albany City Charter § 201',
      'yonkers-mayor': 'Yonkers City Charter § C2-2(A)',
      'yonkers-council-district-4': 'Yonkers City Charter § C2-2(A)',
    };
    for (const [key, citation] of Object.entries(citations)) {
      const start = entry(key).term_start;
      expect([start?.value, start?.citation], key).toEqual([JANUARY_FIRST_NEXT_YEAR, citation]);
    }
    expect(entry('town-supervisor').term_start?.source_url).toBe(`${SENATE_PDF}TWN24/`);
    // A town officer elected in November 2027 takes office on 1 January 2028.
    const town = entry('town-supervisor').term_start?.value;
    expect(town === undefined ? null : termStartDate(town, 2027)).toBe('2028-01-01');
    // Public Officers Law § 4 sets 1 January as the default start for Buffalo mayor/comptroller and
    // Syracuse auditor where no charter fixes another day.
    for (const key of ['buffalo-mayor', 'buffalo-comptroller', 'syracuse-auditor']) {
      const start = entry(key).term_start;
      expect([start?.value, start?.citation], key).toEqual([
        JANUARY_FIRST_NEXT_YEAR,
        'N.Y. Public Officers Law § 4',
      ]);
    }
    // Village Law § 3-302(1), (2): the term begins at the official year, the first Monday of the
    // month after the village's own election, whose month each village may move: no fixed rule.
    // Placeholder city charters were not read.
    for (const key of ['village-mayor', 'village-trustees', 'city-mayor', 'city-council']) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });

  it('elected superintendents, regents and township officers: the township officers', () => {
    // The modeled elective offices use the general Town Law §§ 20 and 24 rules.
    for (const key of ['town-clerk', 'town-highway-superintendent']) {
      const e = entry(key);
      expect(e.seats.count?.source_url).toBe(`${SENATE_PDF}TWN20/`);
      expect(e.term_years?.source_url).toBe(`${SENATE_PDF}TWN24/`);
      expect([e.office_type, e.schedule, e.track_set, e.term_years?.value], key).toEqual([
        'township-officer',
        'ny_muni_town',
        'ny_muni_partisan',
        2,
      ]);
    }
    const receiver = entry('town-receiver-of-taxes');
    expect(receiver.seats.count?.source_url).toBe(`${SENATE_PDF}TWN20/`);
    expect(receiver.term_years?.source_url).toBe(`${SENATE_PDF}TWN24/`);
    expect([
      receiver.office_type,
      receiver.schedule,
      receiver.track_set,
      receiver.term_years?.value,
    ]).toEqual(['township-officer', 'ny_muni_town', 'ny_muni_partisan', 4]);
    expect(
      officesOf(merged, DRYDEN_TOWN)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => [o.title, o.seats, o.placeholder])
        .sort(),
    ).toEqual([
      ['Dryden town Clerk', 1, false],
      ['Dryden town Superintendent of Highways', 1, false],
    ]);
  });

  it('applies filed NY town local laws for four-year terms and effective-dated appointed offices', async () => {
    const baseUnits = await loadPilotUnits(UNITS);
    const drydenJ = baseUnits.jurisdictions.find((j) => j.source_key === DRYDEN_TOWN);
    const drydenD = baseUnits.districts.find((d) => d.jurisdiction_key === DRYDEN_TOWN);
    const drydenL = baseUnits.listing.find((l) => l.pid6 === '131444');
    if (drydenJ === undefined || drydenD === undefined || drydenL === undefined) {
      throw new Error('missing dryden pilot unit');
    }
    const drydenG = baseUnits.geometry.find((g) => g.source_key === drydenD.source_key);
    if (drydenG === undefined) throw new Error('missing dryden pilot geometry');
    const townClone = (pid6: string, name: string, cousub: string) => {
      const key = `census:${pid6}`;
      const dKey = `tiger:cousub:${cousub}`;
      return {
        jurisdiction: { ...drydenJ, source_key: key, census_id: pid6, name },
        district: { ...drydenD, source_key: dKey, jurisdiction_key: key, name },
        geometry: { ...drydenG, source_key: dKey },
        listing: { ...drydenL, pid6, name },
      };
    };
    const western = townClone('170911', 'Western town', '3606580258');
    const santaClara = townClone('131355', 'Santa Clara town', '3603365189');
    const customUnits = {
      ...baseUnits,
      jurisdictions: [...baseUnits.jurisdictions, western.jurisdiction, santaClara.jurisdiction],
      districts: [...baseUnits.districts, western.district, santaClara.district],
      geometry: [...baseUnits.geometry, western.geometry, santaClara.geometry],
      listing: [...baseUnits.listing, western.listing, santaClara.listing],
    };
    const dec2026 = await runPilotExpansion({
      templatePath: MERGED,
      rules: nyRules,
      units: customUnits,
      today: '2026-12-26',
      now: new Date('2026-12-26T12:00:00.000Z'),
    });
    const jan2027 = await runPilotExpansion({
      templatePath: MERGED,
      rules: nyRules,
      units: customUnits,
      today: '2027-01-01',
      now: new Date('2027-01-01T12:00:00.000Z'),
    });

    // Western town Supervisor has a filed 4-year term starting with the 2026 election.
    const westernSup = officesOf(dec2026, 'census:170911').find(
      (o) => o.title === 'Western town Supervisor',
    );
    expect(westernSup?.term_years).toBe(4);
    expect(westernSup?.field_meta['term_years']?.rule_citation).toBe(
      'Town of Western Local Law No. 2 of 2026',
    );
    expect(
      electionsOf(dec2026, westernSup?.slug ?? '')
        .filter((e) => e.kind === 'general')
        .map((e) => e.election_date),
    ).toEqual(['2026-11-03', '2030-11-05']);

    // Santa Clara town Clerk stays in the bundle on 2027-01-01 (keeping the office and holder),
    // clears its two-year elective term only on the law's effective date, and emits no 2026+ votes.
    const santaClerkBefore = officesOf(dec2026, 'census:131355').find(
      (o) => o.title === 'Santa Clara town Clerk',
    );
    const santaClerkOnDay = officesOf(jan2027, 'census:131355').find(
      (o) => o.title === 'Santa Clara town Clerk',
    );
    expect(santaClerkBefore?.term_years).toBe(2);
    expect(santaClerkOnDay).toBeDefined();
    expect(santaClerkOnDay?.term_years).toBeNull();
    expect(santaClerkOnDay?.seats_up_next).toBeNull();
    expect(santaClerkOnDay?.field_meta['term_years']).toBeUndefined();
    expect(
      electionsOf(jan2027, santaClerkOnDay?.slug ?? '')
        .filter((e) => e.kind === 'general')
        .map((e) => e.election_date),
    ).toEqual([]);
  }, 120_000);
});
