// Indiana's template, the folder data/templates/in/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the Election Division's calendars.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { inRules } from '@citizenrun/rules/states/in';
import { beforeAll, describe, expect, it } from 'vitest';
import { chamberEligibility } from '../expand/eligibility.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'in');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'in');
const CAPTURES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts/first',
  'special-districts/second',
  'courts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];

const STATE = 'state:IN';
const STATE_DISTRICT = 'tiger:state:18';
const HARRISON_COUNTY = 'census:190098';
const OHIO_COUNTY = 'census:207932';
const INDIANAPOLIS = 'census:207957';
const FORT_WAYNE = 'census:163465';
const GRABILL = 'census:163466';
const NORTH_TOWNSHIP = 'census:126202';
const FORT_WAYNE_SCHOOLS = 'census:212733';
const INDEPENDENCE_FIRE = 'census:245341';
const MONROE_HOSPITAL_AUTHORITY = 'census:126440';
const SOUTH_CENTRAL_SEWER = 'census:138130';
const LAWRENCEBURG = 'census:163499';
const LAKE_DEMOCRATIC = 'party:IN:18089:democratic';
const LAKE_REPUBLICAN = 'party:IN:18089:republican';

type Row = [string, string, number, boolean];
type ElectionRow = [string, string, string | null];

const runs = new Map<Capture, { units: PilotUnits; run: PilotRun }>();

function capture(name: Capture): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found.run;
}

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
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

// The window runs from 400 days before 15 January 2026 to 1,095 days after it (2024-12-11 to
// 2029-01-14). The primary is the first Tuesday after the first Monday in May (IC 3-10-1-3):
// 5 May 2026, 2 May 2028; the general the first Tuesday after the first Monday in November
// (IC 3-10-2-1): 3 November 2026, 7 November 2028; the municipal primary and election of 2027 fall
// on 4 May and 2 November (the 2027 calendar brochure).
const ELECTED_2026: ElectionRow[] = [
  ['2026-05-05', 'primary', 'democratic'],
  ['2026-05-05', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
const ELECTED_2027: ElectionRow[] = [
  ['2027-05-04', 'primary', 'democratic'],
  ['2027-05-04', 'primary', 'republican'],
  ['2027-11-02', 'general', null],
];

beforeAll(async () => {
  for (const name of CAPTURES) {
    const units = await loadPilotUnits(join(FIXTURE, name));
    const run = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: inRules,
      units,
      today: TODAY,
      now: NOW,
    });
    runs.set(name, { units, run });
  }
}, 240_000);

describe('Indiana merged template', () => {
  it('the merged template validates with the registered module', async () => {
    expect(rulesFor('IN')).toBe(inRules);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'IN',
      officeTypeIds,
      powerIds,
      rules: inRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => e.path)).toEqual([]);
  });

  it('the statewide offices and their schedules', () => {
    const run = capture('statewide');
    const governor = officeByTitle(run, STATE, 'Governor of Indiana');
    expect([governor.office_type_id, governor.seats, governor.district_key]).toEqual([
      'governor',
      1,
      STATE_DISTRICT,
    ]);
    expect(datesOf(run, STATE, 'Governor of Indiana')).toEqual([
      ['2028-05-02', 'primary', 'democratic'],
      ['2028-05-02', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    // A state convention nominates the Secretary of State (IC 3-8-4-2): the general only, with the
    // independent petition and the write-in declaration.
    expect(datesOf(run, STATE, 'Indiana Secretary of State')).toEqual([
      ['2026-11-03', 'general', null],
    ]);
    const [general] = electionsOf(
      run,
      officeByTitle(run, STATE, 'Indiana Secretary of State').slug,
    );
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', '2026-07-15', '12:00'],
      ['write_in', '2026-07-06', '12:00'],
    ]);
  });

  it('a county gets its row officers, and Harrison County its own board and council', () => {
    const run = capture('counties');
    expect(rows(run, HARRISON_COUNTY)).toEqual([
      ['Harrison County Assessor', 'county-assessor', 1, false],
      ['Harrison County Auditor', 'county-clerk', 1, false],
      ['Harrison County Board of Commissioners', 'county-executive', 3, false],
      ['Harrison County Clerk of the Circuit Court', 'county-row-other', 1, false],
      ['Harrison County Coroner', 'county-row-other', 1, false],
      ['Harrison County Council, At Large', 'county-commission', 3, false],
      ['Harrison County Council, District 1', 'county-commission', 1, false],
      ['Harrison County Council, District 2', 'county-commission', 1, false],
      ['Harrison County Council, District 3', 'county-commission', 1, false],
      ['Harrison County Council, District 4', 'county-commission', 1, false],
      ['Harrison County Prosecuting Attorney', 'district-attorney', 1, false],
      ['Harrison County Recorder', 'county-row-other', 1, false],
      ['Harrison County Sheriff', 'sheriff', 1, false],
      ['Harrison County Surveyor', 'county-row-other', 1, false],
      ['Harrison County Treasurer', 'county-treasurer', 1, false],
    ]);
    expect(datesOf(run, HARRISON_COUNTY, 'Harrison County Sheriff')).toEqual(ELECTED_2026);
    // Ohio County: the placeholder board and council (no source gives their sizes), and no
    // prosecuting attorney of its own: it shares Dearborn's.
    expect(rows(run, OHIO_COUNTY).filter((r) => r[3])).toEqual([
      ['Ohio County Board of Commissioners', 'county-executive', 1, true],
      ['Ohio County Council', 'county-commission', 1, true],
    ]);
    expect(rows(run, OHIO_COUNTY).some((r) => r[1] === 'district-attorney')).toBe(false);
  });

  it('Marion County and Indianapolis take the consolidated offices', () => {
    const run = capture('municipal');
    const indianapolis = rows(run, INDIANAPOLIS);
    // The mayor, the City-County Council's 25 districts and Marion County's nine officers.
    expect(indianapolis).toHaveLength(35);
    expect(indianapolis.filter((r) => r[1] === 'city-council')).toHaveLength(25);
    expect(indianapolis.filter((r) => r[0].startsWith('Marion County ')).map((r) => r[0])).toEqual([
      'Marion County Assessor',
      'Marion County Auditor',
      'Marion County Clerk of the Circuit Court',
      'Marion County Coroner',
      'Marion County Prosecuting Attorney',
      'Marion County Recorder',
      'Marion County Sheriff',
      'Marion County Surveyor',
      'Marion County Treasurer',
    ]);
    expect(indianapolis.some((r) => r[3])).toBe(false);
    expect(datesOf(run, INDIANAPOLIS, 'Indianapolis Mayor')).toEqual(ELECTED_2027);
    expect(datesOf(run, INDIANAPOLIS, 'Marion County Sheriff')).toEqual(ELECTED_2026);
  });

  it('a city, a small town and a township', () => {
    const run = capture('municipal');
    expect(rows(run, FORT_WAYNE)).toEqual([
      ['Fort Wayne city Clerk or Clerk-Treasurer', 'city-officer', 1, false],
      ['Fort Wayne city Common Council', 'city-council', 1, false],
      ['Fort Wayne city Mayor', 'mayor', 1, false],
    ]);
    expect(datesOf(run, FORT_WAYNE, 'Fort Wayne city Common Council')).toEqual(ELECTED_2027);
    // Grabill (under 3,500 outside Marion County) adopted a primary ordinance (IC 3-8-5-2) and
    // uses a staggered split cycle across even (2026/2030) and municipal (2027) years.
    expect(datesOf(run, GRABILL, 'Grabill town Council')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2027,
    ]);
    expect(rows(run, NORTH_TOWNSHIP)).toEqual([
      ['North township Board', 'township-board', 3, false],
      ['North township Trustee', 'township-officer', 1, false],
    ]);
    expect(datesOf(run, NORTH_TOWNSHIP, 'North township Trustee')).toEqual(ELECTED_2026);
  });

  it('a school corporation gets its placeholder board', () => {
    const run = capture('schools');
    expect(rows(run, FORT_WAYNE_SCHOOLS)).toEqual([
      ['Fort Wayne Community Schools School Board', 'school-board', 1, false],
    ]);
    expect(datesOf(run, FORT_WAYNE_SCHOOLS, 'Fort Wayne Community Schools School Board')).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('an appointed or unproven regional district gets no office while elected-order districts stay open', () => {
    const run = capture('special-districts/first');
    // Fire protection districts (IC 36-8-11), hospital authorities, and IC 13-26 regional sewer
    // districts without a verified elected order get no elected offices.
    expect(officesOf(run, INDEPENDENCE_FIRE)).toEqual([]);
    expect(officesOf(run, MONROE_HOSPITAL_AUTHORITY)).toEqual([]);
    expect(officesOf(run, SOUTH_CENTRAL_SEWER)).toEqual([]);
  });

  it('marks Gary, Muncie, and Greencastle school boards as appointed and excludes non-elected special districts', () => {
    const schoolsRun = capture('schools');
    const schoolTypes = schoolsRun.template.template.government_types.filter(
      (g) => g.kind === 'school_district',
    );
    expect(schoolTypes.filter((g) => !g.elected.value).map((g) => g.key)).toEqual([
      'gary-community-school-corporation',
      'muncie-community-schools',
      'greencastle-community-school-corporation',
    ]);

    const sdRun = capture('special-districts/first');
    const sdKeys = sdRun.template.template.special_districts.map((b) => b.key);
    expect(sdKeys).toContain('regional-water-sewer-waste-district');
    expect(sdKeys).toContain('new-harmony-bridge-authority');
    expect(sdKeys).toContain('park-and-recreation-district');
    expect(sdKeys).toContain('port-authority');
    expect(sdKeys).toContain('metropolitan-planning-organization');

    // Lake of the Woods and Gnaw Bone (elected-order IC 13-26 districts) are not excluded.
    const regionalBlock = sdRun.template.template.special_districts.find(
      (b) => b.key === 'regional-water-sewer-waste-district',
    );
    const regionalPattern = new RegExp(regionalBlock?.classifier.name_patterns[0] ?? '', 'iu');
    expect(regionalPattern.test('South Central Regional Sewer District')).toBe(true);
    expect(regionalPattern.test('Gnaw Bone Regional Sewer District')).toBe(false);
    expect(regionalPattern.test('Lake of the Woods Regional Sewer District')).toBe(false);
  });

  it('the courts on their unions, the cities and the state', () => {
    const run = capture('courts');
    const circuit = officeByTitle(run, STATE, 'Judge, Dearborn and Ohio Circuit Court');
    expect([circuit.office_type_id, circuit.district_key]).toEqual([
      'trial-judge',
      'county_union:IN:court-circuit-dearborn-ohio',
    ]);
    expect(rows(run, LAWRENCEBURG).filter((r) => r[1] === 'trial-judge')).toEqual([
      ['Judge, Lawrenceburg City Court', 'trial-judge', 1, false],
    ]);
    expect(datesOf(run, LAWRENCEBURG, 'Judge, Lawrenceburg City Court')).toEqual(ELECTED_2027);
    // The Court of Appeals' Fourth District: three judges, retention statewide on 3 November 2026.
    // Each judge files the statement that asks for the question by noon 15 July (IC 33-24-2-2,
    // IC 33-25-2-2; the 2026 calendar). The wave read no statement, so this line expected no track
    // before the statute pass.
    const appeals = officeByTitle(
      run,
      STATE,
      'Judge, Court of Appeals of Indiana, Fourth District',
    );
    expect([appeals.office_type_id, appeals.seats]).toEqual(['state-appellate-judge', 3]);
    const [retention, ...more] = electionsOf(run, appeals.slug);
    expect(more).toEqual([]);
    expect([retention?.election_date, retention?.kind]).toEqual(['2026-11-03', 'retention']);
    expect(
      tracksOf(run, retention?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([['incumbent', '2026-07-15', '12:00', 'the Indiana Secretary of State']]);
  });

  it('precinct committees per county and party', () => {
    const run = capture('party');
    expect(rows(run, LAKE_DEMOCRATIC)).toEqual([
      ['Lake County Democratic Party Precinct Committeeman', 'party-precinct-committee', 1, true],
    ]);
    expect(rows(run, LAKE_REPUBLICAN)).toEqual([
      ['Lake County Republican Party Precinct Committeeman', 'party-precinct-committee', 1, true],
    ]);
    // Democratic committeemen in 2026, Republican in 2028 (the 2026 Candidate Guide).
    expect(
      datesOf(run, LAKE_DEMOCRATIC, 'Lake County Democratic Party Precinct Committeeman'),
    ).toEqual([['2026-05-05', 'primary', 'democratic']]);
    expect(
      datesOf(run, LAKE_REPUBLICAN, 'Lake County Republican Party Precinct Committeeman'),
    ).toEqual([['2028-05-02', 'primary', 'republican']]);
    // Lake County is on Central time: the declaration still closes on the local date, at noon.
    const [primary] = electionsOf(
      run,
      officeByTitle(run, LAKE_DEMOCRATIC, 'Lake County Democratic Party Precinct Committeeman')
        .slug,
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2026-01-07', '2026-02-06', '12:00']]);
  });

  it('every run passes the deadlines check', () => {
    for (const name of CAPTURES) {
      expect(
        capture(name).deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed,
        name,
      ).toBe(true);
    }
  });
});

// The statute pass on the merged template (D-942, D-950): one value each family wrote into its
// fragment, read on the merged expansion of the runs above. The special-districts family changed no
// fragment (no Indiana district board is elected), so it has no case here.
describe('Indiana statute pass, merged', () => {
  const SBOA = 'https://www.in.gov/sboa';
  const COURTS = 'https://www.in.gov/courts';

  function powerRows(run: PilotRun, jurisdictionKey: string, title: string) {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote]);
  }

  function governmentEntry(run: PilotRun, typeKey: string, key: string) {
    const entry = run.template.template.government_types
      .find((type) => type.key === typeKey)
      ?.offices.find((o) => o.key === key);
    if (entry === undefined) {
      throw new Error(`no entry ${key} of ${typeKey}`);
    }
    return entry;
  }

  it('statewide: the Secretary of State audits by rule, and senators live in their district', () => {
    // IC 3-12-13-7, as the 2026 Election Administrator's Manual states it: relevance 2, since the
    // county election boards conduct the audits. The row carries the entry's quote and page.
    const run = capture('statewide');
    expect(powerRows(run, STATE, 'Indiana Secretary of State')).toEqual([
      [
        'election-administration',
        2,
        'https://www.in.gov/sos/elections/files/2026-Election-Administrators-Manual.FINAL.pdf',
        'The Secretary of State shall adopt an order that determines the elections that are subject to a PEA and rules necessary to implement and administer PEA.',
      ],
    ]);
    // IC 3-8-1-13's two residency requirements are two rows since the pass.
    const residency = chamberEligibility(run.template, 'state-senate', 'state:IN|state-senate')
      ?.filter((e) => e.kind === 'residency')
      .map((e) => e.value);
    expect(residency).toEqual([
      'resided in Indiana for at least two years before the election',
      'resided in the senate district for at least one year before the election',
    ]);
  });

  it("counties: Harrison County's sheriff keeps the jail", () => {
    const run = capture('counties');
    expect(powerRows(run, HARRISON_COUNTY, 'Harrison County Sheriff')).toEqual([
      [
        'jail-and-patrol',
        3,
        `${SBOA}/political-subdivisions/counties/sheriff`,
        "The Sheriff's Department provides peace and court security, jail operations, criminal investigations, apprehension of persons charged with criminal activity, and serves warrants and other court documents.",
      ],
    ]);
  });

  it("municipal: North township's board levies, and its trustee's term starts on 1 January", () => {
    const run = capture('municipal');
    expect(
      powerRows(run, NORTH_TOWNSHIP, 'North township Board').map((row) => row.slice(0, 3)),
    ).toEqual([
      ['property-tax-levy', 3, `${SBOA}/files/TWPCH-05-2021.pdf`],
      ['public-employee-bargaining', 3, `${SBOA}/files/TWPCH-02-2021.pdf`],
    ]);
    // IC 3-10-2-13 and IC 36-6-4-2: the trustee elected in November 2026 takes office on
    // 1 January 2027.
    const termStart = governmentEntry(run, 'township', 'township-trustee').term_start;
    expect(termStart?.citation).toBe('IC 3-10-2-13; IC 36-6-4-2');
    expect(termStart && termStartDate(termStart.value, 2026)).toBe('2027-01-01');
  });

  it("schools: a school board's term starts on 1 January after the election", () => {
    const run = capture('schools');
    const termStart = governmentEntry(run, 'school-corporation', 'school-board').term_start;
    expect(termStart?.value).toEqual({ month: 1, day: 1, nth_weekday: null, year_offset: 1 });
    expect(termStart?.citation).toBe('IC 3-5-4-11; IC 20-23-4-30');
    expect(termStart && termStartDate(termStart.value, 2028)).toBe('2029-01-01');
  });

  it('courts: the circuit judge sentences and hears evictions; the Tax Court judge files a statement', () => {
    const run = capture('courts');
    expect(powerRows(run, STATE, 'Judge, Dearborn and Ohio Circuit Court')).toEqual([
      [
        'bail-and-sentencing',
        3,
        `${COURTS}/files/in-court-structure-chart.txt`,
        'Trial courts have jurisdiction in all civil and criminal cases and appellate jurisdiction over city and town courts.',
      ],
      [
        'housing-court',
        2,
        `${COURTS}/files/small-claims-manual.pdf`,
        'Landlord and tenant disputes, if the rent due at the time of filing is Ten Thousand dollars ($10,000.00) or less.',
      ],
    ]);
    const tax = officeByTitle(run, STATE, 'Judge, Indiana Tax Court');
    const [retention, ...more] = electionsOf(run, tax.slug);
    expect(more).toEqual([]);
    expect([retention?.election_date, retention?.kind]).toEqual(['2026-11-03', 'retention']);
    expect(
      tracksOf(run, retention?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.where_to_file,
      ]),
    ).toEqual([['incumbent', '2026-07-15', 'the Indiana Secretary of State']]);
  });

  it('party: a precinct committeeman has no term start, and state party rules qualify him', () => {
    // The party family found no text fixing a committeeman's term start (D-942); its one entry row
    // is IC 3-8-1-32, as the 2026 Candidate Guide quotes it.
    const run = capture('party');
    for (const entry of run.template.template.party_committee.offices) {
      expect(entry.term_start, entry.key).toBeNull();
    }
    const office = officeByTitle(
      run,
      LAKE_DEMOCRATIC,
      'Lake County Democratic Party Precinct Committeeman',
    );
    expect(
      (office.eligibility ?? []).filter((e) => e.kind === 'party_member').map((e) => e.source_url),
    ).toEqual(['https://www.in.gov/dA/1eada35c3e/2026-Candidate-Guide.FINAL.pdf?language_id=1']);
  });
});
