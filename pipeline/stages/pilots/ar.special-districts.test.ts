// Arkansas's special-district fragment checked alone and expanded in process over saved special
// districts with the family's own rules part, before the folder is the state (D-950). The main folder
// holds one unit of every block but two and a levee district no block classifies; `others/` holds
// the two remaining blocks' units and a fire protection district no block classifies. Every expected
// value below is worked by hand from the fragment, its cited text and the saved listing rows; the
// test asserts on this family's units only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { arRules } from '@citizenrun/rules/states/ar';
import { arSpecialDistrictsPart } from '@citizenrun/rules/states/ar/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ar', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ar',
  'special-districts',
);

// The two elected blocks.
const CONWAY_REGIONAL_WATER = 'census:192370'; // 91 - WATER SUPPLY UTILITY, Conway
const CARROLL_CONSERVATION = 'census:141497'; // 88 - SOIL AND WATER CONSERVATION, Carroll
// One unit of each appointed block.
const APPOINTED = {
  'public-water-authority': 'census:248357', // Carroll County Public Water Authority
  'rural-waterworks-facilities-board': 'census:224859', // River South (others/)
  'property-owners-improvement-district': 'census:195484', // Dickson Street, Washington
  'housing-authority': 'census:141519', // Conway County Housing Authority
  'drainage-district': 'census:100485', // Crittenden County Drainage District 6
  'watershed-improvement-district': 'census:122954', // East Fork and West Fork, Conway
  'regional-solid-waste-management-district': 'census:137221', // Boston Mountain, Washington
  'regional-library-system': 'census:141835', // Washington County Library System
  'rural-road-improvement-district': 'census:122967', // Crittenden County Road District 8
  'suburban-improvement-district': 'census:141498', // Holiday Island, Carroll
  'regional-airport-authority': 'census:123057', // Northwest Arkansas Regional Airport Authority
  'regional-intermodal-authority': 'census:252864', // Central Arkansas Intermodal Authority
  'solid-waste-disposal-authority': 'census:196918', // Carroll County Solid Waste Authority
  'port-authority': 'census:211203', // Pine Bluff-Jefferson County Port Authority (others/)
  'public-transportation-authority': 'census:195343', // Ozark Regional Transit Authority
} as const;
// And two that no block classifies.
const CONWAY_LEVEE = 'census:100475'; // 63 - FLOOD CONTROL, Conway
const NORTH_PULASKI_FIRE = 'census:141731'; // 24 - LOCAL FIRE PROTECTION, Pulaski (others/)

const tmpDirs: string[] = [];
let main: PilotRun;
let others: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(arSpecialDistrictsPart.schedules);
  const trackSets = new Set(arSpecialDistrictsPart.trackSets);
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
    state: 'AR',
    holidays: (year) => ({ state: 'AR', year, holidays: federalHolidays(year) }),
    parts: [arSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'ar-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'ar.yaml');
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
  const run = async (folder: string) =>
    runPilotExpansion({
      templatePath: path,
      rules,
      units: await loadPilotUnits(folder),
      today: TODAY,
      now: NOW,
    });
  main = await run(FIXTURE);
  others = await run(join(FIXTURE, 'others'));
}, 60_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

type Row = [string, string, number, boolean, string];

function runOf(key: string): PilotRun {
  return key === APPOINTED['rural-waterworks-facilities-board'] ||
    key === APPOINTED['port-authority'] ||
    key === NORTH_PULASKI_FIRE
    ? others
    : main;
}

function offices(key: string): Row[] {
  return officesOf(runOf(key), key).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function placeholder(key: string, title: string): Row[] {
  return [[title, 'special-district-other', 1, true, `county_approx:${key}`]];
}

describe('Arkansas special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'AR' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...arSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...arSpecialDistrictsPart.trackSets,
    ]);
    // D-321's order: fire (no block), water, hospital (no unit), soil and water; then the rest,
    // largest unit count first.
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['regional-water-distribution-district', true],
      ['public-water-authority', false],
      ['rural-waterworks-facilities-board', false],
      ['conservation-district', true],
      ['property-owners-improvement-district', false],
      ['housing-authority', false],
      ['drainage-district', false],
      ['watershed-improvement-district', false],
      ['regional-solid-waste-management-district', false],
      ['regional-library-system', false],
      ['rural-road-improvement-district', false],
      ['suburban-improvement-district', false],
      ['regional-airport-authority', false],
      ['regional-intermodal-authority', false],
      ['solid-waste-disposal-authority', false],
      ['port-authority', false],
      ['public-transportation-authority', false],
      ['regional-mobility-authority', false],
      ['public-facilities-board', false],
    ]);
    // Every block is cited to the Census Bureau's description of Arkansas's districts.
    for (const block of template.special_districts) {
      expect(block.elected.citation, block.key).toBe(
        'U.S. Census Bureau, Individual State Descriptions: 2022, Arkansas',
      );
    }
  });

  it('a special district of each block gets its board: the conservation district', () => {
    // "A five-member board ... with two members appointed ... and three members elected": one
    // office of the three elected seats.
    expect(offices(CARROLL_CONSERVATION)).toEqual([
      [
        'Carroll County Conservation District Director',
        'soil-water-conservation-board',
        3,
        false,
        'county_approx:census:141497',
      ],
    ]);
  });

  it('an elected regional water distribution district gets a board with unknown seat count', () => {
    // The block is elected with `seat_count_known: false`, so expansion writes a non-placeholder
    // water-district-board office of one seat.
    expect(offices(CONWAY_REGIONAL_WATER)).toEqual([
      [
        'Conway County Regional Water Distribution District Board',
        'water-district-board',
        1,
        false,
        `county_approx:${CONWAY_REGIONAL_WATER}`,
      ],
    ]);
  });

  it('an appointed district gets no office', () => {
    for (const [block, key] of Object.entries(APPOINTED)) {
      expect(offices(key), block).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // No block classifies levee districts or fire protection districts: both fall to PIPE-expand
    // step 3.
    expect(offices(CONWAY_LEVEE)).toEqual(
      placeholder(CONWAY_LEVEE, 'Conway County Levee District 1'),
    );
    expect(offices(NORTH_PULASKI_FIRE)).toEqual(
      placeholder(NORTH_PULASKI_FIRE, 'North Pulaski Fire Protection District 15'),
    );
  });

  it('elections follow the schedules', () => {
    // Carroll County Conservation District votes on Tuesday, March 2, 2027 under Act 690 of 2023.
    expect(
      officesOf(main, CARROLL_CONSERVATION)
        .flatMap((o) => electionsOf(main, o.slug))
        .map((e) => [e.election_date, e.kind, e.party]),
    ).toEqual([['2027-03-02', 'general', null]]);
    // Regional water districts, appointed districts, and unclassified placeholders have no election.
    const keys = [
      CONWAY_REGIONAL_WATER,
      CONWAY_LEVEE,
      NORTH_PULASKI_FIRE,
      ...Object.values(APPOINTED),
    ];
    for (const key of keys) {
      const run = runOf(key);
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
  });
});

describe('Arkansas statute pass, special-district', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ar');
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: arRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 240_000);

  function directorsEntry() {
    const found = merged.template.template.special_districts
      .flatMap((b) => b.offices)
      .find((o) => o.key === 'conservation-district-elected-directors');
    if (found === undefined) {
      throw new Error('no conservation district directors entry');
    }
    return found;
  }

  function onlyOffice(jurisdictionKey: string) {
    const found = officesOf(merged, jurisdictionKey);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office for ${jurisdictionKey}, got ${String(found.length)}`);
    }
    return office;
  }

  function powerRows(jurisdictionKey: string): unknown[][] {
    const slug = onlyOffice(jurisdictionKey).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url]);
  }

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(FOLDER);
    expect(text).toContain('key: conservation-district-elected-directors');
    expect(text).toContain('key: regional-water-distribution-district');
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The powers of a conservation district and its directors (Title 14, chapter 125) are on no
    // government host, so the entry quotes none and the office keeps its type's national default,
    // unquoted.
    expect(directorsEntry().powers).toEqual([]);
    expect(onlyOffice(CARROLL_CONSERVATION).office_type_id).toBe('soil-water-conservation-board');
    expect(powerRows(CARROLL_CONSERVATION)).toEqual([['soil-water-conservation', 3, null, null]]);
  });

  it('a district board with no quoted power keeps its type default or none on a placeholder', () => {
    // A regional water distribution district carries an empty powers list on a
    // `water-district-board` office, so it keeps that type's unquoted national default.
    expect(onlyOffice(CONWAY_REGIONAL_WATER).placeholder).toBe(false);
    expect(onlyOffice(CONWAY_REGIONAL_WATER).office_type_id).toBe('water-district-board');
    expect(powerRows(CONWAY_REGIONAL_WATER)).toEqual([['water-supply-rates', 3, null, null]]);
    // A placeholder is a `special-district-other` office, a type with no national default.
    expect(onlyOffice(CONWAY_LEVEE).placeholder).toBe(true);
    expect(powerRows(CONWAY_LEVEE)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // No statute read states when a conservation director's term begins: no rule is written.
    expect(directorsEntry().term_start).toBeNull();
  });

  it('school and district pay and ceilings', () => {
    // Conservation district director pay is set locally: the entry marks pay as local with no
    // range, and no pay column of the office or of a placeholder is set.
    expect([directorsEntry().pay, directorsEntry().pay_range]).toEqual([{ local: true }, null]);
    for (const key of [CARROLL_CONSERVATION, CONWAY_REGIONAL_WATER, CONWAY_LEVEE]) {
      const office = onlyOffice(key);
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_max_cents, office.pay_max_period],
        key,
      ).toEqual([null, null, null, null]);
    }
  });
});
