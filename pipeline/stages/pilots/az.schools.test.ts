// Arizona's school and education boards fragment (D-950): checked alone, merged into the fragment
// template with the family's rules part, its entries read against A.R.S. 15-393, 15-421, 15-424,
// 15-427, 15-448, 15-1441 and 15-1442 and Const. art. 5, § 1 and art. 12, § 3, and expanded over
// the captured units of Greenlee, Maricopa and Pima counties (Blue Elementary, Kyrene Elementary,
// Tempe Union High School, Mesa Unified, the East Valley Institute of Technology, the Maricopa
// County Regional School District, the Maricopa and Pima community college districts, and the
// Greenlee and Maricopa county superintendents of schools). Only this family's entries are
// asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { azRules } from '@citizenrun/rules/states/az';
import { azSchoolsPart } from '@citizenrun/rules/states/az/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { PowerEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'az', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'az', 'schools');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

const MARICOPA = 'census:160815';
const GREENLEE = 'census:160814';
const MESA = 'census:177952'; // 03 - ELEMENTARY AND SECONDARY
const TEMPE_UNION = 'census:115678'; // 02 - SECONDARY ONLY
const KYRENE = 'census:115669'; // 01 - ELEMENTARY ONLY
const BLUE = 'census:115662'; // 06 - NON-OPERATING
const MARICOPA_COLLEGE = 'census:100315'; // 04 - POST-SECONDARY
const PIMA_COLLEGE = 'census:122817'; // 04 - POST-SECONDARY
const EVIT = 'census:188128'; // 05 - SPECIAL OR VOCATIONAL EDUCATION
const MARICOPA_REGIONAL = 'census:119228'; // 03, a dependent district of the county

let fragment: FragmentTemplate;
let run: PilotRun;
let tmp: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks.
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
    state: 'AZ',
    holidays: (year) => ({ state: 'AZ', year, holidays: federalHolidays(year) }),
    parts: [azSchoolsPart, stubbedSectionsPart(template, azSchoolsPart)],
  });
}

type OwnEntry = {
  readonly key: string;
  readonly office_type: string;
  readonly applies_to: { readonly name_pattern: string | null } | null;
  readonly seats: {
    readonly arrangement: string;
    readonly count: { readonly value: number } | null;
    readonly district_count: { readonly value: number } | null;
    readonly label_pattern: string | null;
  };
  readonly stagger: readonly unknown[];
  readonly term_years: { readonly value: number } | null;
  readonly schedule: string;
  readonly track_set: string;
  readonly elected_in_part?: { readonly value: true };
};

type OwnFragment = {
  readonly government_types: readonly {
    readonly key: string;
    readonly kind?: string;
    readonly school_levels?: readonly string[] | null;
    readonly offices: readonly OwnEntry[];
  }[];
};

async function own(): Promise<OwnFragment> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as OwnFragment;
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'az-schools-'));
  const templatePath = join(tmp, 'az.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composed(fragment.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function unitOffices(key: string) {
  return officesOf(run, key).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function elections(key: string, title?: string) {
  const office = officesOf(run, key).find((o) => title === undefined || o.title === title);
  if (office === undefined) {
    throw new Error(`no office of ${key}`);
  }
  return electionsOf(run, office.slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
    ...tracksOf(run, e.source_key).map((t) => [
      t.track,
      t.opens_on,
      t.closes_on,
      t.closes_time,
      t.petition_due,
    ]),
  ]);
}

describe('AZ school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'AZ' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the ids the part exports', async () => {
    const offices = [
      ...(await own()).government_types.flatMap((type) => type.offices),
      ...fragment.template.statewide,
    ];
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...azSchoolsPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...azSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template merges with the part', () => {
    expect(fragment.stubbed).not.toContain('statewide');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.school_levels, type.elected.value, type.offices.length]),
    ).toEqual([
      ['elementary-school-district', ['01 - ELEMENTARY ONLY'], true, 1],
      ['union-high-school-district', ['02 - SECONDARY ONLY'], true, 1],
      ['unified-school-district', ['03 - ELEMENTARY AND SECONDARY'], true, 1],
      ['community-college-district', ['04 - POST-SECONDARY'], true, 16],
      ['career-technical-education-district', ['05 - SPECIAL OR VOCATIONAL EDUCATION'], true, 1],
      ['non-operating-school-district', ['06 - NON-OPERATING'], true, 1],
    ]);
    const rules = composed(fragment.template);
    for (const id of azSchoolsPart.schedules) {
      expect(rules.schedules).toContain(id);
    }
    for (const id of azSchoolsPart.trackSets) {
      expect(rules.trackSets).toContain(id);
    }
  });

  it('school boards by statute: three members, five for union high and unified districts', async () => {
    const dependent =
      '^(?!.*(Accommodation|Regional School District|Regional Special Services|Special Services|Special Education Program))';
    expect(
      (await own()).government_types.map((type) =>
        type.offices.map((o) => [
          type.key,
          o.key,
          o.office_type,
          o.seats.arrangement,
          o.seats.count?.value ?? null,
          o.seats.district_count?.value ?? null,
          o.seats.label_pattern,
          o.applies_to?.name_pattern ?? null,
          o.term_years?.value ?? null,
          o.elected_in_part?.value ?? false,
        ]),
      ),
    ).toEqual([
      // 15-421(A): three members; 15-424(B): four years, elected in part (15-424(C)).
      [
        [
          'elementary-school-district',
          'elementary-school-board',
          'school-board',
          'at_large',
          3,
          null,
          null,
          dependent,
          4,
          true,
        ],
      ],
      // 15-421(B)(2): five members; 15-427(B): four years.
      [
        [
          'union-high-school-district',
          'union-high-school-board',
          'school-board',
          'at_large',
          5,
          null,
          null,
          dependent,
          4,
          true,
        ],
      ],
      // 15-448(E): five members for unified school districts; 15-424(B): four years.
      [
        [
          'unified-school-district',
          'unified-school-board',
          'school-board',
          'at_large',
          5,
          null,
          null,
          dependent,
          4,
          true,
        ],
      ],
      // 15-1441(A), (C), (I): five precincts, six-year terms (including 13 verified staggered
      // precinct entries for six districts); Maricopa's four-year terms and two members at large.
      [
        [
          'community-college-district',
          'college-precinct-board',
          'community-college-board',
          'by_district',
          null,
          5,
          'Precinct {n}',
          '^(?!Maricopa County Community College District$)',
          6,
          false,
        ],
        ...[
          'college-precinct-1-2026',
          'college-precinct-1-2028',
          'college-precinct-1-2030',
          'college-precinct-2-2026',
          'college-precinct-2-2028',
          'college-precinct-3-2026',
          'college-precinct-3-2028',
          'college-precinct-3-2030',
          'college-precinct-4-2026',
          'college-precinct-4-2030',
          'college-precinct-5-2026',
          'college-precinct-5-2028',
          'college-precinct-5-2030',
        ].map((key) => [
          'community-college-district',
          key,
          'community-college-board',
          'at_large',
          1,
          null,
          null,
          null,
          6,
          false,
        ]),
        [
          'community-college-district',
          'maricopa-college-precinct-board',
          'community-college-board',
          'by_district',
          null,
          5,
          'Precinct {n}',
          '^Maricopa County Community College District$',
          4,
          false,
        ],
        [
          'community-college-district',
          'maricopa-college-at-large-board',
          'community-college-board',
          'at_large',
          2,
          null,
          null,
          '^Maricopa County Community College District$',
          4,
          false,
        ],
      ],
      // 15-393(A): five members from single member districts.
      [
        [
          'career-technical-education-district',
          'cte-district-board',
          'school-board',
          'by_district',
          null,
          5,
          'District {n}',
          dependent,
          4,
          false,
        ],
      ],
      [
        [
          'non-operating-school-district',
          'non-operating-school-board',
          'school-board',
          'at_large',
          3,
          null,
          null,
          null,
          4,
          true,
        ],
      ],
      // The county superintendent of schools, an extension of the counties family's county type.
      [
        [
          'county',
          'county-school-superintendent',
          'school-superintendent',
          'at_large',
          1,
          null,
          null,
          null,
          4,
          false,
        ],
      ],
    ]);
  });

  it('six Arizona community college districts carry verified six-year precinct election cycles (30 seats)', async () => {
    const collegeType = (await own()).government_types.find(
      (t) => t.key === 'community-college-district',
    );
    const offices = collegeType?.offices ?? [];
    const expected: Readonly<Record<string, readonly number[]>> = {
      'census:209981': [2020, 2020, 2020, 2024, 2024], // Arizona Western (2026/2032, 2026/2032, 2026/2032, 2030, 2030)
      'census:183741': [2022, 2020, 2020, 2024, 2024], // Eastern Arizona (2028, 2026/2032, 2026/2032, 2030, 2030)
      'census:177971': [2020, 2022, 2024, 2020, 2022], // Northland Pioneer (2026/2032, 2028, 2030, 2026/2032, 2028)
      'census:177994': [2024, 2022, 2024, 2020, 2020], // Yavapai (2030, 2028, 2030, 2026/2032, 2026/2032)
      'census:191941': [2020, 2022, 2022, 2020, 2020], // Coconino (2026/2032, 2028, 2028, 2026/2032, 2026/2032)
      'census:177940': [2020, 2022, 2024, 2020, 2024], // Cochise (2026/2032, 2028, 2030, 2026/2032, 2030)
    };
    let totalSeats = 0;
    for (const [unitKey, firstYears] of Object.entries(expected)) {
      const matched = offices.filter((o) => {
        const applies = o.applies_to as { readonly unit_keys?: readonly string[] } | null;
        return applies?.unit_keys?.includes(unitKey) ?? false;
      });
      expect(matched, unitKey).toHaveLength(5);
      const byPrecinct = matched.map((o) => {
        const stag = o.stagger as readonly { readonly every: number; readonly first: number }[];
        expect(stag, `${unitKey} ${o.key}`).toHaveLength(1);
        expect(stag[0]?.every, `${unitKey} ${o.key}`).toBe(6);
        return stag[0]?.first ?? 0;
      });
      expect(byPrecinct, unitKey).toEqual(firstYears);
      totalSeats += matched.length;
    }
    expect(totalSeats).toBe(30);
  });

  it('the Superintendent of Public Instruction is a statewide entry with its position item', () => {
    // Const. art. 5, § 1(A): an executive officer elected for four years from the 1970 election.
    expect(
      fragment.template.statewide.map((e) => [
        e.key,
        e.office_type,
        e.schedule,
        e.track_set,
        e.wikidata_position,
        e.roster_url,
        e.stagger,
      ]),
    ).toEqual([
      [
        'superintendent-of-public-instruction',
        'state-education-board',
        'az_school_partisan',
        'az_school_partisan',
        'Q28100161',
        null,
        [{ group: 'A', seats: 1, every: 4, first: 2022 }],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const byDistrict = (name: string, unit: string, label: string, type: string) =>
      Array.from({ length: 5 }, (_, i) => [
        `${name} Governing Board, ${label} ${String(i + 1)}`,
        type,
        1,
        false,
        `parent_fallback:${unit}:${label.toLowerCase()}-${String(i + 1)}`,
      ]);
    expect(unitOffices(KYRENE)).toEqual([
      [
        'Kyrene Elementary District Governing Board',
        'school-board',
        3,
        false,
        'tiger:elsd:0404230',
      ],
    ]);
    expect(unitOffices(TEMPE_UNION)).toEqual([
      [
        'Tempe Union High School District Governing Board',
        'school-board',
        5,
        false,
        'tiger:scsd:0408340',
      ],
    ]);
    // Unified school districts have five governing board members under A.R.S. § 15-448(E).
    expect(unitOffices(MESA)).toEqual([
      ['Mesa Unified District Governing Board', 'school-board', 5, false, 'tiger:unsd:0404970'],
    ]);
    expect(unitOffices(BLUE)).toEqual([
      ['Blue Elementary District Governing Board', 'school-board', 3, false, 'tiger:elsd:0401230'],
    ]);
    // A career technical education district: five members by single member district, each a
    // district that falls back to the unit's area until it is drawn.
    expect(unitOffices(EVIT)).toEqual(
      byDistrict('East Valley Institute of Technology District', EVIT, 'District', 'school-board'),
    );
    expect(unitOffices(PIMA_COLLEGE)).toEqual(
      byDistrict(
        'Pima County Community College District',
        PIMA_COLLEGE,
        'Precinct',
        'community-college-board',
      ),
    );
    expect(unitOffices(MARICOPA_COLLEGE)).toEqual([
      [
        'Maricopa County Community College District Governing Board, At Large',
        'community-college-board',
        2,
        false,
        `county_approx:${MARICOPA_COLLEGE}`,
      ],
      ...byDistrict(
        'Maricopa County Community College District',
        MARICOPA_COLLEGE,
        'Precinct',
        'community-college-board',
      ),
    ]);
    // A county regional district has no board of its own: PIPE-expand step 3's placeholder.
    expect(unitOffices(MARICOPA_REGIONAL)).toEqual([
      [
        'Maricopa County Regional School District',
        'school-board',
        1,
        true,
        `parent_fallback:${MARICOPA_REGIONAL}:all`,
      ],
    ]);
    expect(unitOffices(MARICOPA)).toEqual([
      [
        'Maricopa County School Superintendent',
        'school-superintendent',
        1,
        false,
        'tiger:county:04013',
      ],
    ]);
    expect(unitOffices(GREENLEE)).toEqual([
      [
        'Greenlee County School Superintendent',
        'school-superintendent',
        1,
        false,
        'tiger:county:04011',
      ],
    ]);
    expect(unitOffices('state:AZ')).toEqual([
      ['Superintendent of Public Instruction', 'state-education-board', 1, false, 'tiger:state:04'],
    ]);
  });

  it('the Maricopa at-large seats are up in turn', () => {
    // Group A from 2012 and group B from 2014, every four years: the B seat in 2026, the A seat in
    // 2028.
    const [atLarge] = officesOf(run, MARICOPA_COLLEGE);
    expect([atLarge?.title, atLarge?.seats_up_next]).toEqual([
      'Maricopa County Community College District Governing Board, At Large',
      1,
    ]);
  });

  it('elections follow the schedules', () => {
    // Boards are elected in part at each even-year general (D-993 item 1): 3 November 2026 and 7
    // November 2028. The nomination paper from the 150th day (a Saturday, as it falls) to the
    // 120th (a Monday); the write-in paper of a cancelable election by the 106th (a Monday).
    const boardElections = [
      [
        '2026-11-03',
        'general',
        null,
        ['nonpartisan', '2026-06-06', '2026-07-06', '17:00', '2026-07-06'],
        ['write_in', '2026-06-06', '2026-07-20', '17:00', null],
      ],
      [
        '2028-11-07',
        'general',
        null,
        ['nonpartisan', '2028-06-10', '2028-07-10', '17:00', '2028-07-10'],
        ['write_in', '2028-06-10', '2028-07-24', '17:00', null],
      ],
    ];
    for (const unit of [KYRENE, TEMPE_UNION, MESA, BLUE]) {
      expect(elections(unit), unit).toEqual(boardElections);
    }
    expect(
      elections(
        MARICOPA_COLLEGE,
        'Maricopa County Community College District Governing Board, At Large',
      ),
    ).toEqual(boardElections);
    // A member by district or precinct serves a full term with no stated year: none is known (D-923).
    expect(elections(EVIT)).toEqual([]);
    expect(elections(PIMA_COLLEGE)).toEqual([]);
    // The county superintendents in 2028 (group A from 2024): the primaries on the second to last
    // Tuesday in July (18 July), the window from the Monday after Saturday 19 February (21
    // February is Washington's Birthday, so 22 February) to Monday 20 March; write-ins by Friday
    // 19 May and Friday 8 September.
    const primary2028 = (party: string) => [
      '2028-07-18',
      'primary',
      party,
      ['party_primary', '2028-02-22', '2028-03-20', '17:00', '2028-03-20'],
      ['write_in', '2028-02-22', '2028-05-19', '17:00', null],
    ];
    const county2028 = [
      primary2028('democratic'),
      primary2028('green'),
      primary2028('libertarian'),
      primary2028('no_labels'),
      primary2028('republican'),
      [
        '2028-11-07',
        'general',
        null,
        ['independent', '2028-02-22', '2028-03-20', '17:00', '2028-03-20'],
        ['write_in', '2028-06-12', '2028-09-08', '17:00', null],
      ],
    ];
    expect(elections(MARICOPA)).toEqual(county2028);
    expect(elections(GREENLEE)).toEqual(county2028);
    // The Superintendent of Public Instruction in 2026 (group A from 2022).
    const primary2026 = (party: string) => [
      '2026-07-21',
      'primary',
      party,
      ['party_primary', '2026-02-23', '2026-03-23', '17:00', '2026-03-23'],
      ['write_in', '2026-02-23', '2026-05-22', '17:00', null],
    ];
    const primary2030 = (party: string) => [
      '2030-07-23',
      'primary',
      party,
      ['party_primary', '2030-02-25', '2030-03-25', '17:00', '2030-03-25'],
      ['write_in', '2030-02-25', '2030-05-24', '17:00', null],
    ];
    expect(elections('state:AZ')).toEqual([
      primary2026('democratic'),
      primary2026('green'),
      primary2026('libertarian'),
      primary2026('no_labels'),
      primary2026('republican'),
      [
        '2026-11-03',
        'general',
        null,
        ['independent', '2026-02-23', '2026-03-23', '17:00', '2026-03-23'],
        ['write_in', '2026-06-08', '2026-09-04', '17:00', null],
      ],
      primary2030('democratic'),
      primary2030('green'),
      primary2030('libertarian'),
      primary2030('no_labels'),
      primary2030('republican'),
      [
        '2030-11-05',
        'general',
        null,
        ['independent', '2030-02-25', '2030-03-25', '17:00', '2030-03-25'],
        ['write_in', '2030-06-10', '2030-09-06', '17:00', null],
      ],
    ]);
    // A dependent district's placeholder has no elections.
    expect(elections(MARICOPA_REGIONAL)).toEqual([]);
  });
});

// The statute pass (D-942): the merged template, data/templates/az/ composed from every family's
// fragment, expanded with the registered module over this family's saved units. Every expected
// value is written by hand from the fragment and the cited sections.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'az');
const ARS_15 = 'https://www.azleg.gov/ars/15';

type PowerRow = readonly [string, number, string | null, string | null];

/** A school district governing board: A.R.S. 15-341(A)(1), 15-991(B) and 15-502(A). */
const BOARD_POWERS: readonly PowerRow[] = [
  [
    'school-governance',
    3,
    `${ARS_15}/00341.htm`,
    'Prescribe and enforce policies and procedures to govern the schools that are not inconsistent with the laws or rules prescribed by the state board of education.',
  ],
  [
    'property-tax-levy',
    2,
    `${ARS_15}/00991.htm`,
    'The county school superintendent must prepare and file with the governing board of each school district in the county and the property tax oversight commission on or before July 25 of each year a written estimate of the amount of monies required by each school district for the ensuing school year based on the proposed budget adopted by each school district governing board.',
  ],
  [
    'public-employee-bargaining',
    3,
    `${ARS_15}/00502.htm`,
    'The governing board at any time may employ and fix the salaries and benefits of employees necessary for the succeeding year.',
  ],
];

/** A career technical education district board: its management, courses and salaries (15-393(A)). */
const CTE_SENTENCE =
  'The management and control of a career technical education district are vested in the career technical education district governing board, including the content and quality of the courses offered by the district, the quality of teachers who provide instruction on behalf of the district, the salaries of teachers who provide instruction on behalf of the district and the reimbursement of other entities for the facilities used by the district.';
const CTE_POWERS: readonly PowerRow[] = [
  ['school-governance', 3, `${ARS_15}/00393.htm`, CTE_SENTENCE],
  ['public-employee-bargaining', 3, `${ARS_15}/00393.htm`, CTE_SENTENCE],
];

/** A community college district board: 15-1445(1), 15-1461.01(A)(4) and 15-1444(A)(7). */
const COLLEGE_POWERS: readonly PowerRow[] = [
  [
    'school-governance',
    3,
    `${ARS_15}/01445.htm`,
    'Adopt policies for the government of the community colleges under its jurisdiction.',
  ],
  [
    'property-tax-levy',
    3,
    `${ARS_15}/01461-01.htm`,
    'The district board shall consider a motion to levy the increased property taxes by roll call vote.',
  ],
  [
    'public-employee-bargaining',
    3,
    `${ARS_15}/01444.htm`,
    'Determine the salaries of persons it appoints and employs.',
  ],
];

/** The county school superintendent shares the special school district elections (15-302(A)(8)). */
const COUNTY_SUPERINTENDENT_POWERS: readonly PowerRow[] = [
  [
    'election-administration',
    2,
    `${ARS_15}/00302.htm`,
    'Be responsible, in cooperation with the school district governing boards and the board of supervisors, for all special school district elections.',
  ],
];

/** The Superintendent of Public Instruction is one of the bodies of Const. art. 11, § 2. */
const STATE_SUPERINTENDENT_POWERS: readonly PowerRow[] = [
  [
    'state-education-policy',
    2,
    'https://www.azleg.gov/const/11/2.htm',
    'The general conduct and supervision of the public school system shall be vested in a state board of education, a state superintendent of public instruction, county school superintendents, and such governing boards for the state institutions as may be provided by law.',
  ],
];

const BOARD_ENTRIES: readonly (readonly [string, string])[] = [
  ['elementary-school-district', 'elementary-school-board'],
  ['union-high-school-district', 'union-high-school-board'],
  ['unified-school-district', 'unified-school-board'],
  ['non-operating-school-district', 'non-operating-school-board'],
];
const CTE_ENTRY = ['career-technical-education-district', 'cte-district-board'] as const;
const COLLEGE_KEYS = [
  'college-precinct-board',
  'college-precinct-1-2026',
  'college-precinct-1-2028',
  'college-precinct-1-2030',
  'college-precinct-2-2026',
  'college-precinct-2-2028',
  'college-precinct-3-2026',
  'college-precinct-3-2028',
  'college-precinct-3-2030',
  'college-precinct-4-2026',
  'college-precinct-4-2030',
  'college-precinct-5-2026',
  'college-precinct-5-2028',
  'college-precinct-5-2030',
  'maricopa-college-precinct-board',
  'maricopa-college-at-large-board',
] as const;

function byPowerId(a: PowerRow, b: PowerRow): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

describe('Arizona statute pass, school', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: azRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedEntry(ownerKey: string, key: string) {
    const entry = templateOfficeEntries(merged.template.template).find(
      (e) => e.ownerKey === ownerKey && e.entry.key === key,
    )?.entry;
    if (entry === undefined) {
      throw new Error(`no entry ${ownerKey}/${key}`);
    }
    return entry;
  }

  function stateSuperintendent() {
    const entry = merged.template.template.statewide.find(
      (e) => e.key === 'superintendent-of-public-instruction',
    );
    if (entry === undefined) {
      throw new Error('no Superintendent of Public Instruction');
    }
    return entry;
  }

  function mergedOffices(jurisdictionKey: string, officeType: string) {
    return merged.expand.offices.filter(
      (o) => o.jurisdiction_key === jurisdictionKey && o.office_type_id === officeType,
    );
  }

  function mergedOffice(jurisdictionKey: string, officeType: string) {
    const found = mergedOffices(jurisdictionKey, officeType);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(
        `expected one ${officeType} of ${jurisdictionKey}, got ${String(found.length)}`,
      );
    }
    return office;
  }

  function powerRows(slug: string): PowerRow[] {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote])
      .sort(byPowerId);
  }

  function entryPowers(entry: { readonly powers: readonly PowerEntry[] }): PowerRow[] {
    return entry.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.quote]);
  }

  it('statute powers carry their quotes', () => {
    for (const [type, key] of BOARD_ENTRIES) {
      expect(entryPowers(mergedEntry(type, key)), key).toEqual(BOARD_POWERS);
    }
    expect(entryPowers(mergedEntry(...CTE_ENTRY))).toEqual(CTE_POWERS);
    for (const key of COLLEGE_KEYS) {
      expect(entryPowers(mergedEntry('community-college-district', key)), key).toEqual(
        COLLEGE_POWERS,
      );
    }
    expect(entryPowers(mergedEntry('county', 'county-school-superintendent'))).toEqual(
      COUNTY_SUPERINTENDENT_POWERS,
    );
    expect(entryPowers(stateSuperintendent())).toEqual(STATE_SUPERINTENDENT_POWERS);

    // The expansion writes them with their quotes and sources, in place of the type's national
    // defaults (school-tax-abatements is not carried).
    for (const unit of [KYRENE, TEMPE_UNION, MESA, BLUE]) {
      expect(powerRows(mergedOffice(unit, 'school-board').slug), unit).toEqual(
        [...BOARD_POWERS].sort(byPowerId),
      );
    }
    const cte = mergedOffices(EVIT, 'school-board');
    expect(cte).toHaveLength(5);
    for (const office of cte) {
      expect(powerRows(office.slug), office.title).toEqual([...CTE_POWERS].sort(byPowerId));
    }
    const colleges = [
      ...mergedOffices(PIMA_COLLEGE, 'community-college-board'),
      ...mergedOffices(MARICOPA_COLLEGE, 'community-college-board'),
    ];
    expect(colleges).toHaveLength(11);
    for (const office of colleges) {
      expect(powerRows(office.slug), office.title).toEqual([...COLLEGE_POWERS].sort(byPowerId));
    }
    for (const county of [MARICOPA, GREENLEE]) {
      expect(powerRows(mergedOffice(county, 'school-superintendent').slug), county).toEqual(
        COUNTY_SUPERINTENDENT_POWERS,
      );
    }
    expect(powerRows(mergedOffice('state:AZ', 'state-education-board').slug)).toEqual(
      STATE_SUPERINTENDENT_POWERS,
    );
  });

  it('a dependent district has no board and no powers', () => {
    // A county regional district is the step 3 placeholder (15-308(A)), with no office_powers rows.
    const placeholder = mergedOffice(MARICOPA_REGIONAL, 'school-board');
    expect(placeholder.placeholder).toBe(true);
    expect(powerRows(placeholder.slug)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // 15-424(B): four years from 1 January next following the election, for every school district
    // board and, through 15-393(C)(5), the career technical education district boards.
    const board = {
      value: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      source_url: `${ARS_15}/00424.htm`,
      quote:
        "Except as provided in subsection C of this section and sections 15-429 and 15-430, the term of office for each member shall be four years from January 1 next following the member's election.",
      citation: 'A.R.S. § 15-424(B)',
    };
    for (const [type, key] of [...BOARD_ENTRIES, CTE_ENTRY]) {
      expect(mergedEntry(type, key).term_start, key).toEqual(board);
    }
    // The county superintendent: Const. art. 12, § 3, 1 January next after the election.
    const county = mergedEntry('county', 'county-school-superintendent').term_start;
    expect([county?.value, county?.source_url, county?.citation]).toEqual([
      { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      'https://www.azleg.gov/const/12/3.htm',
      'Ariz. Const. art. 12, § 3',
    ]);
    // The Superintendent of Public Instruction: Const. art. 5, § 1(A), the first Monday of January
    // next after the general election.
    const state = stateSuperintendent().term_start;
    expect([state?.value, state?.source_url, state?.citation]).toEqual([
      { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
      'https://www.azleg.gov/const/5/1.htm',
      'Ariz. Const. art. 5, § 1(A)',
    ]);
    // A board member elected on 3 November 2026 takes office on 1 January 2027, the county
    // superintendent elected in 2028 on 1 January 2029, and the state superintendent elected in
    // 2026 on Monday 4 January 2027.
    expect(termStartDate(board.value, 2026)).toBe('2027-01-01');
    expect(county === null ? null : termStartDate(county.value, 2028)).toBe('2029-01-01');
    expect(state === null ? null : termStartDate(state.value, 2026)).toBe('2027-01-04');
    // No section read fixes when a community college board member's term begins (15-1441, 15-1443).
    for (const key of COLLEGE_KEYS) {
      expect(mergedEntry('community-college-district', key).term_start, key).toBeNull();
    }
  });

  it('school and college board pay is not known yet', () => {
    // Title 15 fixes no compensation and no ceiling for a board member (15-342(5) and 15-1406(B)
    // allow only travel reimbursement): each entry marks pay as local, and the expanded office pay
    // columns stay null.
    for (const [type, key] of [
      ...BOARD_ENTRIES,
      CTE_ENTRY,
      ...COLLEGE_KEYS.map((k) => ['community-college-district', k] as const),
    ]) {
      expect(mergedEntry(type, key).pay, key).toEqual({ local: true });
    }
    const offices = [
      ...mergedOffices(KYRENE, 'school-board'),
      ...mergedOffices(PIMA_COLLEGE, 'community-college-board'),
    ];
    expect(offices).toHaveLength(6);
    for (const office of offices) {
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_max_cents, office.pay_max_period],
        office.title,
      ).toEqual([null, null, null, null]);
    }
  });

  it('elected superintendents, and no elected regents', () => {
    for (const [county, name, salary] of [
      [MARICOPA, 'Maricopa', 9_660_000],
      [GREENLEE, 'Greenlee', 8_380_000],
    ] as const) {
      const office = mergedOffice(county, 'school-superintendent');
      expect(office.pay_annual_cents).toBe(salary);
      expect([office.title, office.seats]).toEqual([`${name} County School Superintendent`, 1]);
    }
    const state = mergedOffice('state:AZ', 'state-education-board');
    expect([state.title, state.seats]).toEqual(['Superintendent of Public Instruction', 1]);
    // The regents are appointed (Const. art. 11, § 5), as are the district superintendents
    // (15-503(A)(1)).
    expect(merged.expand.offices.filter((o) => o.office_type_id === 'university-regent')).toEqual(
      [],
    );
  });
});
