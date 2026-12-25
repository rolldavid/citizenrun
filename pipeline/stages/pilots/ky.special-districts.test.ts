// Kentucky's special-district fragment checked alone and expanded in process over saved special
// districts (one of each of twelve blocks, a second soil and water conservation district, and two
// that no block classifies) with the family's own rules part, before the folder is the state
// (D-950). Every expected value below is worked by hand from the fragment, the cited sections and
// the saved listing rows; the test asserts on this family's units only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { kyRules } from '@citizenrun/rules/states/ky';
import { kySpecialDistrictsPart } from '@citizenrun/rules/states/ky/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ky', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ky',
  'special-districts',
);

// The elected block: two soil and water conservation districts.
const JEFFERSON_SWCD = 'census:149006'; // 88 - SOIL AND WATER CONSERVATION, Jefferson
const HENDERSON_SWCD = 'census:148996'; // 88 - SOIL AND WATER CONSERVATION, Henderson
// One saved unit of each of eleven appointed or landowner-voter blocks.
const PLEASURE_RIDGE_FIRE = 'census:149008'; // 24 - LOCAL FIRE PROTECTION, Jefferson
const HENDERSON_WATER = 'census:127708'; // 91 - WATER SUPPLY UTILITY, Henderson
const KNOX_HOSPITAL = 'census:249537'; // 40 - HOSPITALS, Knox
const KNOX_LIBRARY = 'census:149046'; // 52 - LIBRARIES, Knox
const KNOX_AMBULANCE = 'census:149044'; // 32 - HEALTH, Knox
const CUMBERLAND_VALLEY_HOUSING = 'census:138491'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT, Knox
const LOUISVILLE_RIVERPORT = 'census:198805'; // 99 - OTHER MULTI-FUNCTION DISTRICTS, Jefferson
const FULTON_TRANSIT = 'census:148956'; // 94 - PUBLIC MASS TRANSIT UTILITY, Fulton
const FULTON_LEVEE = 'census:105488'; // 63 - FLOOD CONTROL, Fulton
const HENDERSON_DRAINAGE = 'census:148998'; // 51 - DRAINAGE, Henderson
const LOUISVILLE_MSD = 'census:149014'; // 80 - SEWERAGE, Jefferson
// And two that no block classifies.
const KNOX_UTILITY_COMMISSION = 'census:105514'; // 91 - WATER SUPPLY UTILITY, Knox
const LOUISVILLE_LAND_BANK = 'census:138485'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT, Jefferson

const APPOINTED = [
  PLEASURE_RIDGE_FIRE,
  HENDERSON_WATER,
  KNOX_HOSPITAL,
  KNOX_LIBRARY,
  KNOX_AMBULANCE,
  CUMBERLAND_VALLEY_HOUSING,
  LOUISVILLE_RIVERPORT,
  FULTON_TRANSIT,
  FULTON_LEVEE,
  HENDERSON_DRAINAGE,
  LOUISVILLE_MSD,
] as const;
const UNCLASSIFIED = [KNOX_UTILITY_COMMISSION, LOUISVILLE_LAND_BANK] as const;

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(kySpecialDistrictsPart.schedules);
  const trackSets = new Set(kySpecialDistrictsPart.trackSets);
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
    state: 'KY',
    holidays: (year) => ({ state: 'KY', year, holidays: federalHolidays(year) }),
    parts: [kySpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'ky-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'ky.yaml');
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

describe('Kentucky special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'KY' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...kySpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...kySpecialDistrictsPart.trackSets,
    ]);
    // D-321's order: fire, water, hospital, soil and water; then the rest, largest first (the
    // stage 1 counts 108, 43, 16, 8, 5, 3, 3, 2, 2 and 1).
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['fire-protection-district', false],
      ['water-district', false],
      ['water-commission', false],
      ['hospital-district', false],
      ['soil-and-water-conservation-district', true],
      ['public-library-district', false],
      ['ambulance-service-district', false],
      ['housing-authority', false],
      ['riverport-authority', false],
      ['waste-management-district', false],
      ['transit-authority', false],
      ['road-district', false],
      ['levee-district', false],
      ['board-of-drainage-commissioners', false],
      ['metropolitan-sewer-district', false],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Fifteen special districts: two boards of supervisors, eleven appointed boards with no
    // office, two placeholders.
    const all = [JEFFERSON_SWCD, HENDERSON_SWCD, ...APPOINTED, ...UNCLASSIFIED];
    expect(all).toHaveLength(15);
    expect(all.map((key) => officesOf(run, key).length)).toEqual([
      1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1,
    ]);
  });

  it('a special district of each block gets its board: the soil and water conservation districts', () => {
    // 262.200(2): "a board of seven (7) supervisors"; the title is the fragment's
    // '{jurisdiction} Board of Supervisors'; the board serves the whole district.
    expect(offices(JEFFERSON_SWCD)).toEqual([
      [
        'Jefferson County Soil Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        7,
        false,
        'county_approx:census:149006',
      ],
    ]);
    expect(offices(HENDERSON_SWCD)).toEqual([
      [
        'Henderson County Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        7,
        false,
        'county_approx:census:148996',
      ],
    ]);
    const [board] = officesOf(run, JEFFERSON_SWCD);
    expect(board?.body_size).toBe(7);
    expect(board?.partisan).toBe(false);
  });

  it('an appointed district gets no office', () => {
    // Each block's board is appointed (74.020, 216.323, 173.480, 108.110, 80.420, 65.540, 96A.040,
    // 266.100, 76.030) or chosen by property owners, firefighters or taxpayers rather than the
    // registered voters (75.031, 267.090): the blocks are `elected: false`, so no unit of them
    // gets an office or a placeholder. The riverport authority's function (99) is also the water
    // block's, and its name is not a water district's: it falls to the riverport block.
    for (const key of APPOINTED) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // A utility commission is neither a water district nor a water commission by name, and a land
    // bank authority is not a housing authority: both fall to PIPE-expand step 3.
    expect(offices(KNOX_UTILITY_COMMISSION)).toEqual(
      placeholder(KNOX_UTILITY_COMMISSION, 'Knox County Utility Commission'),
    );
    expect(offices(LOUISVILLE_LAND_BANK)).toEqual(
      placeholder(LOUISVILLE_LAND_BANK, 'Louisville Jefferson County Land Bank Authority'),
    );
  });

  it('elections follow the schedules', () => {
    // The regular election of each even year (118.025(4)): 3 November 2026 and 7 November 2028.
    // Petitions are filed from the first Wednesday after the first Monday in November of the year
    // before (5 November 2025, 3 November 2027) to the first Tuesday after the first Monday in
    // June (2 June 2026, 6 June 2028) (118.365(2)). Three seats are up in 2026 (group B, first
    // elected in 2022) and four in 2028 (group A, 2024).
    for (const key of [JEFFERSON_SWCD, HENDERSON_SWCD]) {
      const [board] = officesOf(run, key);
      const rows = electionsOf(run, board?.slug ?? '').map((e) => [
        e.election_date,
        e.kind,
        e.party,
        tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on]),
      ]);
      expect(rows, key).toEqual([
        ['2026-11-03', 'general', null, [['nonpartisan', '2025-11-05', '2026-06-02']]],
        ['2028-11-07', 'general', null, [['nonpartisan', '2027-11-03', '2028-06-06']]],
      ]);
      expect(board?.seats_up_next, key).toBe(3);
    }
    for (const key of [...APPOINTED, ...UNCLASSIFIED]) {
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: the supervisors' power is quoted from KRS chapter 262 as the Legislative Research
// Commission publishes each section; every expected value is written by hand from those sections.
describe('Kentucky statute pass, special-district', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ky');
  const KRS = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=';
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: kyRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 240_000);

  function supervisorsEntry(): OfficeEntry {
    const found = merged.template.template.special_districts
      .flatMap((b) => b.offices)
      .find((o) => o.key === 'conservation-district-supervisors');
    if (found === undefined) {
      throw new Error('no conservation district supervisors entry');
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
    expect(text).toContain('key: conservation-district-supervisors');
    expect(text).toContain('key: metropolitan-sewer-district');
  });

  it('statute powers carry their quotes', () => {
    // KRS 262.310: the board's own plans for the conservation of the district's soil, decided by
    // the board alone, so relevance 3; the quote and the section page are the template's.
    const quote =
      'The board may develop comprehensive plans for the conservation of soil resources and for the control and prevention of soil erosion within the district.';
    expect(
      supervisorsEntry().powers.map((p) => [
        p.power,
        p.relevance,
        p.quote,
        p.source_url,
        p.citation,
      ]),
    ).toEqual([['soil-water-conservation', 3, quote, `${KRS}12740`, 'KRS 262.310']]);
    for (const key of [JEFFERSON_SWCD, HENDERSON_SWCD]) {
      expect(onlyOffice(key).office_type_id, key).toBe('soil-water-conservation-board');
      expect(powerRows(key), key).toEqual([['soil-water-conservation', 3, quote, `${KRS}12740`]]);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // A placeholder is a `special-district-other` office, a type with no national default and no
    // template entry: it takes no power rows. An appointed district has no office at all.
    for (const key of UNCLASSIFIED) {
      expect(onlyOffice(key).placeholder, key).toBe(true);
      expect(powerRows(key), key).toEqual([]);
    }
    for (const key of APPOINTED) {
      expect(officesOf(merged, key), key).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // KRS 262.240(1): "A supervisor's term begins on January 1 following his or her election."
    expect(supervisorsEntry().term_start).toEqual({
      value: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      source_url: `${KRS}54498`,
      quote: "A supervisor's term begins on January 1 following his or her election.",
      citation: 'KRS 262.240(1)',
    });
  });

  it('school and district pay and ceilings', () => {
    // KRS 262.240(3) allows a per diem with no amount and no maximum: the entry leaves the pay to
    // each board, with no range, and no pay or maximum column of a board or a placeholder is set.
    expect([supervisorsEntry().pay, supervisorsEntry().pay_range]).toEqual([{ local: true }, null]);
    for (const key of [JEFFERSON_SWCD, HENDERSON_SWCD, ...UNCLASSIFIED]) {
      const office = onlyOffice(key);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        key,
      ).toEqual([null, null, null, null, null]);
    }
  });
});
