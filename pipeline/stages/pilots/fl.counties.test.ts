// Florida's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Miami-Dade County (12086, population 2,838,461), Broward County (12011,
// 2,037,472), Collier County (12021, 416,233) and Liberty County (12077, 7,955): the charter county
// with its own commission and mayor, a charter county on the statutory default, a non-charter
// county of the 20th circuit and the least populous county. The counties part is composed alone on
// the federal holiday list. Every expected value is written by hand from the fragment, the cited
// sections and the captures' listing rows; only this family's offices are asserted. The state
// attorneys and public defenders are statewide entries on their circuits' county unions, so their
// offices sit on the state's own unit.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { flRules } from '@citizenrun/rules/states/fl';
import {
  FL_COUNTY_MIAMI_DADE,
  FL_COUNTY_PARTISAN,
  FL_COUNTY_STATE_ATTORNEY,
  flCountiesPart,
} from '@citizenrun/rules/states/fl/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import type { RelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'fl', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'fl', 'counties');

const MIAMI_DADE = 'census:207649'; // Judicial Circuit 11
const BROWARD = 'census:212191'; // Judicial Circuit 17
const COLLIER = 'census:161549'; // Judicial Circuit 20
const LIBERTY = 'census:161557'; // Judicial Circuit 2
const STATE = 'state:FL';
const DEFAULT_COUNTIES: readonly [string, string][] = [
  [BROWARD, 'Broward County'],
  [COLLIER, 'Collier County'],
  [LIBERTY, 'Liberty County'],
];

const IDS = [FL_COUNTY_PARTISAN, FL_COUNTY_STATE_ATTORNEY, FL_COUNTY_MIAMI_DADE];
const federal = (year: number) => ({ state: 'FL', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Florida part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide.filter((o) => !IDS.includes(o.schedule)),
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !flCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !flCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'FL', holidays: federal, parts: [flCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'fl-counties-'));
  const templatePath = join(tmp, 'fl.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean];

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

/** The five constitutional officers of Art. VIII, s. 1(d), Fla. Const., less those `skip` names. */
function constitutional(county: string, skip: readonly string[] = []): Row[] {
  return (
    [
      [`${county} Clerk of the Circuit Court`, 'county-row-other', 1, false],
      [`${county} Property Appraiser`, 'county-assessor', 1, false],
      [`${county} Sheriff`, 'sheriff', 1, false],
      [`${county} Supervisor of Elections`, 'county-clerk', 1, false],
      [`${county} Tax Collector`, 'county-treasurer', 1, false],
    ] satisfies Row[]
  ).filter((row) => !skip.includes(row[0]));
}

function commissioners(county: string, count: number): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${county} Commissioner, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
  ]);
}

/** The state attorneys' and public defenders' offices on the state's own unit. */
function circuitOffices() {
  return officesOf(run, STATE).filter((o) => /^(State Attorney|Public Defender), /.test(o.title));
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

// ss. 100.031 and 100.061: each party's primary on the Tuesday eleven weeks before the general
// election. The window from 400 days before 14 December 2026 to 1,095 days after it holds 2026
// and 2028.
function cycle(primary: string, general: string): [string, string, string | null][] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}
const CYCLE_2026 = cycle('2026-08-18', '2026-11-03');
const CYCLE_2028 = cycle('2028-08-22', '2028-11-07');

describe('Florida counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'FL' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'FL',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    expect(county.map((t) => t.key)).toEqual(['county']);
    const offices = county.flatMap((t) => t.offices);
    const circuit = whole.template.statewide.filter((o) => IDS.includes(o.schedule));
    expect(circuit).toHaveLength(40);
    const used = [...offices, ...circuit];
    expect(new Set(used.map((o) => o.schedule))).toEqual(new Set(IDS));
    expect(new Set(used.map((o) => o.track_set))).toEqual(new Set(IDS));
    expect(new Set(flCountiesPart.schedules)).toEqual(new Set(IDS));
    expect(new Set(flCountiesPart.trackSets)).toEqual(new Set(IDS));
    expect(offices.filter((o) => o.placeholder === true)).toEqual([]);
    // Chapter 145 fixes the officers' salaries except where a county charter does (s. 145.012).
    expect(whole.template.county_pay).toBe('mixed');
  });

  it('each saved unit expands to its offices', () => {
    // A county on the default: five commissioners (s. 124.01(1)) and the five constitutional
    // officers (Art. VIII, s. 1(d)).
    for (const [key, county] of DEFAULT_COUNTIES) {
      expect(countyOffices(key), county).toEqual(
        [...commissioners(county, 5), ...constitutional(county)].sort(byTitle),
      );
    }
    // Miami-Dade: thirteen commissioners (charter s. 1.03(A)), the mayor (s. 2.01), its own
    // nonpartisan property appraiser (s. 5.04(A)) and the other four constitutional officers.
    const name = 'Miami-Dade County';
    expect(countyOffices(MIAMI_DADE)).toEqual(
      [
        ...commissioners(name, 13),
        ...constitutional(name),
        [`${name} Mayor`, 'county-executive', 1, false] satisfies Row,
      ].sort(byTitle),
    );
    const appraiser = officeByTitle(MIAMI_DADE, `${name} Property Appraiser`);
    expect(appraiser.partisan).toBe(false);
  });

  it('a county on the default elects five commissioners by district', () => {
    for (const [key, county] of DEFAULT_COUNTIES) {
      for (const n of [1, 2, 3, 4, 5]) {
        const office = officeByTitle(key, `${county} Commissioner, District ${String(n)}`);
        expect(office.body_size, county).toBe(5);
        expect(office.district_key, county).toBe(`parent_fallback:${key}:district-${String(n)}`);
        expect(office.partisan, county).toBe(true);
      }
    }
    const commissioner = officeByTitle(MIAMI_DADE, 'Miami-Dade County Commissioner, District 13');
    expect([commissioner.body_size, commissioner.partisan]).toEqual([13, false]);
  });

  it('elections follow the schedules', () => {
    // s. 100.041(1) and s. 98.015(1): the constitutional officers in years that are multiples of
    // 4; s. 100.041(2)(a): odd districts then, even districts in the other even years.
    for (const [key, county] of DEFAULT_COUNTIES) {
      for (const office of ['Sheriff', 'Tax Collector', 'Commissioner, District 1']) {
        const title = `${county} ${office}`;
        expect(electionDates(key, title), title).toEqual(CYCLE_2028);
      }
      for (const office of ['Commissioner, District 2', 'Commissioner, District 4']) {
        const title = `${county} ${office}`;
        expect(electionDates(key, title), title).toEqual([
          ...CYCLE_2026,
          ['2030-08-20', 'primary', 'democratic'],
          ['2030-08-20', 'primary', 'republican'],
          ['2030-11-05', 'general', null],
        ]);
      }
    }
    // Miami-Dade's charter offices: nonpartisan at the primary, the general holding the runoff;
    // even districts in 2026, odd districts and the mayor in 2028.
    expect(electionDates(MIAMI_DADE, 'Miami-Dade County Commissioner, District 2')).toEqual([
      ['2026-08-18', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2030-08-20', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    for (const title of ['Miami-Dade County Mayor', 'Miami-Dade County Commissioner, District 3']) {
      expect(electionDates(MIAMI_DADE, title), title).toEqual([
        ['2028-08-22', 'primary', null],
        ['2028-11-07', 'general', null],
      ]);
    }
  });

  it('keeps current sheriff pay separate from the future qualifying fee basis', () => {
    const sheriff = officeByTitle(LIBERTY, 'Liberty County Sheriff');
    const pay = sheriff.pay_annual_cents;
    if (pay === null) {
      throw new Error('chapter 145 prices a non-charter county sheriff');
    }
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    // s. 99.061(2): noon of the 71st day (June 12, 2028) to noon of the 67th (June 16); s. 99.092(1):
    // F.S. 99.092(1) uses the salary authorized on July 1, 2027 for this window.
    // The present rate cannot price those routes. A write-in still pays zero.
    expect(pay).toBeGreaterThan(0);
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        'party_primary',
        '2028-06-12',
        '2028-06-16',
        '12:00',
        null,
        'The supervisor of elections of the county',
      ],
    ]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '')
        .map((t) => [t.track, t.opens_on, t.closes_on, t.fee_cents])
        .sort(byTitle),
    ).toEqual([
      ['independent', '2028-06-12', '2028-06-16', null],
      ['write_in', '2028-06-12', '2028-06-16', 0],
    ]);
    // A charter county's officers are not priced by the chapter here (s. 145.012).
    expect(officeByTitle(BROWARD, 'Broward County Sheriff').pay_annual_cents).toBeNull();
  });

  it('state attorneys and public defenders sit on their circuits', async () => {
    // s. 26.021: twenty circuits, every county in exactly one.
    const sets = (await fragmentTemplateForTest(FRAGMENT)).template.county_sets;
    expect(sets).toHaveLength(20);
    const all = sets.flatMap((set) => set.counties);
    expect(all).toHaveLength(67);
    expect(new Set(all).size).toBe(67);
    expect(sets.find((set) => set.id === 'sa-pd-circuit-11')?.counties).toEqual(['12086']);
    expect(sets.find((set) => set.id === 'sa-pd-circuit-4')?.counties).toEqual([
      '12019',
      '12031',
      '12089',
    ]);
    // The run holds the circuits of the saved counties.
    expect(run.template.template.county_sets.map((set) => set.id)).toEqual([
      'sa-pd-circuit-2',
      'sa-pd-circuit-11',
      'sa-pd-circuit-17',
      'sa-pd-circuit-20',
    ]);
    const rows = circuitOffices()
      .map((o) => [o.title, o.office_type_id, o.district_key])
      .sort(byTitle);
    expect(rows).toEqual(
      [2, 11, 17, 20]
        .flatMap((n) => [
          [
            `Public Defender, Judicial Circuit ${String(n)}`,
            'county-row-other',
            `county_union:FL:sa-pd-circuit-${String(n)}`,
          ],
          [
            `State Attorney, Judicial Circuit ${String(n)}`,
            'district-attorney',
            `county_union:FL:sa-pd-circuit-${String(n)}`,
          ],
        ])
        .sort(byTitle),
    );
    for (const [key] of [...DEFAULT_COUNTIES, [MIAMI_DADE, '']]) {
      expect(
        officesOf(run, key ?? '').filter((o) => o.office_type_id === 'district-attorney'),
      ).toEqual([]);
    }
    // Circuits 1 to 19 elect in 2024 and 2028, the 20th in 2022 and 2026 (the Division's
    // calendars); s. 99.061(1): noon of the 120th day to noon of the 116th, with the Department.
    expect(electionDates(STATE, 'State Attorney, Judicial Circuit 11')).toEqual(CYCLE_2028);
    expect(electionDates(STATE, 'Public Defender, Judicial Circuit 20')).toEqual([
      ...CYCLE_2026,
      ['2030-08-20', 'primary', 'democratic'],
      ['2030-08-20', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    const attorney = officeByTitle(STATE, 'State Attorney, Judicial Circuit 20');
    const primary = electionsOf(run, attorney.slug).find(
      (e) => e.kind === 'primary' && e.party === 'democratic',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([['party_primary', '2026-04-20', '2026-04-24', '12:00', 'The Department of State']]);
  });

  it('resign-to-run is a cited restriction', () => {
    // s. 99.012(3)(a) covers every officer of this family.
    const offices = [
      ...[...DEFAULT_COUNTIES.map(([key]) => key), MIAMI_DADE].flatMap((key) =>
        officesOf(run, key),
      ),
      ...circuitOffices(),
    ];
    expect(offices.length).toBeGreaterThan(0);
    for (const office of offices) {
      const items = office.eligibility ?? [];
      expect(
        items.filter((r) => r.kind === 'resign_to_run').map((r) => r.source_url),
        office.title,
      ).toEqual(['https://www.flsenate.gov/Laws/Statutes/2025/99.012']);
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: every power is quoted from the Florida Statutes and the Constitution on the
// Senate's site, or from the Miami-Dade County Home Rule Charter on the county's site; every
// expected value is written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'fl');
const STATUTE = (section: string) => `https://www.flsenate.gov/Laws/Statutes/2025/${section}`;
const CONSTITUTION = 'https://www.flsenate.gov/Laws/Constitution';
const CHARTER = 'https://www.miamidade.gov/charter/library/home-rule-charter.pdf';

type PowerRow = [string, number];

describe('Florida statute pass, county', () => {
  let merged: PilotRun;
  let defaults: RelevanceDefaults;
  let own: OfficeEntry[];

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    // The fragment alone: the merged run keeps only the circuits of the saved counties.
    const fragment = (await fragmentTemplateForTest(FRAGMENT)).template;
    own = [
      ...fragment.government_types.filter((t) => t.kind === 'county').flatMap((t) => t.offices),
      ...fragment.statewide.filter((o) => IDS.includes(o.schedule)),
    ];
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: flRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's county or statewide entry with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = [
      ...merged.template.template.government_types
        .filter((t) => t.kind === 'county')
        .flatMap((t) => t.offices),
      ...merged.template.template.statewide,
    ].find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no county or statewide entry ${key}`);
    }
    return found;
  }

  function powersOf(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    const slug = found[0].slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The board of county commissioners, s. 125.01: zoning (1)(h); the Florida Building Code, which
  // the board enforces and amends only locally (1)(bb); the economic development exemptions the
  // voters authorise and the board grants by ordinance (196.1995(5)); the sheriff's budget, which
  // the board may amend subject to the sheriff's appeal to the Administration Commission
  // (30.49(4)); hospitals and health and welfare programs, the county health department being
  // kept with the Department of Health (154.01) (1)(e); roads (1)(m); the levy within general law
  // (1)(r); its own personnel, the constitutional officers hiring theirs (30.53) (3)(a); public
  // transportation (1)(l); water supply (1)(k)1.; and two of the five seats of the value
  // adjustment board (194.015). Miami-Dade's board carries the same ids from charter s. 1.01(A)
  // where the charter speaks, and from the general laws that name every board.
  const COMMISSION: PowerRow[] = [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['tax-abatements', 3],
    ['police-jail-budget', 2],
    ['public-health-programs', 2],
    ['local-transport-funding', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 2],
    ['transit-service-fares', 2],
    ['water-supply-rates', 2],
    ['assessment-appeals', 2],
  ];

  type PowerCase = [unit: string, title: string, key: string, powers: PowerRow[]];
  const CASES: PowerCase[] = [
    [
      BROWARD,
      'Broward County Commissioner, District 1',
      'county-commissioner-charter-district-1',
      COMMISSION,
    ],
    [
      MIAMI_DADE,
      'Miami-Dade County Commissioner, District 7',
      'miami-dade-commissioner-district-7',
      COMMISSION,
    ],
    // Charter s. 2.02(D): the veto over zoning, land use and the budget's revenue items.
    [
      MIAMI_DADE,
      'Miami-Dade County Mayor',
      'miami-dade-mayor',
      [
        ['zoning-land-use', 2],
        ['property-tax-levy', 2],
      ],
    ],
    // 30.15(1)(e): conservators of the peace; 30.53: their personnel and salaries.
    [
      LIBERTY,
      'Liberty County Sheriff',
      'sheriff',
      [
        ['jail-and-patrol', 3],
        ['public-employee-bargaining', 2],
      ],
    ],
    // 192.001(3): the officer charged with determining the value of all property.
    [
      COLLIER,
      'Collier County Property Appraiser',
      'property-appraiser',
      [['property-assessment', 3]],
    ],
    [
      MIAMI_DADE,
      'Miami-Dade County Property Appraiser',
      'miami-dade-property-appraiser',
      [['property-assessment', 3]],
    ],
    // 219.075(2): collections pending distribution are invested under s. 218.415.
    [BROWARD, 'Broward County Tax Collector', 'tax-collector', [['public-fund-investment', 2]]],
    // 98.015(3): the rolls in the statewide system; 102.012(1)(a): the election boards.
    [
      COLLIER,
      'Collier County Supervisor of Elections',
      'supervisor-of-elections',
      [
        ['election-administration', 2],
        ['poll-worker-appointments', 3],
      ],
    ],
    // Art. V, s. 17: the prosecuting officer of all trial courts in the circuit.
    [
      STATE,
      'State Attorney, Judicial Circuit 20',
      'state-attorney-circuit-20',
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
        const url = row.source_url ?? '';
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
        expect(
          url === CONSTITUTION ||
            url === CHARTER ||
            /^https:\/\/www\.flsenate\.gov\/Laws\/Statutes\/2025\/[0-9.]+$/.test(url),
          `${title} ${row.power_id} ${url}`,
        ).toBe(true);
      }
    }
    const cited = (key: string, id: string) => {
      const found = mergedEntry(key).powers.find((p) => p.power === id);
      return [found?.citation, found?.source_url];
    };
    expect(cited('county-commissioner-district-3', 'zoning-land-use')).toEqual([
      's. 125.01(1)(h), F.S.',
      STATUTE('125.01'),
    ]);
    expect(cited('county-commissioner-district-3', 'tax-abatements')).toEqual([
      's. 196.1995(5), F.S.',
      STATUTE('196.1995'),
    ]);
    expect(cited('county-commissioner-district-3', 'assessment-appeals')).toEqual([
      's. 194.015, F.S.',
      STATUTE('194.015'),
    ]);
    expect(cited('miami-dade-commissioner-district-7', 'zoning-land-use')).toEqual([
      'Miami-Dade County Home Rule Charter, s. 1.01(A)(12)',
      CHARTER,
    ]);
    expect(cited('miami-dade-commissioner-district-7', 'police-jail-budget')).toEqual([
      's. 30.49(4), F.S.',
      STATUTE('30.49'),
    ]);
    expect(cited('miami-dade-mayor', 'zoning-land-use')).toEqual([
      'Miami-Dade County Home Rule Charter, s. 2.02(D)',
      CHARTER,
    ]);
    expect(cited('state-attorney-circuit-2', 'charging-decisions')).toEqual([
      'Art. V, s. 17, Fla. Const.',
      CONSTITUTION,
    ]);
    expect(
      powersOf(BROWARD, 'Broward County Commissioner, District 1').find(
        (r) => r.power_id === 'police-jail-budget',
      )?.quote,
    ).toBe(
      'At the hearings held pursuant to s. 200.065, the board or commission may amend, modify, increase, or reduce any or all items of expenditure in the proposed budget, as certified by the sheriff pursuant to paragraphs (2)(a)-(c), and shall approve such budget, as amended, modified, increased, or reduced.',
    );
    // The sections are general law for every county off the charter, so the five default
    // districts carry one list, and the thirteen Miami-Dade districts another.
    const board = mergedEntry('county-commissioner-district-1').powers;
    for (let district = 2; district <= 5; district += 1) {
      expect(mergedEntry(`county-commissioner-district-${String(district)}`).powers).toEqual(board);
    }
    const miamiDade = mergedEntry('miami-dade-commissioner-district-1').powers;
    for (let district = 2; district <= 13; district += 1) {
      expect(mergedEntry(`miami-dade-commissioner-district-${String(district)}`).powers).toEqual(
        miamiDade,
      );
    }
    // Each circuit's state attorney carries the same constitutional row.
    const attorneys = own.filter((o) => o.office_type === 'district-attorney');
    expect(attorneys).toHaveLength(20);
    for (const entry of attorneys) {
      expect(entry.powers, entry.key).toEqual(mergedEntry('state-attorney-circuit-20').powers);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The board's list replaces its type's nine defaults. Not carried: local wage standards (a
    // political subdivision may not require an employer to pay a minimum wage other than the
    // state or federal one, or to provide benefits state or federal law does not, 218.077(2)).
    const board = powersOf(BROWARD, 'Broward County Commissioner, District 1');
    const boardDefaults = defaults.get('county-commission');
    expect(boardDefaults?.has('local-wage-labor-standards')).toBe(true);
    expect(board.map((r) => r.power_id)).not.toContain('local-wage-labor-standards');
    const relevance = (id: string) => board.find((r) => r.power_id === id)?.relevance;
    // Carried at the statute's relevance, not the default's.
    expect(boardDefaults?.get('public-health-programs')).toBe(3);
    expect(relevance('public-health-programs')).toBe(2);
    // Powers the statute grants that are not defaults of the type.
    for (const id of ['assessment-appeals', 'transit-service-fares', 'water-supply-rates']) {
      expect(boardDefaults?.has(id), id).toBe(false);
      expect(relevance(id), id).toBe(2);
    }
    expect(board.every((r) => r.quote !== null)).toBe(true);
    // The supervisor of elections: statewide election rules and campaign finance enforcement are
    // not carried (the Secretary of State is the chief election officer, 97.012; violations are
    // the Florida Elections Commission's, 106.25(1)); election administration is shared with the
    // statewide system; the election boards are the supervisor's own.
    expect(defaults.get('county-clerk')?.get('election-administration')).toBe(3);
    expect(defaults.get('county-clerk')?.has('election-rules-enforcement')).toBe(true);
    expect(
      powersOf(COLLIER, 'Collier County Supervisor of Elections').map((r): PowerRow => [
        r.power_id,
        r.relevance,
      ]),
    ).toEqual([
      ['election-administration', 2],
      ['poll-worker-appointments', 3],
    ]);
    // The appraiser, the tax collector and the state attorney keep their defaults' relevance,
    // quoted; so does the sheriff's jail and patrol.
    for (const [unit, title, type] of [
      [LIBERTY, 'Liberty County Property Appraiser', 'county-assessor'],
      [LIBERTY, 'Liberty County Tax Collector', 'county-treasurer'],
      [STATE, 'State Attorney, Judicial Circuit 2', 'district-attorney'],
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
    expect(
      powersOf(BROWARD, 'Broward County Sheriff').find((r) => r.power_id === 'jail-and-patrol')
        ?.relevance,
    ).toBe(defaults.get('sheriff')?.get('jail-and-patrol'));
    // The clerk of the circuit court and the public defenders (`county-row-other`) have no
    // national default and no list: their offices have no rows.
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(mergedEntry('clerk-of-the-circuit-court').powers).toEqual([]);
    expect(powersOf(LIBERTY, 'Liberty County Clerk of the Circuit Court')).toEqual([]);
    expect(mergedEntry('public-defender-circuit-20').powers).toEqual([]);
    expect(powersOf(STATE, 'Public Defender, Judicial Circuit 20')).toEqual([]);
  });

  it('terms start as the law says', () => {
    // Non-charter county commissioners (47 counties) start on the second Tuesday following the
    // general election (s. 100.041(2)(a), F.S.); the 19 non-Miami-Dade charter counties remain
    // null because s. 100.041(2)(b) permits a charter ordinance to set another date.
    // Constitutional row officers start on the first Tuesday after the first Monday in January
    // (s. 100.041(4) and s. 98.015(1)), which is Jan 8 in 2041 (not Jan 1) and Jan 2 in 2029.
    const rowOfficers = new Set([
      'clerk-of-the-circuit-court',
      'sheriff',
      'supervisor-of-elections',
      'tax-collector',
      'property-appraiser',
      'miami-dade-property-appraiser',
    ]);
    const nonCharterCommissioners = new Set([
      'county-commissioner-district-1',
      'county-commissioner-district-2',
      'county-commissioner-district-3',
      'county-commissioner-district-4',
      'county-commissioner-district-5',
    ]);
    const secondTuesdayAfter = {
      kind: 'days_after_election' as const,
      days: null,
      nth_weekday: { n: 2, weekday: 'tue' as const },
    };
    const firstTueAfterFirstMonJan = {
      kind: 'on_or_after' as const,
      month: 1,
      from_day: 2,
      weekday: 'tue' as const,
      year_offset: 1,
    };
    const charterCommissioners = new Set([
      'county-commissioner-charter-district-1',
      'county-commissioner-charter-district-2',
      'county-commissioner-charter-district-3',
      'county-commissioner-charter-district-4',
      'county-commissioner-charter-district-5',
      'miami-dade-mayor',
      ...Array.from({ length: 13 }, (_, i) => `miami-dade-commissioner-district-${String(i + 1)}`),
    ]);
    const volusiaCommissioners = new Set([
      'volusia-county-commissioner-district-1',
      'volusia-county-commissioner-district-2',
      'volusia-county-commissioner-district-3',
      'volusia-county-commissioner-district-4',
      'volusia-county-commissioner-district-5',
    ]);
    const orangeCommissioners = new Set([
      'orange-county-commissioner-district-1',
      'orange-county-commissioner-district-2',
      'orange-county-commissioner-district-3',
      'orange-county-commissioner-district-4',
      'orange-county-commissioner-district-5',
    ]);
    expect(own).toHaveLength(80);
    for (const entry of own) {
      if (nonCharterCommissioners.has(entry.key) || charterCommissioners.has(entry.key)) {
        expect(entry.term_start?.value, entry.key).toEqual(secondTuesdayAfter);
        if (entry.term_start) {
          expect(
            termStartDate(entry.term_start.value, 2026, { electionDate: '2026-11-03' }),
            entry.key,
          ).toBe('2026-11-17');
        }
      } else if (volusiaCommissioners.has(entry.key)) {
        expect(entry.term_start?.value, entry.key).toEqual({
          month: 1,
          day: 1,
          nth_weekday: null,
          year_offset: 1,
        });
        if (entry.term_start) {
          expect(termStartDate(entry.term_start.value, 2026), entry.key).toBe('2027-01-01');
        }
      } else if (orangeCommissioners.has(entry.key)) {
        expect(entry.term_start?.value, entry.key).toEqual({
          kind: 'on_or_after',
          month: 12,
          from_day: 2,
          weekday: 'tue',
          year_offset: 0,
        });
        if (entry.term_start) {
          expect(termStartDate(entry.term_start.value, 2026), entry.key).toBe('2026-12-08');
        }
      } else if (rowOfficers.has(entry.key)) {
        expect(entry.term_start?.value, entry.key).toEqual(firstTueAfterFirstMonJan);
        expect(entry.term_start?.citation, entry.key).toBe(
          entry.key === 'supervisor-of-elections' ? 's. 98.015(1), F.S.' : 's. 100.041(4), F.S.',
        );
        if (entry.term_start) {
          expect(termStartDate(entry.term_start.value, 2040), entry.key).toBe('2041-01-08');
          expect(termStartDate(entry.term_start.value, 2028), entry.key).toBe('2029-01-02');
        }
      } else if (
        entry.key.startsWith('state-attorney-circuit-') ||
        entry.key.startsWith('public-defender-circuit-')
      ) {
        expect(entry.term_start?.value, entry.key).toEqual(firstTueAfterFirstMonJan);
        expect(entry.term_start?.citation, entry.key).toBe('Fla. Stat. 100.041(1)');
        if (entry.term_start) {
          expect(termStartDate(entry.term_start.value, 2026), entry.key).toBe('2027-01-05');
        }
      } else {
        expect(entry.term_start, entry.key).toBeNull();
      }
    }
    expect(mergedEntry('county-commissioner-district-2').term_start?.value).toEqual(
      secondTuesdayAfter,
    );
    expect(mergedEntry('county-commissioner-charter-district-2').term_start?.value).toEqual(
      secondTuesdayAfter,
    );
    expect(mergedEntry('miami-dade-mayor').term_start?.value).toEqual(secondTuesdayAfter);
  });
});
