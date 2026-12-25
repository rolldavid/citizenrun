// Colorado's template, the folder data/templates/co/ merged from its family fragments, expanded in
// process with the module composed from its family parts (PIPE-state-unit; D-950): over each
// family's own saved units. Every expected value below is written by hand from the fragments, the
// captures' listing rows, the cited sections and the Colorado rules module's schedules.
import { join } from 'node:path';
import { coRules } from '@citizenrun/rules/states/co';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'co');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'co');
const FOLDERS = [
  'statewide',
  'counties/four-counties',
  'counties/denver',
  'municipal/statutory-and-consolidated',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Folder = (typeof FOLDERS)[number];

const STATE = 'state:CO';
const GILPIN_COUNTY = 'census:193120';
const JEFFERSON_COUNTY = 'census:123711';
const DENVER_CITY = 'census:194647';
const LYONS_TOWN = 'census:189728';
const BOULDER_CITY = 'census:161337';
const GREELEY_SCHOOLS = 'census:116054';
const CENTER_FIRE = 'census:123999';
const RTD = 'census:143592';
const EADS_HOUSING = 'census:123914';

type Row = [string, string, number, boolean, string];

const runs = new Map<Folder, PilotRun>();

function folder(name: Folder): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function dates(run: PilotRun, jurisdictionKey: string, title: string): string[] {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return electionsOf(run, office.slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

// The window runs from 400 days before 7 December 2026 to 1,095 days after it. The county officers'
// four-year terms in the counties fragment end with the 2026 election: the major parties' primary
// on the last Tuesday in June (30 June) and the general on 3 November.
const COUNTY_2026 = [
  '2026-06-30 primary democratic',
  '2026-06-30 primary republican',
  '2026-11-03 general',
];

beforeAll(async () => {
  for (const name of FOLDERS) {
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: coRules,
        units: await loadPilotUnits(join(FIXTURE, name)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

describe('Colorado merged template', () => {
  it('the merged template validates with the composed module', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'CO',
      ...reference,
      rules: coRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
  });

  it('the merged template expands each family unit: the state', () => {
    // The five executive officers, the six PERA trustee entries (C.R.S. 24-51-203(1)), the two
    // appellate courts and the nine Regents (23-20-102(1)).
    const run = folder('statewide');
    const byType = new Map<string, number>();
    for (const office of officesOf(run, STATE)) {
      byType.set(office.office_type_id, (byType.get(office.office_type_id) ?? 0) + 1);
    }
    expect(Object.fromEntries([...byType].sort())).toEqual({
      'attorney-general': 1,
      governor: 1,
      'pension-board': 6,
      'secretary-of-state': 1,
      'state-appellate-judge': 2,
      'state-treasurer': 1,
      'statewide-executive-other': 1,
      'university-regent': 9,
    });
    expect(dates(run, STATE, 'Governor of Colorado')).toEqual([
      '2026-06-30 primary democratic',
      '2026-06-30 primary libertarian',
      '2026-06-30 primary republican',
      '2026-06-30 primary unity',
      '2026-11-03 general',
      '2030-06-25 primary democratic',
      '2030-06-25 primary libertarian',
      '2030-06-25 primary republican',
      '2030-06-25 primary unity',
      '2030-11-05 general',
    ]);
    expect(dates(run, STATE, 'Justice of the Colorado Supreme Court')).toEqual([]);
  });

  it('the merged template expands each family unit: counties', () => {
    const run = folder('counties/four-counties');
    // Gilpin: its three-member board at large, the six row officers on the county's own district,
    // and the first judicial district's attorney (13-5-102(1)) on the district's county union.
    expect(rows(run, GILPIN_COUNTY)).toEqual([
      [
        'District Attorney, 1st Judicial District',
        'district-attorney',
        1,
        false,
        'county_union:CO:co-judicial-district-1',
      ],
      ['Gilpin County Assessor', 'county-assessor', 1, false, 'tiger:county:08047'],
      [
        'Gilpin County Board of County Commissioners',
        'county-commission',
        3,
        false,
        'tiger:county:08047',
      ],
      ['Gilpin County Clerk and Recorder', 'county-clerk', 1, false, 'tiger:county:08047'],
      ['Gilpin County Coroner', 'county-row-other', 1, false, 'tiger:county:08047'],
      ['Gilpin County Sheriff', 'sheriff', 1, false, 'tiger:county:08047'],
      ['Gilpin County Surveyor', 'county-row-other', 1, false, 'tiger:county:08047'],
      ['Gilpin County Treasurer', 'county-treasurer', 1, false, 'tiger:county:08047'],
    ]);
    expect(dates(run, GILPIN_COUNTY, 'Gilpin County Sheriff')).toEqual([
      ...COUNTY_2026,
      '2030-06-25 primary democratic',
      '2030-06-25 primary republican',
      '2030-11-05 general',
    ]);
    // Jefferson's board, which the county sets above three: the placeholder entry's one office.
    const jefferson = rows(run, JEFFERSON_COUNTY).find((r) => r[1] === 'county-commission');
    expect(jefferson).toEqual([
      'Jefferson County Board of County Commissioners',
      'county-commission',
      1,
      true,
      'tiger:county:08059',
    ]);
  });

  it('Denver and Broomfield take their charter offices', () => {
    const run = folder('counties/denver');
    const denver = rows(run, DENVER_CITY);
    // Denver Charter: a mayor, eleven district members and two at large, an auditor; the clerk and
    // recorder; the second judicial district's attorney (13-5-103(1)).
    expect(denver.filter((r) => !r[0].startsWith('Denver city Council, District'))).toEqual([
      ['Denver Clerk and Recorder', 'county-clerk', 1, false, 'tiger:place:0820000'],
      ['Denver city Auditor', 'city-officer', 1, false, 'tiger:place:0820000'],
      ['Denver city Council, At Large', 'city-council', 2, false, 'tiger:place:0820000'],
      ['Denver city Mayor', 'mayor', 1, false, 'tiger:place:0820000'],
      [
        'District Attorney, 2nd Judicial District',
        'district-attorney',
        1,
        false,
        'county_union:CO:co-judicial-district-2',
      ],
    ]);
    expect(denver.filter((r) => r[0].startsWith('Denver city Council, District'))).toHaveLength(11);
    // The Denver Elections Division's 2027 packet: the first Tuesday in April, a run-off on the
    // first Tuesday in June.
    expect(dates(run, DENVER_CITY, 'Denver Clerk and Recorder')).toEqual([
      '2027-04-06 general',
      '2027-06-01 general_runoff',
    ]);
    const statutory = folder('municipal/statutory-and-consolidated');
    expect(rows(statutory, 'census:196483').map((r) => [r[0], r[2], r[4]])).toEqual([
      ['Broomfield city Council, Ward 1', 2, 'parent_fallback:census:196483:ward-1'],
      ['Broomfield city Council, Ward 2', 2, 'parent_fallback:census:196483:ward-2'],
      ['Broomfield city Council, Ward 3', 2, 'parent_fallback:census:196483:ward-3'],
      ['Broomfield city Council, Ward 4', 2, 'parent_fallback:census:196483:ward-4'],
      ['Broomfield city Council, Ward 5', 2, 'parent_fallback:census:196483:ward-5'],
      ['Broomfield city Mayor', 1, 'tiger:place:0809280'],
    ]);
  });

  it('a statutory town gets a mayor and trustees; a home rule city its placeholder', () => {
    const run = folder('municipal/statutory-and-consolidated');
    // C.R.S. 31-4-301(1): a mayor and six trustees at large, elected on the first Tuesday in April
    // of even years.
    expect(rows(run, LYONS_TOWN)).toEqual([
      ['Lyons town Board of Trustees', 'city-council', 6, false, 'tiger:place:0847070'],
      ['Lyons town Mayor', 'mayor', 1, false, 'tiger:place:0847070'],
    ]);
    expect(dates(run, LYONS_TOWN, 'Lyons town Mayor')).toEqual([
      '2026-04-07 general',
      '2028-04-04 general',
    ]);
    expect(rows(run, BOULDER_CITY)).toEqual([
      ['Boulder city', 'city-council', 1, true, 'tiger:place:0807850'],
    ]);
  });

  it('the merged template expands each family unit: schools', () => {
    const run = folder('schools');
    expect(rows(run, GREELEY_SCHOOLS)).toEqual([
      [
        'Greeley School District 6 Board of Education',
        'school-board',
        1,
        false,
        'tiger:unsd:0804410',
      ],
    ]);
    expect(dates(run, GREELEY_SCHOOLS, 'Greeley School District 6 Board of Education')).toEqual([
      '2025-11-04 general',
      '2027-11-02 general',
      '2029-11-06 general',
    ]);
  });

  it('the merged template expands each family unit: special districts', () => {
    const run = folder('special-districts');
    // A fire protection district's five directors (32-1-305(5)).
    expect(rows(run, CENTER_FIRE)).toEqual([
      [
        'Center Fire Protection District Board of Directors',
        'fire-district-board',
        5,
        false,
        'county_approx:census:123999',
      ],
    ]);
    // Fifteen directors from lettered districts (32-9-109.5(1)(a)), on parent-fallback districts.
    const letters = 'ABCDEFGHIJKLMNO'.split('');
    expect(rows(run, RTD)).toEqual(
      letters.map((letter): Row => [
        `Regional Transportation District Director, District ${letter}`,
        'transit-board',
        1,
        false,
        `parent_fallback:census:143592:district-${letter.toLowerCase()}`,
      ]),
    );
    // A housing authority (C.R.S. 29-4-205): appointed board, so no elected office.
    expect(rows(run, EADS_HOUSING)).toEqual([]);
  });

  it('district attorneys, courts and caucus seats sit on their counties', () => {
    const courts = folder('courts');
    expect(
      officesOf(courts, STATE)
        .filter((o) => o.office_type_id === 'trial-judge')
        .map((o) => [o.title, o.seats, o.district_key])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['Judge of the County Court, El Paso County', 10, 'county_union:CO:court-county-08041'],
      ['Judge of the County Court, Hinsdale County', 1, 'county_union:CO:court-county-08053'],
      [
        'Judge of the District Court, Fourth Judicial District',
        26,
        'county_union:CO:court-judicial-district-4',
      ],
      [
        'Judge of the District Court, Seventh Judicial District',
        6,
        'county_union:CO:court-judicial-district-7',
      ],
    ]);
    // Precinct committeepersons (1-3-102(2)(a)) per county and major party, with no election.
    const party = folder('party');
    for (const key of ['party:CO:08053:democratic', 'party:CO:08053:republican']) {
      const offices = officesOf(party, key);
      expect(offices.map((o) => o.office_type_id)).toEqual([
        'party-precinct-committee',
        'party-precinct-committee',
      ]);
      for (const office of offices) {
        expect(electionsOf(party, office.slug)).toEqual([]);
      }
    }
  });
});

// The statute pass on the merged template (D-942, D-950): one value each family wrote into its
// fragment, read on the merged expansion of the runs above. Every family changed its fragment.
describe('Colorado statute pass, merged', () => {
  const CRS = (title: string) => `https://olls.info/crs/crs2026-title-${title}`;
  const DENVER_CHARTER =
    'https://www.denvergov.org/files/assets/public/v/1/city-council/documents/denvercitycharter.pdf';

  function only(run: PilotRun, jurisdictionKey: string, title: string) {
    const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return office;
  }

  /** The office's power rows as [power, relevance, source_url, quote], by power id. */
  function powerRows(name: Folder, jurisdictionKey: string, title: string) {
    const run = folder(name);
    const office = only(run, jurisdictionKey, title);
    return run.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  }

  /** A template entry of the merged run, by key. */
  function entry(name: Folder, key: string) {
    const template = folder(name).template.template;
    const found = [
      ...template.statewide,
      ...template.government_types.flatMap((type) => type.offices),
      ...template.special_districts.flatMap((block) => block.offices),
    ].find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  it('statewide: the Secretary of State supervises elections and makes their rules; senators are qualified electors', () => {
    // C.R.S. 1-1-107(1)(a) and (2)(a): the county clerks conduct the elections the Secretary
    // supervises (2), and the Secretary alone makes the rules (3).
    expect(
      powerRows('statewide', STATE, 'Colorado Secretary of State').map((r) => r.slice(0, 3)),
    ).toEqual([
      ['election-administration', 2, CRS('01.pdf')],
      ['election-rules-enforcement', 3, CRS('01.pdf')],
    ]);
    // Colo. Const. art. VII, sec. 6 and art. XII, sec. 4, added beside art. V's rows.
    const senate = chamberEligibility(
      folder('statewide').template,
      'state-senate',
      `${STATE}|state-senate`,
    );
    expect(
      senate
        ?.filter((e) => e.kind !== 'min_age' && e.kind !== 'residency')
        .map((e) => [e.kind, e.value]),
    ).toEqual([
      ['registered_voter', 'qualified elector'],
      [
        'outside_employment_ban',
        'may not hold another office under the United States or Colorado, except attorney-at-law, notary public or in the militia',
      ],
      ['other', 'United States citizen'],
      [
        'other',
        'not convicted of embezzlement of public moneys, bribery, perjury, solicitation of bribery or subornation of perjury',
      ],
    ]);
  });

  it("counties: Gilpin County's sheriff keeps the jail, and county terms begin on the second Tuesday of January", () => {
    expect(powerRows('counties/four-counties', GILPIN_COUNTY, 'Gilpin County Sheriff')).toEqual([
      [
        'jail-and-patrol',
        3,
        'https://content.leg.colorado.gov/sites/default/files/images/olls/crs2024-title-30.pdf',
        'the sheriff shall have charge and custody of the jails of the county, and of the prisoners in the jails, and shall supervise them himself or herself or through a deputy or jailer.',
      ],
    ]);
    // C.R.S. 1-1-201: the sheriff elected on 3 November 2026 takes office on Tuesday 12 January 2027.
    const sheriff = entry('counties/four-counties', 'sheriff');
    expect(sheriff.term_start?.citation).toBe('C.R.S. 1-1-201');
    expect(sheriff.term_start && termStartDate(sheriff.term_start.value, 2026)).toBe('2027-01-12');
  });

  it("municipal: Lyons's trustees hold the governing body's powers; Denver's mayor starts in July", () => {
    // Title 31's grants to the governing body (31-1-101(4): a town's board of trustees).
    expect(
      powerRows(
        'municipal/statutory-and-consolidated',
        LYONS_TOWN,
        'Lyons town Board of Trustees',
      ).map((r) => [r[0], r[1]]),
    ).toEqual([
      ['building-energy-codes', 2],
      ['local-transport-funding', 2],
      ['local-wage-labor-standards', 2],
      ['police-jail-budget', 2],
      ['poll-worker-appointments', 2],
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 3],
      ['public-health-programs', 2],
      ['public-hospital-governance', 2],
      ['public-power-governance', 2],
      ['tax-abatements', 3],
      ['water-supply-rates', 3],
      ['zoning-land-use', 3],
    ]);
    expect(
      powerRows('counties/denver', DENVER_CITY, 'Denver city Mayor').find(
        ([power]) => power === 'police-jail-budget',
      ),
    ).toEqual([
      'police-jail-budget',
      2,
      DENVER_CHARTER,
      'There shall be and hereby is created a Department of Safety which shall have, subject to the supervision and control of the Mayor, full charge and control of the departments of sheriff, fire and police.',
    ]);
    // Denver Charter 8.2.5: the third Monday of July following the election; a mayor elected on
    // 6 April 2027 takes office on Monday 19 July 2027.
    const mayor = entry('counties/denver', 'denver-mayor');
    expect(mayor.term_start && termStartDate(mayor.term_start.value, 2027)).toBe('2027-07-19');
  });

  it("schools: Denver's board adopts the budget and certifies the levy; a regent fixes salaries", () => {
    expect(
      powerRows(
        'schools',
        'census:203024',
        'Denver County School District 1 Board of Education, At Large',
      ).map((r) => r.slice(0, 3)),
    ).toEqual([
      ['property-tax-levy', 2, CRS('22.pdf')],
      ['public-employee-bargaining', 2, CRS('22.pdf')],
      ['school-governance', 3, CRS('22.pdf')],
      ['school-tax-abatements', 2, CRS('22.pdf')],
    ]);
    // C.R.S. 23-20-112(1) and 23-20-117.5.
    expect(
      powerRows(
        'statewide',
        STATE,
        'Regent of the University of Colorado, Congressional District 2',
      ),
    ).toEqual([
      [
        'public-employee-bargaining',
        2,
        CRS('23.pdf'),
        'The board of regents shall enact laws for the government of the university; appoint the requisite number of professors, tutors, and all other officers; and determine the salaries of such officers',
      ],
      [
        'public-fund-investment',
        3,
        CRS('23.pdf'),
        'The board of regents shall have authority and responsibility for all university funds. The board of regents shall designate, pursuant to its statutory authority, those moneys whether received by appropriation, grant, contract, gift, or any other means that shall be credited to said fund together with all interest derived from the deposit and investment of moneys in the fund.',
      ],
    ]);
  });

  it('special districts: a fire board levies and invests; transit directors receive the statute stipend', () => {
    expect(
      powerRows(
        'special-districts',
        CENTER_FIRE,
        'Center Fire Protection District Board of Directors',
      ).map((r) => r.slice(0, 3)),
    ).toEqual([
      ['building-energy-codes', 2, CRS('32.htm')],
      ['property-tax-levy', 3, CRS('32.htm')],
      ['public-fund-investment', 3, CRS('32.htm')],
    ]);
    // C.R.S. 32-9-117(2): twelve thousand dollars a year.
    const director = only(
      folder('special-districts'),
      RTD,
      'Regional Transportation District Director, District A',
    );
    expect([director.pay_kind, director.pay_amount_cents, director.pay_period]).toEqual([
      'stipend',
      1200000,
      'year',
    ]);
  });

  it('courts: a district judge tries felonies and evictions, and stands only for retention', () => {
    expect(
      powerRows('courts', STATE, 'Judge of the District Court, Fourth Judicial District').map((r) =>
        r.slice(0, 3),
      ),
    ).toEqual([
      ['bail-and-sentencing', 3, 'https://olls.info/crs-archive/CRS-2026-CONSTITUTION.htm'],
      ['housing-court', 2, 'https://olls.info/crs-archive/CRS-2026-TITLE-13.htm'],
    ]);
    // Colo. Const. art. VI, sec. 20(1): the second Tuesday in January following the election.
    const judge = entry('courts', 'district-court-judge-4');
    expect(judge.term_start && termStartDate(judge.term_start.value, 2026)).toBe('2027-01-12');
    // Art. VI, sec. 25: no seat's year is anchored, so the run writes no election at all, and no
    // court election is a contested general.
    const run = folder('courts');
    const judges = new Set(
      officesOf(run, STATE)
        .filter((o) => o.office_type_id === 'trial-judge')
        .map((o) => o.slug),
    );
    expect(run.expand.elections.filter((e) => judges.has(e.office_key))).toEqual([]);
  });

  it('party: a county assembly delegate is a registered elector of the precinct and the party', () => {
    // C.R.S. 1-4-602(5).
    const run = folder('party');
    const [delegate, ...more] = officesOf(run, 'party:CO:08053:democratic').filter((o) =>
      o.title.endsWith('Delegate to the County Assembly'),
    );
    expect(more).toEqual([]);
    expect(
      (delegate?.eligibility ?? [])
        .filter((e) => e.source_url === CRS('01.htm'))
        .map((e) => [e.kind, e.value]),
    ).toEqual([
      ['residency', 'resident of the precinct for twenty-two days before the caucus'],
      ['registered_voter', 'registered elector'],
      ['party_member', 'affiliated with the party holding the caucus for at least twenty-two days'],
    ]);
    // 1-3-102(2)(d): the caucus day each county central committee fixes, so no term start.
    for (const office of run.template.template.party_committee.offices) {
      expect(office.term_start, office.key).toBeNull();
    }
  });
});
