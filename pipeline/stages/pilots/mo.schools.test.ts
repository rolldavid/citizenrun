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
import { moSchoolsPart } from '@citizenrun/rules/states/mo/schools';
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
