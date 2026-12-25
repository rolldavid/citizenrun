// Pennsylvania's template, the folder data/templates/pa/ merged from its family fragments, expanded
// in process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over one saved unit of each family, from each family's own captures. Every expected value
// below is written by hand from the fragments, the captures' rows, the cited sections and the
// Pennsylvania rules module's schedules.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { paRules } from '@citizenrun/rules/states/pa';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'pa');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'pa');
/** Each family's saved units, by its capture folder. */
const FOLDERS = {
  statewide: 'statewide',
  counties: 'counties',
  municipal: 'municipal',
  schools: 'schools',
  'special-districts': join('special-districts', 'units'),
  courts: 'courts',
  party: 'party',
} as const;
type Family = keyof typeof FOLDERS;

const STATE = 'state:PA';
const STATE_DISTRICT = 'tiger:state:42';
const BERKS_COUNTY = 'census:173716';
const SEWICKLEY_HEIGHTS = 'census:111885';
const KILBUCK_TOWNSHIP = 'census:112092';
const PITTSBURGH_CITY = 'census:133470';
const QUAKER_VALLEY = 'census:112740';
const PORT_AUTHORITY = 'census:155195';
const HOUSING_AUTHORITY = 'census:156205';
const SNYDER_COUNTY = 'census:111857';

/** Every contest of a municipal-election schedule in the window from 2 November 2025. */
const MUNICIPAL_YEARS = [
  '2025-11-04 general',
  '2027-05-18 primary democratic',
  '2027-05-18 primary republican',
  '2027-11-02 general',
  '2029-05-15 primary democratic',
  '2029-05-15 primary republican',
  '2029-11-06 general',
];

type Row = [string, string, number, boolean, string];

const runs = new Map<Family, PilotRun>();

function family(name: Family): PilotRun {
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

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

function dates(run: PilotRun, slug: string): string[] {
  return electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

beforeAll(async () => {
  for (const [name, folder] of Object.entries(FOLDERS) as [Family, string][]) {
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: paRules,
        units: await loadPilotUnits(join(FIXTURE, folder)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

describe('the merged Pennsylvania template', () => {
  it('the template validates with the registered module', async () => {
    expect(rulesFor('PA')).toBe(paRules);
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'PA',
      ...reference,
      rules: paRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
  });

  it('the merged template expands each family unit', () => {
    // Statewide: the five executive offices and the three PSERS entries on the state's district,
    // and the courts family's appellate courts beside them (the state unit carries both).
    const statewide = rows(family('statewide'), STATE);
    expect(
      statewide.filter((r) => r[1] !== 'state-appellate-judge' && r[1] !== 'trial-judge'),
    ).toEqual([
      ['Attorney General of Pennsylvania', 'attorney-general', 1, false, STATE_DISTRICT],
      ['Auditor General of Pennsylvania', 'statewide-executive-other', 1, false, STATE_DISTRICT],
      ['Governor of Pennsylvania', 'governor', 1, false, STATE_DISTRICT],
      [
        'Lieutenant Governor of Pennsylvania',
        'statewide-executive-other',
        1,
        false,
        STATE_DISTRICT,
      ],
      [
        "Public School Employees' Retirement Board, member elected by the active nonprofessional members",
        'pension-board',
        1,
        false,
        STATE_DISTRICT,
      ],
      [
        "Public School Employees' Retirement Board, member elected by the annuitants and Class DC participants receiving distributions",
        'pension-board',
        1,
        false,
        STATE_DISTRICT,
      ],
      [
        "Public School Employees' Retirement Board, members elected by the active professional members",
        'pension-board',
        3,
        false,
        STATE_DISTRICT,
      ],
      ['State Treasurer of Pennsylvania', 'state-treasurer', 1, false, STATE_DISTRICT],
    ]);
    // Counties: Berks, of the third class, with the courts family's magisterial district judge
    // placeholder beside its row offices.
    const berks = 'tiger:county:42011';
    expect(rows(family('counties'), BERKS_COUNTY)).toEqual([
      ['Berks County Clerk of Courts', 'county-row-other', 1, false, berks],
      ['Berks County Commissioners', 'county-commission', 3, false, berks],
      ['Berks County Controller', 'county-row-other', 1, false, berks],
      ['Berks County Coroner', 'county-row-other', 1, false, berks],
      ['Berks County District Attorney', 'district-attorney', 1, false, berks],
      ['Berks County Magisterial District Judge', 'justice-of-the-peace', 1, true, berks],
      ['Berks County Prothonotary', 'county-row-other', 1, false, berks],
      ['Berks County Recorder of Deeds', 'county-row-other', 1, false, berks],
      [
        "Berks County Register of Wills and Clerk of Orphans' Court",
        'county-row-other',
        1,
        false,
        berks,
      ],
      ['Berks County Sheriff', 'sheriff', 1, false, berks],
      ['Berks County Treasurer', 'county-treasurer', 1, false, berks],
    ]);
    // A home-rule county: its governing body from the counties family's placeholder entry and the
    // magisterial district judge from the courts family's; the courts entry alone would otherwise
    // keep the county off PIPE-expand step 3's placeholder.
    expect(rows(family('counties'), 'census:133455')).toEqual([
      ['Northampton County District Attorney', 'district-attorney', 1, false, 'tiger:county:42095'],
      ['Northampton County Governing Body', 'county-commission', 1, true, 'tiger:county:42095'],
      [
        'Northampton County Magisterial District Judge',
        'justice-of-the-peace',
        1,
        true,
        'tiger:county:42095',
      ],
    ]);
    // Municipal: a township on the second class entries, and Pittsburgh on the placeholders; each
    // with the counties family's constable placeholder (44 Pa.C.S. §§ 7111 to 7114: the number per
    // borough, city or township is not one the template can give).
    const kilbuck = 'tiger:cousub:4200339624';
    expect(rows(family('municipal'), KILBUCK_TOWNSHIP)).toEqual([
      ['Kilbuck township Auditor', 'township-officer', 3, false, kilbuck],
      ['Kilbuck township Board of Supervisors', 'township-board', 3, false, kilbuck],
      ['Kilbuck township Constable', 'county-row-other', 1, true, kilbuck],
      ['Kilbuck township Tax Collector', 'township-officer', 1, false, kilbuck],
    ]);
    expect(rows(family('municipal'), PITTSBURGH_CITY)).toEqual([
      ['Pittsburgh city Constable', 'county-row-other', 1, true, 'tiger:place:4261000'],
      ['Pittsburgh city Council', 'city-council', 1, true, 'tiger:place:4261000'],
      ['Pittsburgh city Mayor', 'mayor', 1, true, 'tiger:place:4261000'],
    ]);
    // Schools: nine directors at large.
    expect(rows(family('schools'), QUAKER_VALLEY)).toEqual([
      [
        'Quaker Valley School District Board of School Directors',
        'school-board',
        9,
        false,
        'tiger:unsd:4219860',
      ],
    ]);
    // Special districts: an appointed housing authority has no office; an unclassified one the
    // placeholder.
    expect(rows(family('special-districts'), HOUSING_AUTHORITY)).toEqual([]);
    expect(rows(family('special-districts'), PORT_AUTHORITY)).toEqual([
      [
        'Allegheny County Port Authority',
        'special-district-other',
        1,
        true,
        'county_approx:census:155195',
      ],
    ]);
    // Courts: Snyder takes its seventh class county offices and the magisterial placeholder; the
    // state its appellate courts and the captured judicial districts' courts of common pleas.
    const snyder = 'tiger:county:42109';
    expect(rows(family('courts'), SNYDER_COUNTY)).toEqual([
      ['Snyder County Auditors', 'county-row-other', 3, false, snyder],
      ['Snyder County Commissioners', 'county-commission', 3, false, snyder],
      ['Snyder County Coroner', 'county-row-other', 1, false, snyder],
      ['Snyder County District Attorney', 'district-attorney', 1, false, snyder],
      ['Snyder County Magisterial District Judge', 'justice-of-the-peace', 1, true, snyder],
      ['Snyder County Prothonotary and Clerk of Courts', 'county-row-other', 1, false, snyder],
      [
        "Snyder County Register of Wills, Recorder of Deeds and Clerk of Orphans' Court",
        'county-row-other',
        1,
        false,
        snyder,
      ],
      ['Snyder County Sheriff', 'sheriff', 1, false, snyder],
      ['Snyder County Treasurer', 'county-treasurer', 1, false, snyder],
    ]);
    expect(
      rows(family('courts'), STATE)
        .filter((r) => r[1] === 'state-appellate-judge' || r[1] === 'trial-judge')
        .map((r) => [r[0], r[2], r[4]]),
    ).toEqual([
      ['Judge of the Commonwealth Court of Pennsylvania', 9, STATE_DISTRICT],
      [
        'Judge of the Court of Common Pleas of Allegheny County',
        43,
        'county_union:PA:court-district-5',
      ],
      [
        'Judge of the Court of Common Pleas of the Seventeenth Judicial District',
        2,
        'county_union:PA:court-district-17',
      ],
      ['Judge of the Superior Court of Pennsylvania', 15, STATE_DISTRICT],
      ['Justice of the Supreme Court of Pennsylvania', 7, STATE_DISTRICT],
    ]);
    // Party: two offices per county and party.
    expect(rows(family('party'), 'party:PA:42007:republican')).toEqual([
      [
        'Beaver County Republican Party County Committee Member',
        'party-precinct-committee',
        1,
        true,
        'county_approx:party:PA:42007:republican',
      ],
      [
        'Beaver County Republican Party Member of State Committee',
        'party-committee',
        1,
        true,
        'county_approx:party:PA:42007:republican',
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // The Governor: the 2026 primary on the third Tuesday of May per party and the general.
    const governor = officeByTitle(family('statewide'), STATE, 'Governor of Pennsylvania');
    expect(dates(family('statewide'), governor.slug)).toEqual([
      '2026-05-19 primary democratic',
      '2026-05-19 primary republican',
      '2026-11-03 general',
      '2030-05-21 primary democratic',
      '2030-05-21 primary republican',
      '2030-11-05 general',
    ]);
    // The commissioners on the 1955 cycle: 2027 only.
    const commissioners = officeByTitle(
      family('counties'),
      BERKS_COUNTY,
      'Berks County Commissioners',
    );
    expect(dates(family('counties'), commissioners.slug)).toEqual([
      '2027-05-18 primary democratic',
      '2027-05-18 primary republican',
      '2027-11-02 general',
    ]);
    // Supervisors, one seat at each municipal election; borough councils, elected in part at each
    // municipal election (8 Pa.C.S. § 811); school directors, four or five.
    const supervisors = officeByTitle(
      family('municipal'),
      KILBUCK_TOWNSHIP,
      'Kilbuck township Board of Supervisors',
    );
    expect(dates(family('municipal'), supervisors.slug)).toEqual(MUNICIPAL_YEARS);
    const boroughCouncil = officeByTitle(
      family('municipal'),
      SEWICKLEY_HEIGHTS,
      'Sewickley Heights borough Council',
    );
    expect(dates(family('municipal'), boroughCouncil.slug)).toEqual(MUNICIPAL_YEARS);
    const councilPrimary = electionsOf(family('municipal'), boroughCouncil.slug).find(
      (e) => e.election_date === '2027-05-18' && e.party === 'democratic',
    );
    expect(
      tracksOf(family('municipal'), councilPrimary?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.closes_on,
      ]),
    ).toEqual([['party_primary', '2027-02-16', '2027-03-09']]);
    const [directors] = officesOf(family('schools'), QUAKER_VALLEY);
    expect(dates(family('schools'), directors?.slug ?? '')).toEqual(MUNICIPAL_YEARS);
    // The State committee: the 2026 general primary of its party only.
    const [, stateCommittee] = officesOf(family('party'), 'party:PA:42007:republican');
    expect(dates(family('party'), stateCommittee?.slug ?? '')).toEqual([
      '2026-05-19 primary republican',
      '2030-05-21 primary republican',
    ]);
    // An unclassified special district's placeholder has no election.
    const [port] = officesOf(family('special-districts'), PORT_AUTHORITY);
    expect(dates(family('special-districts'), port?.slug ?? '')).toEqual([]);
  });

  it("the Governor's 2026 tracks", () => {
    const run = family('statewide');
    const governor = officeByTitle(run, STATE, 'Governor of Pennsylvania');
    const elections = electionsOf(run, governor.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'democratic');
    const general = elections.find((e) => e.kind === 'general');
    // § 908: 17 February to 10 March, 5 p.m.; the papers from 11 March to 1 August, a Saturday,
    // moved to 3 August (1 Pa.C.S. § 1908).
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['party_primary', '2026-02-17', '2026-03-10']]);
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['independent', '2026-03-11', '2026-08-03']]);
  });
});

describe('Pennsylvania statute pass, merged', () => {
  const LEGIS = 'https://www.legis.state.pa.us/WU01/LI/LI';
  const PALEGIS = 'https://www.palegis.us/statutes/consolidated/view-statute?txtType=HTM';

  /** The office's power rows as [power, relevance, source_url, quote], by power id. */
  function powerRows(name: Family, jurisdictionKey: string, title: string) {
    const run = family(name);
    const office = officeByTitle(run, jurisdictionKey, title);
    return run.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  }

  /** A template entry of the merged run, by key. */
  function entry(name: Family, key: string) {
    const template = family(name).template.template;
    const found = [
      ...template.statewide,
      ...template.government_types.flatMap((type) => type.offices),
    ].filter((o) => o.key === key);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
    }
    return only;
  }

  it('statewide: the State Treasurer keeps the investment policy; elected PSERS members serve unpaid', () => {
    // The Fiscal Code § 301.2 (3) and 24 Pa.C.S. § 8501(a), a member ex officio of the board (2).
    expect(powerRows('statewide', STATE, 'State Treasurer of Pennsylvania')).toEqual([
      [
        'pension-investment',
        2,
        `${LEGIS}/CT/HTM/24/00.085.001.000..HTM`,
        'The board shall be an independent administrative board and shall consist of 15 members: the Secretary of Education, ex officio; the State Treasurer, ex officio;',
      ],
      [
        'public-fund-investment',
        3,
        `${LEGIS}/US/HTM/1929/0/0176..HTM`,
        'The State Treasurer shall maintain an investment policy. The investment policy shall include provisions on general investment principles, including asset allocation, liquidity and operational cash management requirements, prohibited investment activity, investment performance review and any other item that the State Treasurer may include.',
      ],
    ]);
    // 24 Pa.C.S. § 8501(d): "shall serve without compensation".
    const annuitants = officeByTitle(
      family('statewide'),
      STATE,
      "Public School Employees' Retirement Board, member elected by the annuitants and Class DC participants receiving distributions",
    );
    expect([annuitants.pay_kind, annuitants.pay_amount_cents, annuitants.pay_period]).toEqual([
      'none',
      0,
      'year',
    ]);
  });

  it("counties: Berks County's district attorney signs every indictment", () => {
    // 16 Pa.C.S. § 14302.
    expect(powerRows('counties', BERKS_COUNTY, 'Berks County District Attorney')).toEqual([
      [
        'charging-decisions',
        3,
        `${LEGIS}/CT/HTM/16/16.HTM`,
        'The district attorney shall sign each bill of indictment and conduct in court each criminal and other prosecution, in the name of the Commonwealth or, if the Commonwealth is a party, that arises in the county for which the district attorney is elected',
      ],
    ]);
  });

  it("municipal: Kilbuck's supervisors hold the Second Class Township Code's powers from January", () => {
    expect(
      powerRows('municipal', KILBUCK_TOWNSHIP, 'Kilbuck township Board of Supervisors').map((r) => [
        r[0],
        r[1],
      ]),
    ).toEqual([
      ['building-energy-codes', 2],
      ['local-transport-funding', 2],
      ['police-jail-budget', 3],
      ['property-tax-levy', 3],
      ['public-employee-bargaining', 2],
      ['public-fund-investment', 3],
      ['public-health-programs', 2],
      ['tax-abatements', 2],
      ['water-supply-rates', 3],
      ['zoning-land-use', 3],
    ]);
    // 53 P.S. § 65403(a): a supervisor elected on 4 November 2025 serves from Monday 5 January 2026.
    const supervisors = entry('municipal', 'township-supervisors');
    expect(supervisors.term_start?.citation).toBe('53 P.S. § 65403(a)');
    expect(supervisors.term_start && termStartDate(supervisors.term_start.value, 2025)).toBe(
      '2026-01-05',
    );
    // Borough and township offices carry grounded eligibility rules, bars, and 8 Pa.C.S. § 811 council dates.
    expect(entry('municipal', 'borough-council').elected_in_part?.citation).toBe('8 Pa.C.S. § 811');
    expect(
      officeByTitle(
        family('municipal'),
        SEWICKLEY_HEIGHTS,
        'Sewickley Heights borough Council',
      ).eligibility?.map((e) => e.kind),
    ).toEqual([
      'residency',
      'registered_voter',
      'outside_employment_ban',
      'outside_employment_ban',
      'outside_employment_ban',
    ]);
    expect(
      officeByTitle(
        family('municipal'),
        KILBUCK_TOWNSHIP,
        'Kilbuck township Tax Collector',
      ).eligibility?.map((e) => e.kind),
    ).toEqual([
      'residency',
      'residency',
      'registered_voter',
      'registered_voter',
      'outside_employment_ban',
      'outside_employment_ban',
      'other',
      'other',
    ]);
  });

  it("schools: Quaker Valley's directors adopt the budget, serve unpaid and start in December", () => {
    const code = `${LEGIS}/US/HTM/1949/0/0014..HTM`;
    expect(
      powerRows(
        'schools',
        QUAKER_VALLEY,
        'Quaker Valley School District Board of School Directors',
      ).map((r) => r.slice(0, 3)),
    ).toEqual([
      ['property-tax-levy', 2, code],
      ['public-employee-bargaining', 2, code],
      ['public-fund-investment', 2, code],
      ['school-governance', 3, code],
      ['school-tax-abatements', 2, `${LEGIS}/US/HTM/1977/0/0076..HTM`],
    ]);
    // 24 P.S. § 3-321 (without pay, no maximum) and § 3-303(a): directors elected on 2 November
    // 2027 take office on the first Monday of December, 6 December 2027.
    const [board] = officesOf(family('schools'), QUAKER_VALLEY);
    expect([
      board?.pay_kind,
      board?.pay_amount_cents,
      board?.pay_period,
      board?.pay_max_cents,
      board?.pay_max_period,
    ]).toEqual(['none', 0, 'year', null, null]);
    const directors = entry('schools', 'school-directors');
    expect(directors.term_start && termStartDate(directors.term_start.value, 2027)).toBe(
      '2027-12-06',
    );
  });

  it("courts: the Seventeenth District's judges sentence and hear tenancy appeals, with no anchored year", () => {
    const title = 'Judge of the Court of Common Pleas of the Seventeenth Judicial District';
    // 42 Pa.C.S. § 9721(a) (3) and the Landlord and Tenant Act of 1951, § 513(b) (2).
    expect(powerRows('courts', STATE, title).map((r) => r.slice(0, 3))).toEqual([
      ['bail-and-sentencing', 3, `${PALEGIS}&ttl=42&div=0&chapter=97&iFrame=true`],
      ['housing-court', 2, `${LEGIS}/US/HTM/1951/0/0020..HTM`],
    ]);
    // Each judge's seat follows the judge's own term, so no source anchors a year (D-923).
    const court = officeByTitle(family('courts'), STATE, title);
    expect(electionsOf(family('courts'), court.slug)).toEqual([]);
  });

  it("party: a county committee member files the candidate's affidavit", () => {
    // Election Code § 802, then § 910(f) and (j), on every county committee member.
    const [member] = officesOf(family('party'), 'party:PA:42007:republican');
    expect(member?.title).toBe('Beaver County Republican Party County Committee Member');
    expect(member?.eligibility?.map((e) => [e.kind, e.value, e.source_url])).toEqual([
      [
        'party_member',
        'registered and enrolled as a member of the party',
        `${LEGIS}/US/HTM/1937/0/0320..HTM`,
      ],
      [
        'other',
        'not a candidate for nomination for the same office of any other party',
        `${LEGIS}/US/HTM/1937/0/0320..HTM`,
      ],
      [
        'other',
        'not a candidate for an office already held whose term does not expire in the same year',
        `${LEGIS}/US/HTM/1937/0/0320..HTM`,
      ],
    ]);
  });
});
