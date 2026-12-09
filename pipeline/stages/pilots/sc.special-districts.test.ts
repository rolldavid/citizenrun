// South Carolina's special-district fragment checked alone and expanded in process over saved special
// districts with the family's own rules part, before the folder is the state (D-950). A capture keeps
// at most four counties, so the units are saved in two folders: three conservation districts (one
// filed under the natural resources function), one unit of each appointed or customer-elected block,
// and four that no block classifies (a fire district, a hospital district and an arena district,
// whose boards each district's own act sets). Every expected value below is worked by hand from the
// fragment, the saved listing rows and the part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { scSpecialDistrictsPart } from '@citizenrun/rules/states/sc/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sc', 'special-districts.yaml');
const FIXTURES = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'sc',
  'special-districts',
);
const FOLDERS = ['a', 'b'] as const;

// Conservation districts (48-9-1220).
const GREENVILLE_SWCD = 'census:112920';
const DARLINGTON_SWCD = 'census:205367'; // filed under '97 - NATURAL RESOURCES AND WATER SUPPLY'
const SPARTANBURG_SWCD = 'census:207172';
// One unit of each appointed or customer-elected block.
const NO_OFFICE = {
  housingAuthority: 'census:134496',
  ruralCommunityWater: 'census:134511',
  jointWaterLexington: 'census:205369',
  jointWaterAnderson: 'census:213792',
  pioneer: 'census:191496',
  municipalPowerAgency: 'census:134487',
  regionalTransit: 'census:140199',
} as const;
// Special purpose districts no block classifies.
const IRMO_FIRE = 'census:156624';
const SPARTANBURG_REGIONAL_HEALTH = 'census:156651';
const GREENVILLE_ARENA = 'census:156598';

const tmpDirs: string[] = [];
const runs: { readonly run: PilotRun; readonly keys: ReadonlySet<string> }[] = [];

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(scSpecialDistrictsPart.schedules);
  const trackSets = new Set(scSpecialDistrictsPart.trackSets);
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
    state: 'SC',
    holidays: (year) => ({ state: 'SC', year, holidays: federalHolidays(year) }),
    parts: [scSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'sc-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'sc.yaml');
  await writeFile(path, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  const rules = rulesWithStubs(named);
  for (const folder of FOLDERS) {
    const units = await loadPilotUnits(join(FIXTURES, folder));
    runs.push({
      run: await runPilotExpansion({ templatePath: path, rules, units, today: TODAY, now: NOW }),
      keys: new Set(units.jurisdictions.map((j) => j.source_key)),
    });
  }
}, 120_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

type Row = [string, string, number, boolean, string];

function runOf(jurisdictionKey: string): PilotRun {
  const found = runs.find((r) => r.keys.has(jurisdictionKey));
  if (found === undefined) {
    throw new Error(`no saved unit ${jurisdictionKey}`);
  }
  return found.run;
}

function offices(jurisdictionKey: string): Row[] {
  return officesOf(runOf(jurisdictionKey), jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function elections(jurisdictionKey: string): [string, string, string, string | null][] {
  const run = runOf(jurisdictionKey);
  return officesOf(run, jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string, string | null] => [
      o.title,
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

function commissioners(key: string, name: string): Row[] {
  return [
    [`${name} Commissioners`, 'soil-water-conservation-board', 3, false, `county_approx:${key}`],
  ];
}

function placeholder(key: string, name: string): Row[] {
  return [[name, 'special-district-other', 1, true, `county_approx:${key}`]];
}

describe('South Carolina special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'SC' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...scSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...scSpecialDistrictsPart.trackSets].sort(),
    );
  });

  it('blocks keep the order of D-321', async () => {
    // Water first (no fire or hospital block: those districts are each set by their own act),
    // then soil and water, then the appointed kinds by unit count.
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(
      template.special_districts.map((b): [string, boolean, number] => [
        b.key,
        b.elected.value,
        b.offices.length,
      ]),
    ).toEqual([
      ['rural-community-water-district', false, 0],
      ['joint-municipal-water-system', false, 0],
      ['pioneer-rural-water-district', false, 0],
      ['soil-and-water-conservation-district', true, 1],
      ['housing-authority', false, 0],
      ['regional-transportation-authority', false, 0],
      ['joint-municipal-electric-agency', false, 0],
    ]);
  });

  it('a conservation district gets its elected commissioners', () => {
    // 48-9-1220: three commissioners from each district, elected at large by its voters.
    expect(offices(GREENVILLE_SWCD)).toEqual(
      commissioners(GREENVILLE_SWCD, 'Greenville County Soil Conservation District'),
    );
    expect(offices(DARLINGTON_SWCD)).toEqual(
      commissioners(DARLINGTON_SWCD, 'Darlington County Soil and Water Conservation District'),
    );
    expect(offices(SPARTANBURG_SWCD)).toEqual(
      commissioners(SPARTANBURG_SWCD, 'Spartanburg County Soil and Water Conservation District'),
    );
  });

  it('an appointed or customer-elected district gets no office', () => {
    // Housing commissioners (31-3-340), rural community water boards (6-13-30), joint water system
    // commissioners (6-25-60), the power agency's directors (6-23-70) and transit board members
    // (58-25-40) are appointed; Pioneer's board is elected by its customers (6-13-230).
    for (const key of Object.values(NO_OFFICE)) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('a special purpose district gets a placeholder', () => {
    // Fire and hospital districts: each district's own act or creation decides whether its board
    // is elected (6-11-70(A), 6-11-101), so no block classifies them.
    expect(offices(IRMO_FIRE)).toEqual(placeholder(IRMO_FIRE, 'Irmo Fire District'));
    expect(offices(SPARTANBURG_REGIONAL_HEALTH)).toEqual(
      placeholder(SPARTANBURG_REGIONAL_HEALTH, 'Spartanburg Regional Health Services District'),
    );
    expect(elections(IRMO_FIRE)).toEqual([]);
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(GREENVILLE_ARENA)).toEqual(
      placeholder(GREENVILLE_ARENA, 'Greenville Arena District'),
    );
    expect(elections(GREENVILLE_ARENA)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 8 December 2026 to 1,095 days after it. Two seats are
    // elected in 2026 (group A, every four years from 1994) and one in 2028 (group B, from 1992),
    // each at the general election: 3 November 2026 and 7 November 2028.
    for (const [key, name] of [
      [GREENVILLE_SWCD, 'Greenville County Soil Conservation District'],
      [DARLINGTON_SWCD, 'Darlington County Soil and Water Conservation District'],
      [SPARTANBURG_SWCD, 'Spartanburg County Soil and Water Conservation District'],
    ] as const) {
      expect(elections(key)).toEqual([
        [`${name} Commissioners`, '2026-11-03', 'general', null],
        [`${name} Commissioners`, '2028-11-07', 'general', null],
      ]);
    }
  });

  it('each election carries the nominating petition', () => {
    // 48-9-1220: noon on July 15; 2026 and 2028 are a Wednesday and a Saturday, neither moved.
    const run = runOf(GREENVILLE_SWCD);
    const [office] = officesOf(run, GREENVILLE_SWCD);
    const rows = electionsOf(run, office?.slug ?? '').map((e) =>
      tracksOf(run, e.source_key).map((t) => [e.election_date, t.track, t.closes_on]),
    );
    expect(rows).toEqual([
      [['2026-11-03', 'nonpartisan', '2026-07-15']],
      [['2028-11-07', 'nonpartisan', '2028-07-15']],
    ]);
  });
});
