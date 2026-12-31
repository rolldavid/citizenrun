// Alaska's counties family (D-950): its fragment checked alone, then expanded with the family's
// part over two captures of stage 1 rows: the Matanuska-Susitna Borough (02170: seven assembly
// districts and its own November election), the Fairbanks North Star Borough (02090: nine assembly
// seats at large, elected in part each October) and the Haines Borough (02100: no assembly size
// read, so the placeholder entry's office beside the borough mayor); then the unified
// municipalities the listing holds as city units, Anchorage (02020: twelve members from six
// districts and the April election) and Juneau (02110). Every expected value below is worked by
// hand from the fragment, the cited sections and the captures' listing rows, never computed by the
// code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { akRules } from '@citizenrun/rules/states/ak';
import { akCountiesPart } from '@citizenrun/rules/states/ak/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ak', 'counties.yaml');
const FIXTURES = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ak', 'counties');

const MATSU = 'census:122698'; // Matanuska-Susitna Borough, population 117,613
const FAIRBANKS = 'census:100208'; // Fairbanks North Star Borough, population 94,951
const HAINES = 'census:122697'; // Haines Borough, population 2,104
const ANCHORAGE = 'census:194463'; // Anchorage municipality, population 289,600
const JUNEAU = 'census:160762'; // Juneau city and borough, population 31,572

const federal = (year: number) => ({ state: 'AK', year, holidays: federalHolidays(year) });

/** The ids the merged template names that this family's part does not, answered with nothing. */
function stubbedIds(fragment: FragmentTemplate): { schedules: string[]; trackSets: string[] } {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const match of fragment.text.matchAll(/^\s*schedule: '?([a-z0-9_]+)'?$/gm)) {
    schedules.add(match[1] ?? '');
  }
  for (const match of fragment.text.matchAll(/^\s*track_set: '?([a-z0-9_]+)'?$/gm)) {
    trackSets.add(match[1] ?? '');
  }
  return {
    schedules: [...schedules].filter((id) => !akCountiesPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !akCountiesPart.trackSets.includes(id)),
  };
}

function withStubs(fragment: FragmentTemplate): StateRules {
  const ids = stubbedIds(fragment);
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: ids.schedules,
    trackSets: ids.trackSets,
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'AK', holidays: federal, parts: [akCountiesPart, stubs] });
}

let fragmentText: string;
let fragment: FragmentTemplate;
let template: StateTemplate;
let rules: StateRules;
let runs: PilotRun[];
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  fragment = await fragmentTemplateForTest(FRAGMENT);
  template = fragment.template;
  rules = withStubs(fragment);
  tmp = await mkdtemp(join(tmpdir(), 'ak-counties-'));
  const templatePath = join(tmp, 'ak.yaml');
  await writeFile(templatePath, fragment.text);
  runs = [];
  for (const folder of ['boroughs', 'unified']) {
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

type Row = [string, string, number, boolean];

/** The unit's offices as [title, office type, seats, placeholder], by title. */
function unitOffices(key: string): Row[] {
  return officesOf(runOf(key), key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(runOf(key), key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): string[] {
  return electionsOf(runOf(key), officeByTitle(key, title).slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

function districts(prefix: string, n: number, seats: number): Row[] {
  return Array.from({ length: n }, (_, i): Row => [
    `${prefix}, District ${String(i + 1)}`,
    'county-commission',
    seats,
    false,
  ]);
}

// The window runs from 2025-11-09 (400 days back) to 2029-12-13. The first Tuesday of October
// (AS 29.26.040): 6 October 2026, 5 October 2027, 3 October 2028, 2 October 2029.
const OCTOBERS = [
  '2026-10-06 general',
  '2027-10-05 general',
  '2028-10-03 general',
  '2029-10-02 general',
];

describe('Alaska counties fragment', () => {
  it('the fragment checks alone', async () => {
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', reference, { state: 'AK' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(fragment.text, {
      state: 'AK',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = template.government_types
      .filter((t) => t.key === 'county' || t.key === 'city')
      .flatMap((t) => t.offices)
      .filter((o) => ['county-commission', 'county-executive'].includes(o.office_type));
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...akCountiesPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...akCountiesPart.trackSets].sort(),
    );
    // AS 29.20.620: each governing body sets the salaries of its elected officials.
    expect(template.county_pay).toBe('local');
    expect(akCountiesPart.countyPay).toBeUndefined();
    for (const office of offices) {
      expect(office.pay, office.key).toMatchObject({ local: true });
    }
    expect(template.county_sets).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(MATSU)).toEqual([
      ...districts('Matanuska-Susitna Borough Assembly Member', 7, 1),
      ['Matanuska-Susitna Borough Mayor', 'county-executive', 1, false],
    ]);
    expect(unitOffices(FAIRBANKS)).toEqual([
      ['Fairbanks North Star Borough Assembly', 'county-commission', 9, false],
      ['Fairbanks North Star Borough Mayor', 'county-executive', 1, false],
    ]);
    // Charter § 4.01: six districts, each electing two members.
    expect(unitOffices(ANCHORAGE)).toEqual([
      ...districts('Anchorage Assembly Member', 6, 2),
      ['Mayor of Anchorage', 'county-executive', 1, false],
    ]);
    expect(unitOffices(JUNEAU)).toEqual([
      ['Juneau Assembly', 'county-commission', 8, false],
      ['Mayor of Juneau', 'county-executive', 1, false],
    ]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    expect(unitOffices(HAINES)).toEqual([
      ['Haines Borough Assembly', 'county-commission', 1, true],
      ['Haines Borough Mayor', 'county-executive', 1, false],
    ]);
    const assembly = officeByTitle(HAINES, 'Haines Borough Assembly');
    expect([
      assembly.placeholder,
      assembly.office_type_id,
      assembly.seats,
      assembly.seats_up_next,
      assembly.partisan,
      assembly.pay_annual_cents,
    ]).toEqual([true, 'county-commission', 1, null, false, null]);
    const run = runOf(HAINES);
    expect(run.expand.officePowers.filter((p) => p.office_key === assembly.slug)).toEqual([]);
    // PIPE-expand steps 2 and 8: the placeholder's office takes every regular election of its
    // schedule, the first Tuesday of October (AS 29.26.040), with its seats up not known.
    expect(electionDates(HAINES, 'Haines Borough Assembly')).toEqual(OCTOBERS);
    // No step 3 placeholder beside the mayor.
    expect(officesOf(run, HAINES).filter((o) => o.title === 'Haines Borough')).toEqual([]);
    // A cited assembly keeps its count and gets no placeholder office.
    expect(officesOf(runOf(MATSU), MATSU).filter((o) => o.placeholder)).toEqual([]);
    expect(officesOf(runOf(FAIRBANKS), FAIRBANKS).filter((o) => o.placeholder)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Fairbanks moves from October to November starting in 2027 (Proposition 2, Oct. 6, 2026);
    // Juneau elects part of its assembly every first Tuesday of October.
    expect(electionDates(FAIRBANKS, 'Fairbanks North Star Borough Assembly')).toEqual([
      '2026-10-06 general',
      '2027-11-02 general',
      '2028-11-07 general',
      '2029-11-06 general',
    ]);
    expect(electionDates(JUNEAU, 'Juneau Assembly')).toEqual(OCTOBERS);
    // Juneau's mayor was elected in 2024 for three years: 2027.
    expect(electionDates(JUNEAU, 'Mayor of Juneau')).toEqual(['2027-10-05 general']);
    // Anchorage's mayor was elected in 2024 for three years: the first Tuesday of April 2027.
    expect(electionDates(ANCHORAGE, 'Mayor of Anchorage')).toEqual(['2027-04-06 general']);
    // A borough mayor with no cited year, and an assembly elected by district, wait for a cycle a
    // source anchors (D-923): no election is guessed.
    expect(electionDates(MATSU, 'Matanuska-Susitna Borough Mayor')).toEqual([]);
    expect(electionDates(FAIRBANKS, 'Fairbanks North Star Borough Mayor')).toEqual([]);
    expect(electionDates(HAINES, 'Haines Borough Mayor')).toEqual([]);
    expect(electionDates(MATSU, 'Matanuska-Susitna Borough Assembly Member, District 1')).toEqual(
      [],
    );
    expect(electionDates(ANCHORAGE, 'Anchorage Assembly Member, District 1')).toEqual([]);
  });

  it("Anchorage's mayor files between the 81st and the 67th day before the election", () => {
    const run = runOf(ANCHORAGE);
    const mayor = officeByTitle(ANCHORAGE, 'Mayor of Anchorage');
    const [election] = electionsOf(run, mayor.slug);
    // The 2027 calendar: filing opens Friday, January 15 and closes Friday, January 29 at 5:00 p.m.
    expect(
      tracksOf(run, election?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2027-01-15', '2027-01-29', '17:00']]);
    // A borough whose filing ordinance was not read has no track.
    const fairbanks = runOf(FAIRBANKS);
    const assembly = officeByTitle(FAIRBANKS, 'Fairbanks North Star Borough Assembly');
    for (const e of electionsOf(fairbanks, assembly.slug)) {
      expect(tracksOf(fairbanks, e.source_key)).toEqual([]);
    }
  });

  it('every borough of the listing has its offices', () => {
    // The full-state check for this family's kind: the borough mayor applies to every county unit
    // but the Matanuska-Susitna Borough, which has its own; the assembly placeholder entry gives an
    // assembly to every county unit no cited entry covers. None of the 15 county units of the base
    // load is left uncovered.
    const county = template.government_types.find((t) => t.key === 'county');
    expect(
      (county?.offices ?? []).map((o) => [
        o.key,
        o.office_type,
        o.applies_to?.name_pattern ?? null,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        'matanuska-susitna-borough-assembly',
        'county-commission',
        '^Matanuska-Susitna Borough$',
        false,
      ],
      ['matanuska-susitna-borough-mayor', 'county-executive', '^Matanuska-Susitna Borough$', false],
      [
        'fairbanks-north-star-borough-assembly',
        'county-commission',
        '^Fairbanks North Star Borough$',
        false,
      ],
      [
        'fairbanks-north-star-borough-mayor',
        'county-executive',
        '^Fairbanks North Star Borough$',
        false,
      ],
      [
        'borough-mayor',
        'county-executive',
        '^(?!(Matanuska-Susitna|Fairbanks North Star) Borough$).*$',
        false,
      ],
      ['borough-assembly', 'county-commission', null, true],
    ]);
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units. Every power is quoted from the Alaska Statutes on the Legislature's site, or, for the
// Mayor of Anchorage, from the charter excerpt the Municipal Clerk prints in its 2027 filing packet;
// every expected value is written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ak');
const AS = (start: string, end: string) =>
  `https://www.akleg.gov/basis/statutes.asp?media=print&secStart=${start}&secEnd=${end}`;
const ANCHORAGE_MAYOR_PACKET =
  'https://www.muni.org/Documents/Departments/Muncipal%20Clerk/Elections/Candidates/2027%20Candidate%20Filing/Declaration%20of%20Candidacy%20Packet-Mayor%202027.pdf';

type PowerRow = [string, number];

function byPower(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('Alaska statute pass, county', () => {
  let merged: PilotRun[];
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = [];
    for (const folder of ['boroughs', 'unified']) {
      merged.push(
        await runPilotExpansion({
          templatePath: STATE_TEMPLATE,
          rules: akRules,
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

  // The assembly: land use regulation, which every borough must provide (AS 29.35.180; a unified
  // municipality has the powers of a home rule borough, 29.06.410); residential sprinkler codes
  // (29.35.144(b)); the economic development exemption, which every municipality may grant
  // (29.45.050(m)); the property tax (29.45.010(a)), within 29.45.090's limits; the salaries of
  // municipal officials and employees (29.35.010(1)); the local school contribution, which it only
  // funds (14.14.060(c)); the board of equalization it appoints or sits as (29.45.200(a)); and the
  // investment pools only its ordinance lets the municipality join (29.35.015).
  const ASSEMBLY: PowerRow[] = [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['tax-abatements', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 2],
    ['school-governance', 1],
    ['assessment-appeals', 2],
    ['public-fund-investment', 2],
  ];
  // A borough mayor appoints the planning commission, subject to the assembly's confirmation
  // (29.40.020(a)), and vetoes the assembly's ordinances, the levy among them (29.20.270(a),
  // 29.45.240(a)).
  const BOROUGH_MAYOR: PowerRow[] = [
    ['zoning-land-use', 1],
    ['property-tax-levy', 2],
  ];
  // The Mayor of Anchorage strikes or reduces items in a budget or appropriation measure (Charter
  // § 5.02(c)).
  const ANCHORAGE_MAYOR: PowerRow[] = [
    ['police-jail-budget', 2],
    ['property-tax-levy', 2],
  ];

  type PowerCase = [unit: string, title: string, key: string, powers: PowerRow[]];
  const CASES: PowerCase[] = [
    [
      MATSU,
      'Matanuska-Susitna Borough Assembly Member, District 1',
      'matanuska-susitna-borough-assembly',
      ASSEMBLY,
    ],
    [
      FAIRBANKS,
      'Fairbanks North Star Borough Assembly',
      'fairbanks-north-star-borough-assembly',
      ASSEMBLY,
    ],
    [ANCHORAGE, 'Anchorage Assembly Member, District 4', 'anchorage-assembly', ASSEMBLY],
    [JUNEAU, 'Juneau Assembly', 'juneau-assembly', ASSEMBLY],
    // Juneau's mayor is one of the nine members of the Assembly, with no veto.
    [JUNEAU, 'Mayor of Juneau', 'juneau-mayor', ASSEMBLY],
    [MATSU, 'Matanuska-Susitna Borough Mayor', 'matanuska-susitna-borough-mayor', BOROUGH_MAYOR],
    [
      FAIRBANKS,
      'Fairbanks North Star Borough Mayor',
      'fairbanks-north-star-borough-mayor',
      BOROUGH_MAYOR,
    ],
    [HAINES, 'Haines Borough Mayor', 'borough-mayor', BOROUGH_MAYOR],
    [ANCHORAGE, 'Mayor of Anchorage', 'anchorage-mayor', ANCHORAGE_MAYOR],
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
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byPower),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower),
      );
      for (const row of rows) {
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
      }
    }
    // The sections are general law for every borough and unified municipality, so each assembly
    // entry carries the same list.
    const assembly = mergedEntry('matanuska-susitna-borough-assembly').powers;
    for (const key of [
      'fairbanks-north-star-borough-assembly',
      'anchorage-assembly',
      'juneau-assembly',
      'juneau-mayor',
    ]) {
      expect(mergedEntry(key).powers, key).toEqual(assembly);
    }
    expect(mergedEntry('borough-mayor').powers).toEqual(
      mergedEntry('matanuska-susitna-borough-mayor').powers,
    );
    const cited = (key: string, id: string) => {
      const found = mergedEntry(key).powers.find((p) => p.power === id);
      return [found?.citation, found?.source_url];
    };
    const ASSEMBLY_KEY = 'fairbanks-north-star-borough-assembly';
    expect(cited(ASSEMBLY_KEY, 'zoning-land-use')).toEqual([
      'AS 29.35.180',
      AS('29.35.010', '29.35.490'),
    ]);
    expect(cited(ASSEMBLY_KEY, 'building-energy-codes')).toEqual([
      'AS 29.35.144(b)',
      AS('29.35.010', '29.35.490'),
    ]);
    expect(cited(ASSEMBLY_KEY, 'tax-abatements')).toEqual([
      'AS 29.45.050(m)',
      AS('29.45.010', '29.45.110'),
    ]);
    expect(cited(ASSEMBLY_KEY, 'property-tax-levy')).toEqual([
      'AS 29.45.010(a)',
      AS('29.45.010', '29.45.110'),
    ]);
    expect(cited(ASSEMBLY_KEY, 'public-employee-bargaining')).toEqual([
      'AS 29.35.010(1)',
      AS('29.35.010', '29.35.490'),
    ]);
    expect(cited(ASSEMBLY_KEY, 'school-governance')).toEqual([
      'AS 14.14.060(c)',
      AS('14.14.060', '14.14.065'),
    ]);
    expect(cited(ASSEMBLY_KEY, 'assessment-appeals')).toEqual([
      'AS 29.45.200(a)',
      AS('29.45.160', '29.45.250'),
    ]);
    expect(cited(ASSEMBLY_KEY, 'public-fund-investment')).toEqual([
      'AS 29.35.015',
      AS('29.35.010', '29.35.490'),
    ]);
    expect(cited('borough-mayor', 'zoning-land-use')).toEqual([
      'AS 29.40.020(a)',
      AS('29.40.010', '29.40.200'),
    ]);
    expect(cited('borough-mayor', 'property-tax-levy')).toEqual([
      'AS 29.20.270(a)',
      AS('29.20.010', '29.20.640'),
    ]);
    expect(cited('anchorage-mayor', 'police-jail-budget')).toEqual([
      'Anchorage Municipal Charter, § 5.02(c)',
      ANCHORAGE_MAYOR_PACKET,
    ]);
    expect(
      powersOf(JUNEAU, 'Juneau Assembly').find((r) => r.power_id === 'school-governance')?.quote,
    ).toBe(
      'Within 30 days after receipt of the budget the assembly shall determine the total amount of money to be made available from local sources for school purposes and shall furnish the school board with a statement of the sum to be made available.',
    );
    expect(
      powersOf(HAINES, 'Haines Borough Mayor').find((r) => r.power_id === 'property-tax-levy')
        ?.quote,
    ).toBe(
      'the mayor may veto an ordinance, resolution, motion, or other action of the governing body and may strike or reduce appropriation items.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The assembly's list replaces its type's nine defaults. Not carried: local wage standards,
    // police and jail budgets, health departments and transport funding, which no section of AS
    // 29.35 read grants a borough on an areawide basis (a second class borough may add transport
    // by ordinance, 29.35.210(b)(1); a home rule charter was not read).
    const assembly = powersOf(MATSU, 'Matanuska-Susitna Borough Assembly Member, District 1');
    const assemblyDefaults = defaults.get('county-commission');
    for (const id of [
      'local-wage-labor-standards',
      'police-jail-budget',
      'public-health-programs',
      'local-transport-funding',
    ]) {
      expect(assemblyDefaults?.has(id), id).toBe(true);
      expect(
        assembly.map((r) => r.power_id),
        id,
      ).not.toContain(id);
    }
    const relevance = (id: string) => assembly.find((r) => r.power_id === id)?.relevance;
    // Carried at the statute's relevance, not the default's: every municipality may grant the
    // exemption, so the assembly shares it.
    expect([assemblyDefaults?.get('tax-abatements'), relevance('tax-abatements')]).toEqual([3, 2]);
    expect([assemblyDefaults?.get('zoning-land-use'), relevance('zoning-land-use')]).toEqual([
      3, 3,
    ]);
    // The school contribution, the board of equalization and the investment pools are the
    // statute's, not defaults of the type.
    for (const id of ['school-governance', 'assessment-appeals', 'public-fund-investment']) {
      expect(assemblyDefaults?.has(id), id).toBe(false);
    }
    expect(assembly.every((r) => r.quote !== null)).toBe(true);
    // A borough mayor's type has no national default: every row is the statute's.
    expect(defaults.get('county-executive')).toBeUndefined();
    expect(
      powersOf(HAINES, 'Haines Borough Mayor')
        .map((r): PowerRow => [r.power_id, r.relevance])
        .sort(byPower),
    ).toEqual([...BOROUGH_MAYOR].sort(byPower));
    // The assembly placeholder entry carries the general-law borough assembly powers; its
    // placeholder office still expands with no power rows.
    expect(mergedEntry('borough-assembly').powers).toEqual(
      mergedEntry('matanuska-susitna-borough-assembly').powers,
    );
    expect(powersOf(HAINES, 'Haines Borough Assembly')).toEqual([]);
  });

  it('terms start as the law says', () => {
    // AS 29.20.150(c) and 29.20.230(a) begin a member's and a borough mayor's term on the first
    // Monday following certification of the election (expressed as a 7-to-45-day post-election
    // window); the generic borough-assembly fallback entry remains unset here.
    const akWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 7 },
      not_after: { kind: 'days_after_election', days: 45 },
    };
    for (const key of [
      'matanuska-susitna-borough-assembly',
      'matanuska-susitna-borough-mayor',
      'fairbanks-north-star-borough-assembly',
      'fairbanks-north-star-borough-mayor',
      'borough-mayor',
      'anchorage-assembly',
      'anchorage-mayor',
      'juneau-assembly',
      'juneau-mayor',
    ]) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(akWindow);
    }
    expect(mergedEntry('borough-assembly').term_start).toBeNull();
  });
});
