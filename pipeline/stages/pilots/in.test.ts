// Indiana's template, the folder data/templates/in/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the Election Division's calendars.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { inRules } from '@citizenrun/rules/states/in';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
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
      ['Fort Wayne city Common Council', 'city-council', 1, true],
      ['Fort Wayne city Mayor', 'mayor', 1, false],
    ]);
    expect(datesOf(run, FORT_WAYNE, 'Fort Wayne city Common Council')).toEqual(ELECTED_2027);
    // A town under 3,500 outside Marion County: the general only (IC 3-8-5-2).
    expect(datesOf(run, GRABILL, 'Grabill town Council')).toEqual([
      ['2027-11-02', 'general', null],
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
      ['Fort Wayne Community Schools School Board', 'school-board', 1, true],
    ]);
    expect(datesOf(run, FORT_WAYNE_SCHOOLS, 'Fort Wayne Community Schools School Board')).toEqual(
      [],
    );
  });

  it('an appointed district gets no office and an unclassified one a placeholder', () => {
    const run = capture('special-districts/first');
    // Fire protection districts (IC 36-8-11) and hospital authorities: appointed boards.
    expect(officesOf(run, INDEPENDENCE_FIRE)).toEqual([]);
    expect(officesOf(run, MONROE_HOSPITAL_AUTHORITY)).toEqual([]);
    // A regional sewer district's order chooses its board (IC 13-26-4-2, -3): the placeholder.
    expect(rows(run, SOUTH_CENTRAL_SEWER)).toEqual([
      ['South Central Regional Sewer District', 'special-district-other', 1, true],
    ]);
    expect(
      officeByTitle(run, SOUTH_CENTRAL_SEWER, 'South Central Regional Sewer District').district_key,
    ).toBe(`county_approx:${SOUTH_CENTRAL_SEWER}`);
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
    // The Court of Appeals' Fourth District: three judges, retention statewide on 3 November 2026,
    // with no filing track.
    const appeals = officeByTitle(
      run,
      STATE,
      'Judge, Court of Appeals of Indiana, Fourth District',
    );
    expect([appeals.office_type_id, appeals.seats]).toEqual(['state-appellate-judge', 3]);
    const [retention, ...more] = electionsOf(run, appeals.slug);
    expect(more).toEqual([]);
    expect([retention?.election_date, retention?.kind]).toEqual(['2026-11-03', 'retention']);
    expect(tracksOf(run, retention?.source_key ?? '')).toEqual([]);
  });

  it('precinct committees per county and party', () => {
    const run = capture('party');
    expect(rows(run, LAKE_DEMOCRATIC)).toEqual([
      ['Lake County Democratic Party Precinct Committeeman', 'party-precinct-committee', 1, false],
    ]);
    expect(rows(run, LAKE_REPUBLICAN)).toEqual([
      ['Lake County Republican Party Precinct Committeeman', 'party-precinct-committee', 1, false],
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
