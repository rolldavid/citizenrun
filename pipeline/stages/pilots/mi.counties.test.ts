// Michigan's counties fragment, alone (D-950): checked as a fragment and expanded over the captured
// rows of Wayne County (26163, population 1,771,063, a charter county with an elected executive),
// Oakland County (26125, 1,296,888, an elected executive under MCL 45.559), Macomb County (26099,
// 886,175, a charter county with an elected executive and a combined clerk and register of deeds)
// and Keweenaw County (26083, 2,161, the least populous, whose board size no cited source gives).
// The counties part is composed alone on the federal holiday list. Every expected value is written
// by hand from the fragment, the cited sections and the captures' listing rows; only this family's
// offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { miRules } from '@citizenrun/rules/states/mi';
import {
  MI_COUNTY_COMMISSION,
  MI_COUNTY_PARTISAN,
  miCountiesPart,
} from '@citizenrun/rules/states/mi/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mi', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mi', 'counties');

const WAYNE = 'census:166615';
const OAKLAND = 'census:166606';
const MACOMB = 'census:166598';
const KEWEENAW = 'census:166594';

const federal = (year: number) => ({ state: 'MI', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids no Michigan part
 * of this family exports. A test-only part declares those ids, and only those, with no contests,
 * so the merged template validates while every id of this fragment must be one the counties part
 * exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !miCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !miCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'MI', holidays: federal, parts: [miCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'mi-counties-'));
  const templatePath = join(tmp, 'mi.yaml');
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

function commissioners(county: string, count: number): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${county} Commissioner, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
  ]);
}

/** The officers of MCL 168.200 a county elects, by the titles the fragment gives them. */
function officers(county: string, omit: readonly string[] = []): Row[] {
  const all: Row[] = [
    [`${county} Clerk`, 'county-clerk', 1, false],
    [`${county} Drain Commissioner`, 'county-row-other', 1, false],
    [`${county} Prosecuting Attorney`, 'district-attorney', 1, false],
    [`${county} Register of Deeds`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Surveyor`, 'county-row-other', 1, false],
    [`${county} Treasurer`, 'county-treasurer', 1, false],
  ];
  return all.filter((row) => !omit.includes(row[0]));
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

// MCL 168.192: each party's August primary on the Tuesday after the first Monday in August, then
// the November general. The window from 400 days before 14 December 2026 to 1,095 days after it
// holds 2026 and 2028.
function cycle(primary: string, general: string): [string, string, string | null][] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}
const CYCLE_2026 = cycle('2026-08-04', '2026-11-03');
const CYCLE_2028 = cycle('2028-08-08', '2028-11-07');

describe('Michigan counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'MI' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'MI',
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
    expect(offices.map((o) => o.key)).toEqual([
      'wayne-county-commissioners',
      'oakland-county-commissioners',
      'macomb-county-commissioners',
      'genesee-county-commissioners',
      'county-commissioners',
      'wayne-county-executive',
      'oakland-county-executive',
      'macomb-county-executive',
      'sheriff',
      'county-clerk',
      'county-treasurer',
      'wayne-oakland-county-treasurer',
      'prosecuting-attorney',
      'register-of-deeds',
      'drain-commissioner',
      'surveyor',
    ]);
    expect(new Set(offices.map((o) => o.schedule))).toEqual(
      new Set([MI_COUNTY_PARTISAN, MI_COUNTY_COMMISSION]),
    );
    expect(new Set(offices.map((o) => o.track_set))).toEqual(new Set([MI_COUNTY_PARTISAN]));
    expect(miCountiesPart.schedules).toEqual([MI_COUNTY_PARTISAN, MI_COUNTY_COMMISSION]);
    expect(miCountiesPart.trackSets).toEqual([MI_COUNTY_PARTISAN]);
    // The one placeholder entry is the board of commissioners' (P5 item 13 (d2)).
    expect(offices.filter((o) => o.seat_count_known === false).map((o) => o.key)).toEqual([
      'county-commissioners',
    ]);
    // MCL 46.415 and 45.471: each board, or its compensation commission, sets county pay.
    expect(whole.template.county_pay).toBe('local');
    expect(whole.template.county_sets).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    // Wayne County's charter abolished the drain commissioner; Macomb County's clerk heads the
    // combined clerk and register of deeds.
    expect(countyOffices(WAYNE)).toEqual(
      [
        ...commissioners('Wayne County', 15),
        ['Wayne County Executive', 'county-executive', 1, false] as Row,
        ...officers('Wayne County', ['Wayne County Drain Commissioner']),
      ].sort(byTitle),
    );
    expect(countyOffices(OAKLAND)).toEqual(
      [
        ...commissioners('Oakland County', 19),
        ['Oakland County Executive', 'county-executive', 1, false] as Row,
        ...officers('Oakland County'),
      ].sort(byTitle),
    );
    expect(countyOffices(MACOMB)).toEqual(
      [
        ...commissioners('Macomb County', 13),
        ['Macomb County Executive', 'county-executive', 1, false] as Row,
        ...officers('Macomb County', ['Macomb County Register of Deeds']),
      ].sort(byTitle),
    );
    expect(countyOffices(KEWEENAW)).toEqual(
      [
        ['Keweenaw County Board of Commissioners', 'county-commission', 1, false] as Row,
        ...officers('Keweenaw County'),
      ].sort(byTitle),
    );
  });

  it('Wayne County takes its county executive', () => {
    // Wayne County Charter § 9.111(a): a four-year term; the first executive was elected in 1982
    // (§ 8.120(b)), so 2026 is in the window. The other counties have no executive entry.
    const executive = officeByTitle(WAYNE, 'Wayne County Executive');
    expect([executive.term_years, executive.partisan, executive.district_key]).toEqual([
      4,
      true,
      'tiger:county:26163',
    ]);
    const cycle2030 = [
      ['2030-08-06', 'primary', 'democratic'],
      ['2030-08-06', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    expect(electionDates(WAYNE, 'Wayne County Executive')).toEqual([...CYCLE_2026, ...cycle2030]);
    // Macomb County Charter § 3.2: concurrent with the Governor; MCL 45.559(1): Oakland County's
    // with the county officers.
    expect(electionDates(MACOMB, 'Macomb County Executive')).toEqual([...CYCLE_2026, ...cycle2030]);
    expect(electionDates(OAKLAND, 'Oakland County Executive')).toEqual(CYCLE_2028);
    expect(officesOf(run, KEWEENAW).filter((o) => o.office_type_id === 'county-executive')).toEqual(
      [],
    );
  });

  it('county boards take their own district counts', () => {
    // Oakland County's 19 districts and Macomb County's 13 (Charter § 4.1), one commissioner each
    // (MCL 46.409), each on a fallback district of the county's unit until a district layer exists.
    for (const [key, county, count] of [
      [OAKLAND, 'Oakland County', 19],
      [MACOMB, 'Macomb County', 13],
      [WAYNE, 'Wayne County', 15],
    ] as const) {
      const board = officesOf(run, key).filter((o) => o.office_type_id === 'county-commission');
      expect(board, county).toHaveLength(count);
      for (const office of board) {
        expect(office.body_size, county).toBe(count);
        expect(office.placeholder, county).toBe(false);
        expect(office.district_key, county).toMatch(
          new RegExp(`^parent_fallback:${key}:district-\\d+$`),
        );
      }
      // MCL 46.410(2): four-year terms from the 2024 general, so 2028 in the window.
      expect(electionDates(key, `${county} Commissioner, District 1`), county).toEqual(CYCLE_2028);
    }
    // No placeholder board beside a cited one.
    expect(officesOf(run, OAKLAND).filter((o) => o.placeholder)).toEqual([]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    // Keweenaw County: the fixed officers and one office for the board, with the entry's type,
    // title and partisan flag, one seat, every act-on field null, no powers, and the board's
    // elections from its schedule; no step 3 placeholder.
    const board = officeByTitle(KEWEENAW, 'Keweenaw County Board of Commissioners');
    expect([
      board.office_type_id,
      board.placeholder,
      board.seat_count_known,
      board.seats,
      board.body_size,
      board.term_years,
      board.partisan,
      board.seats_up_next,
      board.district_key,
    ]).toEqual(['county-commission', false, false, 1, null, 4, true, null, 'tiger:county:26083']);
    expect(run.expand.officePowers.filter((p) => p.office_key === board.slug)).toHaveLength(7);
    const ref = run.expand.officeRefs.find((r) => r.slug === board.slug);
    expect([ref?.schedule, ref?.track_set, ref?.template_key]).toEqual([
      MI_COUNTY_COMMISSION,
      MI_COUNTY_PARTISAN,
      'county-commissioners',
    ]);
    expect(electionDates(KEWEENAW, 'Keweenaw County Board of Commissioners')).toEqual(CYCLE_2028);
    expect(officesOf(run, KEWEENAW).filter((o) => o.title === 'Keweenaw County')).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // MCL 168.200(1): the county officers in 2000 and every fourth year after, so 2028.
    for (const office of ['Sheriff', 'Clerk', 'Treasurer', 'Prosecuting Attorney', 'Surveyor']) {
      const title = `Keweenaw County ${office}`;
      expect(electionDates(KEWEENAW, title), title).toEqual(CYCLE_2028);
    }
    // MCL 280.21(1): the drain commissioner in 1976 and every fourth year after.
    expect(electionDates(OAKLAND, 'Oakland County Drain Commissioner')).toEqual(CYCLE_2028);
  });

  it('the papers of a county officer', () => {
    const sheriff = officeByTitle(OAKLAND, 'Oakland County Sheriff');
    const elections = electionsOf(run, sheriff.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    // 2028: the fifteenth Tuesday before 8 August is 25 April (MCL 168.193(1)), withdrawal by the
    // 28th (MCL 168.194), the $100 fee (MCL 168.193(2)); the write-in declaration by the second
    // Friday before, 28 July (MCL 168.737a(1)).
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.where_to_file,
      ]),
    ).toEqual([
      ['party_primary', '2028-04-25', '16:00', 10_000, 'the county clerk'],
      ['write_in', '2028-07-28', '16:00', 0, 'the filing official for the elective office'],
    ]);
    const general = elections.find((e) => e.kind === 'general');
    // The 110th day before 7 November 2028 is Thursday 20 July (MCL 168.590c(2)); the write-in
    // declaration by Friday 27 October.
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', '2028-07-20', '16:00'],
      ['write_in', '2028-10-27', '16:00'],
    ]);
  });

  it('county officers carry the qualifications of MCL 168.191', () => {
    const clerk = officeByTitle(MACOMB, 'Macomb County Clerk');
    expect(clerk.eligibility?.map((e) => [e.kind, e.value])).toContainEqual([
      'registered_voter',
      'registered and qualified elector of the county by the filing deadline',
    ]);
    const commissioner = officeByTitle(MACOMB, 'Macomb County Commissioner, District 1');
    expect(commissioner.eligibility?.map((e) => e.kind)).toContain('residency');
  });

  it('county pay is left to each county', () => {
    for (const key of [WAYNE, OAKLAND, MACOMB, KEWEENAW]) {
      const offices = officesOf(run, key);
      expect(
        offices.map((o) => o.pay_annual_cents),
        key,
      ).toEqual(offices.map(() => null));
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: every power is quoted from the Michigan Compiled Laws on the Legislature's site or
// from the Wayne and Macomb county charters; every expected value is written by hand from those
// sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'mi');
const MCL = 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-';
const WAYNE_CHARTER =
  'https://www.waynecountymi.gov/files/assets/mainsite/v/2/commission/documents/county-history/charter-through-aug-6-2024-issued-9-27-24_1.pdf';
const MACOMB_CHARTER =
  'https://www.macombgov.org/sites/default/files/files/2022-12/ethics_charter-final.pdf';

type PowerRow = [string, number];

describe('Michigan statute pass, county', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: miRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** The merged template's county entry with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no county entry ${key}`);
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

  // The board of commissioners: the county's own levy (MCL 211.37), within the limits of 1933 PA
  // 62 (MCL 46.7) and the voters' millages; equalization of the townships' and cities' assessments,
  // which the State Tax Commission equalizes again (MCL 211.34(2)); the jail's upkeep (MCL 46.7),
  // the sheriff keeping it (MCL 51.75); the road tax, with the board of county road commissioners
  // (MCL 224.20); the pay of county employees not fixed by law (MCL 46.11(g)); county zoning,
  // which does not reach a township with its own ordinance (MCL 125.3201(1), 125.3102(x)); and
  // the county health department, unless a district health department of several counties serves
  // it (MCL 333.2413, 333.2415).
  const COMMISSION: PowerRow[] = [
    ['property-tax-levy', 2],
    ['assessment-appeals', 2],
    ['police-jail-budget', 2],
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 2],
    ['zoning-land-use', 2],
    ['public-health-programs', 2],
  ];
  // An executive proposes the budget the board adopts, and shares labour relations with it.
  const EXECUTIVE: PowerRow[] = [
    ['police-jail-budget', 2],
    ['public-employee-bargaining', 2],
  ];

  type PowerCase = [unit: string, title: string, key: string, powers: PowerRow[]];
  const CASES: PowerCase[] = [
    [WAYNE, 'Wayne County Commissioner, District 1', 'wayne-county-commissioners', COMMISSION],
    [
      OAKLAND,
      'Oakland County Commissioner, District 19',
      'oakland-county-commissioners',
      COMMISSION,
    ],
    [MACOMB, 'Macomb County Commissioner, District 13', 'macomb-county-commissioners', COMMISSION],
    [WAYNE, 'Wayne County Executive', 'wayne-county-executive', EXECUTIVE],
    [OAKLAND, 'Oakland County Executive', 'oakland-county-executive', EXECUTIVE],
    [MACOMB, 'Macomb County Executive', 'macomb-county-executive', EXECUTIVE],
    // MCL 51.75: the charge and custody of the jails.
    [OAKLAND, 'Oakland County Sheriff', 'sheriff', [['jail-and-patrol', 3]]],
    // MCL 49.153: every prosecution in the courts of the county.
    [
      WAYNE,
      'Wayne County Prosecuting Attorney',
      'prosecuting-attorney',
      [['charging-decisions', 3]],
    ],
    // MCL 168.23(1): one of the three county election commissioners, with the chief probate judge
    // and the treasurer.
    [MACOMB, 'Macomb County Clerk', 'county-clerk', [['election-administration', 2]]],
    // MCL 129.91(1): the treasurer invests as the board's resolution authorizes; MCL 168.23(1):
    // the treasurer is also a county election commissioner.
    [
      KEWEENAW,
      'Keweenaw County Treasurer',
      'county-treasurer',
      [
        ['public-fund-investment', 2],
        ['election-administration', 2],
      ],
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
        const url = row.source_url ?? '';
        expect(
          url.startsWith(MCL) || url === WAYNE_CHARTER || url === MACOMB_CHARTER,
          `${title} ${row.power_id}`,
        ).toBe(true);
      }
    }
    expect(powersOf(OAKLAND, 'Oakland County Sheriff').map((r) => r.quote)).toEqual([
      'The sheriff shall have the charge and custody of the jails of his county, and of the prisoners in the same; and shall keep them himself, or by his deputy or jailer.',
    ]);
    const custody = mergedEntry('sheriff').powers[0];
    expect([custody?.citation, custody?.source_url]).toEqual(['MCL 51.75', `${MCL}51-75`]);
    const levy = mergedEntry('wayne-county-commissioners').powers.find(
      (p) => p.power === 'property-tax-levy',
    );
    expect([levy?.citation, levy?.source_url]).toEqual(['MCL 211.37', `${MCL}211-37`]);
    // Each executive is cited to the law that creates it: Wayne's and Macomb's charters, Oakland's
    // the optional unified form of county government (1973 PA 139).
    expect(mergedEntry('wayne-county-executive').powers.map((p) => p.citation)).toEqual([
      'Wayne County Charter § 5.121',
      'Wayne County Charter § 4.323(b)',
    ]);
    expect(mergedEntry('oakland-county-executive').powers.map((p) => p.source_url)).toEqual([
      `${MCL}45-558`,
      `${MCL}45-566`,
    ]);
    expect(mergedEntry('macomb-county-executive').powers.map((p) => p.citation)).toEqual([
      'Macomb County Charter § 8.6.1',
      'Macomb County Charter § 7.3.2',
    ]);
    // Every board of commissioners carries one list, the placeholder entry's included: the
    // statutes read are general law for every county (a charter county's legislative body is "the
    // county board of commissioners", MCL 45.514(1)(b)).
    for (const key of [
      'oakland-county-commissioners',
      'macomb-county-commissioners',
      'genesee-county-commissioners',
      'county-commissioners',
    ]) {
      expect(mergedEntry(key).powers, key).toEqual(
        mergedEntry('wayne-county-commissioners').powers,
      );
    }
  });

  it("a placeholder board's office takes no powers", () => {
    // PIPE-expand step 2: the office of a `placeholder: true` entry has no powers, so Keweenaw
    // County's board, on the placeholder entry, shows none though the entry now carries the list.
    expect(mergedEntry('county-commissioners').powers).toHaveLength(7);
    expect(powersOf(KEWEENAW, 'Keweenaw County Board of Commissioners')).toHaveLength(7);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The board's list replaces its type's nine defaults. Not carried: building codes (the state
    // construction code is the director's; a county may only assume its enforcement, MCL
    // 125.1508b(1)), abatements (a "local governmental unit" of 1974 PA 198 is a city, village,
    // township or next Michigan development corporation, MCL 207.552(6)) and local wage standards
    // (MCL 123.1385 forbids a local governmental body a wage above the state minimum).
    const commission = powersOf(OAKLAND, 'Oakland County Commissioner, District 1');
    const commissionDefaults = defaults.get('county-commission');
    for (const dropped of [
      'building-energy-codes',
      'tax-abatements',
      'local-wage-labor-standards',
    ]) {
      expect(commissionDefaults?.has(dropped), dropped).toBe(true);
      expect(
        commission.map((r) => r.power_id),
        dropped,
      ).not.toContain(dropped);
    }
    // Carried at the statute's relevance, not the default's.
    const relevance = (rows: typeof commission, id: string) =>
      rows.find((r) => r.power_id === id)?.relevance;
    expect(commissionDefaults?.get('zoning-land-use')).toBe(3);
    expect(relevance(commission, 'zoning-land-use')).toBe(2);
    expect(commissionDefaults?.get('public-health-programs')).toBe(3);
    expect(relevance(commission, 'public-health-programs')).toBe(2);
    // Equalization is the statute's, not a default of the type.
    expect(commissionDefaults?.has('assessment-appeals')).toBe(false);
    expect(relevance(commission, 'assessment-appeals')).toBe(2);
    expect(commission.every((r) => r.quote !== null)).toBe(true);
    // The clerk: election-rules-enforcement is not carried (no section read gives it to the
    // clerk), and election administration is shared with the other county election commissioners.
    const clerk = powersOf(MACOMB, 'Macomb County Clerk');
    expect(defaults.get('county-clerk')?.get('election-administration')).toBe(3);
    expect(defaults.get('county-clerk')?.has('election-rules-enforcement')).toBe(true);
    expect(clerk.map((r): PowerRow => [r.power_id, r.relevance])).toEqual([
      ['election-administration', 2],
    ]);
    // The treasurer keeps its default at its relevance, now quoted, and gains the election
    // commission's seat, which the statute gives it beside the clerk.
    const treasurer = powersOf(KEWEENAW, 'Keweenaw County Treasurer');
    expect(defaults.get('county-treasurer')).toEqual(new Map([['public-fund-investment', 2]]));
    expect(treasurer.map((r): PowerRow => [r.power_id, r.relevance]).sort(byTitle)).toEqual([
      ['election-administration', 2],
      ['public-fund-investment', 2],
    ]);
    expect(treasurer.find((r) => r.power_id === 'election-administration')?.quote).toBe(
      clerk[0]?.quote,
    );
    // The sheriff and the prosecuting attorney keep their defaults' relevance, now quoted.
    for (const [unit, title, type] of [
      [OAKLAND, 'Oakland County Sheriff', 'sheriff'],
      [WAYNE, 'Wayne County Prosecuting Attorney', 'district-attorney'],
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
    // The executive has no national default; the register of deeds and the surveyor
    // (`county-row-other`) have none and no power of the list, so no row. The drain commissioner
    // holds statutory jurisdiction over county drains (MCL 280.23).
    expect(defaults.get('county-executive')).toBeUndefined();
    expect(defaults.get('county-row-other')).toBeUndefined();
    for (const [key, title] of [
      ['register-of-deeds', 'Oakland County Register of Deeds'],
      ['surveyor', 'Oakland County Surveyor'],
    ] as const) {
      expect(mergedEntry(key).powers, key).toEqual([]);
      expect(powersOf(OAKLAND, title), title).toEqual([]);
    }
    expect(mergedEntry('drain-commissioner').powers).toEqual([
      {
        power: 'soil-water-conservation',
        relevance: 2,
        source_url: `${MCL}280-23`,
        quote:
          'The commissioner shall have jurisdiction over all drains within his county, including those heretofore established and now in process of construction.',
        citation: 'MCL 280.23',
      },
    ]);
    expect(
      powersOf(OAKLAND, 'Oakland County Drain Commissioner').map((r) => [
        r.power_id,
        r.relevance,
        r.source_url,
        r.quote,
      ]),
    ).toEqual([
      [
        'soil-water-conservation',
        2,
        `${MCL}280-23`,
        'The commissioner shall have jurisdiction over all drains within his county, including those heretofore established and now in process of construction.',
      ],
    ]);
  });

  it('terms start as the law says', () => {
    // MCL 168.203: the sheriff's term (and the clerk's, the prosecuting attorney's, the register
    // of deeds', the drain commissioner's and the surveyor's) begins on January 1 next following
    // the election; MCL 46.410(2): a commissioner's on January 1 following the election.
    expect(mergedEntry('sheriff').term_start).toEqual({
      value: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      source_url: `${MCL}168-203`,
      quote:
        'The term of office of the county clerk, county treasurer, register of deeds, prosecuting attorney, sheriff, drain commissioner, surveyor and coroner shall begin on January 1 next following the election',
      citation: 'MCL 168.203',
    });
    const sheriff = mergedEntry('sheriff').term_start?.value;
    expect(sheriff === undefined ? null : termStartDate(sheriff, 2028)).toBe('2029-01-01');
    const board = mergedEntry('oakland-county-commissioners').term_start;
    expect([board?.citation, board?.source_url]).toEqual(['MCL 46.410(2)', `${MCL}46-410`]);
    expect(board === null ? null : termStartDate(board.value, 2028)).toBe('2029-01-01');
    // MCL 168.203: county treasurers begin on January 1 outside counties of 1,000,000+, and on
    // July 1 in Wayne and Oakland; Mich. Const. art. XI, sec. 2: county executives begin January 1.
    const jan1After = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    for (const key of [
      'county-treasurer',
      'wayne-county-executive',
      'oakland-county-executive',
      'macomb-county-executive',
    ]) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(jan1After);
    }
    expect(mergedEntry('wayne-oakland-county-treasurer').term_start?.value).toEqual({
      month: 7,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
  });
});
