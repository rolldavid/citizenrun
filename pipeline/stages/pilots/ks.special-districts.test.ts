// Kansas's special-district fragment (D-950, D-951): checked alone and expanded in process over
// saved special districts with the family's own rules part, before the folder is the state. The
// main folder holds one unit of most blocks and three districts no block classifies (Johnson,
// Shawnee, Lyon and Sedgwick counties); `others/` holds the industrial district, the Horsethief
// reservoir benefit district, a public wholesale water supply district, an irrigation district and
// a hospital district (Reno, Hodgeman, Linn and Mitchell counties). Every expected value below is
// worked by hand from the fragment, its cited sections and the saved listing rows, never computed
// by the code under test.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ksSpecialDistrictsPart } from '@citizenrun/rules/states/ks/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ks', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ks',
  'special-districts',
);

// The three blocks with offices, and the watershed district whose board each petition sizes.
const WATER_ONE = 'census:148355'; // 91 - WATER SUPPLY UTILITY, Johnson
const JOHNSON_CONSERVATION = 'census:148354'; // 88 - SOIL AND WATER CONSERVATION, Johnson
const AUBRY_CEMETERY = 'census:148353'; // 02 - CEMETERIES, Johnson
const CROSS_CREEK_WATERSHED = 'census:127493'; // 63 - FLOOD CONTROL, Shawnee
// One unit of each block whose board is elected by members, landowners or right holders, or is
// appointed or ex officio.
const NO_PUBLIC_BOARD = {
  'fire-benefit-district': 'census:214710', // Reading Fire Benefit District, Lyon
  'rural-water-district': 'census:127363', // Johnson Rural Water District 7
  'public-wholesale-water-supply-district': 'census:148402', // PWWSD 13, Linn (others/)
  'water-assurance-district': 'census:148733', // Kansas River WAD 1, Shawnee
  'groundwater-management-district': 'census:211338', // Equus Beds GMD 2, Sedgwick
  'irrigation-district': 'census:105167', // Glen Elder Irrigation District 8, Mitchell (others/)
  'housing-authority': 'census:192607', // Johnson County Housing Authority
  'regional-library-system': 'census:148359', // Northeast Kansas Library System, Johnson
  'riverfront-authority': 'census:220574', // Topeka-Shawnee County Riverfront Authority
  'industrial-district': 'census:127456', // Hutchinson Industrial District 1, Reno (others/)
  'municipal-energy-agency': 'census:127361', // Kansas Municipal Energy Agency, Johnson
  'airport-authority': 'census:148734', // Metropolitan Topeka Airport Authority, Shawnee
  'horsethief-reservoir-benefit-district': 'census:245189', // Hodgeman (others/)
} as const;
// And districts no block classifies: a drainage district, a gas agency, an improvement district
// and a hospital district.
const UNCLASSIFIED = {
  'census:190313': 'Merriam Drainage District', // 63 - FLOOD CONTROL, Johnson
  'census:213791': 'Kansas Municipal Gas Agency', // 93 - GAS SUPPLY UTILITY, Johnson
  'census:190337': 'Sherwood Improvement District', // 44 - HIGHWAYS, Shawnee
  'census:138433': 'Linn Bourbon Hospital District 1', // 40 - HOSPITALS, Linn (others/)
} as const;

const IN_OTHERS: ReadonlySet<string> = new Set([
  NO_PUBLIC_BOARD['public-wholesale-water-supply-district'],
  NO_PUBLIC_BOARD['irrigation-district'],
  NO_PUBLIC_BOARD['industrial-district'],
  NO_PUBLIC_BOARD['horsethief-reservoir-benefit-district'],
  'census:138433',
]);

const WATER_ONE_TITLE = 'Water District No. 1 of Johnson County Board Member';
const CONSERVATION_TITLE = 'Johnson County Conservation District Supervisor';
const CEMETERY_TITLE = 'Aubry Cemetery District Director';

let fragment: FragmentTemplate;
let main: PilotRun;
let others: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks.
 */
function stubbedSectionsPart(template: StateTemplate, part: StateRulesPart): StateRulesPart {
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
    schedules: [...schedules].filter((id) => !part.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !part.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  scratch = await mkdtemp(join(tmpdir(), 'ks-special-districts-'));
  const templatePath = join(scratch, 'ks.yaml');
  await writeFile(templatePath, fragment.text);
  const rules: StateRules = composeStateRules({
    state: 'KS',
    holidays: (year) => ({ state: 'KS', year, holidays: federalHolidays(year) }),
    parts: [ksSpecialDistrictsPart, stubbedSectionsPart(fragment.template, ksSpecialDistrictsPart)],
  });
  const expand = async (folder: string) =>
    runPilotExpansion({
      templatePath,
      rules,
      units: await loadPilotUnits(folder),
      today: TODAY,
      now: NOW,
    });
  main = await expand(FIXTURE);
  others = await expand(join(FIXTURE, 'others'));
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function runOf(key: string): PilotRun {
  return IN_OTHERS.has(key) ? others : main;
}

type Row = readonly [string, string, number, boolean, string];

function offices(key: string): readonly Row[] {
  return officesOf(runOf(key), key).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function officeTitled(title: string) {
  const found = main.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function elections(title: string): readonly (readonly [string, string, string | null])[] {
  return electionsOf(main, officeTitled(title).slug).map(
    (e) => [e.election_date, e.kind, e.party] as const,
  );
}

describe('Kansas special districts', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'special-districts',
      { officeTypeIds },
      { state: 'KS' },
    );
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', () => {
    const entries = fragment.template.special_districts.flatMap((b) => b.offices);
    expect(entries.map((o) => o.key)).toEqual([
      'johnson-county-water-district-board',
      'conservation-district-supervisors',
      'cemetery-district-directors',
    ]);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...ksSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...ksSpecialDistrictsPart.trackSets,
    ]);
    // D-321's order: fire, water (each statutory kind), hospital (no block), soil and water; then
    // the rest, largest unit count first.
    expect(fragment.template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['fire-benefit-district', false],
      ['johnson-county-water-district', true],
      ['rural-water-district', false],
      ['public-wholesale-water-supply-district', false],
      ['water-assurance-district', false],
      ['groundwater-management-district', false],
      ['irrigation-district', false],
      ['watershed-district', true],
      ['conservation-district', true],
      ['cemetery-district', true],
      ['housing-authority', false],
      ['regional-library-system', false],
      ['riverfront-authority', false],
      ['industrial-district', false],
      ['municipal-energy-agency', false],
      ['airport-authority', false],
      ['horsethief-reservoir-benefit-district', false],
    ]);
    for (const block of fragment.template.special_districts) {
      expect(block.elected.source_url, block.key).toMatch(
        /^https:\/\/www\.ksrevisor\.gov\/statutes\/chapters\/ch/,
      );
    }
  });

  it('a special district of each block gets its board', () => {
    // Water District No. 1 of Johnson County: seven members (K.S.A. 19-3505(b)); a conservation
    // district: five supervisors (K.S.A. 2-1907); a cemetery district: five directors
    // (K.S.A. 17-1337).
    expect(offices(WATER_ONE)).toEqual([
      [WATER_ONE_TITLE, 'water-district-board', 7, false, `county_approx:${WATER_ONE}`],
    ]);
    expect(offices(JOHNSON_CONSERVATION)).toEqual([
      [
        CONSERVATION_TITLE,
        'soil-water-conservation-board',
        5,
        false,
        `county_approx:${JOHNSON_CONSERVATION}`,
      ],
    ]);
    expect(offices(AUBRY_CEMETERY)).toEqual([
      [CEMETERY_TITLE, 'special-district-other', 5, false, `county_approx:${AUBRY_CEMETERY}`],
    ]);
    const water = officeTitled(WATER_ONE_TITLE);
    expect([water.body_size, water.term_years, water.partisan]).toEqual([7, 4, false]);
    const conservation = officeTitled(CONSERVATION_TITLE);
    expect([conservation.body_size, conservation.term_years, conservation.partisan]).toEqual([
      5,
      3,
      null,
    ]);
    const cemetery = officeTitled(CEMETERY_TITLE);
    expect([cemetery.body_size, cemetery.term_years, cemetery.partisan]).toEqual([5, 4, null]);
  });

  it('a watershed district gets the placeholder for its board', () => {
    // Elected by the district's qualified voters (K.S.A. 24-1211), but its petition sizes the
    // board (K.S.A. 24-1210): no entry, so the placeholder office of the unit.
    expect(offices(CROSS_CREEK_WATERSHED)).toEqual([
      [
        'Cross Creek Watershed Joint District 42',
        'special-district-other',
        1,
        true,
        `county_approx:${CROSS_CREEK_WATERSHED}`,
      ],
    ]);
  });

  it('a landowner, member or appointed district gets no office', () => {
    // Rural water districts' members, groundwater and irrigation districts' landowners and water
    // users, water assurance districts' right holders and the industrial district's owners elect
    // their boards; the other kinds are appointed or ex officio: no office, no placeholder.
    for (const [block, key] of Object.entries(NO_PUBLIC_BOARD)) {
      expect(offices(key), block).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    for (const [key, name] of Object.entries(UNCLASSIFIED)) {
      expect(offices(key), name).toEqual([
        [name, 'special-district-other', 1, true, `county_approx:${key}`],
      ]);
      const run = runOf(key);
      const placeholder = officesOf(run, key)[0];
      expect([placeholder?.term_years, placeholder?.partisan, placeholder?.seats_up_next]).toEqual([
        null,
        null,
        null,
      ]);
      expect(electionsOf(run, placeholder?.slug ?? ''), name).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 2026-12-14 (2025-11-09) to 1,095 days after
    // (2029-12-13). The water district board is elected on the Tuesday following the first Monday
    // in November of odd-numbered years: 2027 November 2 (positions 1, 2, 6 and 7, from 1991) and
    // 2029 November 6 (positions 3, 4 and 5, from 1993); November 4, 2025 is before the window.
    expect(elections(WATER_ONE_TITLE)).toEqual([
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(officeTitled(WATER_ONE_TITLE).seats_up_next).toBe(4);
    // The annual meetings have no fixed day: no election.
    expect(elections(CONSERVATION_TITLE)).toEqual([]);
    expect(elections(CEMETERY_TITLE)).toEqual([]);
    for (const key of Object.values(NO_PUBLIC_BOARD)) {
      const run = runOf(key);
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
  });

  it('the filing comes from the part', () => {
    // 2027: June 1 is a Tuesday, so the declaration is due by noon that day (K.S.A. 25-21a03(b));
    // the board has no primary and no opening day.
    const election = electionsOf(main, officeTitled(WATER_ONE_TITLE).slug).find(
      (e) => e.election_date === '2027-11-02',
    );
    expect(
      main.deadlines.tracks
        .filter((t) => t.election_key === election?.source_key)
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
    ).toEqual([['nonpartisan', null, '2027-06-01', '12:00']]);
  });
});
