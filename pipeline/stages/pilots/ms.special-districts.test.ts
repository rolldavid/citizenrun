// Mississippi's special-district fragment checked alone and expanded in process over saved special
// districts (one per block, a second housing authority, and three no block classifies) with the
// family's own rules part, before the folder is the state (D-950). Every expected value below is
// worked by hand from the fragment, the saved listing rows and the part; the test asserts on this
// family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { msSpecialDistrictsPart } from '@citizenrun/rules/states/ms/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

// Before the 2 June 2026 levee election, so it lies in the window.
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ms', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ms',
  'special-districts',
);

// One saved unit per block of the fragment, and a second housing authority.
const BOVINA_FIRE = 'census:198953';
const MISSISSIPPI_LEVEE = 'census:150223';
const WASHINGTON_SOIL = 'census:129408';
const JACKSON_HOUSING = 'census:150095';
const REGIONAL_HOUSING_VI = 'census:129364';
// And three that no block classifies.
const YAZOO_MISSISSIPPI_DELTA_LEVEE = 'census:150061';
const MURPHY_BAYOU_DRAINAGE = 'census:150224';
const CULKIN_WATER = 'census:220049';

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(msSpecialDistrictsPart.schedules);
  const trackSets = new Set(msSpecialDistrictsPart.trackSets);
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
    state: 'MS',
    holidays: (year) => ({ state: 'MS', year, holidays: federalHolidays(year) }),
    parts: [msSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'ms-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'ms.yaml');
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

function offices(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function elections(jurisdictionKey: string): [string, string, string, string | null][] {
  return officesOf(run, jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string, string | null] => [
      o.title,
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

describe('Mississippi special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'MS' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...msSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...msSpecialDistrictsPart.trackSets].sort());
  });

  it('each saved unit expands to its offices', () => {
    // Art. 11, section 229: two commissioners from each of Bolivar and Washington, one from each
    // of Issaquena, Sharkey and the district's part of Humphreys. No sub-district layer is
    // loaded, so every seat stands on the levee district's own area.
    // Offices come in the order of their slugs.
    const area = `county_approx:${MISSISSIPPI_LEVEE}`;
    const row = (county: string, seats: number): Row => [
      `Mississippi River Levee District Commissioner, ${county} County`,
      'water-district-board',
      seats,
      false,
      area,
    ];
    expect(offices(MISSISSIPPI_LEVEE)).toEqual([
      row('Bolivar', 2),
      row('Humphreys', 1),
      row('Issaquena', 1),
      row('Sharkey', 1),
      row('Washington', 2),
    ]);
  });

  it('an appointed or landowner district gets no office and no placeholder', () => {
    // Fire protection district commissioners (19-5-167(1)) and housing authority commissioners
    // (43-33-7) are appointed; soil and water conservation commissioners are elected by landowners.
    for (const key of [BOVINA_FIRE, WASHINGTON_SOIL, JACKSON_HOUSING, REGIONAL_HOUSING_VI]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // The Yazoo-Mississippi Delta Levee District's ten county delegations do not fit a block's
    // five office entries; a drainage district's and a water district's acts were not read.
    expect(
      [YAZOO_MISSISSIPPI_DELTA_LEVEE, MURPHY_BAYOU_DRAINAGE, CULKIN_WATER].map((key) =>
        offices(key),
      ),
    ).toEqual([
      [
        [
          'Yazoo-mississippi Delta Levee District',
          'special-district-other',
          1,
          true,
          `county_approx:${YAZOO_MISSISSIPPI_DELTA_LEVEE}`,
        ],
      ],
      [
        [
          'Murphy Bayou Drainage District',
          'special-district-other',
          1,
          true,
          `county_approx:${MURPHY_BAYOU_DRAINAGE}`,
        ],
      ],
      [
        [
          'Culkin Water District',
          'special-district-other',
          1,
          true,
          `county_approx:${CULKIN_WATER}`,
        ],
      ],
    ]);
    for (const key of [YAZOO_MISSISSIPPI_DELTA_LEVEE, MURPHY_BAYOU_DRAINAGE, CULKIN_WATER]) {
      expect(elections(key), key).toEqual([]);
    }
  });

  it('elections follow the schedules: each county elects in its own years', () => {
    // The calendars' counties: Bolivar, Humphreys, Sharkey and Washington in 2022 and 2026;
    // Bolivar, Issaquena and Washington in 2024. With four-year terms (section 231), the 2 June
    // 2026 general and its 23 June runoff elect one seat each of Bolivar and Washington and the
    // Sharkey and Humphreys seats; Issaquena's next year, 2028, has no published date.
    const prefix = 'Mississippi River Levee District Commissioner, ';
    const rows = (county: string): [string, string, string, string | null][] => [
      [`${prefix}${county} County`, '2026-06-02', 'general', null],
      [`${prefix}${county} County`, '2026-06-23', 'general_runoff', null],
    ];
    expect(elections(MISSISSIPPI_LEVEE)).toEqual([
      ...rows('Bolivar'),
      ...rows('Humphreys'),
      ...rows('Sharkey'),
      ...rows('Washington'),
    ]);
  });

  it('the general has one petition track, the runoff none', () => {
    const [bolivar] = officesOf(run, MISSISSIPPI_LEVEE);
    const byKind = new Map(
      electionsOf(run, bolivar?.slug ?? '').map((e) => [e.kind, e.source_key] as const),
    );
    const generalTracks = tracksOf(run, byKind.get('general') ?? '');
    expect(generalTracks.map((t) => [t.track, t.closes_on])).toEqual([
      ['independent', '2026-05-04'],
    ]);
    expect(tracksOf(run, byKind.get('general_runoff') ?? '')).toEqual([]);
  });
});
