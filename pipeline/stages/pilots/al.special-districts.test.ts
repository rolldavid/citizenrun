// Alabama's special-district fragment checked alone and expanded in process over saved special
// districts (one per block, and two that no block classifies) with the family's own rules part,
// before the folder is the state (D-950). Every expected value below is worked by hand from the
// fragment, the cited sections and the saved listing rows; the test asserts on this family's units
// only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { alRules } from '@citizenrun/rules/states/al';
import { alSpecialDistrictsPart } from '@citizenrun/rules/states/al/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'al', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'al',
  'special-districts',
);

// One saved unit per block of the fragment.
const COMMUNITY_WEST_FIRE = 'census:198798'; // 24 - LOCAL FIRE PROTECTION, Shelby
const WATTSVILLE_WATER = 'census:141270'; // 91 - WATER SUPPLY UTILITY, St. Clair
const COOSA_VALLEY_WATER = 'census:225484'; // 91 - WATER SUPPLY UTILITY, St. Clair
const ST_CLAIR_HEALTH_CARE = 'census:141273'; // 40 - HOSPITALS, St. Clair
const SHELBY_SOIL = 'census:184330'; // 88 - SOIL AND WATER CONSERVATION, Shelby
const PRATTVILLE_HOUSING = 'census:100117'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT, Autauga
const PRATTVILLE_COOPERATIVE = 'census:248980'; // 89 - OTHER SINGLE FUNCTION DISTRICTS, Autauga
const PRATTVILLE_AIRPORT = 'census:141047'; // 01 - AIR TRANSPORTATION, Autauga
const RIVERBEND_MENTAL_HEALTH = 'census:122616'; // 32 - HEALTH, Colbert
const NORTH_ALABAMA_GAS = 'census:100133'; // 93 - GAS SUPPLY UTILITY, Colbert
const SHOALS_SOLID_WASTE = 'census:196674'; // 81 - SOLID WASTE MANAGEMENT, Colbert
const AUTAUGA_EMERGENCY = 'census:198786'; // 89 - OTHER SINGLE FUNCTION DISTRICTS, Autauga
// And two that no block classifies.
const CAHABA_VALLEY_FIRE = 'census:141275'; // 24 - LOCAL FIRE PROTECTION, Shelby
const COOK_SPRINGS_WATER = 'census:100178'; // 91 - WATER SUPPLY UTILITY, St. Clair (a corporation)

const APPOINTED = [
  WATTSVILLE_WATER,
  COOSA_VALLEY_WATER,
  ST_CLAIR_HEALTH_CARE,
  SHELBY_SOIL,
  PRATTVILLE_HOUSING,
  PRATTVILLE_COOPERATIVE,
  PRATTVILLE_AIRPORT,
  RIVERBEND_MENTAL_HEALTH,
  NORTH_ALABAMA_GAS,
  SHOALS_SOLID_WASTE,
  AUTAUGA_EMERGENCY,
] as const;
const UNCLASSIFIED = [CAHABA_VALLEY_FIRE, COOK_SPRINGS_WATER] as const;

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(alSpecialDistrictsPart.schedules);
  const trackSets = new Set(alSpecialDistrictsPart.trackSets);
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
    state: 'AL',
    holidays: (year) => ({ state: 'AL', year, holidays: federalHolidays(year) }),
    parts: [alSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'al-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'al.yaml');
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

function placeholder(key: string, title: string): Row[] {
  return [[title, 'special-district-other', 1, true, `county_approx:${key}`]];
}

describe('Alabama special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'AL' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...alSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...alSpecialDistrictsPart.trackSets,
    ]);
    // D-321's order: fire, water, hospital, soil and water; then the rest, largest first.
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['shelby-county-fire-district', true],
      ['water-sewer-fire-protection-authority', false],
      ['water-district', false],
      ['health-care-authority', false],
      ['soil-and-water-conservation-district', false],
      ['housing-authority', false],
      ['cooperative-district', false],
      ['airport-authority', false],
      ['mental-health-board', false],
      ['gas-district', false],
      ['solid-waste-disposal-authority', false],
      ['emergency-communication-district', false],
      ['park-and-recreation-board', false],
      ['port-authority', false],
    ]);
  });

  it('a special district of each block gets its board: the Shelby County fire district', () => {
    // 45-58-140.09(a): five trustees "elected by the qualified electors residing in the district";
    // 45-58-141.01 places the Community West Fire and Rescue District under the part.
    expect(offices(COMMUNITY_WEST_FIRE)).toEqual([
      [
        'Community West Fire and Rescue District Board of Trustees',
        'fire-district-board',
        5,
        false,
        'county_approx:census:198798',
      ],
    ]);
  });

  it('an appointed district gets no office', () => {
    // Each block's board is appointed, or elected by a governing body (11-88-6, 11-89-6,
    // 22-21-316, 9-8-24, 24-1-24, 11-99B-6, 4-3-5, 22-51-8, 11-50-393, 11-89A-6, 11-98-4): the
    // blocks are `elected: false`, so no unit of them gets an office or a placeholder.
    for (const key of APPOINTED) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // No cited section places the Cahaba Valley district under Shelby County's part, and a water
    // corporation ("Inc") is not an 11-88 authority: both fall to PIPE-expand step 3.
    expect(offices(CAHABA_VALLEY_FIRE)).toEqual(
      placeholder(CAHABA_VALLEY_FIRE, 'Cahaba Valley Fire and Emergency Medical Rescue District'),
    );
    expect(offices(COOK_SPRINGS_WATER)).toEqual(
      placeholder(COOK_SPRINGS_WATER, 'Cook Springs Water Authority Inc'),
    );
  });

  it('elections follow the schedules', () => {
    // The second Tuesday of September of each even year: 8 September 2026 and 12 September 2028;
    // the notice of candidacy is due on July 15 of the election year (45-58-140.09(a), (b)).
    const [office] = officesOf(run, COMMUNITY_WEST_FIRE);
    const rows = electionsOf(run, office?.slug ?? '').map((e) => [
      e.election_date,
      e.kind,
      e.party,
      tracksOf(run, e.source_key).map((t) => [t.track, t.closes_on]),
    ]);
    expect(rows).toEqual([
      ['2026-09-08', 'general', null, [['nonpartisan', '2026-07-15']]],
      ['2028-09-12', 'general', null, [['nonpartisan', '2028-07-15']]],
    ]);
    for (const key of [...APPOINTED, ...UNCLASSIFIED]) {
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
  });
});

describe('Alabama statute pass, special-district', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'al');
  const SHELBY_FIRE_09 =
    'https://alison.legislature.state.al.us/code-of-alabama?section=45-58-140.09';
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: alRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 240_000);

  function trusteesEntry() {
    const found = merged.template.template.special_districts
      .flatMap((b) => b.offices)
      .find((o) => o.key === 'shelby-county-fire-district-trustees');
    if (found === undefined) {
      throw new Error('no Shelby County fire district entry');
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

  function powerIds(jurisdictionKey: string): string[] {
    const slug = onlyOffice(jurisdictionKey).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug).map((p) => p.power_id);
  }

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(FOLDER);
    expect(text).toContain('key: shelby-county-fire-district-trustees');
    expect(text).toContain('Ala. Code § 45-58-140.09(e)');
  });

  it('a district board with no quoted power takes no power rows', () => {
    // The fire trustees' powers (45-58-140 to 45-58-140.14) are not written until their section
    // pages are read, and `fire-district-board` has no national default, so the office carries no
    // power row; an unclassified district's placeholder (`special-district-other`, no default)
    // carries none either.
    expect(trusteesEntry().powers).toEqual([]);
    expect(onlyOffice(COMMUNITY_WEST_FIRE).office_type_id).toBe('fire-district-board');
    expect(powerIds(COMMUNITY_WEST_FIRE)).toEqual([]);
    for (const key of UNCLASSIFIED) {
      expect(onlyOffice(key).placeholder, key).toBe(true);
      expect(powerIds(key), key).toEqual([]);
    }
    // The appointed blocks give no office, so no power row.
    for (const key of APPOINTED) {
      expect(officesOf(merged, key), key).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // 45-58-140.09(a): elected on the second Tuesday of September of each even year, "to take
    // office on October 1, of that year".
    const start = trusteesEntry().term_start;
    expect(start).toEqual({
      value: { month: 10, day: 1, nth_weekday: null, year_offset: 0 },
      source_url: SHELBY_FIRE_09,
      quote:
        'The fire districts shall conduct the elections for board membership on the second Tuesday of September of every even year, to take office on October 1, of that year and every four years thereafter.',
      citation: 'Ala. Code § 45-58-140.09(a)',
    });
    if (start !== null) {
      expect(termStartDate(start.value, 2026)).toBe('2026-10-01');
      expect(termStartDate(start.value, 2028)).toBe('2028-10-01');
    }
  });

  it('school and district pay and ceilings', () => {
    // 45-58-140.09(e): the trustees "shall not be entitled to any compensation", only expenses.
    const office = onlyOffice(COMMUNITY_WEST_FIRE);
    expect([
      office.pay_kind,
      office.pay_amount_cents,
      office.pay_period,
      office.pay_annual_cents,
      office.pay_max_cents,
      office.pay_max_period,
    ]).toEqual(['none', 0, 'year', 0, null, null]);
    const pay = trusteesEntry().pay;
    expect(pay !== null && 'kind' in pay ? [pay.source_url, pay.citation] : pay).toEqual([
      SHELBY_FIRE_09,
      'Ala. Code § 45-58-140.09(e)',
    ]);
    // A placeholder stands for a board whose selection is not known: no pay column is set.
    for (const key of UNCLASSIFIED) {
      const p = onlyOffice(key);
      expect([p.pay_kind, p.pay_amount_cents, p.pay_max_cents], key).toEqual([null, null, null]);
    }
  });
});
