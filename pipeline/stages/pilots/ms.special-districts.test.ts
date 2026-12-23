// Mississippi's special-district fragment checked alone and expanded in process over saved special
// districts (one per block, a second housing authority, and two no block classifies) with the
// family's own rules part, before the folder is the state (D-950). Every expected value below is
// worked by hand from the fragment, the saved listing rows and the part; the test asserts on this
// family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { msRules } from '@citizenrun/rules/states/ms';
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
// Before the Yazoo-Mississippi Delta Levee District's 2024 qualifying closes.
const TODAY_2024 = '2023-12-15';
const NOW_2024 = new Date('2023-12-15T12:00:00.000Z');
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
const YAZOO_MISSISSIPPI_DELTA_LEVEE = 'census:150061';
const WASHINGTON_SOIL = 'census:129408';
const JACKSON_HOUSING = 'census:150095';
const REGIONAL_HOUSING_VI = 'census:129364';
// And two that no block classifies.
const MURPHY_BAYOU_DRAINAGE = 'census:150224';
const CULKIN_WATER = 'census:220049';

const tmpDirs: string[] = [];
let run: PilotRun;
let run2024: PilotRun;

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
  const units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(named),
    units,
    today: TODAY,
    now: NOW,
  });
  run2024 = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(named),
    units,
    today: TODAY_2024,
    now: NOW_2024,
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

function elections(
  jurisdictionKey: string,
  from: PilotRun = run,
): [string, string, string, string | null][] {
  return officesOf(from, jurisdictionKey).flatMap((o) =>
    electionsOf(from, o.slug).map((e): [string, string, string, string | null] => [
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
    // Section 229 as the 2024 guide gives it: two commissioners from each of Coahoma and Tunica,
    // one from each of the district's other eight counties or parts of counties.
    const ymdArea = `county_approx:${YAZOO_MISSISSIPPI_DELTA_LEVEE}`;
    const ymd = (county: string, seats: number): Row => [
      `Yazoo-mississippi Delta Levee District Commissioner, ${county} County`,
      'water-district-board',
      seats,
      false,
      ymdArea,
    ];
    expect(offices(YAZOO_MISSISSIPPI_DELTA_LEVEE)).toEqual([
      ymd('Coahoma', 2),
      ymd('DeSoto', 1),
      ymd('Holmes', 1),
      ymd('Humphreys', 1),
      ymd('Leflore', 1),
      ymd('Quitman', 1),
      ymd('Sunflower', 1),
      ymd('Tallahatchie', 1),
      ymd('Tunica', 2),
      ymd('Yazoo', 1),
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
    // A drainage district's and a water district's acts were not read.
    expect([MURPHY_BAYOU_DRAINAGE, CULKIN_WATER].map((key) => offices(key))).toEqual([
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
    for (const key of [MURPHY_BAYOU_DRAINAGE, CULKIN_WATER]) {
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
    // The Yazoo-Mississippi Delta Levee District elected in 2024; 2028 has no published date.
    expect(elections(YAZOO_MISSISSIPPI_DELTA_LEVEE)).toEqual([]);
  });

  it('the Yazoo-Mississippi Delta Levee District elects with the 2024 primaries', () => {
    // From 15 December 2023: each commissioner's party primaries on 12 March, the party runoffs
    // on 2 April and the general on 5 November 2024 (the 2024 calendar).
    const title = 'Yazoo-mississippi Delta Levee District Commissioner, Coahoma County';
    expect(elections(YAZOO_MISSISSIPPI_DELTA_LEVEE, run2024).filter(([t]) => t === title)).toEqual([
      [title, '2024-03-12', 'primary', 'democratic'],
      [title, '2024-03-12', 'primary', 'republican'],
      [title, '2024-04-02', 'primary_runoff', 'democratic'],
      [title, '2024-04-02', 'primary_runoff', 'republican'],
      [title, '2024-11-05', 'general', null],
    ]);
    const coahoma = officesOf(run2024, YAZOO_MISSISSIPPI_DELTA_LEVEE).find(
      (o) => o.title === title,
    );
    const byKey = electionsOf(run2024, coahoma?.slug ?? '').map(
      (e) => [`${e.kind} ${e.party ?? ''}`.trim(), e.source_key] as const,
    );
    const tracks = byKey.map(([label, key]) => [
      label,
      tracksOf(run2024, key).map((t) => [t.track, t.closes_on]),
    ]);
    expect(tracks).toEqual([
      ['primary democratic', [['party_primary', '2024-01-12']]],
      ['primary republican', [['party_primary', '2024-01-12']]],
      ['primary_runoff democratic', []],
      ['primary_runoff republican', []],
      ['general', [['independent', '2024-01-12']]],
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

// D-942: the statute pass on the merged template (the folder data/templates/ms), expanded with the
// registered Mississippi module over this family's saved units. Every expected value is written by
// hand from the fragment's cited constitution and session law.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ms');
const CONSTITUTION =
  'https://sos.ms.gov/content/documents/ed_pubs/pubs/Mississippi_Constitution.pdf';
const YMD_PAY_ACT =
  'https://billstatus.ls.state.ms.us/documents/2002/html/SB/2500-2599/SB2542SG.htm';

// An office's power rows, compared sorted by power id.
type PowerRow = [string, number, string | null, string | null];

// Art. 11, section 236: the boards fix the acreage tax rate within the limits the Legislature sets,
// and reduce it with their other taxes; the Legislature shares the power, so relevance 2.
const LEVY: PowerRow = [
  'property-tax-levy',
  2,
  'the Legislature, by the act imposing said tax, shall authorize said levee boards to fix the annual rate of taxation per acre within the limits aforesaid, and thereby require said levee boards, whenever a reduction is made by them in their other taxes, to make a proportionate reduction in the acreage tax hereinbefore mentioned',
  CONSTITUTION,
];
// Section 2, Chapter 170, Laws of 1922, as S.B. 2542 (2002) amended it: the Yazoo-Mississippi
// Delta board alone fixes its employees' pay.
const STAFF: PowerRow = [
  'public-employee-bargaining',
  3,
  'The salaries or compensation of the president of the board and all employees shall be fixed by the board at such amounts and within such limits as, in the opinion of the board, shall be proper for the services rendered.',
  YMD_PAY_ACT,
];

describe('Mississippi statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: msRules,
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

  it('statute powers carry their quotes', () => {
    // Each commissioner's list replaces the water-district-board default (water-supply-rates, 3),
    // which no levee act read grants: a levee board sells no water. Five county delegations of the
    // Mississippi Levee District, ten of the Yazoo-Mississippi Delta Levee District.
    expect(powersOf(MISSISSIPPI_LEVEE)).toEqual([[LEVY], [LEVY], [LEVY], [LEVY], [LEVY]]);
    expect(powersOf(YAZOO_MISSISSIPPI_DELTA_LEVEE)).toEqual(
      Array.from({ length: 10 }, () => [LEVY, STAFF]),
    );
    // A placeholder of special-district-other, a type with no default, gets no power row.
    expect(powersOf(MURPHY_BAYOU_DRAINAGE)).toEqual([[]]);
    expect(powersOf(CULKIN_WATER)).toEqual([[]]);
    // An appointed or landowner district has no office, so no power row.
    for (const key of [BOVINA_FIRE, WASHINGTON_SOIL, JACKSON_HOUSING]) {
      expect(powersOf(key), key).toEqual([]);
    }
  });

  it('school and district pay and ceilings', () => {
    // Mississippi Levee District pay is set locally (`{ local: true }`), while Yazoo-Mississippi
    // Delta Levee District commissioners carry the statutory $67 per meeting per diem (2002 S.B.
    // 2542).
    const entries = merged.template.template.special_districts.flatMap((b) => b.offices);
    expect(entries).toHaveLength(15);
    const msLeveeEntries = entries.slice(0, 5);
    const yazooEntries = entries.slice(5);
    expect(msLeveeEntries.map((e) => e.pay)).toEqual(
      Array.from({ length: 5 }, () => ({ local: true })),
    );
    for (const entry of yazooEntries) {
      expect(entry.pay, entry.key).toMatchObject({
        kind: 'per_meeting',
        amount_cents: 6700,
        period: 'meeting',
        source_url:
          'https://billstatus.ls.state.ms.us/documents/2002/html/SB/2500-2599/SB2542SG.htm',
      });
    }
    const msLevee = officesOf(merged, MISSISSIPPI_LEVEE);
    const yazooLevee = officesOf(merged, YAZOO_MISSISSIPPI_DELTA_LEVEE);
    expect(msLevee).toHaveLength(5);
    expect(yazooLevee).toHaveLength(10);
    for (const office of msLevee) {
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
    for (const office of yazooLevee) {
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        office.title,
      ).toEqual(['per_meeting', 6700, 'meeting', null, null]);
    }
  });
});
