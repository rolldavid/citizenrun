// Texas's special-district fragment checked alone and expanded in process over saved special
// districts (one per block, and two no block classifies) with the family's rules part composed
// with the base, whose `tx_local` track set the fragment's offices name (D-950, D-951). Every
// expected value below is worked by hand from the fragment, the saved listing rows, the part and
// the base; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { txRules } from '@citizenrun/rules/states/tx';
import { txBaseRules } from '@citizenrun/rules/states/tx/base';
import { txSpecialDistrictsPart } from '@citizenrun/rules/states/tx/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadStatutePayFile } from '../../pay/data-files.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { currentStatuteRows, officePay } from '../expand/pay.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tx', 'special-districts.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'tx');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'tx',
  'special-districts',
);

// One saved unit per block of the fragment.
const DENTON_MUD_4 = 'census:218469';
const FRISCO_WEST_WCID = 'census:218468';
const DENTON_FWSD_6 = 'census:200917';
const CALHOUN_DRAINAGE_6 = 'census:157219';
const CAMERON_DRAINAGE_1 = 'census:135342';
const CAMERON_IRRIGATION_2 = 'census:157229';
const DENTON_SOIL_AND_WATER = 'census:157336';
const DENTON_HOUSING = 'census:157349';
const DENCO_9_1_1 = 'census:135386';
const DENTON_HOUSING_FINANCE = 'census:113820';
const CANYON_LAKE_LIBRARY = 'census:216707';
// And two that no block classifies.
const DENTON_ESD_1 = 'census:247027';
const CAMERON_WID_10 = 'census:135344';

const tmpDirs: string[] = [];
let run: PilotRun;
let units: PilotUnits;

/**
 * The family's part composed with the base, as the registered module composes it, with the ids of
 * the stubbed sections (the fixture template's government types, chambers, federal block and party
 * committee) that neither exports declared to answer nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set([...txBaseRules.schedules, ...txSpecialDistrictsPart.schedules]);
  const trackSets = new Set([...txBaseRules.trackSets, ...txSpecialDistrictsPart.trackSets]);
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
    state: 'TX',
    holidays: (year) => txBaseRules.holidays(year),
    parts: [txSpecialDistrictsPart, stub],
    base: txBaseRules,
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'tx-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'tx.yaml');
  await writeFile(path, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(named),
    units,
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

function elections(jurisdictionKey: string): [string, string, string | null][] {
  return officesOf(run, jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string | null] => [
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

/** The May elections of even years from 400 days before TODAY to 1,095 days after it (§ 49.103(b)). */
const EVEN_MAYS: [string, string, string | null][] = [
  ['2026-05-02', 'general', null],
  ['2028-05-06', 'general', null],
];
/** The May elections of odd years in the same window (§ 56.064(b)). */
const ODD_MAYS: [string, string, string | null][] = [
  ['2027-05-01', 'general', null],
  ['2029-05-05', 'general', null],
];

describe('Texas special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'TX' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names the part schedules and the base application track set', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...txSpecialDistrictsPart.schedules].sort());
    expect([...trackSets]).toEqual(['tx_local']);
    expect(txBaseRules.trackSets).toContain('tx_local');
  });

  it('blocks keep the order of D-321, then the other kinds by unit count', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['municipal-utility-district', true],
      ['water-control-and-improvement-district', true],
      ['fresh-water-supply-district', true],
      ['drainage-district-calhoun-matagorda-victoria', true],
      ['drainage-district', true],
      ['irrigation-district', false],
      ['soil-and-water-conservation-district', false],
      ['housing-authority', false],
      ['emergency-communication-district', false],
      ['housing-finance-corporation', false],
      ['library-district', true],
      ['emergency-services-district-one-county', false],
      ['special-utility-district', true],
      ['emergency-services-district-elected-counties', true],
      ['emergency-services-district-more-than-one-county', true],
      ['special-act-groundwater-district-var-4yr', true],
      ['special-act-groundwater-district-3s-4yr', true],
      ['special-act-groundwater-district-5s-2yr', true],
      ['special-act-groundwater-district-5s-4yr', true],
      ['special-act-groundwater-district-6s-4yr', true],
      ['special-act-groundwater-district-7s-4yr', true],
      ['special-act-groundwater-district-9s-4yr', true],
      ['special-act-groundwater-district-11s-4yr', true],
      ['special-act-combined-powers-district-5s-4yr', true],
      ['special-act-combined-powers-district-7s-open', true],
      ['special-act-hospital-district-var-open', true],
      ['special-act-hospital-district-3s-open', true],
      ['special-act-hospital-district-3s-2yr', true],
      ['special-act-hospital-district-4s-3yr', true],
      ['special-act-hospital-district-5s-open', true],
      ['special-act-hospital-district-5s-2yr', true],
      ['special-act-hospital-district-5s-3yr', true],
      ['special-act-hospital-district-5s-4yr', true],
      ['special-act-hospital-district-6s-open', true],
      ['special-act-hospital-district-6s-3yr', true],
      ['special-act-hospital-district-7s-open', true],
      ['special-act-hospital-district-7s-3yr', true],
      ['special-act-hospital-district-7s-4yr', true],
      ['special-act-hospital-district-8s-2yr', true],
      ['special-act-hospital-district-9s-open', true],
      ['special-act-hospital-district-9s-2yr', true],
      ['special-act-hospital-district-9s-3yr', true],
      ['special-act-hospital-district-9s-4yr', true],
      ['special-act-hospital-district-11s-open', true],
      ['special-act-navigation-district-5s-2yr', true],
      ['special-act-navigation-district-5s-4yr', true],
      ['special-act-navigation-district-5s-6yr', true],
      ['special-act-navigation-district-6s-6yr', true],
      ['special-act-navigation-district-7s-2yr', true],
    ]);
  });

  it('every saved district is in the run', () => {
    const keys = new Set(units.jurisdictions.map((j) => j.source_key));
    for (const key of [
      DENTON_MUD_4,
      FRISCO_WEST_WCID,
      DENTON_FWSD_6,
      CALHOUN_DRAINAGE_6,
      CAMERON_DRAINAGE_1,
      CAMERON_IRRIGATION_2,
      DENTON_SOIL_AND_WATER,
      DENTON_HOUSING,
      DENCO_9_1_1,
      DENTON_HOUSING_FINANCE,
      CANYON_LAKE_LIBRARY,
      DENTON_ESD_1,
      CAMERON_WID_10,
    ]) {
      expect(keys.has(key), key).toBe(true);
    }
    // Six boards and one placeholder; the six landowner and appointed districts have none.
    expect(run.expand.offices.filter((o) => o.jurisdiction_key.startsWith('census:'))).toHaveLength(
      7,
    );
  });

  it('a special district of each block gets its board', () => {
    const board = (key: string, title: string, seats: number): Row[] => [
      [title, 'water-district-board', seats, false, `county_approx:${key}`],
    ];
    // §§ 54.101, 51.071, 53.062: five directors or supervisors; § 56.061(a): three directors.
    expect(offices(DENTON_MUD_4)).toEqual(board(DENTON_MUD_4, 'Denton County Mud 4 Director', 5));
    expect(offices(FRISCO_WEST_WCID)).toEqual(
      board(
        FRISCO_WEST_WCID,
        'Frisco West Water Control and Improvement District of Denton County Director',
        5,
      ),
    );
    expect(offices(DENTON_FWSD_6)).toEqual(
      board(DENTON_FWSD_6, 'Denton County Fresh Water Supply District 6 Supervisor', 5),
    );
    expect(offices(CALHOUN_DRAINAGE_6)).toEqual(
      board(CALHOUN_DRAINAGE_6, 'Calhoun County Drainage District 6 Director', 3),
    );
    expect(offices(CAMERON_DRAINAGE_1)).toEqual(
      board(CAMERON_DRAINAGE_1, 'Cameron County Drainage District 1 Director', 3),
    );
    // Local Gov't Code § 326.041: five trustees.
    expect(offices(CANYON_LAKE_LIBRARY)).toEqual([
      [
        'Canyon Lake Community Library District Trustee',
        'special-district-other',
        5,
        false,
        `county_approx:${CANYON_LAKE_LIBRARY}`,
      ],
    ]);
  });

  it('sets Montgomery County Drainage Districts 6 and 10 to five directors while keeping other drainage districts at three', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const drainage = template.special_districts.find((b) => b.key === 'drainage-district');
    const montgomery5 = drainage?.offices.find(
      (o) => o.key === 'drainage-district-directors-montgomery-5',
    );
    const default3 = drainage?.offices.find((o) => o.key === 'drainage-district-directors');
    expect(montgomery5?.seats.count?.value).toBe(5);
    expect(montgomery5?.body_size?.value).toBe(5);
    expect(default3?.seats.count?.value).toBe(3);

    const montgomeryPattern = new RegExp(montgomery5?.applies_to?.name_pattern ?? '', 'i');
    const defaultPattern = new RegExp(default3?.applies_to?.name_pattern ?? '', 'i');
    for (const name of [
      'Montgomery County Drainage District 6',
      'Montgomery County Drainage District 10',
    ]) {
      expect(montgomeryPattern.test(name), name).toBe(true);
      expect(defaultPattern.test(name), name).toBe(false);
    }
    expect(montgomeryPattern.test('Cameron County Drainage District 1')).toBe(false);
    expect(defaultPattern.test('Cameron County Drainage District 1')).toBe(true);
    expect(montgomeryPattern.test('Montgomery County Drainage District 1')).toBe(false);
    expect(defaultPattern.test('Montgomery County Drainage District 1')).toBe(true);
  });

  it('a landowner-voter district gets no office', () => {
    // §§ 58.222, 58.224(e) (irrigation) and §§ 201.003, 201.073 (soil and water): only landowners vote.
    expect(offices(CAMERON_IRRIGATION_2)).toEqual([]);
    expect(offices(DENTON_SOIL_AND_WATER)).toEqual([]);
  });

  it('an appointed district gets no office', () => {
    // §§ 392.031 (housing authority), 772.306 (9-1-1 district), 394.021 (housing finance),
    // 775.034 (single-county emergency services district).
    expect(offices(DENTON_HOUSING)).toEqual([]);
    expect(offices(DENCO_9_1_1)).toEqual([]);
    expect(offices(DENTON_HOUSING_FINANCE)).toEqual([]);
    expect(offices(DENTON_ESD_1)).toEqual([]);
  });

  it('an unclassified special district gets a placeholder', () => {
    // A water improvement district's board may be appointed on its creation petition (§ 55.108).
    const placeholder = (key: string, title: string): Row[] => [
      [title, 'special-district-other', 1, true, `county_approx:${key}`],
    ];
    expect(offices(CAMERON_WID_10)).toEqual(
      placeholder(CAMERON_WID_10, 'Cameron County Water Improvement District 10'),
    );
  });

  it('elections follow the schedules', () => {
    // Part of each water board at every even-year May election (D-993 item 1): seats up unknown.
    for (const key of [DENTON_MUD_4, FRISCO_WEST_WCID, DENTON_FWSD_6, CAMERON_DRAINAGE_1]) {
      expect(elections(key), key).toEqual(EVEN_MAYS);
      for (const office of officesOf(run, key)) {
        expect(office.seats_up_next, key).toBeNull();
      }
    }
    // The whole board of an odd-year drainage district every odd-year May (§ 56.064(b)).
    expect(elections(CALHOUN_DRAINAGE_6)).toEqual(ODD_MAYS);
    // A library board's uniform date is its own choice (§ 326.043(b)), and the placeholders have no
    // schedule: no election.
    for (const key of [CANYON_LAKE_LIBRARY, DENTON_ESD_1, CAMERON_WID_10]) {
      expect(elections(key), key).toEqual([]);
    }
  });

  it('a district candidate files from the 108th to the 78th day before the election', () => {
    const [office] = officesOf(run, DENTON_MUD_4);
    const election = electionsOf(run, office?.slug ?? '').find(
      (e) => e.election_date === '2028-05-06',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    // § 144.005: 78 days before 6 May 2028 is Friday 18 February; the first day 30 days before.
    expect(tracks.map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])).toEqual([
      ['nonpartisan', '2028-01-19', '2028-02-18', '17:00'],
    ]);
  });
});

describe('Texas statute pass, special-district', () => {
  // The merged template folder (read by readTemplateFile) with the registered module, over the
  // family's saved units (D-942 A1). Every expected value is copied by hand from the cited sections.
  let merged: PilotRun;

  const WATER_CODE = (chapter: string) =>
    `https://tcss.legis.texas.gov/resources/WA/htm/WA.${chapter}.htm`;
  const LIBRARY_CODE = 'https://tcss.legis.texas.gov/resources/LG/htm/LG.326.htm';

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: txRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function entry(key: string): OfficeEntry {
    const found = merged.template.template.special_districts
      .flatMap((block) => block.offices)
      .find((office) => office.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function onlyOffice(jurisdictionKey: string) {
    const found = officesOf(merged, jurisdictionKey);
    expect(found, jurisdictionKey).toHaveLength(1);
    const [office] = found;
    if (office === undefined) {
      throw new Error(`no office for ${jurisdictionKey}`);
    }
    return office;
  }

  type PowerRow = readonly [string, number, string | null, string | null];

  function powerRows(jurisdictionKey: string): PowerRow[] {
    const office = onlyOffice(jurisdictionKey);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote]);
  }

  /** An entry's powers as rows, in the expansion's order (by power id). */
  const asRows = (powers: readonly PowerEntry[]): PowerRow[] =>
    powers
      .map((p): PowerRow => [p.power, p.relevance, p.source_url, p.quote])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(TEMPLATE);
    expect(text).toContain('Tex. Water Code § 53.107(a)(1), (2)');
    expect(text).toContain("Tex. Local Gov't Code § 326.049(c)");
  });

  it('statute powers carry their quotes', () => {
    // Each board's entry names the powers its chapter and ch. 49 grant, with the granting passage;
    // the expansion writes exactly those rows, in power-id order, in place of the type's defaults.
    const cases: [string, string, [string, number, string, string][]][] = [
      [
        DENTON_MUD_4,
        'municipal-utility-district-directors',
        [
          ['water-supply-rates', 3, WATER_CODE('49'), 'Tex. Water Code § 49.212(a)'],
          ['property-tax-levy', 2, WATER_CODE('49'), 'Tex. Water Code § 49.107(b)'],
          ['public-employee-bargaining', 3, WATER_CODE('49'), 'Tex. Water Code § 49.056(b)'],
          ['public-fund-investment', 3, WATER_CODE('49'), 'Tex. Water Code § 49.156(a)'],
        ],
      ],
      [
        FRISCO_WEST_WCID,
        'water-control-and-improvement-district-directors',
        [
          ['water-supply-rates', 3, WATER_CODE('51'), 'Tex. Water Code § 51.317'],
          ['property-tax-levy', 2, WATER_CODE('49'), 'Tex. Water Code § 49.107(b)'],
          ['public-employee-bargaining', 3, WATER_CODE('49'), 'Tex. Water Code § 49.056(b)'],
          ['public-fund-investment', 3, WATER_CODE('49'), 'Tex. Water Code § 49.156(a)'],
        ],
      ],
      [
        DENTON_FWSD_6,
        'fresh-water-supply-district-supervisors',
        [
          ['water-supply-rates', 3, WATER_CODE('53'), 'Tex. Water Code § 53.107(a)(1), (2)'],
          ['property-tax-levy', 2, WATER_CODE('49'), 'Tex. Water Code § 49.107(b)'],
          ['public-employee-bargaining', 3, WATER_CODE('49'), 'Tex. Water Code § 49.056(b)'],
          ['public-fund-investment', 3, WATER_CODE('49'), 'Tex. Water Code § 49.156(a)'],
        ],
      ],
      [
        CALHOUN_DRAINAGE_6,
        'drainage-district-directors-odd-years',
        [
          ['property-tax-levy', 3, WATER_CODE('56'), 'Tex. Water Code § 56.242(a)'],
          ['public-employee-bargaining', 3, WATER_CODE('49'), 'Tex. Water Code § 49.056(b)'],
          ['public-fund-investment', 3, WATER_CODE('49'), 'Tex. Water Code § 49.156(a)'],
        ],
      ],
      [
        CAMERON_DRAINAGE_1,
        'drainage-district-directors',
        [
          ['property-tax-levy', 3, WATER_CODE('56'), 'Tex. Water Code § 56.242(a)'],
          ['public-employee-bargaining', 3, WATER_CODE('49'), 'Tex. Water Code § 49.056(b)'],
          ['public-fund-investment', 3, WATER_CODE('49'), 'Tex. Water Code § 49.156(a)'],
        ],
      ],
      [
        CANYON_LAKE_LIBRARY,
        'library-district-trustees',
        [
          ['public-employee-bargaining', 3, LIBRARY_CODE, "Tex. Local Gov't Code § 326.049(c)"],
          ['public-fund-investment', 3, LIBRARY_CODE, "Tex. Local Gov't Code § 326.066(a)"],
        ],
      ],
    ];
    for (const [unit, key, expected] of cases) {
      const powers = entry(key).powers;
      expect(
        powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        key,
      ).toEqual(expected);
      expect(powerRows(unit), key).toEqual(asRows(powers));
    }
    // The quote is the granting passage itself: § 53.107(a) has the board fix the water rate.
    const fwsdRates = powerRows(DENTON_FWSD_6).find((r) => r[0] === 'water-supply-rates');
    expect(fwsdRates?.[3]).toBe(
      '(a) The board shall: (1) prescribe the terms on which water will be furnished; (2) fix the rate to be paid by users of water from the district; and',
    );
    // § 49.107(b): the voters authorize the maintenance tax and the board levies it, so the board
    // holds the levy with the voters (relevance 2).
    const mudTax = powerRows(DENTON_MUD_4).find((r) => r[0] === 'property-tax-levy');
    expect(mudTax?.[3]).toContain("After such a tax has been authorized by the district's voters");
  });

  it('defaults are replaced only where the statute speaks', () => {
    // A drainage district's list replaces the water-district-board default: it sells no water, so
    // water-supply-rates is not carried.
    for (const unit of [CALHOUN_DRAINAGE_6, CAMERON_DRAINAGE_1]) {
      expect(
        powerRows(unit).map((r) => r[0]),
        unit,
      ).not.toContain('water-supply-rates');
    }
    // An unclassified district keeps its placeholder, and special-district-other has no national
    // default: no power row. Single-county emergency services districts are appointed and expand to
    // no office.
    expect(onlyOffice(CAMERON_WID_10).placeholder, CAMERON_WID_10).toBe(true);
    expect(powerRows(CAMERON_WID_10), CAMERON_WID_10).toEqual([]);
    expect(officesOf(merged, DENTON_ESD_1), DENTON_ESD_1).toEqual([]);
  });

  it('terms start as the law says', () => {
    // § 56.064(b): the odd-year drainage directors' terms begin on May 15 following the election.
    const drainage = entry('drainage-district-directors-odd-years').term_start;
    expect(drainage?.value).toEqual({ month: 5, day: 15, nth_weekday: null, year_offset: 0 });
    expect(drainage?.citation).toBe('Tex. Water Code § 56.064(b)');
    expect(drainage === null ? null : termStartDate(drainage.value, 2027)).toBe('2027-05-15');
    // Chapters 49, 51, 53 and 54, the rest of ch. 56 and Local Gov't Code ch. 326 fix no day.
    for (const key of [
      'municipal-utility-district-directors',
      'water-control-and-improvement-district-directors',
      'fresh-water-supply-district-supervisors',
      'drainage-district-directors',
      'library-district-trustees',
    ]) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });

  it('school and district pay and ceilings', async () => {
    type PayRow = [string | null, number | null, string | null, number | null];
    const pay = (unit: string): PayRow => {
      const o = onlyOffice(unit);
      return [o.pay_kind, o.pay_amount_cents, o.pay_period, o.pay_annual_cents];
    };
    // § 49.060(a): "The board by resolution shall set the fees of office", within the legislators'
    // per diem the Texas Ethics Commission sets: pay left to the body, no figure in the template.
    for (const [unit, key] of [
      [DENTON_MUD_4, 'municipal-utility-district-directors'],
      [FRISCO_WEST_WCID, 'water-control-and-improvement-district-directors'],
      [DENTON_FWSD_6, 'fresh-water-supply-district-supervisors'],
      [CALHOUN_DRAINAGE_6, 'drainage-district-directors-odd-years'],
      [CAMERON_DRAINAGE_1, 'drainage-district-directors'],
    ] as const) {
      expect(entry(key).pay, key).toEqual({ local: true });
      expect(pay(unit), key).toEqual([null, null, null, null]);
    }
    // Local Gov't Code ch. 326 leaves trustee pay to the local district ({ local: true }), with
    // no numeric pay columns written in the expansion.
    expect(entry('library-district-trustees').pay).toEqual({ local: true });
    expect(pay(CANYON_LAKE_LIBRARY)).toEqual([null, null, null, null]);

    // § 49.060(a-1): the yearly fees may not exceed $7,200. The ceiling is the state's statute pay
    // file's, joined in stage 4: a water district's office gets it as its maximum and no pay.
    const file = await loadStatutePayFile('TX');
    const inputs = { register: [], statute: currentStatuteRows([], file, 'TX').rows };
    const mud = onlyOffice(DENTON_MUD_4);
    const name = units.jurisdictions.find((j) => j.source_key === DENTON_MUD_4)?.name ?? '';
    const joined = officePay({
      office: {
        source_key: mud.slug,
        jurisdiction_key: DENTON_MUD_4,
        jurisdiction_kind: 'special_district',
        special_district_function: null,
        unit_name: name,
        population: null,
        office_type_id: mud.office_type_id,
        title: mud.title,
        placeholder: false,
      },
      template: [],
      county: null,
      inputs,
      now: NOW,
    });
    expect([
      joined.columns.pay_kind,
      joined.columns.pay_max_cents,
      joined.columns.pay_max_period,
      joined.columns.pay_max_annual_cents,
    ]).toEqual([null, 720000, 'year', 720000]);
    expect(joined.meta['pay_max_cents']?.source_url).toBe(WATER_CODE('49'));
  });
});
