// New Jersey's special-district fragment checked alone, and its classifier run over every New Jersey
// special district of the 2026 Government Units Listing (saved with its sidecar), before the folder
// is the state (D-950). Every expected value below is worked by hand from the fragment and the saved
// listing rows; then the fragment expanded over captured stage 1 units of Monmouth County (34025):
// a district of each block the fragment writes and two no block classifies.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { njRules } from '@citizenrun/rules/states/nj';
import { njSpecialDistrictsPart } from '@citizenrun/rules/states/nj/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { SidecarSchema } from '../../testing/saved-sample.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nj', 'special-districts.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nj');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'nj',
  'special-districts',
);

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

async function blockByPid6(): Promise<ReadonlyMap<string, string | null>> {
  const { template } = await fragmentTemplateForTest(FRAGMENT);
  return new Map((await listing()).map((row) => [row.pid6, blockOf(row, template)]));
}

const UNITS = join(FIXTURE, 'units');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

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
      (id) => !njSpecialDistrictsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter(
      (id) => !njSpecialDistrictsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'NJ',
    holidays: (year) => ({ state: 'NJ', year, holidays: federalHolidays(year) }),
    parts: [njSpecialDistrictsPart, stubs],
  });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'nj-special-districts-'));
  const templatePath = join(tmp, 'nj.yaml');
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

function officeOf(pid6: string, officeTypeId: string) {
  const office = officesOf(run, `census:${pid6}`).find((o) => o.office_type_id === officeTypeId);
  if (office === undefined) {
    throw new Error(`no ${officeTypeId} office for ${pid6}`);
  }
  return office;
}

describe('New Jersey special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'NJ' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...njSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...njSpecialDistrictsPart.trackSets].sort());
  });

  it('blocks keep the order of D-321 and the fire board has its statutory size', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(
      template.special_districts.map((b) => [
        b.key,
        b.elected.value,
        b.offices.map((o) => [
          o.key,
          o.office_type,
          o.seats.count?.value ?? null,
          o.body_size?.value ?? null,
          o.term_years?.value ?? null,
          o.stagger.length,
          o.elected_in_part?.value ?? null,
          o.schedule,
          o.track_set,
        ]),
      ]),
    ).toEqual([
      [
        'fire-district',
        true,
        [
          [
            'fire-district-commissioners-november',
            'fire-district-board',
            5,
            5,
            3,
            0,
            true,
            'nj_district_fire_november',
            'nj_district_fire_november',
          ],
          [
            'fire-district-commissioners',
            'fire-district-board',
            5,
            5,
            3,
            0,
            true,
            'nj_district_fire',
            'nj_district_fire',
          ],
        ],
      ],
      ['utilities-authority', false, []],
      ['soil-conservation-district', false, []],
      ['sewerage-authority', false, []],
    ]);
  });

  it('every special district of the listing is classified or left to the placeholder', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rows = await listing();
    expect(rows.length).toBe(220);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = `${blockOf(row, template) ?? 'none'} ${row.active ? 'active' : 'inactive'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      'fire-district active': 170,
      'none active': 9,
      'sewerage-authority active': 18,
      'soil-conservation-district active': 14,
      'utilities-authority active': 9,
    });
  });

  it('a district of each block falls in its block', async () => {
    const blocks = await blockByPid6();
    expect(blocks.get('152402')).toBe('fire-district'); // Wall Township Fire District 1
    expect(blocks.get('152268')).toBe('fire-district'); // Evesham Township Fire District No 1
    expect(blocks.get('235786')).toBe('fire-district'); // Mantua Twp Fire Dist 1
    expect(blocks.get('130979')).toBe('utilities-authority'); // Western Monmouth (80 - SEWERAGE)
    expect(blocks.get('225402')).toBe('utilities-authority'); // Southeast Monmouth MUA (91)
    expect(blocks.get('109244')).toBe('utilities-authority'); // Union County (81)
    expect(blocks.get('130969')).toBe('soil-conservation-district'); // Freehold
    expect(blocks.get('130978')).toBe('sewerage-authority'); // Bay Shore Regional
    expect(blocks.get('152435')).toBe('sewerage-authority'); // Rockaway Valley Regional Sewage
    expect(blocks.get('152443')).toBe('sewerage-authority'); // Pequannock-Lincoln Park-Fairfield
    expect(blocks.get('152378')).toBe('sewerage-authority'); // Stony Brook Regional Sewer
  });

  it('a district no block classifies gets the placeholder', async () => {
    // No enabling act read for these: each takes PIPE-expand step 3's placeholder office.
    const blocks = await blockByPid6();
    for (const pid6 of [
      '109182', // Northwest Bergen County Utility Authority
      '130972', // Two Rivers Water Reclamation Authority
      '152284', // Delaware River Port Authority
      '152333', // Passaic Valley Sewerage District
      '186575', // Cape May County Bridge Commission
      '192762', // Merchantville Pennsauken Water Commission
      '192769', // Monmouth County Bayshore Outfall Authority
      '202165', // Passaic Valley Water Commission
      '248663', // New Jersey Public Power Authority
    ]) {
      expect(blocks.get(pid6), pid6).toBeNull();
    }
  });

  it('the listing fixture carries its sidecar', async () => {
    const meta = SidecarSchema.parse(
      JSON.parse(await readFile(join(FIXTURE, 'listing.json.meta.json'), 'utf8')),
    );
    const text = await readFile(join(FIXTURE, 'listing.json'), 'utf8');
    expect(meta.url).toBe(
      'https://www2.census.gov/programs-surveys/gus/datasets/2026/gov_units_2026.zip',
    );
    expect(meta.transformations?.join(' ')).toContain('220 rows');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });

  it('a fire district gets its commissioners', () => {
    expect(unitOffices('152402')).toEqual([
      [
        'Wall Township Fire District 1 Board of Fire Commissioners',
        'fire-district-board',
        5,
        false,
        'county_approx:census:152402',
      ],
    ]);
  });

  it('an appointed authority gets no office', () => {
    // Utilities authorities (N.J.S.A. 40:14B-4(a)), a soil conservation district (4:24-18) and a
    // sewerage authority (40:14A-4(b)).
    for (const pid6 of ['130979', '225402', '130969', '130978']) {
      expect(unitOffices(pid6), pid6).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(unitOffices('130972')).toEqual([
      [
        'Two Rivers Water Reclamation Authority',
        'special-district-other',
        1,
        true,
        'county_approx:census:130972',
      ],
    ]);
    expect(unitOffices('192769')).toEqual([
      [
        'Monmouth County Bayshore Outfall Authority',
        'special-district-other',
        1,
        true,
        'county_approx:census:192769',
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // Wall Township Fire District 1 (census:152402) moved its annual commissioner election to the
    // November general election under N.J.S.A. 40A:14-72.1 (verified in Monmouth County's November
    // 3, 2026 official Clarity ENR results). A placeholder office has no schedule.
    const wall = officeOf('152402', 'fire-district-board');
    expect(wall.seats_up_next).toBeNull();
    expect(electionsOf(run, wall.slug).map((e) => [e.election_date, e.kind])).toEqual([
      ['2025-11-04', 'general'],
      ['2026-11-03', 'general'],
      ['2027-11-02', 'general'],
      ['2028-11-07', 'general'],
      ['2029-11-06', 'general'],
    ]);
    expect(electionsOf(run, officeOf('130972', 'special-district-other').slug)).toEqual([]);
  });
});

// The statute pass on the merged template (D-942): the powers of the elected boards of fire
// commissioners from the Fire District Law (N.J.S.A. 40A:14-70 et seq.), on the Division of Local
// Government Services' copy. Every other block of the family is appointed and writes no office, and
// an unclassified district takes the placeholder, which has no national defaults.
describe('New Jersey statute pass, special-district', () => {
  const FIRE_LAW =
    'https://www.nj.gov/dca/dlgs/programs/au_docs/Statutes/Fire%20District%20Law%20(as%20of%205-15-2026).PDF';
  const LEVY_QUOTE =
    'is voted affirmatively upon by a majority of the legal voters voting in the election, the budget shall be considered finally adopted, and the board of fire commissioners shall certify the amount to be raised by taxation to support the district budget to the assessor of the municipality';
  const STAFF_QUOTE =
    'The commissioners shall, by resolution, appoint persons to, determine the terms of, fix the compensation for, and prescribe the powers, functions and duties of all paid positions so established.';
  const FIRE_POWERS = [
    {
      power: 'property-tax-levy',
      relevance: 2,
      source_url: FIRE_LAW,
      quote: LEVY_QUOTE,
      citation: 'N.J.S.A. 40A:14-78.5(a)',
    },
    {
      power: 'public-employee-bargaining',
      relevance: 3,
      source_url: FIRE_LAW,
      quote: STAFF_QUOTE,
      citation: 'N.J.S.A. 40A:14-81.1(a)',
    },
  ];
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: njRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function fireEntry() {
    const block = merged.template.template.special_districts.find((b) => b.key === 'fire-district');
    const found = block?.offices.find((o) => o.key === 'fire-district-commissioners');
    if (found === undefined) {
      throw new Error('no fire-district-commissioners entry in the merged template');
    }
    return found;
  }

  function mergedOffices(pid6: string) {
    return officesOf(merged, `census:${pid6}`);
  }

  function powerRows(slug: string) {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url]);
  }

  it('statute powers carry their quotes', () => {
    expect(fireEntry().powers).toEqual(FIRE_POWERS);
    const [wall, ...rest] = mergedOffices('152402'); // Wall Township Fire District 1
    expect(rest).toEqual([]);
    expect([wall?.title, wall?.office_type_id, wall?.placeholder]).toEqual([
      'Wall Township Fire District 1 Board of Fire Commissioners',
      'fire-district-board',
      false,
    ]);
    // One row a power id, in power id order; `fire-district-board` has no national defaults, so the
    // statute's two powers are the office's only rows.
    expect(powerRows(wall?.slug ?? '')).toEqual([
      ['property-tax-levy', 2, LEVY_QUOTE, FIRE_LAW],
      ['public-employee-bargaining', 3, STAFF_QUOTE, FIRE_LAW],
    ]);
  });

  it('an appointed or unclassified district carries no powers', () => {
    // Utilities authorities (40:14B-4(a)), a soil conservation district (4:24-18) and a sewerage
    // authority (40:14A-4(b)) are appointed: no office, so no rows.
    for (const pid6 of ['130979', '225402', '130969', '130978']) {
      expect(mergedOffices(pid6), pid6).toEqual([]);
    }
    // No enabling act was read for these, and `special-district-other` has no defaults (D-319).
    for (const pid6 of ['130972', '192769']) {
      const [office, ...rest] = mergedOffices(pid6);
      expect(rest, pid6).toEqual([]);
      expect([office?.office_type_id, office?.placeholder], pid6).toEqual([
        'special-district-other',
        true,
      ]);
      expect(powerRows(office?.slug ?? ''), pid6).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // A February district's terms are fixed by when they expire, at noon on the first Tuesday in
    // March (40A:14-70(c)(2)); a November district's terms begin at noon on the first Tuesday in
    // December (40A:14-70(d)(3)).
    expect(fireEntry().term_start).toBeNull();
    expect(fireEntry().schedule).toBe('nj_district_fire');

    const block = merged.template.template.special_districts.find((b) => b.key === 'fire-district');
    const novEntry = block?.offices.find((o) => o.key === 'fire-district-commissioners-november');
    expect(novEntry?.schedule).toBe('nj_district_fire_november');
    expect(novEntry?.track_set).toBe('nj_district_fire_november');
    expect(novEntry?.term_start?.value).toEqual({
      month: 12,
      day: null,
      nth_weekday: { n: 1, weekday: 'tue' },
      year_offset: 0,
    });
    expect(novEntry?.applies_to?.unit_keys).toContain('census:109243');
    expect(novEntry?.applies_to?.unit_keys).toContain('census:152402');
    expect(novEntry?.applies_to?.unit_keys?.length).toBe(43);
    expect(fireEntry().applies_to?.exclude_unit_keys).toEqual(novEntry?.applies_to?.unit_keys);
  });

  it('school and district pay and ceilings', () => {
    // 40A:14-88: each board fixes its members' compensation, subject to review by the municipal
    // governing body, with no amount and no ceiling in the statute: pay is the body's, so no pay
    // column is set and no maximum is written.
    expect(fireEntry().pay).toEqual({ local: true });
    expect(fireEntry().pay_range).toBeNull();
    const [wall] = mergedOffices('152402');
    expect([
      wall?.pay_kind,
      wall?.pay_amount_cents,
      wall?.pay_period,
      wall?.pay_annual_cents,
      wall?.pay_max_cents,
      wall?.pay_max_period,
    ]).toEqual([null, null, null, null, null, null]);
  });
});
