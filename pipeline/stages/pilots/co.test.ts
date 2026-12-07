// Colorado's template, the folder data/templates/co/ merged from its family fragments, expanded in
// process with the module composed from its family parts (PIPE-state-unit; D-950): over each
// family's own saved units. Every expected value below is written by hand from the fragments, the
// captures' listing rows, the cited sections and the Colorado rules module's schedules.
import { join } from 'node:path';
import { coRules } from '@citizenrun/rules/states/co';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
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
    expect(dates(run, GILPIN_COUNTY, 'Gilpin County Sheriff')).toEqual(COUNTY_2026);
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
        true,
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
    // A housing authority no block classifies: the placeholder office.
    expect(rows(run, EADS_HOUSING)).toEqual([
      ['Eads Housing Authority', 'special-district-other', 1, true, 'county_approx:census:123914'],
    ]);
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
