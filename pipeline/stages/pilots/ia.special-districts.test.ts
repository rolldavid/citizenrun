// Iowa's special-district fragment checked alone and expanded in process over saved units (one or
// more special districts per block, four that no block classifies, and three counties for the
// extension council and the hospital trustees) with the family's own rules part, before the folder
// is the state (D-950, D-951). Every expected value below is worked by hand from the fragment, the
// saved listing rows and the part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { iaSpecialDistrictsPart } from '@citizenrun/rules/states/ia/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ia', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ia',
  'special-districts',
);

// Three counties, for the extension council and the hospital trustees.
const POLK = 'census:104326';
const POTTAWATTAMIE = 'census:190184';
const WAYNE = 'census:126555';
// One or more special districts per block.
const POLK_SWCD = 'census:104556';
const EAST_POTTAWATTAMIE_SWCD = 'census:147948';
const WEST_POTTAWATTAMIE_SWCD = 'census:147950';
const FOX_CREEK_WATER = 'census:204497';
const LAKE_PANORAMA_RIZ = 'census:218776';
const XENIA_RURAL_WATER = 'census:147752';
const VAN_HORNE_FIRE = 'census:126739';
const POLK_E911 = 'census:147924';
const EVANSDALE_HOUSING = 'census:126740';
const BEAVER_CREEK_WMA = 'census:247703';
const PIGEON_CREEK_DRAINAGE = 'census:126802';
const LOUISA_LEVEE = 'census:126781';
const POLK_AVIATION = 'census:104558';
// And special districts no block classifies.
const GREEN_MOUNTAIN_LIGHTING = 'census:239969';
const LAKEWOOD_LAKE = 'census:147978';
const SHEFFIELD_EMS = 'census:147820';
const LINN_FIRE_1 = 'census:147866';
const CLEAR_LAKE_SANITARY = 'census:147761';
const METRO_WASTE = 'census:224839';
const CENTRAL_IOWA_HOUSING = 'census:147923';

const FAMILY_KEYS = new Set([
  'county-agricultural-extension-council',
  'county-public-hospital-trustees',
  'benefited-water-district-trustees',
  'soil-and-water-conservation-district-commissioners',
  'rural-improvement-zone-trustees',
]);

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(iaSpecialDistrictsPart.schedules);
  const trackSets = new Set(iaSpecialDistrictsPart.trackSets);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(named.map((e) => e.schedule))].filter((id) => !schedules.has(id)),
    trackSets: [...new Set(named.map((e) => e.track_set))].filter((id) => !trackSets.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'IA',
    holidays: (year) => ({ state: 'IA', year, holidays: federalHolidays(year) }),
    parts: [iaSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'ia-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'ia.yaml');
  await writeFile(path, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(named),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

type Row = [string, string, number, boolean, string];

/** The office types of this family's entries and of the special-district placeholder. */
const FAMILY_TYPES = new Set([
  'soil-water-conservation-board',
  'water-district-board',
  'hospital-district-board',
  'special-district-other',
]);

/** This family's offices of a unit (the fixture county type's own office is left out). */
function familyOffices(jurisdictionKey: string) {
  return officesOf(run, jurisdictionKey).filter((o) => FAMILY_TYPES.has(o.office_type_id));
}

function offices(jurisdictionKey: string): Row[] {
  return familyOffices(jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function elections(jurisdictionKey: string): [string, string, string | null][] {
  return familyOffices(jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string | null] => [
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

/** The general elections from 400 days before TODAY to 1,095 days after it (39.1). */
const GENERALS: [string, string, string | null][] = [
  ['2026-11-03', 'general', null],
  ['2028-11-07', 'general', null],
];

describe('Iowa special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'IA' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template, stubbed } = await fragmentTemplateForTest(FRAGMENT);
    const entries = [
      ...template.special_districts.flatMap((b) => b.offices),
      ...template.government_types.flatMap((t) => t.offices).filter((o) => FAMILY_KEYS.has(o.key)),
    ];
    expect(stubbed).toContain('government_types:county');
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...iaSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...iaSpecialDistrictsPart.trackSets].sort());
  });

  it('blocks keep the order of D-321, then the other kinds by unit count', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['benefited-fire-district', false],
      ['benefited-water-district', true],
      ['rural-water-district', false],
      ['soil-and-water-conservation-district', true],
      ['joint-911-service-board', false],
      ['municipal-housing-agency', false],
      ['watershed-management-authority', false],
      ['drainage-or-levee-district', false],
      ['rural-improvement-zone', true],
      ['airport-authority', false],
    ]);
  });

  it('a soil and water district gets its commissioners', () => {
    // 161A.5(2)(a): five commissioners, on the district's own area.
    for (const [key, name] of [
      [POLK_SWCD, 'Polk County Soil Conservation District'],
      [EAST_POTTAWATTAMIE_SWCD, 'East Pottawattamie County Soil Conservation District'],
      [WEST_POTTAWATTAMIE_SWCD, 'West Pottawattamie County Soil Conservation District'],
    ] as const) {
      expect(offices(key), key).toEqual([
        [
          `${name} Commissioners`,
          'soil-water-conservation-board',
          5,
          false,
          `county_approx:${key}`,
        ],
      ]);
    }
  });

  it('a county gets its extension council, except Pottawattamie', () => {
    // 176A.4 and 176A.5: nine members for each county but Pottawattamie, whose two extension
    // districts are not units.
    expect(offices(POLK)).toEqual([
      [
        'Polk County Agricultural Extension Council',
        'special-district-other',
        9,
        false,
        'tiger:county:19153',
      ],
    ]);
    expect(offices(POTTAWATTAMIE)).toEqual([]);
  });

  it('a county whose elected hospital board is confirmed gets its placeholder trustees', () => {
    // 347.9 and 347.25: elected trustees, five or seven as set per hospital, so one placeholder
    // office on the county's own district, with the general election's schedule and track set.
    expect(offices(WAYNE)).toEqual([
      [
        'Wayne County Agricultural Extension Council',
        'special-district-other',
        9,
        false,
        'tiger:county:19185',
      ],
      ['Wayne County Hospital Trustees', 'hospital-district-board', 1, true, 'tiger:county:19185'],
    ]);
    const [trustees] = familyOffices(WAYNE).filter(
      (o) => o.office_type_id === 'hospital-district-board',
    );
    expect(trustees?.partisan).toBe(false);
    expect(trustees?.seats_up_next).toBeNull();
    expect(trustees === undefined ? [] : electionsOf(run, trustees.slug)).toHaveLength(
      GENERALS.length,
    );
    // Polk's board is not confirmed on the county's own host: no office.
    expect(
      officesOf(run, POLK).filter((o) => o.office_type_id === 'hospital-district-board'),
    ).toEqual([]);
  });

  it('a voter-elected board with no statutory date gets its trustees', () => {
    // 357.13: three trustees; 357H.6: five trustees.
    expect(offices(FOX_CREEK_WATER)).toEqual([
      [
        'Fox Creek Benefited Water District Board of Trustees',
        'water-district-board',
        3,
        false,
        `county_approx:${FOX_CREEK_WATER}`,
      ],
    ]);
    expect(offices(LAKE_PANORAMA_RIZ)).toEqual([
      [
        'Lake Panorama Rural Improvement Zone Board of Trustees',
        'special-district-other',
        5,
        false,
        `county_approx:${LAKE_PANORAMA_RIZ}`,
      ],
    ]);
  });

  it('a member-, landowner- or appointed district gets no office', () => {
    // Members (357A.7), the board of supervisors (357B.2), member agencies (34A.3, 466B.24,
    // 330A.5), the mayor (403A.5) or landowners (468.510) choose these boards.
    for (const key of [
      XENIA_RURAL_WATER,
      VAN_HORNE_FIRE,
      POLK_E911,
      EVANSDALE_HOUSING,
      BEAVER_CREEK_WMA,
      PIGEON_CREEK_DRAINAGE,
      LOUISA_LEVEE,
      POLK_AVIATION,
    ]) {
      expect(officesOf(run, key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    const placeholder = (key: string, title: string): Row[] => [
      [title, 'special-district-other', 1, true, `county_approx:${key}`],
    ];
    expect(offices(GREEN_MOUNTAIN_LIGHTING)).toEqual(
      placeholder(GREEN_MOUNTAIN_LIGHTING, 'Green Mountain Street Lighting Dist'),
    );
    expect(offices(LAKEWOOD_LAKE)).toEqual(
      placeholder(LAKEWOOD_LAKE, 'Lakewood Benefited Recreational Lake District'),
    );
    expect(offices(SHEFFIELD_EMS)).toEqual(
      placeholder(SHEFFIELD_EMS, 'Sheffield Emergency Medical Services District'),
    );
    expect(offices(LINN_FIRE_1)).toEqual(
      placeholder(LINN_FIRE_1, 'Linn County Fire Protection District 1'),
    );
    expect(offices(CLEAR_LAKE_SANITARY)).toEqual(
      placeholder(CLEAR_LAKE_SANITARY, 'Clear Lake Sanitary District'),
    );
    expect(offices(METRO_WASTE)).toEqual(
      placeholder(METRO_WASTE, 'Des Moines Metro Waste Authority'),
    );
    expect(offices(CENTRAL_IOWA_HOUSING)).toEqual(
      placeholder(CENTRAL_IOWA_HOUSING, 'Central Iowa Regional Housing Authority'),
    );
  });

  it('elections follow the schedules: every general election, part of the board', () => {
    // Commissioners and council members are elected in part at each general election with no
    // source giving a unit's split (D-993 item 1): every general election, seats up unknown.
    for (const key of [POLK_SWCD, EAST_POTTAWATTAMIE_SWCD, POLK]) {
      expect(elections(key), key).toEqual(GENERALS);
      for (const office of familyOffices(key)) {
        expect(office.seats_up_next, key).toBeNull();
      }
    }
    // Locally dated boards and the placeholders have no election.
    for (const key of [FOX_CREEK_WATER, LAKE_PANORAMA_RIZ, LINN_FIRE_1, METRO_WASTE]) {
      expect(elections(key), key).toEqual([]);
    }
  });
});
