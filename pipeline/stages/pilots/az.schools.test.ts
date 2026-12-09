// Arizona's school and education boards fragment (D-950): checked alone, merged into the fragment
// template with the family's rules part, its entries read against A.R.S. 15-393, 15-421, 15-424,
// 15-427, 15-1441 and 15-1442 and Const. art. 5, § 1 and art. 12, § 3, and expanded over the
// captured units of Greenlee, Maricopa and Pima counties (Blue Elementary, Kyrene Elementary,
// Tempe Union High School, Mesa Unified, the East Valley Institute of Technology, the Maricopa
// County Regional School District, the Maricopa and Pima community college districts, and the
// Greenlee and Maricopa county superintendents of schools). Only this family's entries are
// asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { azSchoolsPart } from '@citizenrun/rules/states/az/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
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
      ['community-college-district', ['04 - POST-SECONDARY'], true, 3],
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

  it('school boards by statute: three members, five for a union high school district', async () => {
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
      [
        [
          'unified-school-district',
          'unified-school-board',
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
      // 15-1441(A), (C), (I): five precincts, six-year terms; Maricopa's four-year terms and two
      // members at large.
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
    // Mesa's board is on the statute's default: a five-member board is a local exception left to
    // notices.
    expect(unitOffices(MESA)).toEqual([
      ['Mesa Unified District Governing Board', 'school-board', 3, false, 'tiger:unsd:0404970'],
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
    ]);
    // A dependent district's placeholder has no elections.
    expect(elections(MARICOPA_REGIONAL)).toEqual([]);
  });
});
