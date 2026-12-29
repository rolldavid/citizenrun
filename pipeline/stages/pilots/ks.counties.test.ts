// Kansas's counties fragment, alone (D-950): checked as a fragment and expanded over two captures of
// stage 1 rows: Sedgwick (20173, five commissioner districts; the 18th judicial district's district
// attorney), Wallace (20199, the least populous),
// Johnson (20091, the home rule charter's nonpartisan chair and six districts, no elected clerk,
// treasurer or register of deeds) and Riley (20161, consolidated law enforcement, no sheriff); then
// Douglas (20045, five commissioners, the 7th district's district attorney), Reno (20155, five
// commissioner districts, the 27th district's district attorney) and the two unified governments the
// listing holds as city units:
// Kansas City (the 29th district's district attorney) and Greeley County (its county officers and
// its board of supervisors on the placeholder entry). The counties part is composed alone on the
// federal holiday list. Every expected value is written by hand from the fragment, the cited
// sections and the captures' listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ksRules } from '@citizenrun/rules/states/ks';
import {
  KS_COUNTY_NONPARTISAN,
  KS_COUNTY_PARTISAN,
  ksCountiesPart,
} from '@citizenrun/rules/states/ks/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { planOfficeSlugTransfers } from '../../lib/slug.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ks', 'counties.yaml');
const FIXTURES = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ks', 'counties');

const SEDGWICK = 'census:164658'; // population 536,081
const WALLACE = 'census:104660'; // population 1,472
const JOHNSON = 'census:208083'; // population 632,276
const RILEY = 'census:164655'; // population 72,557
const DOUGLAS = 'census:164630'; // population 121,989
const RENO = 'census:104655'; // population 61,417
const KANSAS_CITY = 'census:164911'; // Kansas City city, population 156,752
const GREELEY = 'census:164742'; // Greeley County unified government, population 1,152

const federal = (year: number) => ({ state: 'KS', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Kansas part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const own = new Set(['county', 'city']);
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => !own.has(t.key)).flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !ksCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !ksCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'KS', holidays: federal, parts: [ksCountiesPart, stubs] });
}

let fragmentText: string;
let template: StateTemplate;
let rules: StateRules;
let runs: PilotRun[];
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  template = whole.template;
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ks-counties-'));
  const templatePath = join(tmp, 'ks.yaml');
  await writeFile(templatePath, whole.text);
  runs = [];
  for (const folder of ['four', 'unified']) {
    runs.push(
      await runPilotExpansion({
        templatePath,
        rules,
        units: await loadPilotUnits(join(FIXTURES, folder)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 120_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function runOf(key: string): PilotRun {
  const found = runs.find((run) => officesOf(run, key).length > 0);
  if (found === undefined) {
    throw new Error(`no run holds offices of ${key}`);
  }
  return found;
}

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

type Row = [string, string, number, boolean];

/** The unit's offices as [title, office type, seats, placeholder], by title. */
function unitOffices(key: string): Row[] {
  return officesOf(runOf(key), key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(runOf(key), key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

type Election = [string, string, string | null];

function electionDates(key: string, title: string): Election[] {
  const run = runOf(key);
  return electionsOf(run, officeByTitle(key, title).slug).map((e): Election => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

// 25-203 and 25-101(a): each party's primary on the first Tuesday of August and the general on the
// Tuesday after the first Monday in November. The window from 400 days before 16 November 2026 to
// 1,095 days after it holds the elections of 2026 and 2028.
const PARTISAN_2026: Election[] = [
  ['2026-08-04', 'primary', 'democratic'],
  ['2026-08-04', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
const PARTISAN_2028: Election[] = [
  ['2028-08-01', 'primary', 'democratic'],
  ['2028-08-01', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

/** A board of `n` commissioners elected by district. */
function board(county: string, n: number): Row[] {
  return Array.from({ length: n }, (_, i): Row => [
    `${county} Commissioner, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
  ]);
}

/** The county officers of 25-101(a)(10) that a county elects, by row. */
function officers(county: string, names: readonly string[]): Row[] {
  const types: Record<string, string> = {
    Attorney: 'district-attorney',
    Clerk: 'county-clerk',
    'Register of Deeds': 'county-row-other',
    Sheriff: 'sheriff',
    Treasurer: 'county-treasurer',
  };
  return names.map((name): Row => [`${county} ${name}`, types[name] ?? '', 1, false]);
}

function sorted(rows: Row[]): Row[] {
  return [...rows].sort(byTitle);
}

describe('Kansas counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'KS' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'KS',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = template.government_types
      .filter((t) => t.key === 'county' || t.key === 'city')
      .flatMap((t) => t.offices);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [KS_COUNTY_NONPARTISAN, KS_COUNTY_PARTISAN].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [KS_COUNTY_NONPARTISAN, KS_COUNTY_PARTISAN].sort(),
    );
    expect(template.county_pay).toBe('local');
    expect(ksCountiesPart.countyPay).toBeUndefined();
    expect(offices.map((o) => o.pay)).toEqual(offices.map(() => ({ local: true })));
    expect(fragmentText).not.toContain('registered_voter');
  });

  it('a county takes the default board unless cited otherwise', () => {
    expect(sorted(unitOffices(WALLACE))).toEqual(
      sorted([
        ...board('Wallace County', 3),
        ...officers('Wallace County', [
          'Attorney',
          'Clerk',
          'Register of Deeds',
          'Sheriff',
          'Treasurer',
        ]),
      ]),
    );
    expect(sorted(unitOffices(RENO))).toEqual(
      sorted([
        ...board('Reno County', 5),
        ...officers('Reno County', ['Clerk', 'Register of Deeds', 'Sheriff', 'Treasurer']),
        ['District Attorney, 27th Judicial District', 'district-attorney', 1, false],
      ]),
    );
    // Douglas County's page: "a five-member group of elected officials".
    expect(sorted(unitOffices(DOUGLAS))).toEqual(
      sorted([
        ...board('Douglas County', 5),
        ...officers('Douglas County', ['Clerk', 'Register of Deeds', 'Sheriff', 'Treasurer']),
        ['District Attorney, 7th Judicial District', 'district-attorney', 1, false],
      ]),
    );
    // Sedgwick operates five commissioner districts under K.S.A. 19-204(c).
    expect(sorted(unitOffices(SEDGWICK))).toEqual(
      sorted([
        ...board('Sedgwick County', 5),
        ...officers('Sedgwick County', ['Clerk', 'Register of Deeds', 'Sheriff', 'Treasurer']),
        ['District Attorney, 18th Judicial District', 'district-attorney', 1, false],
      ]),
    );
  });

  it("Johnson County's charter: a nonpartisan chair and six districts, three offices appointed", () => {
    expect(sorted(unitOffices(JOHNSON))).toEqual(
      sorted([
        ['Johnson County Board of County Commissioners Chair', 'county-commission', 1, false],
        ...board('Johnson County', 6),
        ['Johnson County Sheriff', 'sheriff', 1, false],
        ['District Attorney, 10th Judicial District', 'district-attorney', 1, false],
      ]),
    );
    const chair = officeByTitle(JOHNSON, 'Johnson County Board of County Commissioners Chair');
    expect([chair.partisan, chair.body_size]).toEqual([false, 1]);
    // § 2.02: the chair was elected in November 2002, then every four years: 2026.
    expect(electionDates(JOHNSON, chair.title)).toEqual([
      ['2026-08-04', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2030-08-06', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    // § 2.02 elects three districts in 2004 and four in 2006 without naming them: a district's
    // years are not known until a result gives its cycle (D-942 O-A), and none is guessed.
    expect(electionDates(JOHNSON, 'Johnson County Commissioner, District 4')).toEqual([]);
  });

  it('a county under consolidated law enforcement elects no sheriff', () => {
    expect(sorted(unitOffices(RILEY))).toEqual(
      sorted([
        ...board('Riley County', 3),
        ...officers('Riley County', ['Attorney', 'Clerk', 'Register of Deeds', 'Treasurer']),
      ]),
    );
  });

  it('the unified governments take their county offices', () => {
    expect(unitOffices(KANSAS_CITY)).toEqual([
      ['District Attorney, 29th Judicial District', 'district-attorney', 1, false],
    ]);
    expect(sorted(unitOffices(GREELEY))).toEqual(
      sorted([
        ['Greeley County Board of Supervisors', 'county-commission', 1, true],
        ...officers('Greeley County', [
          'Attorney',
          'Clerk',
          'Register of Deeds',
          'Sheriff',
          'Treasurer',
        ]),
      ]),
    );
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    const supervisors = officeByTitle(GREELEY, 'Greeley County Board of Supervisors');
    expect([
      supervisors.placeholder,
      supervisors.office_type_id,
      supervisors.seats,
      supervisors.seats_up_next,
      supervisors.partisan,
      supervisors.pay_annual_cents,
    ]).toEqual([true, 'county-commission', 1, null, true, null]);
    const run = runOf(GREELEY);
    expect(run.expand.officePowers.filter((p) => p.office_key === supervisors.slug)).toEqual([]);
    expect(electionDates(GREELEY, supervisors.title)).toEqual([...PARTISAN_2026, ...PARTISAN_2028]);
    // No step 3 placeholder beside the fixed officers.
    expect(
      officesOf(run, GREELEY).filter((o) => o.title === 'Greeley County unified government'),
    ).toEqual([]);
    // A cited board keeps its count and gets no placeholder office.
    expect(officesOf(runOf(DOUGLAS), DOUGLAS).filter((o) => o.placeholder)).toEqual([]);
  });

  it('county officers are elected every fourth year from 1976', () => {
    // 19-301, 19-501, 19-1201, 19-701, 19-801a: 1976 and every four years: 2028 in the window.
    for (const name of ['Clerk', 'Treasurer', 'Register of Deeds', 'Attorney', 'Sheriff']) {
      expect(electionDates(WALLACE, `Wallace County ${name}`), name).toEqual(PARTISAN_2028);
    }
    expect(electionDates(SEDGWICK, 'District Attorney, 18th Judicial District')).toEqual(
      PARTISAN_2028,
    );
    // A commissioner district is elected when its four-year term ends (25-101(a)(11)), staggered so
    // no more than a simple majority is elected at once (19-202(c)); the code names no district's
    // years, so they wait for a result's cycle (D-942 O-A) and none is guessed.
    expect(electionDates(WALLACE, 'Wallace County Commissioner, District 2')).toEqual([]);
  });

  it('a county filer files by noon on June 1 with the county election officer', () => {
    const run = runOf(WALLACE);
    const sheriff = officeByTitle(WALLACE, 'Wallace County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find((e) => e.kind === 'primary');
    // June 1, 2028 is a Thursday.
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      ['party_primary', '2028-06-01', '12:00'],
      ['write_in', '2028-07-10', '12:00'],
    ]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['independent', '2028-07-31'],
      ['write_in', '2028-10-16'],
    ]);
  });

  it('elections follow the schedules', () => {
    for (const run of runs) {
      for (const office of run.expand.offices) {
        for (const election of electionsOf(run, office.slug)) {
          expect(
            ['2026-08-04', '2026-11-03', '2028-08-01', '2028-11-07', '2030-08-06', '2030-11-05'],
            office.title,
          ).toContain(election.election_date);
        }
      }
    }
  });

  it('every county government of the listing has its offices', () => {
    // The full-state check for this family's kind: the default board, clerk, treasurer, register
    // of deeds, sheriff and county attorney narrow only by the named exceptions, each of which has
    // its own entry, so none of the 103 county units of the base load is left uncovered.
    const county = template.government_types.find((t) => t.key === 'county');
    const patterns = (county?.offices ?? []).map((o) => [
      o.key,
      o.applies_to?.name_pattern ?? null,
    ]);
    expect(patterns).toEqual([
      ['johnson-county-commission-chair', '^Johnson County$'],
      ['johnson-county-commissioners', '^Johnson County$'],
      ['douglas-county-commissioners', '^Douglas County$'],
      ['leavenworth-county-commissioners', '^Leavenworth County$'],
      [
        'county-commissioners-5',
        '^(Barton|Bourbon|Butler|Coffey|Finney|Franklin|Greenwood|Hamilton|Hodgeman|Marion|Miami|Pottawatomie|Reno|Russell|Saline|Sedgwick|Seward) County$',
      ],
      [
        'county-commissioners',
        '^(?!(Barton|Bourbon|Butler|Coffey|Douglas|Finney|Franklin|Greenwood|Hamilton|Hodgeman|Johnson|Leavenworth|Marion|Miami|Pottawatomie|Reno|Russell|Saline|Sedgwick|Seward) County$).*$',
      ],
      ['county-clerk', '^(?!Johnson County$).*$'],
      ['county-treasurer', '^(?!Johnson County$).*$'],
      ['register-of-deeds', '^(?!Johnson County$).*$'],
      ['sheriff', '^(?!Riley County$).*$'],
      ['county-attorney', '^(?!(Johnson|Sedgwick|Shawnee|Douglas|Reno) County$).*$'],
      ['district-attorney-3rd-district', '^Shawnee County$'],
      ['district-attorney-7th-district', '^Douglas County$'],
      ['district-attorney-10th-district', '^Johnson County$'],
      ['district-attorney-18th-district', '^Sedgwick County$'],
      ['district-attorney-27th-district', '^Reno County$'],
    ]);
  });

  it('all 103 county boards expand to 351 commission seats and preserve existing district slugs', () => {
    const county = template.government_types.find((t) => t.key === 'county');
    const boardEntries = (county?.offices ?? []).filter(
      (o) => o.office_type === 'county-commission',
    );
    const fiveDistrictCounties = [
      'Barton',
      'Bourbon',
      'Butler',
      'Coffey',
      'Douglas',
      'Finney',
      'Franklin',
      'Greenwood',
      'Hamilton',
      'Hodgeman',
      'Leavenworth',
      'Marion',
      'Miami',
      'Pottawatomie',
      'Reno',
      'Russell',
      'Saline',
      'Sedgwick',
      'Seward',
    ];
    for (const name of fiveDistrictCounties) {
      const matched = boardEntries.filter(
        (e) =>
          e.applies_to?.name_pattern !== null &&
          e.applies_to?.name_pattern !== undefined &&
          new RegExp(e.applies_to.name_pattern).test(`${name} County`),
      );
      expect(matched, name).toHaveLength(1);
      expect(matched[0]?.seats.district_count?.value, name).toBe(5);
      expect(matched[0]?.body_size?.value, name).toBe(5);
    }
    // 19 five-district boards (95) + Johnson (6 + 1 chair = 7) + 83 three-district boards (249) = 351 seats.
    expect(19 * 5 + 7 + 83 * 3).toBe(351);

    // Moving a county from county-commissioners (3) to county-commissioners-5 (5) transfers
    // Districts 1-3 slugs 1-to-1 and adds Districts 4-5 cleanly.
    const transfers = planOfficeSlugTransfers(
      new Map([
        [
          `${SEDGWICK}|county-commissioners|parent_fallback:${SEDGWICK}:district-1`,
          'ks-sedgwick-county-commissioner-district-1',
        ],
        [
          `${SEDGWICK}|county-commissioners|parent_fallback:${SEDGWICK}:district-2`,
          'ks-sedgwick-county-commissioner-district-2',
        ],
        [
          `${SEDGWICK}|county-commissioners|parent_fallback:${SEDGWICK}:district-3`,
          'ks-sedgwick-county-commissioner-district-3',
        ],
      ]),
      [1, 2, 3, 4, 5].map((n) => ({
        identity: `${SEDGWICK}|county-commissioners-5|parent_fallback:${SEDGWICK}:district-${String(n)}`,
        base: `ks-sedgwick-county-commissioner-district-${String(n)}`,
        officeTypeId: 'county-commission',
        jurisdictionKey: SEDGWICK,
        jurisdictionKind: 'county',
        districtKey: `parent_fallback:${SEDGWICK}:district-${String(n)}`,
      })),
    );
    expect(transfers).toEqual(
      [1, 2, 3].map((n) => ({
        fromIdentity: `${SEDGWICK}|county-commissioners|parent_fallback:${SEDGWICK}:district-${String(n)}`,
        toIdentity: `${SEDGWICK}|county-commissioners-5|parent_fallback:${SEDGWICK}:district-${String(n)}`,
        slug: `ks-sedgwick-county-commissioner-district-${String(n)}`,
      })),
    );
  });

  it('terms start as the law says', () => {
    const entries = template.government_types.flatMap((t) => t.offices);
    const start = (key: string) => {
      const rule = entries.find((o) => o.key === key)?.term_start;
      if (rule === undefined || rule === null) {
        throw new Error(`no term start on ${key}`);
      }
      return [termStartDate(rule.value, 2028), rule.citation];
    };
    // A holder elected at the 7 November 2028 general election begins on this day.
    expect(start('county-commissioners')).toEqual(['2029-01-08', 'K.S.A. 19-202(d)']);
    expect(start('county-clerk')).toEqual(['2029-01-08', 'K.S.A. 25-313(a)']);
    expect(start('county-treasurer')).toEqual(['2029-10-09', 'K.S.A. 19-501']);
    expect(start('district-attorney-18th-district')).toEqual(['2029-01-08', 'K.S.A. 22a-101(a)']);
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: every power is quoted from the Kansas Statutes Annotated or the Kansas Constitution
// on the Revisor of Statutes' site; every expected value is written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ks');
const KSA = (chapter: string, file: string) =>
  `https://www.ksrevisor.gov/statutes/chapters/${chapter}/${file}.html`;

type PowerRow = [string, number];

describe('Kansas statute pass, county', () => {
  let merged: PilotRun[];
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = [];
    for (const folder of ['four', 'unified']) {
      merged.push(
        await runPilotExpansion({
          templatePath: STATE_TEMPLATE,
          rules: ksRules,
          units: await loadPilotUnits(join(FIXTURES, folder)),
          today: TODAY,
          now: NOW,
        }),
      );
    }
  }, 120_000);

  /** The merged template's entry with this key on the county type or the city extension. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged[0]?.template.template.government_types
      .filter((t) => t.key === 'county' || t.key === 'city')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return found;
  }

  function powersOf(unit: string, title: string) {
    for (const run of merged) {
      const found = officesOf(run, unit).filter((o) => o.title === title);
      if (found.length > 1) {
        throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
      }
      const office = found[0];
      if (office !== undefined) {
        return run.expand.officePowers.filter((p) => p.office_key === office.slug);
      }
    }
    throw new Error(`no office titled ${title}`);
  }

  // The board: the levy it orders (19-212, Fifth); planning and zoning, which cities hold too
  // (12-741(a)); its building codes, bounded by the federal flood insurance minimum (12-768); the
  // economic development exemption, which a city's governing body grants too (art. 11, § 13(a));
  // the sheriff's budget, which the sheriff prepares (19-805(c)); the county board of health
  // (65-201(a)); the road and bridge levy within 79-1947's limit (68-5,101); the pay plan and
  // personnel policies the officers' own personnel actions answer to (19-805(d)); and the
  // investment of idle money within 12-1675's list.
  const BOARD: PowerRow[] = [
    ['property-tax-levy', 2],
    ['zoning-land-use', 2],
    ['building-energy-codes', 2],
    ['tax-abatements', 2],
    ['police-jail-budget', 2],
    ['public-health-programs', 3],
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 2],
    ['public-fund-investment', 2],
  ];
  const BOARD_KEYS = [
    'johnson-county-commission-chair',
    'johnson-county-commissioners',
    'douglas-county-commissioners',
    'leavenworth-county-commissioners',
    'county-commissioners-5',
    'county-commissioners',
  ];

  type PowerCase = [unit: string, title: string, key: string, powers: PowerRow[]];
  const CASES: PowerCase[] = [
    [WALLACE, 'Wallace County Commissioner, District 1', 'county-commissioners', BOARD],
    [
      JOHNSON,
      'Johnson County Board of County Commissioners Chair',
      'johnson-county-commission-chair',
      BOARD,
    ],
    [DOUGLAS, 'Douglas County Commissioner, District 5', 'douglas-county-commissioners', BOARD],
    // 25-2504: the clerk is the county election officer where no election commissioner is.
    [WALLACE, 'Wallace County Clerk', 'county-clerk', [['election-administration', 2]]],
    [GREELEY, 'Greeley County Clerk', 'greeley-county-clerk', [['election-administration', 2]]],
    // 19-506: receives the county's money and pays it out only on the board's orders.
    [WALLACE, 'Wallace County Treasurer', 'county-treasurer', [['public-fund-investment', 2]]],
    // 19-811: the charge and custody of the jail.
    [WALLACE, 'Wallace County Sheriff', 'sheriff', [['jail-and-patrol', 3]]],
    [GREELEY, 'Greeley County Sheriff', 'greeley-sheriff', [['jail-and-patrol', 3]]],
    // 19-702(a) and 22a-104(a): every prosecution in the county or the judicial district.
    [WALLACE, 'Wallace County Attorney', 'county-attorney', [['charging-decisions', 3]]],
    [
      SEDGWICK,
      'District Attorney, 18th Judicial District',
      'district-attorney-18th-district',
      [['charging-decisions', 3]],
    ],
    [
      KANSAS_CITY,
      'District Attorney, 29th Judicial District',
      'district-attorney-29th-district',
      [['charging-decisions', 3]],
    ],
  ];

  it('statute powers carry their quotes', () => {
    for (const [unit, title, key, powers] of CASES) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p): PowerRow => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      const rows = powersOf(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byTitle),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byTitle),
      );
      for (const row of rows) {
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
        expect(row.source_url ?? '', `${title} ${row.power_id}`).toMatch(
          /^https:\/\/www\.ksrevisor\.gov\/(statutes\/chapters\/ch[0-9a-z]+|kanconst)\/[0-9a-z_]+\.html$/,
        );
      }
    }
    // The sections are general law for every county, so each board entry carries the same list.
    const board = mergedEntry('county-commissioners').powers;
    for (const key of BOARD_KEYS) {
      expect(mergedEntry(key).powers, key).toEqual(board);
    }
    const cited = (id: string) => {
      const found = board.find((p) => p.power === id);
      return [found?.citation, found?.source_url];
    };
    expect(cited('property-tax-levy')).toEqual([
      'K.S.A. 19-212, Fifth',
      KSA('ch19', '019_002_0012'),
    ]);
    expect(cited('zoning-land-use')).toEqual(['K.S.A. 12-741(a)', KSA('ch12', '012_007_0041')]);
    expect(cited('tax-abatements')).toEqual([
      'Kan. Const. art. 11, § 13(a)',
      'https://www.ksrevisor.gov/kanconst/093_011_0013.html',
    ]);
    expect(cited('public-health-programs')).toEqual([
      'K.S.A. 65-201(a)',
      KSA('ch65', '065_002_0001'),
    ]);
    expect(cited('local-transport-funding')).toEqual([
      'K.S.A. 68-5,101',
      KSA('ch68', '068_005_0101'),
    ]);
    expect(cited('public-fund-investment')).toEqual([
      'K.S.A. 12-1675(a)',
      KSA('ch12', '012_016_0075'),
    ]);
    expect(
      powersOf(WALLACE, 'Wallace County Commissioner, District 1').find(
        (r) => r.power_id === 'public-health-programs',
      )?.quote,
    ).toBe(
      'The board of county commissioners of each county shall act as the county board of health for the county.',
    );
    const clerk = mergedEntry('county-clerk').powers[0];
    expect([clerk?.citation, clerk?.source_url]).toEqual([
      'K.S.A. 25-2504',
      KSA('ch25', '025_025_0004'),
    ]);
    const prosecutor = mergedEntry('district-attorney-29th-district').powers[0];
    expect([prosecutor?.citation, prosecutor?.source_url]).toEqual([
      'K.S.A. 22a-104(a)',
      KSA('ch22a', '022a_001_0004'),
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The board's list replaces its type's nine defaults. Not carried: local wage standards, which
    // 12-16,130(a) forbids a county to enact.
    const board = powersOf(WALLACE, 'Wallace County Commissioner, District 1');
    const boardDefaults = defaults.get('county-commission');
    expect(boardDefaults?.has('local-wage-labor-standards')).toBe(true);
    expect(board.map((r) => r.power_id)).not.toContain('local-wage-labor-standards');
    // Carried at the statute's relevance, not the default's: zoning and the exemption are shared
    // with cities.
    const relevance = (id: string) => board.find((r) => r.power_id === id)?.relevance;
    expect([boardDefaults?.get('zoning-land-use'), relevance('zoning-land-use')]).toEqual([3, 2]);
    expect([boardDefaults?.get('tax-abatements'), relevance('tax-abatements')]).toEqual([3, 2]);
    expect([
      boardDefaults?.get('public-health-programs'),
      relevance('public-health-programs'),
    ]).toEqual([3, 3]);
    // Investment of idle money is the statute's, not a default of the type.
    expect(boardDefaults?.has('public-fund-investment')).toBe(false);
    expect(relevance('public-fund-investment')).toBe(2);
    expect(board.every((r) => r.quote !== null)).toBe(true);
    // The clerk: statewide election rules are not carried (25-2504 names the secretary of state
    // the chief state election official), and election administration is the clerk's only where
    // the county has no election commissioner.
    expect(defaults.get('county-clerk')?.get('election-administration')).toBe(3);
    expect(defaults.get('county-clerk')?.has('election-rules-enforcement')).toBe(true);
    expect(
      powersOf(WALLACE, 'Wallace County Clerk').map((r): PowerRow => [r.power_id, r.relevance]),
    ).toEqual([['election-administration', 2]]);
    // The sheriff, the prosecutors and the treasurer keep their defaults' relevance, quoted.
    for (const [unit, title, type] of [
      [WALLACE, 'Wallace County Sheriff', 'sheriff'],
      [WALLACE, 'Wallace County Attorney', 'district-attorney'],
      [RENO, 'District Attorney, 27th Judicial District', 'district-attorney'],
      [RILEY, 'Riley County Treasurer', 'county-treasurer'],
    ] as const) {
      const rows = powersOf(unit, title);
      expect(
        rows.map((r): PowerRow => [r.power_id, r.relevance]),
        title,
      ).toEqual([...(defaults.get(type) ?? new Map<string, number>())]);
      expect(
        rows.every((r) => r.quote !== null),
        title,
      ).toBe(true);
    }
    // The register of deeds (`county-row-other`) has no national default and no power of the list.
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(mergedEntry('register-of-deeds').powers).toEqual([]);
    expect(powersOf(WALLACE, 'Wallace County Register of Deeds')).toEqual([]);
    // Greeley's board of supervisors is a placeholder entry: it carries the statewide county board
    // powers on the template entry, while its expanded placeholder office takes no power rows.
    expect(mergedEntry('greeley-county-supervisors').powers).toEqual(
      mergedEntry('county-commissioners').powers,
    );
    expect(powersOf(GREELEY, 'Greeley County Board of Supervisors')).toEqual([]);
  });

  it('terms start as the law says', () => {
    // 25-313(a): the second Monday in January next after the election, except as otherwise
    // provided by law; 19-501 the treasurer's on the second Tuesday in October; 19-202(d) a
    // commissioner's from the second Monday of January.
    expect(mergedEntry('sheriff').term_start).toEqual({
      value: { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
      source_url: KSA('ch25', '025_003_0013'),
      quote:
        'the regular term of office of all state, district, county, township and municipal officers shall begin on the second Monday in January next after the election, except as otherwise provided by law.',
      citation: 'K.S.A. 25-313(a)',
    });
    const start = (key: string, year: number) => {
      const rule = mergedEntry(key).term_start;
      return rule === null ? null : [termStartDate(rule.value, year), rule.source_url];
    };
    expect(start('sheriff', 2028)).toEqual(['2029-01-08', KSA('ch25', '025_003_0013')]);
    expect(start('greeley-sheriff', 2028)).toEqual(['2029-01-08', KSA('ch25', '025_003_0013')]);
    expect(start('county-treasurer', 2028)).toEqual(['2029-10-09', KSA('ch19', '019_005_0001')]);
    expect(start('johnson-county-commission-chair', 2026)).toEqual([
      '2027-01-11',
      KSA('ch19', '019_002_0002'),
    ]);
    expect(start('district-attorney-29th-district', 2028)).toEqual([
      '2029-01-08',
      KSA('ch22a', '022a_001_0001'),
    ]);
    // Greeley's supervisors: no section read fixes their term or its start.
    expect(start('greeley-county-supervisors', 2028)).toBeNull();
  });
});
