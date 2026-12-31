// Minnesota's special-district fragment checked alone and expanded in process over saved special
// districts (one per block of the fragment, the two kinds of supervisor entry, and one that no block
// classifies) with the family's own rules part, before the folder is the state (D-950, D-951).
// Every expected value below is worked by hand from the fragment, the saved listing rows and the
// part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mnRules } from '@citizenrun/rules/states/mn';
import { mnSpecialDistrictsPart } from '@citizenrun/rules/states/mn/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mn', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'mn',
  'special-districts',
);

// One saved unit per block of the fragment, and one that no block classifies.
const ANOKA_SWCD = 'census:206679';
const NORTH_ST_LOUIS_SWCD = 'census:192674';
const THREE_RIVERS = 'census:190617';
const CENTENNIAL_FIRE = 'census:239862';
const COON_CREEK_WATERSHED = 'census:149825';
const LOWER_RUM_RIVER_WMO = 'census:218779';
const ANOKA_HRA = 'census:204791';
const ANOKA_FAMILY_COUNCIL = 'census:220931';
const CCLNS_JOINT_POWERS = 'census:220906';
const ARROWHEAD_LIBRARY = 'census:212742';
const ST_LOUIS_LAKE_RAILROAD = 'census:138705';
const MUNICIPAL_POWER_AGENCY = 'census:224880';
const MOSQUITO_CONTROL = 'census:107257';
const COOK_ORR_HEALTHCARE = 'census:204802';

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part with the ids of the stubbed sections (the fixture template's county, township,
 * chambers, federal block and party committee) declared to answer nothing, so the lone fragment
 * validates; this family's offices name only the part's ids.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const own = new Set([...mnSpecialDistrictsPart.schedules, ...mnSpecialDistrictsPart.trackSets]);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(named.map((e) => e.schedule))].filter((id) => !own.has(id)),
    trackSets: [...new Set(named.map((e) => e.track_set))].filter((id) => !own.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'MN',
    holidays: (year) => ({ state: 'MN', year, holidays: federalHolidays(year) }),
    parts: [mnSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'mn-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'mn.yaml');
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

describe('Minnesota special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'MN' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names only the part ids, and the part has no id the fragment leaves unnamed', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const offices = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(offices.map((o) => o.schedule));
    const trackSets = new Set(offices.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...mnSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...mnSpecialDistrictsPart.trackSets].sort());
  });

  it('the blocks come in their order', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['fire-protection-district', false],
      ['watershed-district', false],
      ['watershed-management-organization', false],
      ['soil-water-conservation-district', true],
      ['three-rivers-park-district', true],
      ['housing-and-redevelopment-authority', false],
      ['family-services-collaborative', false],
      ['joint-powers-board', false],
      ['regional-library-system', false],
      ['regional-railroad-authority', false],
      ['municipal-power-agency', false],
      ['metropolitan-mosquito-control-district', false],
      ['joint-powers-body', false],
      ['sanitary-district', false],
      ['hospital-district', true],
    ]);
  });

  it('a district of each block gets its board', () => {
    // 103C.315, subd. 1: five supervisors; 103C.311, subd. 2: metropolitan districts elect them by
    // numbered supervisor district, the others at large.
    expect(offices(ANOKA_SWCD)).toEqual(
      [1, 2, 3, 4, 5].map((n): Row => [
        `Anoka County Soil and Water Conservation District Supervisor, District ${String(n)}`,
        'soil-water-conservation-board',
        1,
        false,
        `parent_fallback:${ANOKA_SWCD}:district-${String(n)}`,
      ]),
    );
    expect(offices(NORTH_ST_LOUIS_SWCD)).toEqual([
      [
        'North St Louis Soil and Water Conservation District Supervisor',
        'soil-water-conservation-board',
        5,
        false,
        `county_approx:${NORTH_ST_LOUIS_SWCD}`,
      ],
    ]);
    // 383B.68, subd. 3: five commissioners, one from each district.
    expect(offices(THREE_RIVERS)).toEqual(
      [1, 2, 3, 4, 5].map((n): Row => [
        `Three Rivers Park District Commissioner, District ${String(n)}`,
        'special-district-other',
        1,
        false,
        `parent_fallback:${THREE_RIVERS}:district-${String(n)}`,
      ]),
    );
  });

  it('a district whose board is appointed gets no office', () => {
    for (const key of [
      CENTENNIAL_FIRE,
      COON_CREEK_WATERSHED,
      LOWER_RUM_RIVER_WMO,
      ANOKA_HRA,
      ANOKA_FAMILY_COUNCIL,
      CCLNS_JOINT_POWERS,
      ARROWHEAD_LIBRARY,
      ST_LOUIS_LAKE_RAILROAD,
      MUNICIPAL_POWER_AGENCY,
      MOSQUITO_CONTROL,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('a hospital district gets a board with unknown seat count', () => {
    expect(offices(COOK_ORR_HEALTHCARE)).toEqual([
      [
        'Cook-orr Healthcare District Board',
        'hospital-district-board',
        1,
        false,
        `county_approx:${COOK_ORR_HEALTHCARE}`,
      ],
    ]);
    expect(elections(COOK_ORR_HEALTHCARE)).toEqual([
      ['Cook-orr Healthcare District Board', '2026-11-03', 'general', null],
      ['Cook-orr Healthcare District Board', '2028-11-07', 'general', null],
    ]);
  });

  it('elections follow the schedules', () => {
    // Today 16 November 2026: the window runs from 12 October 2025 to 15 November 2029. The odd
    // districts are elected in 2026 (years ending in 2, 6 and 0), the even ones in 2028 (2, 4, 8);
    // the state primary is the second Tuesday in August, the general the first Tuesday after the
    // first Monday in November.
    expect(elections(THREE_RIVERS)).toEqual([
      ['Three Rivers Park District Commissioner, District 1', '2026-08-11', 'primary', null],
      ['Three Rivers Park District Commissioner, District 1', '2026-11-03', 'general', null],
      ['Three Rivers Park District Commissioner, District 1', '2030-08-13', 'primary', null],
      ['Three Rivers Park District Commissioner, District 1', '2030-11-05', 'general', null],
      ['Three Rivers Park District Commissioner, District 2', '2028-08-08', 'primary', null],
      ['Three Rivers Park District Commissioner, District 2', '2028-11-07', 'general', null],
      ['Three Rivers Park District Commissioner, District 3', '2026-08-11', 'primary', null],
      ['Three Rivers Park District Commissioner, District 3', '2026-11-03', 'general', null],
      ['Three Rivers Park District Commissioner, District 3', '2030-08-13', 'primary', null],
      ['Three Rivers Park District Commissioner, District 3', '2030-11-05', 'general', null],
      ['Three Rivers Park District Commissioner, District 4', '2028-08-08', 'primary', null],
      ['Three Rivers Park District Commissioner, District 4', '2028-11-07', 'general', null],
      ['Three Rivers Park District Commissioner, District 5', '2026-08-11', 'primary', null],
      ['Three Rivers Park District Commissioner, District 5', '2026-11-03', 'general', null],
      ['Three Rivers Park District Commissioner, District 5', '2030-08-13', 'primary', null],
      ['Three Rivers Park District Commissioner, District 5', '2030-11-05', 'general', null],
    ]);
  });

  it('supervisors elected every two years for four-year terms with no group have no known years', () => {
    // Metro SWCDs without a cited stagger stay empty, while non-metro SWCD supervisors carry
    // elected_in_part (Minn. Stat. 103C.315, subd. 2) on every even-year general election.
    expect(elections(ANOKA_SWCD)).toEqual([]);
    expect(elections(NORTH_ST_LOUIS_SWCD)).toEqual([
      [
        'North St Louis Soil and Water Conservation District Supervisor',
        '2026-11-03',
        'general',
        null,
      ],
      [
        'North St Louis Soil and Water Conservation District Supervisor',
        '2028-11-07',
        'general',
        null,
      ],
    ]);
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/mn), expanded with the
// registered Minnesota module over this family's saved units. Every expected value is written by
// hand from the fragment's cited statutes.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'mn');
const REVISOR = 'https://www.revisor.mn.gov/statutes/cite/';

// An office's power rows, compared sorted by power id.
type PowerRow = [string, number, string | null, string | null];

const SWCD_POWERS: readonly PowerRow[] = [
  [
    'public-employee-bargaining',
    3,
    'The district board may employ technical experts and other officers, agents, and employees, permanent and temporary, as the board may require. The supervisors shall determine their qualifications, duties, and compensation.',
    `${REVISOR}103C.321`,
  ],
  [
    'soil-water-conservation',
    3,
    'A district may initiate, construct, operate, and maintain water and soil resource management practices, projects, programs, and systems within the boundaries of the district and use, supplement, or otherwise coordinate contributions from state, federal, Tribal, or local governments and private entities for similar purposes.',
    `${REVISOR}103C.331`,
  ],
];

const PARK_POWERS: readonly PowerRow[] = [
  [
    'property-tax-levy',
    3,
    'the board of park district commissioners may levy taxes on all the taxable property in the county and park district at a rate not exceeding 0.03224 percent of estimated market value.',
    `${REVISOR}383B.73`,
  ],
  [
    'public-employee-bargaining',
    3,
    'The board shall have power to appoint such officers, agents, and employees as it deems necessary for the proper administration of the district. The officers, agents, and employees shall perform such duties and receive such compensation as the board may determine and shall be removable at the pleasure of the board.',
    `${REVISOR}398.10`,
  ],
];

describe('Minnesota statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: mnRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function powersOf(jurisdictionKey: string): PowerRow[][] {
    return officesOf(merged, jurisdictionKey).map((office) =>
      merged.expand.officePowers
        .filter((p) => p.office_key === office.slug)
        .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
        .sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)),
    );
  }

  function entriesOf(blockKey: string) {
    const block = merged.template.template.special_districts.find((b) => b.key === blockKey);
    return block?.offices ?? [];
  }

  it('statute powers carry their quotes', () => {
    // 103C.331 and 103C.321: the supervisors' statute list replaces the type's default, which it
    // carries (soil-water-conservation, 3) now with its quote, on both kinds of supervisor entry.
    expect(powersOf(ANOKA_SWCD)).toEqual([1, 2, 3, 4, 5].map(() => SWCD_POWERS));
    expect(powersOf(NORTH_ST_LOUIS_SWCD)).toEqual([SWCD_POWERS]);
    // 383B.73 and 398.10 (chapter 398 applies through 383B.71): special-district-other has no
    // default, so these rows are the commissioners' only powers.
    expect(powersOf(THREE_RIVERS)).toEqual([1, 2, 3, 4, 5].map(() => PARK_POWERS));
    // A hospital district board with no statute powers carries its office type's national default.
    expect(powersOf(COOK_ORR_HEALTHCARE)).toEqual([
      [['public-hospital-governance', 3, null, null]],
    ]);
  });

  it('terms start as the law says', () => {
    // 103C.315, subd. 2: four-year terms "commencing on the first Monday in January", after the
    // November general election at which supervisors are elected.
    const [atLarge, metro] = entriesOf('soil-water-conservation-district');
    for (const entry of [atLarge, metro]) {
      expect(entry?.term_start).toEqual({
        value: { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
        source_url: `${REVISOR}103C.315`,
        quote:
          'Their successors shall be elected for terms of four years commencing on the first Monday in January and until a successor is elected or appointed and has qualified.',
        citation: 'Minn. Stat. 103C.315, subd. 2',
      });
    }
    if (atLarge?.term_start) {
      expect(termStartDate(atLarge.term_start.value, 2026)).toBe('2027-01-04');
      expect(termStartDate(atLarge.term_start.value, 2028)).toBe('2029-01-01');
    }
    // Minn. Const. art. VII, § 7: Three Rivers Park District commissioners start on the first Monday in January.
    const parks = entriesOf('three-rivers-park-district');
    expect(parks).toHaveLength(5);
    for (const entry of parks) {
      expect(entry.term_start?.value, entry.key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 1,
      });
      expect(entry.term_start?.citation, entry.key).toBe('Minn. Const. art. VII, sec. 7');
    }
  });

  it('school and district pay and ceilings', () => {
    // 103C.315, subd. 4 caps supervisors' pay ("up to $125 per day") and each board sets its rate
    // within it; 383B.70 leaves the commissioners' pay to the board. No statute amount, so every
    // office's pay is not known yet; the per-day cap is no template field and writes no column.
    for (const key of [ANOKA_SWCD, NORTH_ST_LOUIS_SWCD, THREE_RIVERS]) {
      for (const office of officesOf(merged, key)) {
        expect(
          [
            office.pay_kind,
            office.pay_amount_cents,
            office.pay_period,
            office.pay_max_cents,
            office.pay_max_period,
          ],
          office.title,
        ).toEqual([null, null, null, null, null]);
      }
    }
    for (const blockKey of ['soil-water-conservation-district', 'three-rivers-park-district']) {
      for (const entry of entriesOf(blockKey)) {
        expect(entry.pay, entry.key).toEqual({ local: true });
      }
    }
  });
});
