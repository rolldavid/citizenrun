import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { riRules } from '@citizenrun/rules/states/ri';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import { appliesTo } from '../expand/offices.ts';
import type { ExpandUnit, ExpandUnitKind } from '../expand/units.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ri');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ri');

// Counties have no local officers in Rhode Island. Their compact statewide inventory
// supplies all active units for the coverage test below.
const FAMILIES = [
  'statewide',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Family = (typeof FAMILIES)[number];
const STATE = 'state:RI';
const GOVERNOR = 'Governor of Rhode Island';
const PROVIDENCE = 'census:112811';
const WARWICK = 'census:118574';
const TIVERTON = 'census:134388';
const KINGSTON_WATER = 'census:134407';
const NEWPORT_DEMOCRATS = 'party:RI:44005:democratic';
const JUDGE = 'Judge of probate, Tiverton town';
const PRIMARY_AND_GENERAL = [
  '2026-09-09 primary democratic',
  '2026-09-09 primary republican',
  '2026-11-03 general',
];
type Row = [string, string, number, boolean, string];

const runs = new Map<Family, PilotRun>();
let template: StateTemplate;

beforeAll(async () => {
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
    state: 'RI',
    officeTypeIds,
    powerIds,
    rules: riRules,
    isFixture: false,
  });
  if (!result.ok) {
    throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('\n'));
  }
  template = result.template;
  for (const name of FAMILIES) {
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: riRules,
        units: await loadPilotUnits(join(FIXTURE, name)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 300_000);

function family(name: Family): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byTitle);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): string[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

function tracksOn(
  run: PilotRun,
  jurisdictionKey: string,
  title: string,
  date: string,
  kind: 'primary' | 'general',
) {
  const office = officeByTitle(run, jurisdictionKey, title);
  const election = electionsOf(run, office.slug).find(
    (e) =>
      e.election_date === date &&
      e.kind === kind &&
      (kind === 'general' || e.party === 'republican'),
  );
  if (election === undefined) {
    throw new Error(`no ${kind} on ${date} for ${title}`);
  }
  return tracksOf(run, election.source_key).map((t) => [
    t.track,
    t.opens_on,
    t.petition_due,
    t.closes_on,
    t.closes_time,
  ]);
}

describe('Rhode Island merged template', () => {
  it('expands statewide offices and skips county government', () => {
    expect(rulesFor('RI')).toBe(riRules);
    const run = family('statewide');
    expect(rows(run, STATE)).toContainEqual([GOVERNOR, 'governor', 1, false, 'tiger:state:44']);
    expect(run.expand.jurisdictions.filter((j) => j.kind === 'county')).toEqual([]);
    // The eighth Tuesday falls the day after Labor Day in 2026, so the primary
    // moves to Wednesday under § 17-15-1. The Governor has a four-year term.
    expect(datesOf(run, STATE, GOVERNOR)).toEqual([
      ...PRIMARY_AND_GENERAL,
      '2030-09-10 primary democratic',
      '2030-09-10 primary republican',
      '2030-11-05 general',
    ]);
    expect(tracksOn(run, STATE, GOVERNOR, '2026-09-09', 'primary')).toEqual([
      ['party_primary', '2026-06-22', '2026-07-10', '2026-06-24', '16:00'],
    ]);
    expect(tracksOn(run, STATE, GOVERNOR, '2026-11-03', 'general')).toEqual([
      ['independent', '2026-06-22', '2026-07-10', '2026-06-24', '16:00'],
    ]);
  });
  it('keeps a city ward and a town probate judge on their own districts', () => {
    const ward = 'City Council member, Providence city, Ward 1';
    const city = family('municipal');
    expect(rows(city, PROVIDENCE)).toHaveLength(16);
    expect(rows(city, PROVIDENCE)).toContainEqual([
      ward,
      'city-council',
      1,
      false,
      'parent_fallback:census:112811:ward-1',
    ]);
    expect(datesOf(city, PROVIDENCE, ward)).toEqual([
      ...PRIMARY_AND_GENERAL,
      '2030-09-10 primary democratic',
      '2030-09-10 primary republican',
      '2030-11-05 general',
    ]);
    const courts = family('courts');
    expect(rows(courts, TIVERTON)).toContainEqual([
      JUDGE,
      'trial-judge',
      1,
      false,
      'tiger:cousub:4400570880',
    ]);
    expect(datesOf(courts, TIVERTON, JUDGE)).toEqual([
      ...PRIMARY_AND_GENERAL,
      '2028-09-12 primary democratic',
      '2028-09-12 primary republican',
      '2028-11-07 general',
    ]);
  });
  it('distinguishes nonpartisan school elections, unknown district seats and appointed boards', () => {
    const schools = family('schools');
    expect(rows(schools, WARWICK)).toEqual([
      [
        'School Committee at large, Warwick School District',
        'school-board',
        2,
        false,
        'tiger:unsd:4401110',
      ],
      [
        'School Committee, Warwick School District, District 1',
        'school-board',
        1,
        false,
        'parent_fallback:census:118574:district-1',
      ],
      [
        'School Committee, Warwick School District, District 2',
        'school-board',
        1,
        false,
        'parent_fallback:census:118574:district-2',
      ],
      [
        'School Committee, Warwick School District, District 3',
        'school-board',
        1,
        false,
        'parent_fallback:census:118574:district-3',
      ],
    ]);
    expect(datesOf(schools, WARWICK, 'School Committee at large, Warwick School District')).toEqual(
      ['2026-11-03 general', '2028-11-07 general'],
    );
    const special = family('special-districts');
    expect(rows(special, KINGSTON_WATER)).toEqual([
      ['Kingston Water District', 'special-district-other', 1, true, 'county_approx:census:134407'],
    ]);
    expect(datesOf(special, KINGSTON_WATER, 'Kingston Water District')).toEqual([]);
    expect(rows(special, 'census:112825')).toEqual([]); // Providence Housing Authority
  });
  it('creates a committee seat per county and party with just that party’s primary', () => {
    const run = family('party');
    const title = 'Newport County Democratic Party Ward and Town Committee Member';
    expect(run.expand.jurisdictions.filter((j) => j.kind === 'party')).toHaveLength(6);
    expect(rows(run, NEWPORT_DEMOCRATS)).toEqual([
      [title, 'party-precinct-committee', 1, true, 'county_approx:party:RI:44005:democratic'],
    ]);
    expect(datesOf(run, NEWPORT_DEMOCRATS, title)).toEqual([
      '2026-09-09 primary democratic',
      '2028-09-12 primary democratic',
    ]);
  });
  it('every capture passes the expansion checks', () => {
    expect(runs.size).toBe(FAMILIES.length);
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

type SavedUnit = {
  readonly key: string;
  readonly kind: ExpandUnitKind;
  readonly name: string;
  readonly UNIT_TYPE?: string | null;
  readonly FUNCTION_NAME: string | null;
  readonly SCHOOL_LEVEL_DESCRIPTION?: string | null;
  readonly POPULATION: number | null;
};

function expandUnit(unit: SavedUnit): ExpandUnit {
  const code = /^(\d+)/.exec(unit.UNIT_TYPE ?? '')?.[1];
  return {
    key: unit.key,
    kind: unit.kind,
    name: unit.name,
    population: unit.POPULATION,
    censusActive: true,
    timezone: null,
    unitTypeCode: code === undefined ? null : Number(code),
    functionName: unit.FUNCTION_NAME,
    schoolLevel: unit.SCHOOL_LEVEL_DESCRIPTION ?? null,
    countyGeoid: null,
    placeGeoid: null,
    ownDistrictKey: `county_approx:${unit.key}`,
    exactViaKeys: [],
  };
}

type Coverage = 'entry' | 'placeholder entry' | 'step 3 placeholder' | 'not elected' | 'uncovered';

/** How expansion places a unit: on an entry, a `placeholder: true` entry, step 3, or nowhere. */
function coverage(unit: SavedUnit): Coverage {
  const match = matchUnit(expandUnit(unit), template);
  if (match.kind === 'special_district') {
    const block = template.special_districts[match.index];
    if (block === undefined) {
      return 'uncovered';
    }
    if (!block.elected.value) {
      return 'not elected';
    }
    return block.offices.length > 0 ? 'entry' : 'step 3 placeholder';
  }
  if (match.kind === 'none') {
    // A special district no block classifies gets PIPE-expand step 3's placeholder office.
    return unit.kind === 'special_district' ? 'step 3 placeholder' : 'uncovered';
  }
  const type = template.government_types[match.index];
  if (type === undefined) {
    return 'uncovered';
  }
  if (!type.elected.value) {
    return 'not elected';
  }
  const applying = type.offices.filter((entry, j) =>
    appliesTo(
      entry,
      `government_types.${String(match.index)}.offices.${String(j)}`,
      unit.name,
      unit.POPULATION,
    ),
  );
  if (applying.some((entry) => entry.placeholder !== true)) {
    return 'entry';
  }
  // A type with no applying entry gives each unit PIPE-expand step 3's placeholder office.
  return applying.length > 0 ? 'placeholder entry' : 'step 3 placeholder';
}

it('places every active Rhode Island unit without inferring an election for an appointed board', async () => {
  const text = await readFile(join(FIXTURE, 'counties', 'units.ndjson'), 'utf8');
  const units = text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as SavedUnit);
  expect(new Set(units.map((u) => u.key)).size).toBe(161);
  const counts: Record<string, Partial<Record<Coverage, number>>> = {};
  for (const unit of units) {
    if (unit.key === STATE) continue; // covered by the Governor above
    const kind = (counts[unit.kind] ??= {});
    const placed = coverage(unit);
    expect(placed, unit.name).not.toBe('uncovered');
    kind[placed] = (kind[placed] ?? 0) + 1;
  }
  expect(counts).toEqual({
    city: { entry: 8 },
    township: { entry: 31 },
    school_district: { entry: 34, 'step 3 placeholder': 2 },
    special_district: { entry: 4, 'not elected': 36, 'step 3 placeholder': 45 },
  });
});

describe('Rhode Island statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed: statewide, municipal and
  // schools wrote powers and pay; courts and party changed only their comments, and their cases
  // read the absences those comments state. The counties and special-districts fragments did not
  // change. Each case reads on the merged expansion over that family's saved units the rows the
  // family wrote, worked by hand from its fragment and the section it quotes. An entry with a
  // `powers` list replaces its type's defaults; an entry with none keeps them, unquoted
  // (PIPE-data-relevance).
  const LAW = (title: string, chapter: string, section: string) =>
    `https://webserver.rilegislature.gov/Statutes/TITLE${title}/${chapter}/${section}.htm`;
  const CONST = (article: string) =>
    `https://rilegislature.gov/riconstitution/Constitution/${article}.aspx`;
  const PVD_CHARTER =
    'https://council.providenceri.gov/wp-content/uploads/2022/03/Home-Rule-Charter-Editable-Version.pdf';
  const SCITUATE = 'census:183884';
  const NEWPORT_SCHOOLS = 'census:207474';
  const PROVIDENCE_SCHOOLS = 'census:213310';
  type PowerRow = [string, number, string | null, string | null];

  /** The office's power rows as the expansion writes them: [power, relevance, quote, source_url]. */
  function powersOf(name: Family, key: string, title: string): PowerRow[] {
    const run = family(name);
    const slug = officeByTitle(run, key, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** The rows without their quotes: [power, relevance, source_url]. */
  function cited(name: Family, key: string, title: string) {
    return powersOf(name, key, title).map((r) => [r[0], r[1], r[3]]);
  }

  it('statewide: the Governor appoints and approves, the Attorney General charges', () => {
    // R.I. Const. art. X, § 4 and art. IX, § 14; §§ 42-14.5-1, 42-16.1-1, 16-97-1(b), 39-1-4(a).
    expect(cited('statewide', STATE, GOVERNOR)).toEqual([
      ['bail-and-sentencing', 1, CONST('C10')],
      ['insurance-rate-review', 1, LAW('42', '42-14.5', '42-14.5-1')],
      ['labor-law-enforcement', 1, LAW('42', '42-16.1', '42-16.1-1')],
      ['state-education-policy', 1, LAW('16', '16-97', '16-97-1')],
      ['state-legislation', 2, CONST('C09')],
      ['utility-rates', 1, LAW('39', '39-1', '39-1-4')],
    ]);
    // § 42-9-4(a): no county prosecutor, so the Attorney General decides the charges.
    const general = 'Attorney General of Rhode Island';
    expect(cited('statewide', STATE, general)).toEqual([
      ['charging-decisions', 3, LAW('42', '42-9', '42-9-4')],
      ['labor-law-enforcement', 2, LAW('28', '28-14', '28-14-22')],
    ]);
    expect(powersOf('statewide', STATE, general)[0]?.[2]).toBe(
      'The attorney general shall draw and present all informations and indictments, or other legal or equitable process, against any offenders, as by law required, and diligently, by a due course of law or equity, prosecute them to final judgment and execution.',
    );
    // § 17-6-1(a) at 2, below the type's default 3; § 42-10-23(a) at 3.
    expect(cited('statewide', STATE, 'Secretary of State of Rhode Island')).toEqual([
      ['election-administration', 2, LAW('17', '17-6', '17-6-1')],
    ]);
    expect(cited('statewide', STATE, 'General Treasurer of Rhode Island')).toEqual([
      ['pension-investment', 2, LAW('36', '36-8', '36-8-15')],
      ['public-fund-investment', 3, LAW('42', '42-10', '42-10-23')],
    ]);
    // Art. VI, § 2 vests the legislative power in both houses; art. III, § 6 bars a member from a
    // federal or foreign office and from a state executive office. No chamber row of its own
    // beyond the common rows.
    for (const chamber of template.legislature) {
      expect(chamber.powers.map((p) => [p.power, p.relevance, p.source_url])).toEqual([
        ['state-legislation', 2, CONST('C06')],
        ['state-health-law', 2, CONST('C06')],
      ]);
      expect(chamber.job_restrictions.map((j) => [j.kind, j.source_url])).toEqual([
        ['outside_employment_ban', CONST('C03')],
        ['outside_employment_ban', CONST('C03')],
      ]);
      expect(chamber.eligibility).toEqual([]);
    }
  });

  it("municipal: councils zone and bargain, Providence's charter levies, the clerk canvasses", () => {
    // §§ 45-24-50(a), 44-3-9(b) (a city council at 3), 45-5-22(a), 17-8-1(a); charter § 401(c).
    expect(cited('municipal', PROVIDENCE, 'City Council member, Providence city, Ward 1')).toEqual([
      ['poll-worker-appointments', 2, LAW('17', '17-8', '17-8-1')],
      ['property-tax-levy', 2, PVD_CHARTER],
      ['public-employee-bargaining', 2, LAW('45', '45-5', '45-5-22')],
      ['tax-abatements', 3, LAW('44', '44-3', '44-3-9')],
      ['zoning-land-use', 2, LAW('45', '45-24', '45-24-50')],
    ]);
    expect(
      powersOf('municipal', PROVIDENCE, 'City Council member, Providence city, Ward 1').find(
        (r) => r[0] === 'property-tax-levy',
      )?.[2],
    ).toBe('To adopt the annual city budget appropriation ordinance and levy taxes');
    // § 17-8-1(a) and charter §§ 903(o), 815.
    expect(cited('municipal', PROVIDENCE, 'Mayor, Providence city')).toEqual([
      ['poll-worker-appointments', 2, LAW('17', '17-8', '17-8-1')],
      ['public-employee-bargaining', 2, PVD_CHARTER],
      ['public-fund-investment', 2, PVD_CHARTER],
    ]);
    // A town council grants a stabilization only once its electors authorize it (§ 44-3-9(a)(1)).
    expect(cited('municipal', SCITUATE, 'Town Council member, Scituate town')).toEqual([
      ['poll-worker-appointments', 2, LAW('17', '17-8', '17-8-1')],
      ['public-employee-bargaining', 2, LAW('45', '45-5', '45-5-22')],
      ['tax-abatements', 2, LAW('44', '44-3', '44-3-9')],
      ['zoning-land-use', 2, LAW('45', '45-24', '45-24-50')],
    ]);
    // § 17-8-5(a)(1): the town clerk is ex officio clerk of the canvassing authority.
    expect(cited('municipal', SCITUATE, 'Town Clerk, Scituate town')).toEqual([
      ['election-administration', 2, LAW('17', '17-8', '17-8-5')],
    ]);
    // The treasurer holds no power an id names, and its type has no default.
    expect(powersOf('municipal', SCITUATE, 'Town Treasurer, Scituate town')).toEqual([]);
  });

  it("schools: a committee governs and bargains, Providence's pay is the council's", async () => {
    // § 16-2-9(a) (the wave's) and § 28-9.3-2(a) (the pass's, at 2: the council appropriates).
    expect(cited('schools', NEWPORT_SCHOOLS, 'Newport School Committee')).toEqual([
      ['public-employee-bargaining', 2, LAW('28', '28-9.3', '28-9.3-2')],
      ['school-governance', 3, LAW('16', '16-2', '16-2-9')],
    ]);
    expect(
      powersOf('schools', NEWPORT_SCHOOLS, 'Newport School Committee').find(
        (r) => r[0] === 'public-employee-bargaining',
      )?.[2],
    ).toBe(
      'The certified teachers in the public school system in any city, town, or regional school district have the right to negotiate professionally and to bargain collectively with their respective school committees and to be represented by an association or labor organization in the negotiation or collective bargaining concerning hours, salary, working conditions, and all other terms and conditions of professional employment.',
    );
    // Providence's hybrid board keeps § 16-2-25 alone; the levy and abatement defaults are not
    // carried (chapters 16-2 and 16-7 give a committee neither).
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect(defaults.get('school-board')?.has('property-tax-levy')).toBe(true);
    const region = 'Providence School Board member, Region 1';
    expect(cited('schools', PROVIDENCE_SCHOOLS, region)).toEqual([
      ['school-governance', 3, LAW('16', '16-2', '16-2-25')],
    ]);
    // Charter § 704: compensation fixed by ordinance of the city council, so { local: true } and
    // no stated pay on the office.
    const district = template.government_types.find((t) => t.kind === 'school_district');
    const board = district?.offices.find((o) => o.key === 'providence-school-board');
    expect([board?.pay, board?.pay_range]).toEqual([{ local: true }, null]);
    const office = officeByTitle(family('schools'), PROVIDENCE_SCHOOLS, region);
    expect([office.pay_kind, office.pay_amount_cents, office.pay_max_cents]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("courts: Tiverton's judge of probate keeps the type's defaults and no judge stands for retention", async () => {
    // § 8-9-9's probate jurisdiction matches no power id, so the entry writes none and the office
    // keeps the trial-judge defaults with no quote.
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect([...(defaults.get('trial-judge') ?? [])]).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    expect(powersOf('courts', TIVERTON, JUDGE).map((r) => [r[0], r[1], r[2]])).toEqual([
      ['bail-and-sentencing', 3, null],
      ['housing-court', 2, null],
    ]);
    // Tiverton Home Rule Charter § 804(a) sets a two-year term; § 8-9-4 states no term start.
    const town = template.government_types.find((t) => t.kind === 'township');
    const judge = town?.offices.find((o) => o.key === 'tiverton-probate-judge');
    expect([judge?.term_start ?? null, judge?.term_years?.value ?? null, judge?.powers]).toEqual([
      null,
      2,
      [],
    ]);
    for (const name of FAMILIES) {
      expect(family(name).expand.elections.filter((e) => e.kind === 'retention')).toEqual([]);
    }
    const courtTypes = new Set(['state-appellate-judge', 'trial-judge', 'justice-of-the-peace']);
    expect(template.statewide.filter((o) => courtTypes.has(o.office_type))).toEqual([]);
    expect(template.county_sets).toEqual([]);
  });

  it('party: a committee member holds office from the primary, with no other qualification', () => {
    // § 17-12-8(b): from the date of their election, the primary, which no term-start rule states.
    const [member] = template.party_committee.offices;
    expect([member?.term_start, member?.job_restrictions]).toEqual([null, []]);
    // §§ 17-12-8(a), 17-14-2(a), 17-14-1.1; then the common art. III, §§ 1 and 2 rows.
    const office = officeByTitle(
      family('party'),
      NEWPORT_DEMOCRATS,
      'Newport County Democratic Party Ward and Town Committee Member',
    );
    expect((office.eligibility ?? []).map((e) => e.kind)).toEqual([
      'residency',
      'registered_voter',
      'party_member',
      'other',
      'other',
    ]);
    expect(office.term_years).toBeNull();
  });
});
