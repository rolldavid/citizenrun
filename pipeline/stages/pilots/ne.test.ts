// Nebraska's template, the folder data/templates/ne/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the Nebraska rules module's schedules.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { neRules } from '@citizenrun/rules/states/ne';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ne');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ne');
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

const STATE = 'state:NE';
const BUTLER_COUNTY = 'census:169486'; // township organization
const DOUGLAS_COUNTY = 'census:184115'; // more than 400,000 inhabitants
const LINCOLN_CITY = 'census:169646';
const WYMORE_CITY = 'census:208705';
const ADAMS_TOWNSHIP = 'census:130339';
const MILLARD_SCHOOLS = 'census:212171';
const METRO_COLLEGE = 'census:108812';
const GOTHENBURG_HOSPITAL = 'census:151558';
const OMAHA_PUBLIC_POWER = 'census:130443';
const LINCOLN_HOUSING = 'census:151795';
const ARTHUR_COUNTY = 'census:190785';
const OMAHA_MUD = 'census:206815';

type Row = [string, string, number, boolean, string];
type ElectionRow = [string, string, string | null];

/** The statewide primary of each party of `parties_with_primaries`, and the general (32-401, 32-403). */
function partisan(primary: string, general: string): ElectionRow[] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'legal_marijuana_now'],
    [primary, 'primary', 'libertarian'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}
const PARTISAN_2026 = partisan('2026-05-12', '2026-11-03');
const PARTISAN_2028 = partisan('2028-05-09', '2028-11-07');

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

function districtRows(
  title: string,
  type: string,
  count: number,
  seats: number,
  parent: string,
): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${title}, District ${String(i + 1)}`,
    type,
    seats,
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
        rules: neRules,
        units: await loadPilotUnits(join(FIXTURE, name)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 180_000);

describe('Nebraska, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'NE',
      officeTypeIds,
      powerIds,
      rules: neRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => e.path)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'NE',
      'Nebraska',
      'ne',
    ]);
    // Neb. Const. art. III, secs. 1 and 7: one chamber, nonpartisan.
    expect(template.legislature.map((c) => [c.office_type, c.partisan?.value])).toEqual([
      ['state-senate', false],
    ]);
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
    const exported = new Set([...neRules.schedules, ...neRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    // The registered module is the one composed here.
    expect(rulesFor('NE')).toBe(neRules);
  });

  it('statewide: the executive officers in 2026 and the commission by district', () => {
    const r = family('statewide');
    // The courts family's statewide entries (the Chief Justice and the Workers' Compensation Court)
    // are asserted with the courts below.
    const executive = rows(r, STATE).filter(
      (row) => row[4] === 'tiger:state:31' && !row[1].endsWith('-judge'),
    );
    expect(executive).toEqual([
      ['Governor of Nebraska', 'governor', 1, false, 'tiger:state:31'],
      ['Lieutenant Governor of Nebraska', 'statewide-executive-other', 1, false, 'tiger:state:31'],
      ['Nebraska Attorney General', 'attorney-general', 1, false, 'tiger:state:31'],
      [
        'Nebraska Auditor of Public Accounts',
        'statewide-executive-other',
        1,
        false,
        'tiger:state:31',
      ],
      ['Nebraska Secretary of State', 'secretary-of-state', 1, false, 'tiger:state:31'],
      ['Nebraska State Treasurer', 'state-treasurer', 1, false, 'tiger:state:31'],
    ]);
    // 32-506 and 32-507: elected in 1994 and every four years; the Lieutenant Governor runs
    // jointly at the general only (32-619.01).
    const partisan2030 = [
      ['2030-05-14', 'primary', 'democratic'],
      ['2030-05-14', 'primary', 'legal_marijuana_now'],
      ['2030-05-14', 'primary', 'libertarian'],
      ['2030-05-14', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    const partisan2032 = [
      ['2032-05-11', 'primary', 'democratic'],
      ['2032-05-11', 'primary', 'legal_marijuana_now'],
      ['2032-05-11', 'primary', 'libertarian'],
      ['2032-05-11', 'primary', 'republican'],
      ['2032-11-02', 'general', null],
    ];
    expect(datesOf(r, STATE, 'Governor of Nebraska')).toEqual([...PARTISAN_2026, ...partisan2030]);
    expect(datesOf(r, STATE, 'Lieutenant Governor of Nebraska')).toEqual([
      ['2026-11-03', 'general', null],
      ['2030-11-05', 'general', null],
    ]);
    // 32-509(2): district two in 1996 and every six years, four and five in 1992 (next in 2028),
    // one and three in 1994 (next in 2030, after the window).
    expect(datesOf(r, STATE, 'Public Service Commissioner, District 2')).toEqual([
      ...PARTISAN_2026,
      ...partisan2032,
    ]);
    expect(datesOf(r, STATE, 'Public Service Commissioner, District 4')).toEqual(PARTISAN_2028);
    expect(datesOf(r, STATE, 'Public Service Commissioner, District 1')).toEqual(partisan2030);
    expect(officeByTitle(r, STATE, 'Public Service Commissioner, District 3').district_key).toBe(
      'parent_fallback:state:NE:public-service-commission-district-3',
    );
  });

  it('incumbents and others have separate deadlines', () => {
    const r = family('statewide');
    const governor = officeByTitle(r, STATE, 'Governor of Nebraska');
    const primary = electionsOf(r, governor.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    // The 2026 calendar: filing from 5 January; incumbents by 17 February, others by 2 March;
    // the write-in affidavit by Friday 1 May, the second Friday before 12 May (32-615(1)).
    expect(
      tracksOf(r, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['incumbent', '2026-01-05', '2026-02-17'],
      ['party_primary', '2026-01-05', '2026-03-02'],
      ['write_in', '2026-01-05', '2026-05-01'],
    ]);
  });

  it('commissioner and supervisor counties differ', () => {
    const r = family('counties');
    // Butler County, under township organization: seven supervisors by district (23-204), and
    // no register of deeds under 20,001 inhabitants (32-518).
    expect(rows(r, BUTLER_COUNTY)).toEqual(
      [
        ...districtRows(
          'Butler County Board of Supervisors',
          'county-commission',
          7,
          1,
          BUTLER_COUNTY,
        ),
        ['Butler County Assessor', 'county-assessor', 1, false, 'tiger:county:31023'] as Row,
        ['Butler County Attorney', 'district-attorney', 1, false, 'tiger:county:31023'] as Row,
        ['Butler County Clerk', 'county-clerk', 1, false, 'tiger:county:31023'] as Row,
        [
          'Butler County Clerk of the District Court',
          'county-row-other',
          1,
          false,
          'tiger:county:31023',
        ] as Row,
        ['Butler County Sheriff', 'sheriff', 1, false, 'tiger:county:31023'] as Row,
        ['Butler County Surveyor', 'county-row-other', 1, false, 'tiger:county:31023'] as Row,
        ['Butler County Treasurer', 'county-treasurer', 1, false, 'tiger:county:31023'] as Row,
      ].sort(byTitle),
    );
    // Douglas County: seven commissioners by district (23-151), an engineer (32-526), a register
    // of deeds and a public defender (23-3401).
    const douglas = rows(r, DOUGLAS_COUNTY);
    expect(douglas.filter((row) => row[0].startsWith('Douglas County Board'))).toEqual(
      districtRows(
        'Douglas County Board of Commissioners',
        'county-commission',
        7,
        1,
        DOUGLAS_COUNTY,
      ),
    );
    expect(
      douglas.filter((row) => !row[0].startsWith('Douglas County Board')).map((row) => row[0]),
    ).toEqual([
      'Douglas County Assessor',
      'Douglas County Attorney',
      'Douglas County Clerk',
      'Douglas County Clerk of the District Court',
      'Douglas County Engineer',
      'Douglas County Public Defender',
      'Douglas County Register of Deeds',
      'Douglas County Sheriff',
      'Douglas County Treasurer',
    ]);
    // County officers at the statewide elections of 2026 (32-517, 32-521); Douglas County's odd
    // commissioner districts in 2026 and its even ones in 2028 (32-528(1)); its clerk on the
    // cycle 32-517 sets for a county of more than 400,000 (2028).
    const partisan2030 = [
      ['2030-05-14', 'primary', 'democratic'],
      ['2030-05-14', 'primary', 'legal_marijuana_now'],
      ['2030-05-14', 'primary', 'libertarian'],
      ['2030-05-14', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    expect(datesOf(r, BUTLER_COUNTY, 'Butler County Clerk')).toEqual([
      ...PARTISAN_2026,
      ...partisan2030,
    ]);
    expect(datesOf(r, DOUGLAS_COUNTY, 'Douglas County Board of Commissioners, District 1')).toEqual(
      [...PARTISAN_2026, ...partisan2030],
    );
    expect(datesOf(r, DOUGLAS_COUNTY, 'Douglas County Board of Commissioners, District 2')).toEqual(
      PARTISAN_2028,
    );
    expect(datesOf(r, DOUGLAS_COUNTY, 'Douglas County Clerk')).toEqual(PARTISAN_2028);
    // No source gives the supervisors' groups: their years are not known yet.
    expect(datesOf(r, BUTLER_COUNTY, 'Butler County Board of Supervisors, District 1')).toEqual([]);
  });

  it('municipal: a township board, a council sized by each city, and Lincoln', () => {
    const r = family('municipal');
    // 32-530: three officers elected to the township board, at the general election.
    expect(rows(r, ADAMS_TOWNSHIP)).toEqual([
      ['Adams township Township Board', 'township-board', 3, false, 'tiger:cousub:3106700275'],
    ]);
    expect(datesOf(r, ADAMS_TOWNSHIP, 'Adams township Township Board')).toEqual([
      ['2026-11-03', 'general', null],
      ['2030-11-05', 'general', null],
    ]);
    // A second-class city: its mayor, and a council whose size each city's ordinance sets (the
    // council's placeholder office), nominated at the statewide primary (32-557).
    expect(rows(r, WYMORE_CITY)).toEqual([
      ['Wymore city City Council', 'city-council', 1, false, 'tiger:place:3153835'],
      ['Wymore city Mayor', 'mayor', 1, false, 'tiger:place:3153835'],
    ]);
    // Lincoln: four council districts plus three at-large seats, charter election days not read.
    expect(rows(r, LINCOLN_CITY)).toEqual([
      ['Lincoln city City Council, At Large', 'city-council', 3, false, 'tiger:place:3128000'],
      ...districtRows('Lincoln city City Council', 'city-council', 4, 1, LINCOLN_CITY),
      ['Lincoln city Mayor', 'mayor', 1, false, 'tiger:place:3128000'],
    ]);
    expect(datesOf(r, LINCOLN_CITY, 'Lincoln city Mayor')).toEqual([]);
  });

  it('schools: a six-member board and a college area of two-member districts', () => {
    const r = family('schools');
    // 79-547: six members for a district of the Millard class; 32-543: elected at the statewide
    // primary and general, nonpartisan.
    expect(rows(r, MILLARD_SCHOOLS)).toEqual([
      ['Millard Public Schools Board of Education', 'school-board', 6, false, 'tiger:unsd:3173740'],
    ]);
    expect(datesOf(r, MILLARD_SCHOOLS, 'Millard Public Schools Board of Education')).toEqual([
      ['2026-05-12', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-05-09', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // 85-1512 and 32-514: one member at large and two from each of five election districts.
    expect(rows(r, METRO_COLLEGE)).toEqual([
      [
        'Metropolitan Community College Area Board of Governors, At Large',
        'community-college-board',
        1,
        false,
        `county_approx:${METRO_COLLEGE}`,
      ],
      ...districtRows(
        'Metropolitan Community College Area Board of Governors',
        'community-college-board',
        5,
        2,
        METRO_COLLEGE,
      ),
    ]);
    // 79-311 and 32-511: one State Board member per district; districts 5 to 8 in 2026.
    expect(
      datesOf(r, STATE, 'Member of the State Board of Education, District 5').map((e) => e[0]),
    ).toEqual(['2026-05-12', '2026-11-03', '2030-05-14', '2030-11-05']);
    expect(
      datesOf(r, STATE, 'Member of the State Board of Education, District 1').map((e) => e[0]),
    ).toEqual(['2028-05-09', '2028-11-07']);
  });

  it('special districts: a block board, a placeholder and an appointed body', () => {
    const r = family('special-districts');
    // 23-3529: five directors of a hospital district, at large.
    expect(rows(r, GOTHENBURG_HOSPITAL)).toEqual([
      [
        'Gothenburg Hospital District Board of Directors',
        'hospital-district-board',
        5,
        false,
        `county_approx:${GOTHENBURG_HOSPITAL}`,
      ],
    ]);
    // 70-604(7): Omaha Public Power District elects directors from eight numbered subdivisions.
    expect(rows(r, OMAHA_PUBLIC_POWER)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map((n): Row => [
        `Omaha Public Power District Board of Directors, Subdivision ${String(n)}`,
        'public-power-board',
        1,
        false,
        `parent_fallback:${OMAHA_PUBLIC_POWER}:subdivision-${String(n)}`,
      ]),
    );
    // 71-1594: housing authority commissioners are appointed: no office.
    expect(officesOf(r, LINCOLN_HOUSING)).toEqual([]);
  });

  it('courts: the appellate judges on the state and its judicial districts', () => {
    const r = family('courts');
    const appellate = rows(r, STATE).filter((row) => row[1] === 'state-appellate-judge');
    // Art. V, secs. 2 and 21; 24-201.02 and 24-1101: a Chief Justice at large and six judges of
    // each court, one from each Supreme Court judicial district.
    const byDistrict = (court: string): Row[] =>
      [1, 2, 3, 4, 5, 6].map((n): Row => [
        `Judge of the Nebraska ${court}, Supreme Court Judicial District ${String(n)}`,
        'state-appellate-judge',
        1,
        false,
        `parent_fallback:state:NE:supreme-court-judicial-district-${String(n)}`,
      ]);
    expect(appellate).toEqual([
      [
        'Chief Justice of the Nebraska Supreme Court',
        'state-appellate-judge',
        1,
        false,
        'tiger:state:31',
      ],
      ...byDistrict('Court of Appeals'),
      ...byDistrict('Supreme Court'),
    ]);
    // District, county and separate juvenile judges sit on their districts' county unions
    // (24-301.02, 24-503, 43-2,119); the Workers' Compensation Court's six judges sit statewide (48-153).
    const trial = officesOf(r, STATE).filter((o) => o.office_type_id === 'trial-judge');
    const statewideTrial = trial.filter((o) => !o.district_key.startsWith('county_union:NE:'));
    expect(statewideTrial.map((o) => [o.title, o.seats, o.district_key])).toEqual([
      ["Judge of the Nebraska Workers' Compensation Court", 6, 'tiger:state:31'],
    ]);
    expect(trial.length).toBeGreaterThan(1);
    // Retention only, in a year the judge's appointment sets: no contest is written.
    for (const office of officesOf(r, STATE).filter((o) => o.office_type_id.endsWith('-judge'))) {
      expect(electionsOf(r, office.slug), office.title).toEqual([]);
    }
  });

  it('party: one county convention delegate office per county and party, with no election', () => {
    const r = family('party');
    const douglas = r.expand.jurisdictions
      .filter((j) => j.source_key.startsWith('party:NE:31055:'))
      .map((j) => j.source_key)
      .sort();
    // The parties of the fragment, each with its own county party (32-707).
    expect(douglas).toEqual([
      'party:NE:31055:america_first',
      'party:NE:31055:democratic',
      'party:NE:31055:legal_marijuana_now',
      'party:NE:31055:libertarian',
      'party:NE:31055:nebraska_working_people',
      'party:NE:31055:republican',
    ]);
    const office = officesOf(r, 'party:NE:31055:republican');
    expect(office.map((o) => [o.office_type_id, o.seats, o.party_selection])).toEqual([
      ['party-precinct-committee', 1, null],
    ]);
    expect(electionsOf(r, office[0]?.slug ?? '')).toEqual([]);
  });

  it('every family run passes the expansion checks', () => {
    for (const [name, r] of runs) {
      expect(r.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual([]);
    }
  });
});

describe('Nebraska statute pass, merged', () => {
  // The seven families' fragments merged (D-950) and expanded with the composed module over each
  // family's saved units: one value each family's pass wrote, worked by hand from its fragment.
  const STATUTE = 'https://nebraskalegislature.gov/laws/statutes.php?statute=';
  const ARTICLE = 'https://nebraskalegislature.gov/laws/articles.php?article=';

  type PowerRow = [string, number, string | null];

  function powers(run: PilotRun, jurisdictionKey: string, title: string) {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  const ids = (rows: ReturnType<typeof powers>): PowerRow[] =>
    rows.map((p): PowerRow => [p.power_id, p.relevance, p.source_url]);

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

  it("statewide: the Governor's veto and appointments", () => {
    // Neb. Const. art. IV, secs. 15 and 28, art. VII, sec. 6; 72-1237(1); 57-904; 70-1003(1)(b).
    expect(ids(powers(family('statewide'), STATE, 'Governor of Nebraska'))).toEqual([
      ['assessment-appeals', 1, `${ARTICLE}IV-28`],
      ['oil-gas-permits', 1, `${STATUTE}57-904`],
      ['pension-investment', 1, `${STATUTE}72-1237`],
      ['public-fund-investment', 1, `${STATUTE}72-1237`],
      ['state-land-leasing', 1, `${ARTICLE}VII-6`],
      ['state-legislation', 2, `${ARTICLE}IV-15`],
      ['utility-resource-plans', 1, `${STATUTE}70-1003`],
    ]);
  });

  it('counties: the sheriff preserves the peace', () => {
    // 23-1710: the type's one default, now quoted.
    expect(
      powers(family('counties'), ARTHUR_COUNTY, 'Arthur County Sheriff').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote,
      ]),
    ).toEqual([
      [
        'jail-and-patrol',
        3,
        `${STATUTE}23-1710`,
        'It shall be the duty of the sheriff by himself or deputy to preserve the peace in his county, to ferret out crime, to apprehend and arrest all criminals',
      ],
    ]);
  });

  it("municipal: the township board pays the township's road contracts", () => {
    // 39-1523; the township board type has no national default.
    const rows = powers(family('municipal'), ADAMS_TOWNSHIP, 'Adams township Township Board');
    expect(ids(rows)).toEqual([['local-transport-funding', 2, `${STATUTE}39-1523`]]);
    expect(rows[0]?.quote).toBe(
      'Where any contract is let by the township board, the expense of which is to be borne exclusively by the township, it shall be paid from the township fund;',
    );
  });

  it('schools: a Class III board governs unpaid, and Omaha takes office in January', () => {
    const r = family('schools');
    const board = 'Millard Public Schools Board of Education';
    // 79-501, 79-1084, 79-594: three of the type's four defaults, quoted.
    expect(ids(powers(r, MILLARD_SCHOOLS, board))).toEqual([
      ['property-tax-levy', 2, `${STATUTE}79-1084`],
      ['public-employee-bargaining', 2, `${STATUTE}79-594`],
      ['school-governance', 3, `${STATUTE}79-501`],
    ]);
    // 79-520: "No member of the board, except the secretary, shall accept or receive any
    // compensation".
    const office = officeByTitle(r, MILLARD_SCHOOLS, board);
    expect([office.pay_kind, office.pay_amount_cents, office.pay_period]).toEqual([
      'none',
      0,
      'year',
    ]);
    // 32-545(2): "shall take office on the first Monday in January following their election".
    expect(entry(r, 'omaha-board-district-1').term_start?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    });
  });

  it("special districts: the hospital board's powers and term, and the utilities district's pay", () => {
    const r = family('special-districts');
    const [hospital] = officesOf(r, GOTHENBURG_HOSPITAL);
    if (hospital === undefined) {
      throw new Error('no hospital district office');
    }
    // 23-3549, 23-3552(1), 23-3547(8).
    expect(ids(powers(r, GOTHENBURG_HOSPITAL, hospital.title))).toEqual([
      ['property-tax-levy', 2, `${STATUTE}23-3552`],
      ['public-employee-bargaining', 3, `${STATUTE}23-3547`],
      ['public-hospital-governance', 3, `${STATUTE}23-3549`],
    ]);
    // 32-550: "terms which begin on the first Tuesday in June following their election".
    expect(entry(r, 'hospital-district-directors').term_start?.value).toEqual({
      month: 6,
      day: null,
      nth_weekday: { n: 1, weekday: 'tue' },
      year_offset: 0,
    });
    // 14-2104(2)(a): one thousand one hundred twenty dollars a month.
    const [mud] = officesOf(r, OMAHA_MUD);
    expect([mud?.pay_kind, mud?.pay_amount_cents, mud?.pay_period, mud?.pay_max_cents]).toEqual([
      'salary',
      112000,
      'month',
      null,
    ]);
  });

  it('courts: a district judge sentences felons and is retained by a majority', () => {
    const r = family('courts');
    const title = 'Judge of the District Court, Judicial District No. 1';
    // Neb. Const. art. V, sec. 9 and 25-21,219.
    expect(ids(powers(r, STATE, title))).toEqual([
      ['bail-and-sentencing', 3, `${ARTICLE}V-9`],
      ['housing-court', 2, `${STATUTE}25-21,219`],
    ]);
    expect(officeByTitle(r, STATE, title).district_key).toBe(
      'county_union:NE:court-district-court-1',
    );
    // 24-817: retained when a majority of those voting on the question vote yes.
    const retention = entry(r, 'district-court-judge-1').retention;
    expect([retention?.threshold_pct.value, retention?.comparison]).toEqual([50, 'more_than']);
  });

  it("party: a convention delegate's own registered-voter row", () => {
    // 32-707(2) replaces the filing form's oath (32-607) for the delegate.
    const [delegate] = officesOf(family('party'), 'party:NE:31055:democratic');
    expect(delegate?.eligibility?.map((e) => [e.kind, e.source_url])).toEqual([
      ['registered_voter', `${STATUTE}32-707`],
      ['party_member', `${STATUTE}32-707`],
    ]);
  });
});
