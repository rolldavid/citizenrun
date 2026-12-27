// Minnesota's template, the folder data/templates/mn/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the Minnesota rules module's schedules.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { mnRules } from '@citizenrun/rules/states/mn';
import { beforeAll, describe, expect, it } from 'vitest';
import { readStatutePayFile } from '../../pay/data-files.ts';
import type { StatutePayRow } from '../../pay/schema.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { officePay } from '../expand/pay.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'mn');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mn');
const FAMILIES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Family = (typeof FAMILIES)[number];

const STATE = 'state:MN';
const STATE_DISTRICT = 'tiger:state:27';
const TRAVERSE_COUNTY = 'census:128644';
const HENNEPIN_COUNTY = 'census:167358';
const MINNEAPOLIS_CITY = 'census:193551';
const FALCON_HEIGHTS_CITY = 'census:167602';
const WHITE_BEAR_TOWNSHIP = 'census:168316';
const NORTHFIELD_SCHOOLS = 'census:107355';
const DULUTH_SCHOOLS = 'census:203318';
const NORTHLAND_LEARNING_CENTER = 'census:198301';
const ANOKA_SWCD = 'census:206679';
const NORTH_ST_LOUIS_SWCD = 'census:192674';
const THREE_RIVERS = 'census:190617';
const COON_CREEK_WATERSHED = 'census:149825';
const COOK_ORR_HEALTHCARE = 'census:204802';
const HENNEPIN_PARTY = 'party:MN:27053:republican';

type Row = [string, string, number, boolean, string];
type ElectionRow = [string, string, string | null];

const runs = new Map<Family, PilotRun>();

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

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e): ElectionRow => [e.election_date, e.kind, e.party]);
}

function districtRows(title: string, type: string, count: number, parent: string): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${title}, District ${String(i + 1)}`,
    type,
    1,
    false,
    `parent_fallback:${parent}:district-${String(i + 1)}`,
  ]);
}

beforeAll(async () => {
  for (const name of FAMILIES) {
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: mnRules,
        units: await loadPilotUnits(join(FIXTURE, name)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 180_000);

describe('Minnesota, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'MN',
      officeTypeIds,
      powerIds,
      rules: mnRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'MN',
      'Minnesota',
      'mn',
    ]);
    // Minn. Const. art. IV: a Senate on the cycle mn_senate gives (term null) and a House of
    // two-year terms.
    expect(
      template.legislature.map((c) => [c.office_type, c.schedule, c.term_years?.value ?? null]),
    ).toEqual([
      ['state-senate', 'mn_senate', null],
      ['state-house', 'mn_state_primary_general', 2],
    ]);
    expect(template.county_pay).toBe('local');
    expect(template.party_committee.selection.value).toBe('caucus');
    const ids = (entries: readonly { schedule: string; track_set: string }[]) =>
      entries.flatMap((e) => [e.schedule, e.track_set]);
    const named = new Set([
      ...ids(template.government_types.flatMap((t) => t.offices)),
      ...ids(template.statewide),
      ...ids(template.legislature),
      ...ids(Object.values(template.federal)),
      ...ids(template.special_districts.flatMap((b) => b.offices)),
      ...ids(template.party_committee.offices),
    ]);
    const exported = new Set([...mnRules.schedules, ...mnRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    // And each id the module exports is named by an entry of the template.
    for (const id of exported) {
      expect(named.has(id), id).toBe(true);
    }
    // The registered module is the one composed here.
    expect(rulesFor('MN')).toBe(mnRules);
  });

  it('statewide: the executive officers in 2026 and the trustees with no election', () => {
    const r = family('statewide');
    // Art. V, sec. 1: the governor, lieutenant governor, secretary of state, auditor and attorney
    // general, elected in 2026 (four-year terms) at the state primary of 11 August (the second
    // Tuesday, 204D.03) for the two major parties of the 2026 calendar, and the general of
    // 3 November.
    const executive = rows(r, STATE).filter(
      (row) =>
        row[4] === STATE_DISTRICT && !row[1].endsWith('-judge') && row[1] !== 'pension-board',
    );
    expect(executive.map((row) => [row[0], row[1], row[2]])).toEqual([
      ['Governor of Minnesota', 'governor', 1],
      ['Lieutenant Governor of Minnesota', 'statewide-executive-other', 1],
      ['Minnesota Attorney General', 'attorney-general', 1],
      ['Minnesota Secretary of State', 'secretary-of-state', 1],
      ['Minnesota State Auditor', 'statewide-executive-other', 1],
    ]);
    expect(datesOf(r, STATE, 'Governor of Minnesota')).toEqual([
      ['2026-08-11', 'primary', 'democratic_farmer_labor'],
      ['2026-08-11', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2030-08-13', 'primary', 'democratic_farmer_labor'],
      ['2030-08-13', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    // 204B.09, subd. 1(a): the 84th to the 70th day before 11 August 2026.
    const governor = officeByTitle(r, STATE, 'Governor of Minnesota');
    const primary = electionsOf(r, governor.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(r, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['party_primary', '2026-05-19', '2026-06-02']]);
    // The seven member-elected trustee seats of PERA, MSRS and TRA: no public election.
    const trustees = officesOf(r, STATE).filter((o) => o.office_type_id === 'pension-board');
    expect(trustees.map((o) => o.seats).reduce((a, b) => a + b, 0)).toBe(5 + 4 + 1 + 1 + 1 + 4 + 1);
    for (const seat of trustees) {
      expect(electionsOf(r, seat.slug), seat.title).toEqual([]);
    }
  });

  it('counties: five or seven commissioners and the elected officers', () => {
    const r = family('counties');
    // Traverse County: five commissioners (375.01) and the officers of 382.01.
    expect(rows(r, TRAVERSE_COUNTY)).toEqual(
      [
        ...districtRows('Traverse County Commissioner', 'county-commission', 5, TRAVERSE_COUNTY),
        ['Traverse County Attorney', 'district-attorney', 1, false, 'tiger:county:27155'] as Row,
        ['Traverse County Auditor', 'county-clerk', 1, false, 'tiger:county:27155'] as Row,
        ['Traverse County Recorder', 'county-row-other', 1, false, 'tiger:county:27155'] as Row,
        ['Traverse County Sheriff', 'sheriff', 1, false, 'tiger:county:27155'] as Row,
        ['Traverse County Treasurer', 'county-treasurer', 1, false, 'tiger:county:27155'] as Row,
      ].sort(byTitle),
    );
    // Hennepin County: seven commissioners (375.01); its auditor, treasurer and recorder are
    // appointed (383B.025, subd. 1).
    expect(
      rows(r, HENNEPIN_COUNTY)
        .filter((row) => !row[0].includes('Commissioner'))
        .map((row) => row[0]),
    ).toEqual(['Hennepin County Attorney', 'Hennepin County Sheriff']);
    expect(rows(r, HENNEPIN_COUNTY).filter((row) => row[0].includes('Commissioner'))).toHaveLength(
      7,
    );
    // 382.01: county officers in 1918 and every fourth year, so in 2026; each commissioner
    // district's years are its board's (375.025, subd. 4), so none is given.
    expect(datesOf(r, TRAVERSE_COUNTY, 'Traverse County Sheriff')).toEqual([
      ['2026-08-11', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2030-08-13', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    expect(datesOf(r, TRAVERSE_COUNTY, 'Traverse County Commissioner, District 1')).toEqual([]);
  });

  it('municipal: a ward city, a statutory city and a town', () => {
    const r = family('municipal');
    // Minneapolis: its mayor and thirteen ward council members (the city's council page).
    const minneapolis = rows(r, MINNEAPOLIS_CITY);
    expect(minneapolis).toHaveLength(14);
    expect(
      officeByTitle(r, MINNEAPOLIS_CITY, 'Minneapolis city Council Member, Ward 7').district_key,
    ).toBe('parent_fallback:census:193551:ward-7');
    // A statutory city: its mayor (412.02) and the council each city sizes (seat_count_known: false).
    expect(rows(r, FALCON_HEIGHTS_CITY).map((row) => [row[0], row[1], row[3]])).toEqual([
      ['Falcon Heights city Council', 'city-council', false],
      ['Falcon Heights city Mayor', 'mayor', false],
    ]);
    // Falcon Heights is a verified odd-year city (mayor 2027, 4-year cycle from 2023); filing runs
    // from the 112th to the 98th day before the November general election (205.13, subd. 1a).
    expect(datesOf(r, FALCON_HEIGHTS_CITY, 'Falcon Heights city Mayor').slice(0, 1)).toEqual([
      ['2027-11-02', 'general', null],
    ]);
    const mayor = officeByTitle(r, FALCON_HEIGHTS_CITY, 'Falcon Heights city Mayor');
    const [general2027] = electionsOf(r, mayor.slug);
    expect(
      tracksOf(r, general2027?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['nonpartisan', '2027-07-13', '2027-07-27']]);
    // A town: three supervisors, a clerk and a treasurer (367.03); White Bear township elects in
    // November of even years (205.075, subd. 2).
    expect(rows(r, WHITE_BEAR_TOWNSHIP).map((row) => [row[0], row[2]])).toEqual([
      ['White Bear township Board of Supervisors', 3],
      ['White Bear township Clerk', 1],
      ['White Bear township Treasurer', 1],
    ]);
    expect(datesOf(r, WHITE_BEAR_TOWNSHIP, 'White Bear township Board of Supervisors')).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(datesOf(r, WHITE_BEAR_TOWNSHIP, 'White Bear township Clerk')).toEqual([]);
  });

  it('schools: a six-member board, an unsized board and an appointed joint board', () => {
    const r = family('schools');
    // 123B.09, subd. 1: six directors, at large.
    expect(rows(r, NORTHFIELD_SCHOOLS).map((row) => [row[0], row[2], row[3]])).toEqual([
      ['Northfield Public School District School Board', 6, false],
    ]);
    // No source read gives Duluth's board: the unsized board's placeholder office.
    expect(rows(r, DULUTH_SCHOOLS).map((row) => [row[0], row[2], row[3]])).toEqual([
      ['Duluth Public School District School Board', 1, true],
    ]);
    // 471.59, subd. 2: a joint powers board of the parties' representatives.
    expect(officesOf(r, NORTHLAND_LEARNING_CENTER)).toEqual([]);
    // Each board chooses the odd or the even year (205A.04, subd. 3): no year is guessed.
    expect(
      datesOf(r, NORTHFIELD_SCHOOLS, 'Northfield Public School District School Board'),
    ).toEqual([]);
  });

  it('special districts: the supervisors, the park commissioners, an appointed board and a placeholder', () => {
    const r = family('special-districts');
    // 103C.311, subd. 2: a metropolitan district by supervisor district; others at large (five,
    // 103C.315, subd. 1).
    expect(rows(r, ANOKA_SWCD)).toEqual(
      districtRows(
        'Anoka County Soil and Water Conservation District Supervisor',
        'soil-water-conservation-board',
        5,
        ANOKA_SWCD,
      ),
    );
    expect(rows(r, NORTH_ST_LOUIS_SWCD).map((row) => [row[1], row[2], row[3]])).toEqual([
      ['soil-water-conservation-board', 5, false],
    ]);
    // 383B.68, subd. 3: odd districts in years ending in 2, 6 and 0; even in 2, 4 and 8.
    expect(datesOf(r, THREE_RIVERS, 'Three Rivers Park District Commissioner, District 1')).toEqual(
      [
        ['2026-08-11', 'primary', null],
        ['2026-11-03', 'general', null],
        ['2030-08-13', 'primary', null],
        ['2030-11-05', 'general', null],
      ],
    );
    expect(datesOf(r, THREE_RIVERS, 'Three Rivers Park District Commissioner, District 2')).toEqual(
      [
        ['2028-08-08', 'primary', null],
        ['2028-11-07', 'general', null],
      ],
    );
    // 103D.311, subd. 2: watershed managers are appointed.
    expect(officesOf(r, COON_CREEK_WATERSHED)).toEqual([]);
    // Hospital districts take the elected hospital-district board (seat count varies by district).
    expect(rows(r, COOK_ORR_HEALTHCARE)).toEqual([
      [
        'Cook-orr Healthcare District Board',
        'hospital-district-board',
        1,
        false,
        `county_approx:${COOK_ORR_HEALTHCARE}`,
      ],
    ]);
  });

  it('courts: the appellate courts statewide and district judges on their county unions', () => {
    const r = family('courts');
    const judges = rows(r, STATE).filter((row) => row[1].endsWith('-judge'));
    // 480.01, subd. 1; the Court of Appeals' 19 judges; 2.722, subds. 1 and 4a (First 36, Fourth
    // 63, Sixth 16): the capture holds one county of each of these three districts.
    expect(judges.map((row) => [row[0], row[2], row[4]])).toEqual([
      ['Associate Justice of the Minnesota Supreme Court', 6, STATE_DISTRICT],
      ['Chief Justice of the Minnesota Supreme Court', 1, STATE_DISTRICT],
      [
        'Judge of the District Court, First Judicial District',
        36,
        'county_union:MN:court-judicial-district-1',
      ],
      [
        'Judge of the District Court, Fourth Judicial District',
        63,
        'county_union:MN:court-judicial-district-4',
      ],
      [
        'Judge of the District Court, Sixth Judicial District',
        16,
        'county_union:MN:court-judicial-district-6',
      ],
      ['Judge of the Minnesota Court of Appeals', 19, STATE_DISTRICT],
    ]);
    // Each seat's year follows its judge's election or appointment (art. VI, sec. 8): none given.
    for (const office of officesOf(r, STATE).filter((o) => o.office_type_id.endsWith('-judge'))) {
      expect(electionsOf(r, office.slug), office.title).toEqual([]);
    }
  });

  it('party: caucus offices per county and party, with no election', () => {
    const r = family('party');
    const hennepin = r.expand.jurisdictions
      .filter((j) => j.source_key.startsWith('party:MN:27053:'))
      .map((j) => j.source_key)
      .sort();
    expect(hennepin).toEqual([
      'party:MN:27053:democratic_farmer_labor',
      'party:MN:27053:republican',
    ]);
    const offices = officesOf(r, 'party:MN:27053:republican');
    expect(offices.map((o) => [o.office_type_id, o.seats, o.party_selection])).toEqual([
      ['party-precinct-committee', 1, 'caucus'],
      ['party-precinct-committee', 1, 'caucus'],
    ]);
    for (const office of offices) {
      expect(electionsOf(r, office.slug)).toEqual([]);
    }
  });

  it('every family run passes the expansion checks', () => {
    for (const [name, r] of runs) {
      expect(r.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual([]);
    }
  });
});

describe('Minnesota statute pass, merged', () => {
  // The seven families' fragments merged (D-950) and expanded with the composed module over each
  // family's saved units: one value each family's pass wrote, worked by hand from its fragment and
  // the cited sections of the Minnesota Statutes and Constitution.
  const STATUTE = 'https://www.revisor.mn.gov/statutes/cite/';
  const CONSTITUTION = 'https://www.revisor.mn.gov/constitution/';
  const FIRST_MONDAY_OF_JANUARY_NEXT_YEAR = {
    month: 1,
    day: null,
    nth_weekday: { n: 1, weekday: 'mon' },
    year_offset: 1,
  };

  type PowerRow = [string, number, string | null];

  function powers(run: PilotRun, jurisdictionKey: string, title: string) {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  const ids = (found: ReturnType<typeof powers>): PowerRow[] =>
    found.map((p): PowerRow => [p.power_id, p.relevance, p.source_url]);

  function entry(run: PilotRun, key: string) {
    const { template } = run.template;
    const found = [
      ...template.government_types.flatMap((t) => t.offices),
      ...template.statewide,
      ...template.special_districts.flatMap((b) => b.offices),
    ].find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  it("statewide: the Secretary of State's registration system and boards", () => {
    // 201.022, subds. 1 and 2; art. XI, sec. 8; 11A.23, subd. 2; 93.25, subd. 2 with 9.011.
    expect(ids(powers(family('statewide'), STATE, 'Minnesota Secretary of State'))).toEqual([
      ['election-administration', 3, `${STATUTE}201.022`],
      ['election-rules-enforcement', 2, `${STATUTE}201.022`],
      ['pension-investment', 2, `${STATUTE}11A.23`],
      ['public-fund-investment', 2, CONSTITUTION],
      ['state-land-leasing', 2, `${STATUTE}93.25`],
    ]);
    // 204D.02, subd. 2: elected 3 November 2026, in office from Monday 4 January 2027.
    const start = entry(family('statewide'), 'secretary-of-state').term_start;
    expect(start?.value).toEqual(FIRST_MONDAY_OF_JANUARY_NEXT_YEAR);
    expect(start === null ? null : termStartDate(start.value, 2026)).toBe('2027-01-04');
  });

  it('counties: the sheriff keeps the peace', () => {
    // 387.03: the type's one default, now quoted.
    expect(
      powers(family('counties'), TRAVERSE_COUNTY, 'Traverse County Sheriff').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote,
      ]),
    ).toEqual([
      [
        'jail-and-patrol',
        3,
        `${STATUTE}387.03`,
        'The sheriff shall keep and preserve the peace of the county, for which purpose the sheriff may require the aid of such persons or power of the county as the sheriff deems necessary.',
      ],
    ]);
  });

  it("municipal: the town treasurer deposits the town's money, and Minneapolis has one mayor", () => {
    const r = family('municipal');
    // 366.01, subd. 4(b); the township-officer type has no national default.
    const rows = powers(r, WHITE_BEAR_TOWNSHIP, 'White Bear township Treasurer');
    expect(ids(rows)).toEqual([['public-fund-investment', 2, `${STATUTE}366.01`]]);
    expect(entry(r, 'town-treasurer').pay).toEqual({
      local: true,
      set_by: 'town_board',
      source_url: `${STATUTE}367.05`,
      quote:
        'The town board shall set the compensation of supervisors, town assessors, the treasurer, clerk, deputy clerk, if one is employed, deputy treasurer, if one is employed, and other employees of the town.',
      citation: 'Minn. Stat. 367.05',
    });
    // The city's government-structure page names one executive mayor.
    const seats = entry(r, 'minneapolis-mayor').seats.count;
    expect([seats?.value, seats?.quote]).toEqual([
      1,
      'The City operates under an “Executive Mayor – Legislative Council” system of government.',
    ]);
    expect(officeByTitle(r, MINNEAPOLIS_CITY, 'Minneapolis city Mayor').seats).toBe(1);
  });

  it('schools: an independent district board governs, levies and bargains', () => {
    const r = family('schools');
    // Minn. Stat. §§ 205A.10, 123B.02, 179A.20, 118A.02 and 469.1813.
    expect(
      ids(powers(r, NORTHFIELD_SCHOOLS, 'Northfield Public School District School Board')),
    ).toEqual([
      ['election-administration', 2, `${STATUTE}205A.10`],
      ['poll-worker-appointments', 2, `${STATUTE}205A.10`],
      ['property-tax-levy', 2, `${STATUTE}123B.02`],
      ['public-employee-bargaining', 2, `${STATUTE}179A.20`],
      ['public-fund-investment', 2, `${STATUTE}118A.02`],
      ['school-governance', 3, `${STATUTE}123B.02`],
      ['school-tax-abatements', 2, `${STATUTE}469.1813`],
    ]);
    // 123B.09, subd. 1: "four years commencing on the first Monday in January".
    expect(entry(r, 'school-board').term_start?.value).toEqual(FIRST_MONDAY_OF_JANUARY_NEXT_YEAR);
  });

  it('special districts: the supervisors conserve soil and water, up to $125 a day', async () => {
    const r = family('special-districts');
    const title = 'Anoka County Soil and Water Conservation District Supervisor, District 1';
    // 103C.331, subd. 21; 103C.321, subd. 2.
    expect(ids(powers(r, ANOKA_SWCD, title))).toEqual([
      ['public-employee-bargaining', 3, `${STATUTE}103C.321`],
      ['soil-water-conservation', 3, `${STATUTE}103C.331`],
    ]);
    // 103C.315, subd. 4 caps the per diem the board sets: the statute pay file's maximum, joined
    // to a supervisor's office as stage 4 joins it; the pay itself stays the board's.
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const file = await readStatutePayFile(
      join(repoRoot(), 'data', 'pay', 'statutes', 'mn.yaml'),
      officeTypeIds,
    );
    const statute: StatutePayRow[] = file.entries.map((row) => ({
      ...row,
      state: 'MN',
      grounded: {
        pay_max: { grounded: true, checked_at: NOW.toISOString(), reason: 'grounded' as const },
      },
    }));
    const supervisor = officeByTitle(r, ANOKA_SWCD, title);
    const pay = officePay({
      office: {
        source_key: supervisor.slug,
        jurisdiction_key: ANOKA_SWCD,
        jurisdiction_kind: 'special_district',
        special_district_function: null,
        unit_name: 'Anoka County Soil and Water Conservation District',
        population: null,
        office_type_id: supervisor.office_type_id,
        title,
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: { register: [], statute },
      now: NOW,
    });
    expect([
      pay.columns.pay_kind,
      pay.columns.pay_amount_cents,
      pay.columns.pay_max_cents,
      pay.columns.pay_max_period,
    ]).toEqual([null, null, 12_500, 'day']);
    expect(pay.meta['pay_max_cents']?.source_url).toBe(`${STATUTE}103C.315`);
    expect(entry(r, 'swcd-supervisors-metro').pay).toEqual({ local: true });
  });

  it('courts: a First District judge sentences, evicts and hears tax appeals until 70', () => {
    const r = family('courts');
    const title = 'Judge of the District Court, First Judicial District';
    // 609.10, subd. 1; 504B.345, subd. 1; 278.01, subd. 1.
    expect(ids(powers(r, STATE, title))).toEqual([
      ['assessment-appeals', 2, `${STATUTE}278.01`],
      ['bail-and-sentencing', 3, `${STATUTE}609.10`],
      ['housing-court', 3, `${STATUTE}504B.345`],
    ]);
    // The district's county union (2.722, subd. 1).
    const judge = officeByTitle(r, STATE, title);
    expect(judge.district_key).toBe('county_union:MN:court-judicial-district-1');
    // 204B.06, subd. 4a: the affidavit's age limit.
    expect(
      judge.eligibility
        ?.filter((e) => e.source_url === `${STATUTE}204B.06`)
        .map((e) => [e.kind, e.value]),
    ).toEqual([
      [
        'other',
        'licensed to practice law in Minnesota, with a copy of a current attorney license filed with the affidavit of candidacy',
      ],
      [
        'other',
        'will not turn 70 years of age before the first Monday in January after the election',
      ],
    ]);
  });

  it("party: a precinct officer's one caucus rule and no term start", () => {
    const r = family('party');
    // 202A.16, subd. 4; chapter 202A fixes no day a term begins.
    expect(
      r.template.template.party_committee.offices.map((o) => [o.key, o.term_start ?? null]),
    ).toEqual([
      ['precinct-chair', null],
      ['convention-delegate', null],
    ]);
    const offices = officesOf(r, HENNEPIN_PARTY);
    expect(offices).toHaveLength(2);
    for (const office of offices) {
      expect(
        office.eligibility
          ?.filter((e) => e.source_url === `${STATUTE}202A.16`)
          .map((e) => [e.kind, e.value]),
        office.title,
      ).toEqual([['other', "takes part in no other party's caucuses in the same year"]]);
    }
  });
});
