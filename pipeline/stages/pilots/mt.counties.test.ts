// Montana's counties fragment, alone (D-950): checked as a fragment, merged with the smallest
// sections of the fixture template, validated with the counties part composed alone on the federal
// holiday list, and expanded over the captured county units of Beaverhead (30001), Petroleum
// (30069, the least populous) and Yellowstone (30111, over 15,000: it has an auditor) counties.
// Every expected value is written by hand from the fragment and the cited sections; only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mtRules } from '@citizenrun/rules/states/mt';
import {
  MT_COUNTY_CHARTER,
  MT_COUNTY_COMMISSION,
  MT_COUNTY_CYCLE,
  MT_COUNTY_PARTISAN,
  mtCountiesPart,
} from '@citizenrun/rules/states/mt/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'counties.yaml');
/** The municipal family's city type, which Butte-Silver Bow's extension entries name. */
const STUB_KINDS = { stubKinds: { municipality: 'city' } } as const;
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mt', 'counties');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const BEAVERHEAD = 'census:169404'; // population 10,006
const PETROLEUM = 'census:193659'; // population 525
const YELLOWSTONE = 'census:169433'; // population 171,583
const BUTTE_SILVER_BOW = 'census:108124'; // the consolidated city-county, a municipal unit

const federal = (year: number) => ({ state: 'MT', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Montana part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types
      .filter((t) => t.kind !== 'county' && t.key !== 'municipality')
      .flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !mtCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !mtCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'MT', holidays: federal, parts: [mtCountiesPart, stubs] });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
  tmp = await mkdtemp(join(tmpdir(), 'mt-counties-'));
  const templatePath = join(tmp, 'mt.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubbedIds(whole.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean, string];

/** The unit's offices as [title, office type, seats, placeholder, district], by title. */
function unitOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** The officers 7-4-2203(1) elects in every county, the commission and, above 15,000, the auditor. */
function countyOffices(county: string, geoid: string, auditor: boolean): Row[] {
  const district = `tiger:county:${geoid}`;
  const rows: Row[] = [
    [`${county} Assessor`, 'county-assessor', 1, false, district],
    [`${county} Board of County Commissioners`, 'county-commission', 3, false, district],
    [`${county} Clerk and Recorder`, 'county-clerk', 1, false, district],
    [`${county} Clerk of the District Court`, 'county-row-other', 1, false, district],
    [`${county} Coroner`, 'county-row-other', 1, false, district],
    [`${county} County Attorney`, 'district-attorney', 1, false, district],
    [`${county} Public Administrator`, 'county-row-other', 1, false, district],
    [`${county} Sheriff`, 'sheriff', 1, false, district],
    [`${county} Surveyor`, 'county-row-other', 1, false, district],
    [`${county} Treasurer`, 'county-treasurer', 1, false, district],
  ];
  if (auditor) {
    rows.splice(1, 0, [`${county} Auditor`, 'county-row-other', 1, false, district]);
  }
  return rows;
}

describe('Montana counties fragment', () => {
  it('the fragment checks alone', async () => {
    const fragmentText = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'MT' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const result = validateTemplateText(whole.text, {
      state: 'MT',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    const offices = county.flatMap((t) => t.offices);
    const partisanOffices = offices.filter((o) => !o.key.endsWith('-nonpartisan'));
    const nonpartisanOffices = offices.filter((o) => o.key.endsWith('-nonpartisan'));
    expect(partisanOffices.map((o) => [o.key, o.office_type, o.schedule])).toEqual([
      ['county-commissioners', 'county-commission', MT_COUNTY_COMMISSION],
      ['county-attorney', 'district-attorney', MT_COUNTY_CYCLE],
      ['clerk-of-district-court', 'county-row-other', MT_COUNTY_CYCLE],
      ['clerk-and-recorder', 'county-clerk', MT_COUNTY_CYCLE],
      ['sheriff', 'sheriff', MT_COUNTY_CYCLE],
      ['treasurer', 'county-treasurer', MT_COUNTY_CYCLE],
      ['county-auditor', 'county-row-other', MT_COUNTY_CYCLE],
      ['county-surveyor', 'county-row-other', MT_COUNTY_CYCLE],
      ['assessor', 'county-assessor', MT_COUNTY_CYCLE],
      ['coroner', 'county-row-other', MT_COUNTY_CYCLE],
      ['public-administrator', 'county-row-other', MT_COUNTY_CYCLE],
    ]);
    expect(nonpartisanOffices.map((o) => o.key)).toEqual([
      'granite-county-commissioners-nonpartisan',
      ...partisanOffices.map((o) => `${o.key}-nonpartisan`),
    ]);
    expect(nonpartisanOffices.every((o) => o.partisan?.value === false)).toBe(true);
    const consolidated = whole.template.government_types
      .filter((t) => t.key === 'municipality')
      .flatMap((t) => t.offices);
    expect(consolidated.map((o) => [o.key, o.office_type, o.schedule, o.track_set])).toEqual([
      [
        'butte-silver-bow-chief-executive',
        'county-executive',
        MT_COUNTY_CHARTER,
        MT_COUNTY_CHARTER,
      ],
      [
        'butte-silver-bow-council-of-commissioners',
        'county-commission',
        MT_COUNTY_CHARTER,
        MT_COUNTY_CHARTER,
      ],
    ]);
    expect(consolidated.every((o) => o.partisan?.value === false)).toBe(true);
    expect([...new Set([...offices, ...consolidated].map((o) => o.schedule))].sort()).toEqual(
      [...mtCountiesPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [MT_COUNTY_CHARTER, MT_COUNTY_PARTISAN].sort(),
    );
    expect(mtCountiesPart.trackSets).toEqual([MT_COUNTY_PARTISAN, MT_COUNTY_CHARTER]);
    // The county governing body sets the officers' salaries on the compensation board's
    // recommendation (7-4-2503(1)(a)), so the part gives no countyPay.
    expect(whole.template.county_pay).toBe('local');
    expect(mtCountiesPart.countyPay).toBeUndefined();
    // Three commissioners by default (7-4-2101), six-year terms (7-4-2105); the officers four
    // (7-4-2205). Every entry leaves out the consolidated city-county governments, whose
    // charters set their offices, and separates the eleven nonpartisan ordinary counties.
    expect(partisanOffices[0]?.seats.count?.value).toBe(3);
    expect(partisanOffices[0]?.term_years?.value).toBe(6);
    expect(partisanOffices.slice(1).every((o) => o.term_years?.value === 4)).toBe(true);
    const pattern = new RegExp(partisanOffices[0]?.applies_to?.name_pattern ?? '');
    const partisanOfficerPattern = new RegExp(partisanOffices[1]?.applies_to?.name_pattern ?? '');
    const nonpartisanPattern = new RegExp(
      nonpartisanOffices.find((o) => o.key === 'county-commissioners-nonpartisan')?.applies_to
        ?.name_pattern ?? '',
    );
    const nonpartisanOfficerPattern = new RegExp(
      nonpartisanOffices.find((o) => o.key === 'sheriff-nonpartisan')?.applies_to?.name_pattern ??
        '',
    );
    expect(pattern.test('Beaverhead County')).toBe(true);
    expect(pattern.test('Park County')).toBe(false);
    expect(nonpartisanPattern.test('Park County')).toBe(true);
    expect(nonpartisanPattern.test('Beaverhead County')).toBe(false);
    expect(nonpartisanOfficerPattern.test('Granite County')).toBe(true);
    expect(pattern.test('Butte-Silver Bow')).toBe(false);
    expect(pattern.test('Anaconda-Deer Lodge County')).toBe(false);
    // Granite County stays on the 6-year commissioners entry until 2027-07-01 via exclude_unit_keys_from.
    expect(pattern.test('Granite County')).toBe(true);
    expect(partisanOffices[0]?.applies_to?.exclude_unit_keys_from).toEqual([
      { unit_key: 'county:30039', from: '2027-07-01' },
    ]);
    expect(partisanOfficerPattern.test('Granite County')).toBe(false);
    const graniteCommissioners = offices.find(
      (o) => o.key === 'granite-county-commissioners-nonpartisan',
    );
    expect(graniteCommissioners?.term_years?.value).toBe(4);
    expect(graniteCommissioners?.partisan?.value).toBe(false);
    expect(graniteCommissioners?.effective_from?.value).toBe('2027-07-01');
    expect(graniteCommissioners?.effective_from?.quote).toContain('fiscal year');
    expect(
      partisanOffices
        .slice(1)
        .every((o) => o.applies_to?.name_pattern === partisanOffices[1]?.applies_to?.name_pattern),
    ).toBe(true);
    expect(
      nonpartisanOffices
        .filter(
          (o) =>
            o.key !== 'granite-county-commissioners-nonpartisan' &&
            o.key !== 'county-commissioners-nonpartisan',
        )
        .every(
          (o) =>
            o.applies_to?.name_pattern ===
            nonpartisanOffices.find((entry) => entry.key === 'sheriff-nonpartisan')?.applies_to
              ?.name_pattern,
        ),
    ).toBe(true);
    // 7-6-2401(1): the auditor's office exists in every county of more than 15,000 people; only
    // the auditor entries are narrowed by population.
    expect(
      offices
        .filter((o) => o.applies_to?.population_min !== null)
        .map((o) => [o.key, o.applies_to?.population_min, o.applies_to?.population_max]),
    ).toEqual([
      ['county-auditor', 15001, null],
      ['county-auditor-nonpartisan', 15001, null],
    ]);
  });
  it('each saved unit expands to its offices', () => {
    expect(unitOffices(YELLOWSTONE)).toEqual(countyOffices('Yellowstone County', '30111', true));
    expect(unitOffices(BEAVERHEAD)).toEqual(countyOffices('Beaverhead County', '30001', false));
    expect(unitOffices(PETROLEUM)).toEqual(countyOffices('Petroleum County', '30069', false));
  });

  it('no county office is given an election year no source anchors', () => {
    // The commission's part elects at each even year's general (7-4-2104(1)) but its seats serve
    // six years (7-4-2105) with no cited stagger, so which seats are up is each county's: its years
    // are unknown and no election is written (D-923). The officers' years come only from a result
    // cycle (D-942), which the saved units do not carry.
    const offices = [YELLOWSTONE, BEAVERHEAD, PETROLEUM].flatMap((key) => officesOf(run, key));
    expect(offices).toHaveLength(31);
    for (const office of offices) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('county pay is left to the county', () => {
    // 7-4-2503(1)(a): the county governing body sets the salaries on the compensation board's
    // recommendation, so no office carries an amount.
    const offices = [YELLOWSTONE, BEAVERHEAD, PETROLEUM].flatMap((key) => officesOf(run, key));
    expect(offices.map((o) => o.pay_annual_cents).filter((pay) => pay !== null)).toEqual([]);
  });
  it('Butte-Silver Bow takes the offices its own site names, and no general county office', () => {
    // bsbmt.gov: "led by an elected Chief Executive and twelve Council of Commissioners who
    // represent our districts." The charter sets their years and filing, which no source read
    // gives, so neither office has an election.
    const offices = officesOf(run, BUTTE_SILVER_BOW);
    expect(
      offices
        .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
    ).toEqual([
      ['Butte-Silver Bow Chief Executive', 'county-executive', 1, false],
      ...Array.from({ length: 12 }, () => [
        'Butte-Silver Bow Council of Commissioners',
        'county-commission',
        1,
        false,
      ]),
    ]);
    expect(offices.flatMap((o) => electionsOf(run, o.slug))).toEqual([]);
  });
});

// The statute pass (D-942): the merged template (every family's fragment with state.yaml) expanded
// over the same saved units with the registered module. Power ids and relevance are written by hand
// from the fragment's entries and the sections they quote.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'mt');
const CODE = 'https://mca.legmt.gov/bills/mca/';

function byPower(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('Montana statute pass, county', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: mtRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function entry(typeKey: string, key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.key === typeKey)
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) throw new Error(`no ${typeKey} entry ${key}`);
    return found;
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found[0] === undefined) throw new Error(`no office titled ${title}`);
    return found[0];
  }

  function powersOf(slug: string) {
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The board's powers: zoning (76-2-201(1)), building codes (50-60-301(1)), abatements and the
  // school mills they cut (15-24-1402(2)(a), (4)), the detention center (7-32-2201(4)), the board of
  // health it sits on (50-2-104(1)(a)), county roads (7-14-2101(1)(a)(i)), the levy (7-6-4036(1)),
  // deputies' pay (7-4-2505(1)), investment (7-6-202(2)), the tax appeal board it appoints
  // (15-15-101(1)), the canvass (13-15-401(1)) and the election judges (13-4-101).
  const COMMISSION: [string, number][] = [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['tax-abatements', 3],
    ['school-tax-abatements', 2],
    ['police-jail-budget', 2],
    ['public-health-programs', 2],
    ['local-transport-funding', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 2],
    ['public-fund-investment', 2],
    ['assessment-appeals', 1],
    ['election-administration', 2],
    ['poll-worker-appointments', 3],
  ];

  const CASES: [
    unit: string,
    title: string,
    typeKey: string,
    key: string,
    powers: [string, number][],
  ][] = [
    [
      YELLOWSTONE,
      'Yellowstone County Board of County Commissioners',
      'county',
      'county-commissioners',
      COMMISSION,
    ],
    [
      PETROLEUM,
      'Petroleum County Board of County Commissioners',
      'county',
      'county-commissioners',
      COMMISSION,
    ],
    [
      BEAVERHEAD,
      'Beaverhead County County Attorney',
      'county',
      'county-attorney',
      [['charging-decisions', 3]],
    ],
    [
      BEAVERHEAD,
      'Beaverhead County Clerk and Recorder',
      'county',
      'clerk-and-recorder',
      [['election-administration', 2]],
    ],
    [BEAVERHEAD, 'Beaverhead County Sheriff', 'county', 'sheriff', [['jail-and-patrol', 3]]],
    [
      BEAVERHEAD,
      'Beaverhead County Treasurer',
      'county',
      'treasurer',
      [['public-fund-investment', 2]],
    ],
    [
      BUTTE_SILVER_BOW,
      'Butte-Silver Bow Chief Executive',
      'municipality',
      'butte-silver-bow-chief-executive',
      [['public-employee-bargaining', 2]],
    ],
  ];

  it('statute powers carry their quotes', () => {
    for (const [unit, title, typeKey, key, powers] of CASES) {
      const written = entry(typeKey, key);
      expect(
        written.powers.map((p) => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      const rows = powersOf(mergedOffice(unit, title).slug);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byPower),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower),
      );
      for (const row of rows) {
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
      }
    }
    // Every county entry's power cites the Code on the Legislature's host.
    for (const [, , typeKey, key] of CASES.filter((c) => c[2] === 'county')) {
      for (const power of entry(typeKey, key).powers) {
        expect(power.source_url.startsWith(CODE), `${key} ${power.power}`).toBe(true);
      }
    }
    const sheriff = powersOf(mergedOffice(BEAVERHEAD, 'Beaverhead County Sheriff').slug);
    expect(sheriff[0]?.quote).toBe(
      'The sheriff shall: (1) preserve the peace; (2) arrest and take before the nearest magistrate for examination all persons who attempt to commit or have committed a public offense;',
    );
    expect(sheriff[0]?.source_url).toBe(
      'https://mca.legmt.gov/bills/mca/title_0070/chapter_0320/part_0210/section_0210/0070-0320-0210-0210.html',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // A commission's default that no section read grants is not carried.
    const commission = powersOf(
      mergedOffice(YELLOWSTONE, 'Yellowstone County Board of County Commissioners').slug,
    );
    expect(defaults.get('county-commission')?.has('local-wage-labor-standards')).toBe(true);
    expect(commission.map((r) => r.power_id)).not.toContain('local-wage-labor-standards');
    expect(commission.every((r) => r.quote !== null)).toBe(true);
    // Nor is the clerk and recorder's statewide-rules default.
    const clerk = powersOf(mergedOffice(BEAVERHEAD, 'Beaverhead County Clerk and Recorder').slug);
    expect(clerk.map((r) => r.power_id)).toEqual(['election-administration']);
    // The assessor's entry carries MCA 7-4-3007(1) (assessor certification training, relevance 1),
    // replacing the county-assessor national default with its quoted statutory row.
    const assessorQuote =
      'each assessor, before entering the duties of office, shall: (a) take and file with the county clerk the constitutional oath of office; and (b) certify to the county clerk that: (i) the assessor has satisfactorily completed the assessor certification training as provided in 15-7-106(4); or (ii) the assessor intends to take the assessor certification training';
    const assessorUrl =
      'https://mca.legmt.gov/bills/mca/title_0070/chapter_0040/part_0300/section_0070/0070-0040-0300-0070.html';
    expect(entry('county', 'assessor').powers).toEqual([
      {
        power: 'property-assessment',
        relevance: 1,
        source_url: assessorUrl,
        quote: assessorQuote,
        citation: 'MCA 7-4-3007(1)',
      },
    ]);
    const assessor = powersOf(mergedOffice(BEAVERHEAD, 'Beaverhead County Assessor').slug);
    expect(
      assessor.map((r) => [r.power_id, r.relevance, r.source_url, r.quote, r.confidence]),
    ).toEqual([['property-assessment', 1, assessorUrl, assessorQuote, 'low']]);
    // Butte-Silver Bow's council carries the general Montana governing-body statutory powers.
    expect(entry('municipality', 'butte-silver-bow-council-of-commissioners').powers).toHaveLength(
      7,
    );
    const council = officesOf(merged, BUTTE_SILVER_BOW).filter(
      (o) => o.title === 'Butte-Silver Bow Council of Commissioners',
    );
    expect(council).toHaveLength(12);
    for (const office of council) {
      const rows = powersOf(office.slug);
      expect(rows).toHaveLength(7);
      expect(rows.every((r) => r.quote !== null && r.source_url !== null)).toBe(true);
    }
    // The surveyor's type (county-row-other) has no national default; the entry carries its cited
    // highway-and-bridge supervision power (MCA § 7-4-2812).
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(
      powersOf(mergedOffice(BEAVERHEAD, 'Beaverhead County Surveyor').slug).map((r) => [
        r.power_id,
        r.relevance,
        r.source_url,
      ]),
    ).toEqual([
      [
        'local-transport-funding',
        2,
        'https://mca.legmt.gov/bills/mca/title_0070/chapter_0040/part_0280/section_0120/0070-0040-0280-0120.html',
      ],
    ]);
  });

  it('terms start as the law says', () => {
    // 7-4-2105(1): a commissioner takes office on January 1 after the election; 7-4-2205(3)(b):
    // the officers of 7-4-2203 at 12:01 a.m. on January 1 following the election.
    const rule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const commission = entry('county', 'county-commissioners').term_start;
    expect(commission?.value).toEqual(rule);
    expect(commission?.citation).toBe('MCA 7-4-2105(1)');
    for (const key of [
      'county-attorney',
      'clerk-of-district-court',
      'clerk-and-recorder',
      'sheriff',
      'treasurer',
      'county-auditor',
      'county-surveyor',
      'assessor',
      'coroner',
      'public-administrator',
    ]) {
      const start = entry('county', key).term_start;
      expect(start?.value, key).toEqual(rule);
      expect(start?.citation, key).toBe('MCA 7-4-2205(3)(b)');
      expect(start?.source_url, key).toBe(
        'https://mca.legmt.gov/bills/mca/title_0070/chapter_0040/part_0220/section_0050/0070-0040-0220-0050.html',
      );
    }
    // Butte-Silver Bow's charter sets its officers' terms; it was not read, so no rule is written.
    expect(entry('municipality', 'butte-silver-bow-chief-executive').term_start).toBeNull();
  });
});
