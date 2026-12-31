// Nevada's special-district fragment checked alone, its classifier run over every Nevada special
// district of the 2026 Government Units Listing (saved with its sidecar), and the fragment expanded
// over captured stage 1 units of Churchill (32001), Douglas (32005), Nye (32023) and Washoe (32031)
// counties: one district of each block and one no block classifies, before the folder is the state
// (D-950, D-951). Every expected value below is worked by hand from the fragment, the part and the
// saved rows.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nvRules } from '@citizenrun/rules/states/nv';
import { nvSpecialDistrictsPart } from '@citizenrun/rules/states/nv/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { SidecarSchema } from '../../testing/saved-sample.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nv', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'nv',
  'special-districts',
);
const UNITS = join(FIXTURE, 'units');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

type ListingRow = {
  readonly pid6: string;
  readonly unit_name: string;
  readonly function_name: string | null;
  readonly county_geoid: string | null;
  readonly active: boolean;
};

async function listing(): Promise<readonly ListingRow[]> {
  return JSON.parse(await readFile(join(FIXTURE, 'listing.json'), 'utf8')) as ListingRow[];
}

function unitOf(row: ListingRow): ExpandUnit {
  const key = `census:${row.pid6}`;
  return {
    key,
    kind: 'special_district',
    name: row.unit_name,
    population: null,
    censusActive: row.active,
    timezone: null,
    unitTypeCode: null,
    functionName: row.function_name,
    schoolLevel: null,
    countyGeoid: row.county_geoid,
    placeGeoid: null,
    ownDistrictKey: `county_approx:${key}`,
    exactViaKeys: [],
  };
}

/** The key of the block a listing row falls in, or null when none classifies it. */
function blockOf(row: ListingRow, template: StateTemplate): string | null {
  const match = matchUnit(unitOf(row), template);
  return match.kind === 'special_district'
    ? (template.special_districts[match.index]?.key ?? null)
    : null;
}

/** The part with the ids of the sections fragmentTemplateForTest stubs, which give nothing. */
function withStubbedIds(template: StateTemplate): StateRules {
  const entries = [
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...templateOfficeEntries(template).map(({ entry }) => entry),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(entries.map((e) => e.schedule))].filter(
      (id) => !nvSpecialDistrictsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter(
      (id) => !nvSpecialDistrictsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'NV',
    holidays: (year) => ({ state: 'NV', year, holidays: federalHolidays(year) }),
    parts: [nvSpecialDistrictsPart, stubs],
  });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'nv-special-districts-'));
  const templatePath = join(tmp, 'nv.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubbedIds(whole.template),
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function unitOffices(pid6: string) {
  return officesOf(run, `census:${pid6}`).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function board(pid6: string, title: string, type: string, seats: number) {
  return [[title, type, seats, false, `county_approx:census:${pid6}`]];
}

function electionDates(pid6: string): readonly (readonly [string, string, string | null])[] {
  return officesOf(run, `census:${pid6}`).flatMap((o) =>
    electionsOf(run, o.slug).map((e) => [e.election_date, e.kind, e.party] as const),
  );
}

describe('Nevada special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'NV' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...nvSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...nvSpecialDistrictsPart.trackSets].sort(),
    );
  });

  it("blocks keep D-321's order and each elected board has its statutory size", async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(
      template.special_districts.map((b) => [
        b.key,
        b.elected.value,
        b.offices.map((o) => [
          o.office_type,
          o.seats.count?.value ?? null,
          o.term_years?.value ?? null,
          o.schedule,
          o.partisan?.value ?? null,
        ]),
      ]),
    ).toEqual([
      [
        'general-improvement-district-water',
        true,
        [['water-district-board', 5, 4, 'nv_district_biennial', false]],
      ],
      ['irrigation-district', false, []],
      ['water-conservancy-district', false, []],
      [
        'conservation-district',
        true,
        [['soil-water-conservation-board', 5, 4, 'nv_district_conservation', false]],
      ],
      ['general-improvement-district-ex-officio', false, []],
      [
        'general-improvement-district',
        true,
        [['special-district-other', 5, 4, 'nv_district_biennial', false]],
      ],
      ['library-district', false, []],
      ['housing-authority', false, []],
      [
        'county-hospital-district',
        true,
        [['hospital-district-board', 5, 4, 'nv_district_biennial', false]],
      ],
    ]);
    // Each board is elected in parts with no split a source gives per district (D-993 item 1).
    for (const block of template.special_districts) {
      for (const office of block.offices) {
        expect(office.stagger, office.key).toEqual([]);
        expect(office.elected_in_part?.value, office.key).toBe(true);
      }
    }
  });

  it('every special district of the listing is classified or left to the placeholder', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rows = await listing();
    expect(rows.length).toBe(134);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      'conservation-district active': 28,
      'general-improvement-district active': 49,
      'general-improvement-district-ex-officio active': 1,
      'general-improvement-district-water active': 10,
      'housing-authority active': 2,
      'irrigation-district active': 3,
      'library-district active': 7,
      'none active': 30,
      'none inactive': 1,
      'water-conservancy-district active': 3,
    });
  });

  it('the listing fixture carries its sidecar', async () => {
    const meta = SidecarSchema.parse(
      JSON.parse(await readFile(join(FIXTURE, 'listing.json.meta.json'), 'utf8')),
    );
    const text = await readFile(join(FIXTURE, 'listing.json'), 'utf8');
    expect(meta.url).toBe(
      'https://www2.census.gov/programs-surveys/gus/datasets/2026/gov_units_2026.zip',
    );
    expect(meta.transformations?.join(' ')).toContain('134 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });

  it('a general improvement district gets its trustees', () => {
    expect(unitOffices('152097')).toEqual(
      board(
        '152097',
        'Kingsbury General Improvement District Board of Trustees',
        'special-district-other',
        5,
      ),
    );
    expect(unitOffices('204915')).toEqual(
      board(
        '204915',
        'Sun Valley General Improvement District Board of Trustees',
        'water-district-board',
        5,
      ),
    );
  });

  it('a conservation district gets its elected supervisors', () => {
    expect(unitOffices('130724')).toEqual(
      board(
        '130724',
        'Washoe-storey Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
      ),
    );
  });

  it('a district whose board is not elected by its voters gets no office', () => {
    // Irrigation (539.123: landowners vote by acreage), water conservancy (541.100: the Governor
    // appoints), library (379.022: the county commissioners appoint) and housing (315.370).
    for (const pid6 of ['195201', '108932', '152144', '152153']) {
      expect(unitOffices(pid6), pid6).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // A fire protection district: NRS 474 elects three or five directors for a district formed by
    // election and makes the county commissioners its board for one formed by ordinance.
    expect(unitOffices('152096')).toEqual([
      [
        'Tahoe Douglas Fire Protection District',
        'special-district-other',
        1,
        true,
        'county_approx:census:152096',
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // Today is 8 December 2026; the expansion writes the elections from 400 days before it to 1,095
    // days after (3 November 2025 to 7 December 2029). Trustees stand at the even-year primary
    // (the second Tuesday in June: 9 June 2026, 13 June 2028) and general election (3 November
    // 2026, 7 November 2028), both nonpartisan; conservation supervisors have no computed date.
    const biennial: readonly (readonly [string, string, string | null])[] = [
      ['2026-06-09', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-06-13', 'primary', null],
      ['2028-11-07', 'general', null],
    ];
    for (const pid6 of ['152097', '204915']) {
      expect(electionDates(pid6), pid6).toEqual(biennial);
    }
    expect(electionDates('130724')).toEqual([]);
    expect(electionDates('152096')).toEqual([]);
  });

  it('each elected board has its seats up unknown', () => {
    for (const pid6 of ['152097', '204915', '130724']) {
      for (const office of officesOf(run, `census:${pid6}`)) {
        expect(office.seats_up_next, pid6).toBeNull();
      }
    }
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/nv), expanded with the
// registered Nevada module over this family's saved units. Every expected value is written by hand
// from the fragment's cited sections of the Nevada Revised Statutes (NRS 318 and 548).
const MERGED = join(repoRoot(), 'data', 'templates', 'nv');
const NRS = 'https://www.leg.state.nv.us/NRS/';
const GID_WATER = 'census:204915'; // Sun Valley General Improvement District
const GID_OTHER = 'census:152097'; // Kingsbury General Improvement District
const CONSERVATION = 'census:130724'; // Washoe-Storey Conservation District
const FIRE_PLACEHOLDER = 'census:152096'; // Tahoe Douglas Fire Protection District

type PowerRow = [string, number, string | null, string | null];

/** The expansion's row order is not the template's; compare by power id. */
function byPowerId(a: PowerRow, b: PowerRow): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

const GID_LEVY: PowerRow = [
  'property-tax-levy',
  3,
  'To levy and collect taxes, the board shall determine, in each year, the amount of money necessary to be raised by taxation, taking into consideration other sources of revenue of the district, and shall fix a rate of levy',
  `${NRS}NRS-318.html#NRS318Sec230`,
];
const GID_STAFF: PowerRow = [
  'public-employee-bargaining',
  3,
  'The board shall have the power to prescribe the duties of officers, agents, employees and servants, and fix their compensation.',
  `${NRS}NRS-318.html#NRS318Sec185`,
];

const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  [GID_WATER]: [
    [
      'water-supply-rates',
      3,
      'The board may fix, and from time to time increase or decrease, electric energy, cemetery, swimming pool, other recreational facilities, television, FM radio, sewer, water, storm drainage, flood control, snow removal, lighting, garbage or refuse rates, tolls or charges other than special assessments',
      `${NRS}NRS-318.html#NRS318Sec197`,
    ],
    GID_LEVY,
    GID_STAFF,
  ],
  [GID_OTHER]: [GID_LEVY, GID_STAFF],
  [CONSERVATION]: [
    [
      'soil-water-conservation',
      3,
      'a district and the supervisors thereof shall have the power: 1. To develop comprehensive plans for the conservation of renewable natural resources within the district',
      `${NRS}NRS-548.html#NRS548Sec375`,
    ],
    [
      'public-employee-bargaining',
      3,
      'The supervisors may employ a secretary, technical experts, and such other officers, agents and employees, permanent and temporary, as they may require, and shall determine their qualifications, duties and compensation.',
      `${NRS}NRS-548.html#NRS548Sec315`,
    ],
  ],
};

describe('Nevada statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: nvRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function onlyOffice(jurisdictionKey: string) {
    const found = officesOf(merged, jurisdictionKey);
    expect(found, jurisdictionKey).toHaveLength(1);
    const [office] = found;
    if (office === undefined) {
      throw new Error(`no office for ${jurisdictionKey}`);
    }
    return office;
  }

  function powersOf(jurisdictionKey: string): PowerRow[] {
    const office = onlyOffice(jurisdictionKey);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPowerId);
  }

  function entryOf(blockKey: string) {
    const block = merged.template.template.special_districts.find((b) => b.key === blockKey);
    const [entry] = block?.offices ?? [];
    if (entry === undefined) {
      throw new Error(`no office entry in ${blockKey}`);
    }
    return entry;
  }

  it('statute powers carry their quotes', () => {
    for (const [key, expected] of Object.entries(STATUTE_POWERS)) {
      expect(powersOf(key), key).toEqual([...expected].sort(byPowerId));
    }
  });

  it('a placeholder district office takes no powers', () => {
    // special-district-other has no national default, and the placeholder of a district no block
    // classifies takes none of the fragment's entries.
    expect(powersOf(FIRE_PLACEHOLDER)).toEqual([]);
    expect(onlyOffice(FIRE_PLACEHOLDER).placeholder).toBe(true);
  });

  it('terms start as the law says', () => {
    // NRS 318.090(6): a trustee's 4-year term ends on the first Monday in January after the general
    // election that elects the successor; NRS 548.290(2): supervisors take office on the first
    // Monday in January after their election.
    const firstMondayOfJanuaryNextYear = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    expect(entryOf('general-improvement-district-water').term_start).toEqual({
      value: firstMondayOfJanuaryNextYear,
      source_url: `${NRS}NRS-318.html#NRS318Sec090`,
      quote:
        'Each term of office of 4 years terminates on the first Monday in January next following the general election at which a successor in office is elected, as provided in NRS 318.083 or 318.095.',
      citation: 'NRS 318.090(6)',
    });
    expect(entryOf('general-improvement-district').term_start?.value).toEqual(
      firstMondayOfJanuaryNextYear,
    );
    const conservation = entryOf('conservation-district').term_start;
    expect(conservation).toEqual({
      value: firstMondayOfJanuaryNextYear,
      source_url: `${NRS}NRS-548.html#NRS548Sec290`,
      quote:
        'Elected supervisors shall take office on the 1st Monday in January following their election.',
      citation: 'NRS 548.290(2)',
    });
    if (conservation !== null) {
      // Elected in November 2026, the term begins Monday 4 January 2027; in 2028, Monday 1 January 2029.
      expect(termStartDate(conservation.value, 2026)).toBe('2027-01-04');
      expect(termStartDate(conservation.value, 2028)).toBe('2029-01-01');
    }
  });

  it('school and district pay and ceilings', () => {
    // NRS 548.310: conservation supervisors receive no compensation. NRS 318.085(6), (7): trustees
    // are paid only as a majority of the board votes, within a yearly maximum ($6,000, or $14,500
    // for a district granted the powers of 318.140, 318.142 and 318.144), so the body sets the pay
    // and, with no source naming each district's powers, no maximum reaches an office (D-317).
    expect(entryOf('general-improvement-district-water').pay).toEqual({ local: true });
    expect(entryOf('general-improvement-district').pay).toEqual({ local: true });
    const payColumns = (key: string) => {
      const office = onlyOffice(key);
      return [
        office.pay_kind,
        office.pay_amount_cents,
        office.pay_period,
        office.pay_annual_cents,
        office.pay_max_cents,
        office.pay_max_period,
      ];
    };
    expect(payColumns(CONSERVATION)).toEqual(['none', 0, 'year', 0, null, null]);
    for (const key of [GID_WATER, GID_OTHER, FIRE_PLACEHOLDER]) {
      expect(payColumns(key), key).toEqual([null, null, null, null, null, null]);
    }
  });
});
