// Massachusetts's template, the folder data/templates/ma/ merged from its family fragments,
// expanded in process with the registered module composed from its family parts
// (PIPE-state-unit; D-950): over each family's own saved units. Every expected value below is
// written by hand from the fragments, the captures' listing rows, the cited sections and the
// Massachusetts rules module's schedules.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { maRules } from '@citizenrun/rules/states/ma';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ma');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ma');
// The courts family writes no unit kind and saved no unit: the voters elect no judge.
const CAPTURES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];

const STATE = 'state:MA';
const STATE_DISTRICT = 'tiger:state:25';
const NORFOLK_COUNTY = 'census:128100';
const DUKES_COUNTY = 'census:212030';
const BARNSTABLE_COUNTY = 'census:166435';
const BOSTON = 'census:128108';
const CHELSEA = 'census:106075'; // its charter is not read
const NANTUCKET = 'census:183915';
const WORCESTER_SCHOOLS = 'census:120739';
const AMHERST_PELHAM = 'census:210410'; // a regional district with no sourced count
const BEDFORD_HOUSING = 'census:149569';
const HYANNIS_FIRE = 'census:185847';
const WOBURN_GOLF = 'census:204642'; // no block classifies it

/** Entries kept out of the template until a shape places them (08 section 5.6 rule 5). */
const HELD_KEYS: readonly string[] = [];

type Row = [string, string, number, boolean, string];
type ElectionRow = [string, string, string | null];

const runs = new Map<Capture, { units: PilotUnits; run: PilotRun }>();

function capture(name: Capture): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found.run;
}

function byFirst(a: readonly unknown[], b: readonly unknown[]): number {
  const left = JSON.stringify(a);
  const right = JSON.stringify(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byFirst);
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

/** Each election of the office with its tracks: kind, the registrars' day and the filing day. */
function tracksByElection(
  run: PilotRun,
  jurisdictionKey: string,
  title: string,
): [string, string, [string, string | null, string | null][]][] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e) => [
    e.election_date,
    e.kind,
    tracksOf(run, e.source_key).map((t): [string, string | null, string | null] => [
      t.track,
      t.petition_due,
      t.closes_on,
    ]),
  ]);
}

// The window runs from 400 days before 7 December 2026 to 1,095 days after it. The 2026 state
// primary is September 1 (St. 2025, c. 34, § 1) and the state election November 3 (c. 54, § 62);
// the 2028 state primary is the seventh Tuesday before the election (c. 53, § 28), September 19,
// and the election November 7.
const STATE_2026: ElectionRow[] = [
  ['2026-09-01', 'primary', 'democratic'],
  ['2026-09-01', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
const STATE_2028: ElectionRow[] = [
  ['2028-09-19', 'primary', 'democratic'],
  ['2028-09-19', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

beforeAll(async () => {
  for (const name of CAPTURES) {
    const units = await loadPilotUnits(join(FIXTURE, name));
    runs.set(name, {
      units,
      run: await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: maRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    });
  }
}, 240_000);

describe('Massachusetts, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'MA',
      officeTypeIds,
      powerIds,
      rules: maRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'MA',
      'Massachusetts',
      'ma',
    ]);
    // The statewide family's 11 entries (the six constitutional officers, the Governor's Council
    // and the four member-elected retirement and investment board seats) and the counties
    // family's 72 county and district offices on their county sets (21 registries of deeds total).
    expect(template.statewide).toHaveLength(83);
    expect(template.statewide.slice(0, 7).map((e) => e.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'secretary-of-the-commonwealth',
      'attorney-general',
      'treasurer-and-receiver-general',
      'state-auditor',
      'governors-council',
    ]);
    // 14 single-county sets, 12 registry districts (including Berkshire Northern, Middle, and
    // Southern), 11 district attorney districts and Barnstable County's 15 assembly delegate sets.
    expect(template.county_sets).toHaveLength(52);
    // Every statewide entry on a county union names no Wikidata position (validator rule 6).
    const onUnions = template.statewide.filter((e) => e.district !== null);
    expect(onUnions).toHaveLength(72);
    for (const entry of onUnions) {
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
    expect(template.government_types.map((g) => g.kind)).toEqual([
      'county',
      'city',
      'township',
      'school_district',
    ]);
    expect(template.special_districts).toHaveLength(7);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    expect(template.county_pay).toBe('mixed');
    expect(template.party_committee.offices.map((o) => o.key)).toEqual([
      'ward-town-committee-member',
      'state-committee-member',
    ]);
    // The held entries are not in the template.
    const keys = [
      ...template.statewide.map((e) => e.key),
      ...template.government_types.flatMap((g) => g.offices.map((o) => o.key)),
      ...template.party_committee.offices.map((o) => o.key),
    ];
    for (const held of HELD_KEYS) {
      expect(keys, held).not.toContain(held);
    }
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('MA')).toBe(maRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the Governor on the state, at the 2026 state primary and election.
    const statewide = capture('statewide');
    const governor = officeByTitle(statewide, STATE, 'Governor of Massachusetts');
    expect([governor.office_type_id, governor.seats, governor.district_key]).toEqual([
      'governor',
      1,
      STATE_DISTRICT,
    ]);
    expect(officesOf(statewide, STATE)).toHaveLength(18);

    // Counties: Norfolk County's commissioners (three, c. 34, s. 7), treasurer and register of
    // deeds on the county; Dukes County's seven commissioners and register of deeds.
    const counties = capture('counties');
    expect(rows(counties, NORFOLK_COUNTY)).toEqual([
      ['Norfolk County Commissioner', 'county-commission', 3, false, 'tiger:county:25021'],
      ['Norfolk County Register of Deeds', 'county-row-other', 1, false, 'tiger:county:25021'],
      ['Norfolk County Treasurer', 'county-treasurer', 1, false, 'tiger:county:25021'],
    ]);
    expect(rows(counties, DUKES_COUNTY)).toEqual([
      ['Dukes County Commissioner', 'county-commission', 7, false, 'tiger:county:25007'],
      ['Dukes County Register of Deeds', 'county-row-other', 1, false, 'tiger:county:25007'],
    ]);

    // Municipal: Boston's charter offices (a mayor, four councillors at large and nine by
    // district); Chelsea, whose charter is not read, the city type's council placeholder;
    // Nantucket, a town, its Chapter 41 officers and the select board's placeholder.
    const municipal = capture('municipal');
    const bostonPlace = 'tiger:place:2507000';
    expect(rows(municipal, BOSTON)).toEqual(
      (
        [
          ['Boston city City Council, At Large', 'city-council', 4, false, bostonPlace],
          ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Row => [
            `Boston city City Council, District ${String(n)}`,
            'city-council',
            1,
            false,
            `parent_fallback:${BOSTON}:district-${String(n)}`,
          ]),
          ['Boston city Mayor', 'mayor', 1, false, bostonPlace],
        ] as Row[]
      ).sort(byFirst),
    );
    expect(rows(municipal, CHELSEA)).toEqual([
      ['Chelsea city City Council', 'city-council', 1, true, 'tiger:place:2513205'],
    ]);
    const nantucket = 'tiger:cousub:2501943790';
    expect(rows(municipal, NANTUCKET)).toEqual([
      ['Nantucket town Moderator', 'township-officer', 1, false, nantucket],
      ['Nantucket town Planning Board', 'township-officer', 1, false, nantucket],
      ['Nantucket town Select Board', 'township-board', 1, true, nantucket],
      ['Nantucket town Town Clerk', 'township-officer', 1, false, nantucket],
      ['Nantucket town Town Treasurer', 'township-officer', 1, false, nantucket],
      ['Nantucket town Tree Warden', 'township-officer', 1, false, nantucket],
    ]);

    // Schools: Worcester's committee, two at large and one for each of six districts; the
    // Amherst-Pelham regional committee on the type's placeholder entry.
    const schools = capture('schools');
    expect(rows(schools, WORCESTER_SCHOOLS)).toEqual([
      ['Worcester School Committee At-Large', 'school-board', 2, false, 'tiger:unsd:2513230'],
      ...['a', 'b', 'c', 'd', 'e', 'f'].map((d): Row => [
        `Worcester School Committee District ${d.toUpperCase()}`,
        'school-board',
        1,
        false,
        `parent_fallback:${WORCESTER_SCHOOLS}:district-${d}`,
      ]),
    ]);
    expect(rows(schools, AMHERST_PELHAM)).toEqual([
      ['Amherst-Pelham School District Committee', 'school-board', 1, true, 'tiger:scsd:2501920'],
    ]);

    // Special districts: a town housing authority's three elected members (c. 121B, s. 5); a fire
    // district and a district no block classifies, each a placeholder.
    const districts = capture('special-districts');
    expect(rows(districts, BEDFORD_HOUSING)).toEqual([
      [
        'Bedford Housing Authority Member',
        'special-district-other',
        3,
        false,
        `county_approx:${BEDFORD_HOUSING}`,
      ],
    ]);
    expect(rows(districts, HYANNIS_FIRE)).toEqual([
      [
        'Hyannis Fire District Board',
        'fire-district-board',
        1,
        false,
        `county_approx:${HYANNIS_FIRE}`,
      ],
    ]);
    expect(rows(districts, WOBURN_GOLF)).toEqual([
      [
        'Woburn Golf and Ski Authority',
        'special-district-other',
        1,
        true,
        `county_approx:${WOBURN_GOLF}`,
      ],
    ]);

    // Party: Middlesex County has no county government in the listing, and PIPE-expand step 6
    // still makes its party jurisdictions, each with the ward and town committee placeholder.
    const party = capture('party');
    for (const name of ['democratic', 'republican']) {
      const key = `party:MA:25017:${name}`;
      const label = name === 'democratic' ? 'Democratic' : 'Republican';
      expect(rows(party, key)).toEqual([
        [
          `Middlesex County ${label} Party Ward and Town Committee Member`,
          'party-precinct-committee',
          1,
          true,
          `county_approx:${key}`,
        ],
      ]);
    }
  });

  it('county and district offices sit on their county sets', () => {
    const counties = capture('counties');
    // Placement rule 2: the sheriff of a county with no county government in the listing on its
    // single-county set (Dukes), and a district attorney on a district of whole counties.
    const sheriff = officeByTitle(counties, STATE, 'Dukes County Sheriff');
    expect([sheriff.office_type_id, sheriff.seats, sheriff.district_key]).toEqual([
      'sheriff',
      1,
      'county_union:MA:ma-county-dukes',
    ]);
    const da = officeByTitle(counties, STATE, 'District Attorney, Cape and Islands District');
    expect([da.office_type_id, da.district_key]).toEqual([
      'district-attorney',
      'county_union:MA:ma-da-cape-and-islands',
    ]);
    // Placement rule 3: a set of named towns, its members ten-digit county subdivisions, so its
    // district's population is null.
    const bourne = officeByTitle(
      counties,
      BARNSTABLE_COUNTY,
      'Barnstable County Assembly Delegate, Bourne',
    );
    expect(bourne.district_key).toBe('county_union:MA:ma-barnstable-delegate-bourne');
    const district = counties.expand.districts.find(
      (d) => d.source_key === 'county_union:MA:ma-barnstable-delegate-bourne',
    );
    expect(district).toBeDefined();
    expect(district?.population).toBeNull();
  });

  it('held entries are absent', () => {
    for (const [name, { run }] of runs) {
      const keys = new Set(run.expand.officeRefs.map((r) => r.template_key));
      expect(keys.size, name).toBeGreaterThan(0);
      for (const held of HELD_KEYS) {
        expect(keys.has(held), `${name} ${held}`).toBe(false);
      }
    }
  });

  it('elections follow the schedules', () => {
    // The Governor files with the Secretary by the first Tuesday in June, 2 June 2026, and with
    // the registrars 28 days earlier, 5 May (c. 53, ss. 7 and 48); an unenrolled candidate by the
    // last Tuesday in August, 25 August, and the registrars 28 July (s. 10).
    expect(tracksByElection(capture('statewide'), STATE, 'Governor of Massachusetts')).toEqual([
      ['2026-09-01', 'primary', [['party_primary', '2026-05-05', '2026-06-02']]],
      ['2026-09-01', 'primary', [['party_primary', '2026-05-05', '2026-06-02']]],
      ['2026-11-03', 'general', [['independent', '2026-07-28', '2026-08-25']]],
      ['2030-09-17', 'primary', [['party_primary', '2030-05-07', '2030-06-04']]],
      ['2030-09-17', 'primary', [['party_primary', '2030-05-07', '2030-06-04']]],
      ['2030-11-05', 'general', [['independent', '2030-07-30', '2030-08-27']]],
    ]);
    const counties = capture('counties');
    // A county office files by the last Tuesday in May, 26 May 2026, and with the registrars on
    // 28 April (the Secretary's 2026 guide).
    expect(tracksByElection(counties, NORFOLK_COUNTY, 'Norfolk County Treasurer')).toEqual([
      ['2026-09-01', 'primary', [['party_primary', '2026-04-28', '2026-05-26']]],
      ['2026-09-01', 'primary', [['party_primary', '2026-04-28', '2026-05-26']]],
      ['2026-11-03', 'general', [['independent', '2026-04-28', '2026-05-26']]],
      ['2032-09-14', 'primary', [['party_primary', '2032-04-27', '2032-05-25']]],
      ['2032-09-14', 'primary', [['party_primary', '2032-04-27', '2032-05-25']]],
      ['2032-11-02', 'general', [['independent', '2032-04-27', '2032-05-25']]],
    ]);
    // Dukes County's sheriff: elected in 2028 (every sixth year).
    expect(datesOf(counties, STATE, 'Dukes County Sheriff')).toEqual(STATE_2028);
    expect(datesOf(counties, STATE, 'Dukes County Register of Probate').slice(0, 3)).toEqual(
      STATE_2026,
    );
    // City and town elections are left to charters and town by-laws (D-330): none.
    const municipal = capture('municipal');
    expect(datesOf(municipal, BOSTON, 'Boston city Mayor')).toEqual([]);
    expect(datesOf(municipal, NANTUCKET, 'Nantucket town Town Clerk')).toEqual([]);
    // The ward and town committees at the 2028 presidential primary, the first Tuesday in March,
    // 7 March 2028: the registrars by 5 November 2027 and the Secretary by 16 November 2027.
    expect(
      tracksByElection(
        capture('party'),
        'party:MA:25017:democratic',
        'Middlesex County Democratic Party Ward and Town Committee Member',
      ),
    ).toEqual([['2028-03-07', 'primary', [['party_primary', '2027-11-05', '2027-11-16']]]]);
    // The housing authority members are elected at the town election, on its own day: none.
    expect(
      datesOf(capture('special-districts'), BEDFORD_HOUSING, 'Bedford Housing Authority Member'),
    ).toEqual([]);
    // The retirement board seats: elections under each board's own procedures, so none.
    for (const office of officesOf(capture('statewide'), STATE).filter(
      (o) => o.office_type_id === 'pension-board',
    )) {
      expect(electionsOf(capture('statewide'), office.slug), office.title).toEqual([]);
    }
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, { run }] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

// The statute pass (D-942, D-950) on the merged folder: one value each family wrote in its fragment,
// read on the merged expansion over that family's saved units. Every expected value is written by
// hand from the fragments and the cited sections.
describe('Massachusetts statute pass, merged', () => {
  const GL = 'https://malegislature.gov/Laws/GeneralLaws/PartI';
  const CONSTITUTION = 'https://malegislature.gov/Laws/Constitution';
  const BOSTON_CHARTER =
    'https://www.boston.gov/sites/default/files/file/2025/07/City%20Charter%20PDF%20Update.pdf';
  const C121B = `${GL}/TitleXVII/Chapter121B`;
  const FIRST_WEDNESDAY_NEXT_YEAR = {
    month: 1,
    day: null,
    nth_weekday: { n: 1, weekday: 'wed' },
    year_offset: 1,
  };

  type PowerRow = [string, number, string | null];

  /** The office's power rows as `[power, relevance, source]`, by power id. */
  function powersOf(run: PilotRun, slug: string): PowerRow[] {
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url])
      .sort(byFirst);
  }

  /** The entry's list as written, by power id. */
  function listed(list: PowerRow[]): PowerRow[] {
    return [...list].sort(byFirst);
  }

  function quoteOf(run: PilotRun, slug: string, power: string): string | null | undefined {
    return run.expand.officePowers.find((p) => p.office_key === slug && p.power_id === power)
      ?.quote;
  }

  it("statewide: the Governor's powers", () => {
    // Const. pt. 2, c. 2, s. 1, art. IX; c. 54, s. 116; c. 26, s. 6; c. 32, s. 23(2A)(a);
    // c. 15, s. 1E; Const. pt. 2, c. 1, s. 1, art. II.
    const run = capture('statewide');
    const governor = officeByTitle(run, STATE, 'Governor of Massachusetts');
    expect(powersOf(run, governor.slug)).toEqual(
      listed([
        ['bail-and-sentencing', 1, CONSTITUTION],
        ['election-administration', 2, `${GL}/TitleVIII/Chapter54/Section116`],
        ['insurance-rate-review', 1, `${GL}/TitleII/Chapter26/Section6`],
        ['pension-investment', 2, `${GL}/TitleIV/Chapter32/Section23`],
        ['state-education-policy', 1, `${GL}/TitleII/Chapter15/Section1E`],
        ['state-legislation', 2, CONSTITUTION],
      ]),
    );
    expect(quoteOf(run, governor.slug, 'state-legislation')).toBe(
      'No bill or resolve of the senate or house of representatives shall become a law, and have force as such, until it shall have been laid before the governor for his revisal; and if he, upon such revision, approve thereof, he shall signify his approbation by signing the same.',
    );
  });

  it("counties: the Norfolk commissioners' powers and a register of probate's term start", () => {
    // c. 82, s. 1; c. 35, s. 30; c. 35, s. 53. The register's term from c. 217, s. 4.
    const run = capture('counties');
    const commissioners = officeByTitle(run, NORFOLK_COUNTY, 'Norfolk County Commissioner');
    expect(powersOf(run, commissioners.slug)).toEqual(
      listed([
        ['local-transport-funding', 2, `${GL}/TitleXIV/Chapter82/Section1`],
        ['property-tax-levy', 2, `${GL}/TitleVI/Chapter35/Section30`],
        ['public-employee-bargaining', 2, `${GL}/TitleVI/Chapter35/Section53`],
      ]),
    );
    expect(quoteOf(run, commissioners.slug, 'property-tax-levy')).toBe(
      'The amount which the county commissioners of each county, except Suffolk and Nantucket, shall levy as the county tax shall be as voted by the county commissioners and approved by the advisory board on county expenditures',
    );
    const register = run.template.template.statewide.find(
      (e) => e.key === 'dukes-register-of-probate',
    );
    expect(register?.term_start?.value).toEqual(FIRST_WEDNESDAY_NEXT_YEAR);
    expect(register?.term_start?.citation).toBe('M.G.L. c. 217, § 4');
    const countyOffices = run.template.template.government_types.flatMap((g) => g.offices);
    const dukesComm = countyOffices.find((o) => o.key === 'dukes-county-commissioner');
    expect(dukesComm?.term_start?.value).toEqual(FIRST_WEDNESDAY_NEXT_YEAR);
    expect(dukesComm?.term_start?.citation).toBe('M.G.L. c. 34, § 4');
    const firstBusinessDay = {
      kind: 'roll',
      month: 1,
      day: 1,
      skip: 'weekend_or_holiday',
      year_offset: 1,
    };
    const barnstableComm = countyOffices.find((o) => o.key === 'barnstable-regional-commissioner');
    expect(barnstableComm?.term_start?.value).toEqual(firstBusinessDay);
    expect(barnstableComm?.term_start?.citation).toBe('Barnstable County Home Rule Charter § 3-9');
    const delegates = countyOffices.filter((o) =>
      o.key.startsWith('barnstable-assembly-delegate-'),
    );
    expect(delegates).toHaveLength(15);
    for (const delegate of delegates) {
      expect(delegate.term_start?.value, delegate.key).toEqual(firstBusinessDay);
      expect(delegate.term_start?.citation, delegate.key).toBe(
        'Barnstable County Home Rule Charter § 2-1(c)',
      );
    }
  });

  it("municipal: Boston's mayor and Nantucket's town clerk", () => {
    // c. 40, s. 56; Boston City Charter ss. 48 and 70; c. 150E, s. 1; the clerk a registrar
    // (c. 51, s. 15). The mayor's term begins the first Monday in January (charter s. 9).
    const run = capture('municipal');
    const mayor = officeByTitle(run, BOSTON, 'Boston city Mayor');
    expect(powersOf(run, mayor.slug)).toEqual(
      listed([
        ['property-tax-levy', 2, `${GL}/TitleVII/Chapter40/Section56`],
        ['police-jail-budget', 2, BOSTON_CHARTER],
        ['public-employee-bargaining', 2, `${GL}/TitleXXI/Chapter150E/Section1`],
        ['school-governance', 1, BOSTON_CHARTER],
      ]),
    );
    const clerk = officeByTitle(run, NANTUCKET, 'Nantucket town Town Clerk');
    expect(powersOf(run, clerk.slug)).toEqual([
      ['election-administration', 2, `${GL}/TitleVIII/Chapter51/Section15`],
    ]);
    const entry = run.template.template.government_types
      .flatMap((g) => g.offices)
      .find((o) => o.key === 'boston-mayor');
    expect(entry?.term_start?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    });
  });

  it("schools: a Worcester district member's powers, with pay left to the city", () => {
    // c. 71, s. 37; c. 150E, s. 1; pay by vote of the city council (c. 71, s. 52): no amount.
    const run = capture('schools');
    const member = officeByTitle(run, WORCESTER_SCHOOLS, 'Worcester School Committee District A');
    expect(powersOf(run, member.slug)).toEqual(
      listed([
        ['school-governance', 3, `${GL}/TitleXII/Chapter71/Section37`],
        ['public-employee-bargaining', 2, `${GL}/TitleXXI/Chapter150E/Section1`],
      ]),
    );
    expect(quoteOf(run, member.slug, 'public-employee-bargaining')).toBe(
      'In the case of school employees, the municipal employer shall be represented by the school committee or its designated representative or representatives.',
    );
    expect([
      member.pay_kind,
      member.pay_amount_cents,
      member.pay_max_cents,
      member.pay_max_period,
    ]).toEqual([null, null, null, null]);
  });

  it("special districts: a town housing authority's members' powers", () => {
    // c. 121B, ss. 32, 7 and 11(i).
    const run = capture('special-districts');
    const members = officeByTitle(run, BEDFORD_HOUSING, 'Bedford Housing Authority Member');
    expect(powersOf(run, members.slug)).toEqual(
      listed([
        ['rent-tenant-rules', 2, `${C121B}/Section32`],
        ['public-employee-bargaining', 3, `${C121B}/Section7`],
        ['public-fund-investment', 3, `${C121B}/Section11`],
      ]),
    );
  });

  it("party: a ward and town committee member's residence rule", () => {
    // c. 52, s. 2: a member who moves out of the ward or town ceases to be a member.
    const run = capture('party');
    const member = officeByTitle(
      run,
      'party:MA:25017:democratic',
      'Middlesex County Democratic Party Ward and Town Committee Member',
    );
    expect(
      (member.eligibility ?? [])
        .filter((e) => e.kind === 'residency')
        .map((e) => [e.kind, e.source_url]),
    ).toEqual([['residency', `${GL}/TitleVIII/Chapter52/Section2`]]);
  });

  it('courts: no judge and no retention contest on any capture', () => {
    // The courts fragment writes no entry: every judge is appointed (Const. pt. 2, c. 2, s. 1,
    // art. IX) and holds office during good behavior (amend. art. XCVIII).
    const courtTypes = new Set(['state-appellate-judge', 'trial-judge', 'justice-of-the-peace']);
    for (const [name, { run }] of runs) {
      expect(
        run.expand.offices.filter((o) => courtTypes.has(o.office_type_id)),
        name,
      ).toEqual([]);
      expect(
        run.expand.elections.filter((e) => e.kind === 'retention'),
        name,
      ).toEqual([]);
    }
  });
});
