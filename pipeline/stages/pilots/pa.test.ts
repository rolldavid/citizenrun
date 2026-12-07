// Pennsylvania's template, the folder data/templates/pa/ merged from its family fragments, expanded
// in process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over one saved unit of each family, from the family packages' own captures. Every expected value
// below is written by hand from the fragments, the captures' rows, the cited sections and the
// Pennsylvania rules module's schedules.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { paRules } from '@citizenrun/rules/states/pa';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'pa');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'pa');
/** Each family's saved units, by the family package's folder. */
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
        false,
        'county_approx:party:PA:42007:republican',
      ],
      [
        'Beaver County Republican Party Member of State Committee',
        'party-committee',
        1,
        false,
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
    // Supervisors, one seat at each municipal election; school directors, four or five.
    const supervisors = officeByTitle(
      family('municipal'),
      KILBUCK_TOWNSHIP,
      'Kilbuck township Board of Supervisors',
    );
    expect(dates(family('municipal'), supervisors.slug)).toEqual(MUNICIPAL_YEARS);
    const [directors] = officesOf(family('schools'), QUAKER_VALLEY);
    expect(dates(family('schools'), directors?.slug ?? '')).toEqual(MUNICIPAL_YEARS);
    // The State committee: the 2026 general primary of its party only.
    const [, stateCommittee] = officesOf(family('party'), 'party:PA:42007:republican');
    expect(dates(family('party'), stateCommittee?.slug ?? '')).toEqual([
      '2026-05-19 primary republican',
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
