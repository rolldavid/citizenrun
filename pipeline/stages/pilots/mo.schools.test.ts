// Missouri's school and education boards fragment (D-950): checked alone, and expanded over saved
// units of Jackson County, St. Louis city, St. Charles County and St. Louis County (`metro`) and of
// Pemiscot County (`pemiscot`) with the family's rules part. Every expected value below is written
// by hand from the fragment, the saved units and the cited sections, never computed by the code
// under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { moRules } from '@citizenrun/rules/states/mo';
import { moSchoolsPart } from '@citizenrun/rules/states/mo/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { PowerEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mo', 'schools.yaml');
const FIXTURES = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mo', 'schools');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'board-of-education',
  'board-of-education-kansas-city-at-large',
  'board-of-education-kansas-city-subdistrict',
  'board-of-education-st-louis-city',
  'board-of-education-independence',
  'board-of-education-st-charles-county',
  'board-of-trustees',
  'board-of-trustees-subdistricts',
  'special-board-of-education',
]);

const KANSAS_CITY = 'census:180420'; // Kansas City 33 School District (Jackson)
const INDEPENDENCE = 'census:108063'; // Independence 30 School District (Jackson)
const LEES_SUMMIT = 'census:188352'; // Lee's Summit R-VII School District (Jackson)
const METROPOLITAN = 'census:210523'; // Metropolitan Community Colleges (Jackson)
const ST_LOUIS_CITY = 'census:180485'; // St. Louis City School District
const ST_LOUIS_CC = 'census:180486'; // St. Louis Community College (St. Louis city)
const FRANCIS_HOWELL = 'census:180473'; // Francis Howell R-III School District (St. Charles)
const ST_CHARLES_CC = 'census:129988'; // St. Charles Community College (St. Charles)
const ST_LOUIS_SSD = 'census:203381'; // Special School District of St. Louis County
const PEMISCOT_SSD = 'census:210542'; // Pemiscot County Special School District
const PEMISCOT_R3 = 'census:203370'; // Pemiscot County R-III School District (elementary only)

let fragment: FragmentTemplate;
let metro: PilotRun;
let pemiscot: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, rules: StateRulesPart): StateRulesPart {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const { entry } of templateOfficeEntries(template)) {
    schedules.add(entry.schedule);
    trackSets.add(entry.track_set);
  }
  for (const chamber of template.legislature) {
    schedules.add(chamber.schedule);
    trackSets.add(chamber.track_set);
  }
  for (const federal of [template.federal.us_house, template.federal.us_senate]) {
    schedules.add(federal.schedule);
    trackSets.add(federal.track_set);
  }
  return {
    family: 'stubbed-sections',
    schedules: [...schedules].filter((id) => !rules.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !rules.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

function composed(template: StateTemplate): StateRules {
  return composeStateRules({
    state: 'MO',
    holidays: (year) => ({ state: 'MO', year, holidays: federalHolidays(year) }),
    parts: [moSchoolsPart, stubbedSectionsPart(template, moSchoolsPart)],
  });
}

async function expand(folder: string): Promise<PilotRun> {
  const templatePath = join(scratch, 'mo.yaml');
  await writeFile(templatePath, fragment.text);
  return runPilotExpansion({
    templatePath,
    rules: composed(fragment.template),
    units: await loadPilotUnits(join(FIXTURES, folder)),
    today: TODAY,
    now: NOW,
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  scratch = await mkdtemp(join(tmpdir(), 'mo-schools-'));
  metro = await expand('metro');
  pemiscot = await expand('pemiscot');
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

type Row = readonly [string | null, string, string, number, boolean, string];

/** A unit's offices of this family (or with no key: a unit placeholder), sorted by title. */
function own(run: PilotRun, key: string): readonly Row[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .map((o) => ({ o, k: templateKey.get(o.slug) ?? null }))
    .filter(({ k }) => k === null || OWN_KEYS.has(k))
    .map(({ o, k }): Row => [k, o.office_type_id, o.title, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0));
}

function officeTitled(run: PilotRun, title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

/** [date, kind, party, [track, opens, closes, hour]...] of an office's elections. */
function elections(run: PilotRun, title: string) {
  return electionsOf(run, officeTitled(run, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
    tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
  ]);
}

const DECLARATION_2026 = ['nonpartisan', '2025-12-09', '2025-12-30', '17:00'];
const WRITE_IN_2026 = ['write_in', null, '2026-03-27', '17:00'];
const APRIL_ELECTIONS = [
  ['2026-04-07', 'general', null, [DECLARATION_2026, WRITE_IN_2026]],
  [
    '2027-04-06',
    'general',
    null,
    [
      ['nonpartisan', '2026-12-15', '2027-01-05', '17:00'],
      ['write_in', null, '2027-03-26', '17:00'],
    ],
  ],
  [
    '2028-04-04',
    'general',
    null,
    [
      ['nonpartisan', '2027-12-14', '2028-01-04', '17:00'],
      ['write_in', null, '2028-03-24', '17:00'],
    ],
  ],
  [
    '2029-04-03',
    'general',
    null,
    [
      ['nonpartisan', '2028-12-12', '2029-01-02', '17:00'],
      ['write_in', null, '2029-03-23', '17:00'],
    ],
  ],
];

describe('MO school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'MO' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the ids the part exports', async () => {
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as {
      government_types: readonly { offices: readonly { schedule: string; track_set: string }[] }[];
    };
    const offices = mine.government_types.flatMap((type) => type.offices);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...moSchoolsPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...moSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(
      fragment.template.government_types.map((type) => [type.key, type.elected.value]),
    ).toEqual(
      expect.arrayContaining([
        ['school-district', true],
        ['community-college-district', true],
        ['special-school-district', true],
      ]),
    );
  });

  it('each saved unit expands to its offices', () => {
    expect(own(metro, LEES_SUMMIT)).toEqual([
      [
        'board-of-education',
        'school-board',
        "Lee's Summit R-VII School District Board of Education",
        7,
        false,
        'tiger:unsd:2918300',
      ],
    ]);
    expect(own(pemiscot, PEMISCOT_R3)).toEqual([
      [
        'board-of-education',
        'school-board',
        'Pemiscot County R-III School District Board of Education',
        7,
        false,
        'tiger:elsd:2923790',
      ],
    ]);
    expect(own(metro, INDEPENDENCE)).toEqual([
      [
        'board-of-education-independence',
        'school-board',
        'Independence 30 School District Board of Education',
        7,
        false,
        'tiger:unsd:2915480',
      ],
    ]);
    expect(own(metro, FRANCIS_HOWELL)).toEqual([
      [
        'board-of-education-st-charles-county',
        'school-board',
        'Francis Howell R-III School District Board of Education',
        7,
        false,
        'tiger:unsd:2928950',
      ],
    ]);
    expect(own(pemiscot, PEMISCOT_SSD)).toEqual([
      [
        'special-board-of-education',
        'school-board',
        'Pemiscot Co Special Sch Dist Board of Education',
        7,
        false,
        'county_approx:census:210542',
      ],
    ]);
    expect(own(metro, ST_CHARLES_CC)).toEqual([
      [
        'board-of-trustees',
        'community-college-board',
        'St Charles Co Cmty College Board of Trustees',
        6,
        false,
        'county_approx:census:129988',
      ],
    ]);
  });

  it('subdistrict seats sit on their parent fallbacks', () => {
    // Kansas City 33: two at large on the district, one from each of five subdistricts
    // (RSMo 162.492.2); St. Louis City: one from each of seven subdistricts (RSMo 162.601.7).
    const kansasCity = own(metro, KANSAS_CITY);
    expect(kansasCity[0]).toEqual([
      'board-of-education-kansas-city-at-large',
      'school-board',
      'Kansas City 33 School District Board of Education (At Large)',
      2,
      false,
      'tiger:unsd:2916400',
    ]);
    expect(kansasCity.slice(1)).toEqual(
      [1, 2, 3, 4, 5].map((n) => [
        'board-of-education-kansas-city-subdistrict',
        'school-board',
        `Kansas City 33 School District Board of Education Subdistrict ${String(n)}`,
        1,
        false,
        `parent_fallback:census:180420:subdistrict-${String(n)}`,
      ]),
    );
    expect(own(metro, ST_LOUIS_CITY)).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n) => [
        'board-of-education-st-louis-city',
        'school-board',
        `St. Louis City School District Board of Education Subdistrict ${String(n)}`,
        1,
        false,
        `parent_fallback:census:180485:subdistrict-${String(n)}`,
      ]),
    );
  });

  it('a body each unit sets gets its placeholder office', () => {
    // The two community college districts that elect from subdistricts of their own plans get the
    // placeholder entry's office, one seat, and no unit placeholder beside it (PIPE-expand step 2).
    for (const [key, title, district] of [
      [
        METROPOLITAN,
        'Metropolitan Community Colleges Board of Trustees',
        'county_approx:census:210523',
      ],
      [ST_LOUIS_CC, 'St.louis Community College Board of Trustees', 'county_approx:census:180486'],
    ] as const) {
      expect(own(metro, key), title).toEqual([
        ['board-of-trustees-subdistricts', 'community-college-board', title, 1, true, district],
      ]);
      const office = officeTitled(metro, title);
      expect(office.term_years, title).toBeNull();
      expect(office.body_size, title).toBeNull();
      expect(office.pay_annual_cents, title).toBeNull();
      expect(electionsOf(metro, office.slug), title).toEqual([]);
    }
    // A district on the at-large entry keeps its own office and no placeholder.
    expect(own(metro, ST_CHARLES_CC).map((row) => row[4])).toEqual([false]);
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // The special school district of St. Louis County has its board chosen by its governing
    // council (RSMo 162.867.2): no entry applies, and the unit gets one placeholder (PIPE-expand
    // step 3), with no election.
    expect(own(metro, ST_LOUIS_SSD)).toEqual([
      [null, 'school-board', 'St Louis Co Special Sch Dt', 1, true, 'county_approx:census:203381'],
    ]);
    expect(electionsOf(metro, officeTitled(metro, 'St Louis Co Special Sch Dt').slug)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Every April for a seven-director board and the Pemiscot special board (RSMo 115.121.3,
    // 162.291, 162.910), with the 2021 text's window for 2026 and the 2026 text's after it.
    expect(elections(metro, "Lee's Summit R-VII School District Board of Education")).toEqual(
      APRIL_ELECTIONS,
    );
    expect(elections(pemiscot, 'Pemiscot County R-III School District Board of Education')).toEqual(
      APRIL_ELECTIONS,
    );
    expect(elections(pemiscot, 'Pemiscot Co Special Sch Dist Board of Education')).toEqual(
      APRIL_ELECTIONS,
    );
    // St. Charles County: April 2026, then November 2028 (RSMo 162.082), filing from the sixteenth
    // Tuesday before it, 18 July, to the thirteenth, 8 August; write-in to Friday 27 October.
    expect(elections(metro, 'Francis Howell R-III School District Board of Education')).toEqual([
      ['2026-04-07', 'general', null, [DECLARATION_2026, WRITE_IN_2026]],
      [
        '2028-11-07',
        'general',
        null,
        [
          ['nonpartisan', '2028-07-18', '2028-08-08', '17:00'],
          ['write_in', null, '2028-10-27', '17:00'],
        ],
      ],
    ]);
    // No year is guessed where no cited text gives one (D-923), and Kansas City's day is its
    // charter's.
    for (const title of [
      'Independence 30 School District Board of Education',
      'St Charles Co Cmty College Board of Trustees',
      'Kansas City 33 School District Board of Education (At Large)',
      'Kansas City 33 School District Board of Education Subdistrict 1',
      'St. Louis City School District Board of Education Subdistrict 1',
    ]) {
      expect(elections(metro, title), title).toEqual([]);
    }
  });

  it('a board elected in part has no seats-up count', () => {
    for (const [run, title] of [
      [metro, "Lee's Summit R-VII School District Board of Education"],
      [metro, 'Francis Howell R-III School District Board of Education'],
      [pemiscot, 'Pemiscot Co Special Sch Dist Board of Education'],
    ] as const) {
      const office = officeTitled(run, title);
      expect(office.seats_up_next, title).toBeNull();
      expect(office.body_size, title).toBe(7);
      expect(office.placeholder, title).toBe(false);
    }
    expect(
      officeTitled(metro, "Lee's Summit R-VII School District Board of Education").term_years,
    ).toBe(3);
    expect(
      officeTitled(metro, 'Francis Howell R-III School District Board of Education').term_years,
    ).toBe(4);
  });
});

// The statute pass (D-942): the merged template, data/templates/mo/ composed from every family's
// fragment, expanded with the registered module over this family's saved units. Every expected
// value is written by hand from the fragment and the cited sections.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'mo');
const RSMO = 'https://revisor.mo.gov/main/OneSection.aspx?section=';

type PowerRow = readonly [string, number, string | null, string | null];

/** RSMo 99.820.2(1): the school boards appoint two members of a TIF commission, which advises. */
const TIF_POWER: PowerRow = [
  'school-tax-abatements',
  1,
  `${RSMO}99.820`,
  'In all municipalities two members shall be appointed by the school boards whose districts are included within the redevelopment plan or redevelopment area.',
];

/** Every board of a seven-director or urban district: RSMo 171.011, 164.011, 168.201, 165.051. */
const DISTRICT_POWERS: readonly PowerRow[] = [
  [
    'school-governance',
    3,
    `${RSMO}171.011`,
    'The school board of each school district in the state may make all needful rules and regulations for the organization, grading and government in the school district.',
  ],
  [
    'property-tax-levy',
    2,
    `${RSMO}164.011`,
    'The school board of each district annually shall prepare an estimate of the amount of money to be raised by taxation for the ensuing school year, the rate required to produce the amount, and the rate necessary to sustain the school or schools of the district for the ensuing school year, to meet principal and interest payments on the bonded debt of the district and to provide the funds to meet other legitimate district purposes.',
  ],
  [
    'public-employee-bargaining',
    2,
    `${RSMO}168.201`,
    'The board of education in all districts except metropolitan districts may employ and contract with a superintendent for a term not to exceed three years from the time of making the contract, and may employ such other servants and agents as it deems necessary, and prescribe their powers, duties, compensation and term of office or employment which shall not exceed three years.',
  ],
  TIF_POWER,
  [
    'public-fund-investment',
    3,
    `${RSMO}165.051`,
    "If any school district has money in the teachers', incidental, capital projects or debt service fund not needed within a reasonable period of time for the purpose for which the money was received, the school board in the district, if it deems it advisable, may invest the funds in either open time deposits or certificates of deposit",
  ],
];

/** The metropolitan district's board (St. Louis City): RSMo 162.621.1. */
const ST_LOUIS_CITY_POWERS: readonly PowerRow[] = [
  [
    'school-governance',
    3,
    `${RSMO}162.621`,
    'The board of education shall have general and supervising control, government and management of the public schools and public school property of the district in the city and shall exercise generally all powers in the administration of the public school system therein.',
  ],
  ['property-tax-levy', 2, `${RSMO}162.621`, 'Levy taxes authorized by law for school purposes;'],
  [
    'public-employee-bargaining',
    2,
    `${RSMO}162.621`,
    'It shall appoint the officers, agents and employees it deems necessary and proper and fix their compensation.',
  ],
  TIF_POWER,
  ['public-fund-investment', 3, `${RSMO}162.621`, 'Invest the funds of the district;'],
];

/** The special school district's board of not more than 100,000 persons: RSMo 162.855, 162.875. */
const SPECIAL_POWERS: readonly PowerRow[] = [
  [
    'school-governance',
    3,
    `${RSMO}162.855`,
    'Establish and operate programs for the education of handicapped and severely handicapped children residing in the district subject to rules and regulations of the state board of education',
  ],
  [
    'property-tax-levy',
    2,
    `${RSMO}162.875`,
    'may sue and be sued, levy and collect taxes within the limitations of the Constitution of Missouri',
  ],
];

/** Community college trustees: RSMo 178.770.2 and 178.860. */
const TRUSTEE_POWERS: readonly PowerRow[] = [
  [
    'property-tax-levy',
    2,
    `${RSMO}178.770`,
    'may sue and be sued, levy and collect taxes within the limitations of sections 178.770 to 178.890',
  ],
  [
    'public-employee-bargaining',
    2,
    `${RSMO}178.860`,
    'The board of trustees shall appoint the employees of the community college, define and assign their powers and duties and fix their compensation.',
  ],
];

const SEVEN_DIRECTOR_KEYS = [
  'board-of-education',
  'board-of-education-kansas-city-at-large',
  'board-of-education-kansas-city-subdistrict',
  'board-of-education-independence',
  'board-of-education-st-charles-county',
] as const;

function byPowerId(a: PowerRow, b: PowerRow): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

describe('Missouri statute pass, school', () => {
  let mergedMetro: PilotRun;
  let mergedPemiscot: PilotRun;

  beforeAll(async () => {
    mergedMetro = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: moRules,
      units: await loadPilotUnits(join(FIXTURES, 'metro')),
      today: TODAY,
      now: NOW,
    });
    mergedPemiscot = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: moRules,
      units: await loadPilotUnits(join(FIXTURES, 'pemiscot')),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedEntry(ownerKey: string, key: string) {
    const entry = templateOfficeEntries(mergedMetro.template.template).find(
      (e) => e.ownerKey === ownerKey && e.entry.key === key,
    )?.entry;
    if (entry === undefined) {
      throw new Error(`no entry ${ownerKey}/${key}`);
    }
    return entry;
  }

  function entryPowers(entry: { readonly powers: readonly PowerEntry[] }): PowerRow[] {
    return entry.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.quote]);
  }

  function powerRows(run: PilotRun, title: string): PowerRow[] {
    const slug = officeTitled(run, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote])
      .sort(byPowerId);
  }

  it('statute powers carry their quotes', () => {
    for (const key of SEVEN_DIRECTOR_KEYS) {
      expect(entryPowers(mergedEntry('school-district', key)), key).toEqual(DISTRICT_POWERS);
    }
    expect(entryPowers(mergedEntry('school-district', 'board-of-education-st-louis-city'))).toEqual(
      ST_LOUIS_CITY_POWERS,
    );
    expect(
      entryPowers(mergedEntry('special-school-district', 'special-board-of-education')),
    ).toEqual(SPECIAL_POWERS);
    for (const key of ['board-of-trustees', 'board-of-trustees-subdistricts']) {
      expect(entryPowers(mergedEntry('community-college-district', key)), key).toEqual(
        TRUSTEE_POWERS,
      );
    }
    // The expansion writes them with their quotes and sources, in place of the type's defaults.
    for (const title of [
      "Lee's Summit R-VII School District Board of Education",
      'Francis Howell R-III School District Board of Education',
      'Independence 30 School District Board of Education',
      'Kansas City 33 School District Board of Education (At Large)',
      'Kansas City 33 School District Board of Education Subdistrict 3',
    ]) {
      expect(powerRows(mergedMetro, title), title).toEqual([...DISTRICT_POWERS].sort(byPowerId));
    }
    expect(
      powerRows(mergedMetro, 'St. Louis City School District Board of Education Subdistrict 7'),
    ).toEqual([...ST_LOUIS_CITY_POWERS].sort(byPowerId));
    expect(powerRows(mergedMetro, 'St Charles Co Cmty College Board of Trustees')).toEqual(
      [...TRUSTEE_POWERS].sort(byPowerId),
    );
    expect(
      powerRows(mergedPemiscot, 'Pemiscot County R-III School District Board of Education'),
    ).toEqual([...DISTRICT_POWERS].sort(byPowerId));
    expect(powerRows(mergedPemiscot, 'Pemiscot Co Special Sch Dist Board of Education')).toEqual(
      [...SPECIAL_POWERS].sort(byPowerId),
    );
  });

  it('placeholder boards carry no power rows', () => {
    // The two subdistrict-plan community colleges (the placeholder entry, PIPE-expand step 2) and
    // the special school district of St. Louis County (no entry applies, step 3).
    for (const title of [
      'Metropolitan Community Colleges Board of Trustees',
      'St.louis Community College Board of Trustees',
      'St Louis Co Special Sch Dt',
    ]) {
      expect(officeTitled(mergedMetro, title).placeholder, title).toBe(true);
      expect(powerRows(mergedMetro, title), title).toEqual([]);
    }
  });

  it('school term starts follow RSMo 162.301.1 and 178.820.1 where statewide rules apply', () => {
    // Seven-director school boards qualify within 14 days of the April election (RSMo 162.301.1),
    // and community college trustees run to/from the first Tuesday in April (RSMo 178.820.1);
    // charter and special school districts stay null.
    const own = templateOfficeEntries(mergedMetro.template.template).filter((e) =>
      ['school-district', 'community-college-district', 'special-school-district'].includes(
        e.ownerKey,
      ),
    );
    expect(own).toHaveLength(9);
    for (const { entry } of own) {
      if (entry.key === 'board-of-education') {
        expect(entry.term_start?.value, entry.key).toEqual({
          kind: 'window',
          not_before: { kind: 'days_after_election', days: 0 },
          not_after: { kind: 'days_after_election', days: 14 },
        });
      } else if (entry.key === 'board-of-trustees') {
        expect(entry.term_start?.value, entry.key).toEqual({
          month: 4,
          day: null,
          nth_weekday: { n: 1, weekday: 'tue' },
          year_offset: 0,
        });
      } else {
        expect(entry.term_start, entry.key).toBeNull();
      }
    }
  });

  it('school and district pay and ceilings', () => {
    // RSMo 162.581.3 and 162.013: school district boards (metropolitan, seven-director, and
    // special school districts) serve without compensation; community college trustees' pay is
    // local. No ceiling is stored.
    expect(mergedEntry('school-district', 'board-of-education-st-louis-city').pay).toMatchObject({
      kind: 'none',
      amount_cents: 0,
      period: 'year',
      source_url: `${RSMO}162.581`,
      citation: 'RSMo 162.581.3',
    });
    const stLouis = officeTitled(
      mergedMetro,
      'St. Louis City School District Board of Education Subdistrict 1',
    );
    expect([
      stLouis.pay_kind,
      stLouis.pay_amount_cents,
      stLouis.pay_period,
      stLouis.pay_annual_cents,
      stLouis.pay_max_cents,
      stLouis.pay_max_period,
    ]).toEqual(['none', 0, 'year', 0, null, null]);
    for (const key of SEVEN_DIRECTOR_KEYS) {
      expect(mergedEntry('school-district', key).pay, key).toMatchObject({
        kind: 'none',
        amount_cents: 0,
        period: 'year',
        source_url: `${RSMO}162.013`,
        citation: 'RSMo § 162.013',
      });
    }
    expect(mergedEntry('community-college-district', 'board-of-trustees').pay).toEqual({
      local: true,
    });
    expect(mergedEntry('special-school-district', 'special-board-of-education').pay).toMatchObject({
      kind: 'none',
      amount_cents: 0,
      period: 'year',
      source_url: `${RSMO}162.013`,
      citation: 'RSMo § 162.013',
    });
    const leesSummit = officeTitled(
      mergedMetro,
      "Lee's Summit R-VII School District Board of Education",
    );
    expect([
      leesSummit.pay_kind,
      leesSummit.pay_amount_cents,
      leesSummit.pay_period,
      leesSummit.pay_annual_cents,
      leesSummit.pay_max_cents,
      leesSummit.pay_max_period,
    ]).toEqual(['none', 0, 'year', 0, null, null]);
    const stCharlesCc = officeTitled(mergedMetro, 'St Charles Co Cmty College Board of Trustees');
    expect([
      stCharlesCc.pay_kind,
      stCharlesCc.pay_amount_cents,
      stCharlesCc.pay_max_cents,
      stCharlesCc.pay_max_period,
    ]).toEqual([null, null, null, null]);
  });

  it('Missouri elects no superintendent, regent or state board', () => {
    // The State Board of Education and the curators are appointed by the governor (Const. art. IX,
    // secs. 2(a), 9(a)); the commissioner is appointed by the board (art. IX, sec. 2(b)); district
    // superintendents are employed by their boards (RSMo 168.201, 168.211).
    const types = ['school-superintendent', 'university-regent', 'state-education-board'];
    expect(
      templateOfficeEntries(mergedMetro.template.template)
        .filter((e) => types.includes(e.entry.office_type))
        .map((e) => e.entry.key),
    ).toEqual([]);
    for (const run of [mergedMetro, mergedPemiscot]) {
      expect(run.expand.offices.filter((o) => types.includes(o.office_type_id))).toEqual([]);
    }
  });

  it('marks April school and community college boards nonpartisan while holding St. Charles County and council-appointed boards', () => {
    for (const [run, title] of [
      [mergedMetro, "Lee's Summit R-VII School District Board of Education"],
      [mergedMetro, 'Independence 30 School District Board of Education'],
      [mergedPemiscot, 'Pemiscot County R-III School District Board of Education'],
      [mergedPemiscot, 'Pemiscot Co Special Sch Dist Board of Education'],
    ] as const) {
      const office = officeTitled(run, title);
      expect(office.partisan, title).toBe(false);
      expect(office.field_meta['partisan']?.rule_citation, title).toBe(
        'RSMo 115.341; RSMo 115.121.3',
      );
    }

    for (const title of [
      'St Charles Co Cmty College Board of Trustees',
      'Metropolitan Community Colleges Board of Trustees',
      'St.louis Community College Board of Trustees',
    ]) {
      const office = officeTitled(mergedMetro, title);
      expect(office.partisan, title).toBe(false);
      expect(office.field_meta['partisan']?.rule_citation, title).toBe(
        'RSMo 178.840.1; RSMo 115.341',
      );
    }

    // St. Charles County districts may print a party label from 2028 (RSMo 162.082.4), and St.
    // Louis County Special School District is chosen by a governing council (RSMo 162.867.2).
    for (const title of [
      'Francis Howell R-III School District Board of Education',
      'St Louis Co Special Sch Dt',
    ]) {
      const office = officeTitled(mergedMetro, title);
      expect(office.partisan, title).toBeNull();
      expect(office.field_meta['partisan'], title).toBeUndefined();
    }
  });
});
