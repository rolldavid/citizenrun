// Mississippi's template, the folder data/templates/ms/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the published calendars.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { msRules } from '@citizenrun/rules/states/ms';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

// The window runs from 400 days before 4 December 2026 (30 October 2025) to 1,095 days after it
// (3 December 2029).
const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ms');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ms');
const CAPTURES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];

const STATE = 'state:MS';
const HINDS_COUNTY = 'census:129264';
const ISSAQUENA_COUNTY = 'census:168571';
const DESOTO_COUNTY = 'census:168566';
const JACKSON_CITY = 'census:129295';
const HOLMES_CONSOLIDATED = 'census:249529';
const JACKSON_PUBLIC = 'census:210488';
const HINDS_CC = 'census:180295';
const MISSISSIPPI_LEVEE = 'census:150223';
const BOVINA_FIRE = 'census:198953';
const MURPHY_BAYOU_DRAINAGE = 'census:150224';
const HINDS_DEMOCRATIC = 'party:MS:28049:democratic';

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

/** Each election of the office with its tracks: track, opening day, closing day. */
function tracksByElection(run: PilotRun, jurisdictionKey: string, title: string) {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
    tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on]),
  ]);
}

// The 2027 cycle (23-15-191: the first primary on the first Tuesday after the first Monday of
// August, the second four weeks after from 2025; Const. art. 12, sec. 252: the general).
const COUNTY_2027: ElectionRow[] = [
  ['2027-08-03', 'primary', 'democratic'],
  ['2027-08-03', 'primary', 'republican'],
  ['2027-08-31', 'primary_runoff', 'democratic'],
  ['2027-08-31', 'primary_runoff', 'republican'],
  ['2027-11-02', 'general', null],
];
// The statewide officers add the general runoff four weeks after (Const. sec. 140; Laws 2025, HB 291).
const STATE_2027: ElectionRow[] = [...COUNTY_2027, ['2027-11-30', 'general_runoff', null]];
// Judges and the election commissioners: a general and a runoff four weeks after.
const nonpartisan = (general: string, runoff: string): ElectionRow[] => [
  [general, 'general', null],
  [runoff, 'general_runoff', null],
];

/** The officers every county elects (the counties fragment) and the justice court placeholder. */
function countyRows(county: string): Row[] {
  const out: Row[] = [
    [`${county} Chancery Clerk`, 'county-row-other', 1, false],
    [`${county} Circuit Clerk`, 'county-row-other', 1, false],
    [`${county} Coroner`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Surveyor`, 'county-row-other', 1, false],
    [`${county} Tax Assessor`, 'county-assessor', 1, false],
    // Art. 6, sec. 171 leaves the number of justice court judges to each county: the courts
    // fragment's placeholder entry, the only entry of its type.
    [`${county} Justice Court Judge`, 'justice-of-the-peace', 1, true],
  ];
  for (let n = 1; n <= 5; n++) {
    out.push([
      `${county} Board of Supervisors, District ${String(n)}`,
      'county-commission',
      1,
      false,
    ]);
    out.push([`${county} Election Commissioner, District ${String(n)}`, 'county-clerk', 1, false]);
  }
  return out.sort(byTitle);
}

beforeAll(async () => {
  for (const name of CAPTURES) {
    const units = await loadPilotUnits(join(FIXTURE, name));
    runs.set(name, {
      units,
      run: await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: msRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    });
  }
}, 240_000);

describe('Mississippi, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'MS',
      officeTypeIds,
      powerIds,
      rules: msRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'MS',
      'Mississippi',
      'ms',
    ]);
    // The statewide family's 15 entries (eight executive officers, three Public Service and three
    // Transportation Commissioners, the retirement system's elected trustees) and the courts
    // family's 56 (three Supreme Court and five Court of Appeals districts, 23 circuit and 25
    // chancery entries).
    expect(template.statewide).toHaveLength(15 + 56);
    expect(
      template.legislature.map((c) => [
        c.office_type,
        c.schedule,
        c.track_set,
        c.district_groups.map((g) => [g.group, g.every, g.first]),
      ]),
    ).toEqual([
      ['state-senate', 'ms_legislature', 'ms_partisan', [['A', 4, 2023]]],
      ['state-house', 'ms_legislature', 'ms_partisan', [['A', 4, 2023]]],
    ]);
    expect([template.federal.us_house.schedule, template.federal.us_senate.schedule]).toEqual([
      'ms_federal',
      'ms_federal',
    ]);
    // The county type: the counties family's 13 entries and the courts family's 11 (the justice
    // court placeholder and ten county court entries); the municipal type's 2; the school types.
    expect(template.government_types.map((t) => [t.key, t.kind, t.offices.length])).toEqual([
      ['county', 'county', 24],
      ['municipality', 'city', 2],
      ['school-district', 'school_district', 4],
      ['community-college-district', 'school_district', 0],
    ]);
    const placeholders = template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.placeholder === true)
      .map((o) => [o.key, o.office_type, o.seats.count, o.body_size]);
    expect(placeholders).toEqual([
      // The county type's entries first: the counties family's, then the courts family's.
      ['constables', 'county-row-other', null, null],
      ['justice-court-judge', 'justice-of-the-peace', null, null],
      ['municipal-governing-board', 'city-council', null, null],
    ]);
    expect(template.county_pay).toBe('mixed');
    expect([...template.parties_with_primaries].sort()).toEqual(['democratic', 'republican']);
    expect([template.party_committee.unit, template.party_committee.parties]).toEqual([
      'county',
      ['democratic', 'republican'],
    ]);
    // The courts' county unions: 3 Supreme Court, 5 Court of Appeals, 22 circuit, 18 chancery
    // districts and the four chancery subdistricts of Districts 7 and 9.
    expect(template.county_sets).toHaveLength(52);
    expect(
      template.special_districts.map((b) => [b.key, b.elected.value, b.offices.length]),
    ).toEqual([
      ['fire-protection-district', false, 0],
      ['mississippi-levee-district', true, 5],
      ['yazoo-mississippi-delta-levee-district', true, 10],
      ['soil-water-conservation-district', false, 0],
      ['housing-authority', false, 0],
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
    const exported = new Set([...msRules.schedules, ...msRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    for (const id of exported) {
      expect(named.has(id), id).toBe(true);
    }
    // The registered module is the one composed here.
    expect(rulesFor('MS')).toBe(msRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the officers of art. 5 and the commissioners of the three Supreme Court districts.
    expect(rows(capture('statewide'), STATE)).toEqual(
      (
        [
          ['Governor of Mississippi', 'governor', 1, false],
          ['Lieutenant Governor of Mississippi', 'statewide-executive-other', 1, false],
          ['Mississippi Attorney General', 'attorney-general', 1, false],
          [
            'Mississippi Commissioner of Agriculture and Commerce',
            'statewide-executive-other',
            1,
            false,
          ],
          ['Mississippi Commissioner of Insurance', 'insurance-commissioner', 1, false],
          ['Mississippi Secretary of State', 'secretary-of-state', 1, false],
          ['Mississippi State Auditor', 'statewide-executive-other', 1, false],
          ['Mississippi State Treasurer', 'state-treasurer', 1, false],
          [
            "Public Employees' Retirement System Board of Trustees, members elected by the members of the system",
            'pension-board',
            8,
            false,
          ],
          ['Public Service Commissioner, Central District', 'utility-commission', 1, false],
          ['Public Service Commissioner, Northern District', 'utility-commission', 1, false],
          ['Public Service Commissioner, Southern District', 'utility-commission', 1, false],
          ['Transportation Commissioner, Central District', 'statewide-executive-other', 1, false],
          ['Transportation Commissioner, Northern District', 'statewide-executive-other', 1, false],
          ['Transportation Commissioner, Southern District', 'statewide-executive-other', 1, false],
        ] as Row[]
      ).sort(byTitle),
    );
    // Counties: a county with no county court; the constables' placeholder entry gives no office
    // while the chancery and circuit clerks, coroner and surveyor are county-row-other too (PIPE-
    // expand step 2).
    expect(rows(capture('counties'), ISSAQUENA_COUNTY)).toEqual(countyRows('Issaquena County'));
    // Hinds County adds its county court's three judges (9-9-15(1)).
    expect(rows(capture('counties'), HINDS_COUNTY)).toEqual(
      [
        ...countyRows('Hinds County'),
        ['Judge of the County Court of Hinds County', 'trial-judge', 3, false] as Row,
      ].sort(byTitle),
    );
    // Municipal: the mayor and the board's placeholder (21-3-7, 21-8-7(4)).
    expect(rows(capture('municipal'), JACKSON_CITY)).toEqual([
      ['Jackson city Board of Aldermen or Council', 'city-council', 1, true],
      ['Jackson city Mayor', 'mayor', 1, false],
    ]);
    // Schools: Holmes County's consolidated district elects its board by five districts (37-5-7(4)).
    expect(rows(capture('schools'), HOLMES_CONSOLIDATED)).toEqual(
      [1, 2, 3, 4, 5].map((n): Row => [
        `Holmes County Consolidated School District Board of Education, District ${String(n)}`,
        'school-board',
        1,
        false,
      ]),
    );
    // Special districts: Art. 11, sec. 229's levee commissioners by county.
    const levee = (county: string, seats: number): Row => [
      `Mississippi River Levee District Commissioner, ${county} County`,
      'water-district-board',
      seats,
      false,
    ];
    expect(rows(capture('special-districts'), MISSISSIPPI_LEVEE)).toEqual([
      levee('Bolivar', 2),
      levee('Humphreys', 1),
      levee('Issaquena', 1),
      levee('Sharkey', 1),
      levee('Washington', 2),
    ]);
    // Courts: DeSoto County's officers and its county court's two judges (9-9-18.5(1)).
    expect(rows(capture('courts'), DESOTO_COUNTY)).toEqual(
      [
        ...countyRows('DeSoto County'),
        ['Judge of the County Court of DeSoto County', 'trial-judge', 2, false] as Row,
      ].sort(byTitle),
    );
    const supreme = officeByTitle(
      capture('courts'),
      STATE,
      'Justice of the Supreme Court of Mississippi, Second District',
    );
    expect([
      supreme.office_type_id,
      supreme.seats,
      supreme.term_years,
      supreme.district_key,
    ]).toEqual(['state-appellate-judge', 3, 8, 'county_union:MS:court-supreme-district-2']);
    // Party: each county party's executive committee, its size the party's own (23-15-1053).
    expect(
      officesOf(capture('party'), HINDS_DEMOCRATIC).map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.term_years,
        o.party_selection,
        o.district_key,
      ]),
    ).toEqual([
      [
        'Hinds County Democratic Party Executive Committee Member',
        'party-committee',
        1,
        null,
        'party_meeting',
        `county_approx:${HINDS_DEMOCRATIC}`,
      ],
    ]);
  });

  it('units with no elected board', () => {
    // A municipal separate district's trustees are chosen by the city (37-7-203(1)): the unit
    // placeholder, with no election.
    const schools = capture('schools');
    expect(rows(schools, JACKSON_PUBLIC)).toEqual([
      ['Jackson Public School District', 'school-board', 1, true],
    ]);
    expect(
      electionsOf(
        schools,
        officeByTitle(schools, JACKSON_PUBLIC, 'Jackson Public School District').slug,
      ),
    ).toEqual([]);
    // Community college trustees are chosen by the boards of supervisors (37-29-65(6)).
    expect(officesOf(schools, HINDS_CC)).toEqual([]);
    // A fire protection district's commissioners are appointed (19-5-167(1)); a drainage district's
    // act was not read, so it takes the placeholder.
    const districts = capture('special-districts');
    expect(officesOf(districts, BOVINA_FIRE)).toEqual([]);
    expect(rows(districts, MURPHY_BAYOU_DRAINAGE)).toEqual([
      ['Murphy Bayou Drainage District', 'special-district-other', 1, true],
    ]);
  });

  it('elections follow the schedules', () => {
    // Statewide officers: 2027 and every fourth year (23-15-193(1)).
    const statewide = capture('statewide');
    expect(datesOf(statewide, STATE, 'Governor of Mississippi')).toEqual(STATE_2027);
    // The state calendar opens qualifying January 4. Section 23-15-299 sets the deadline.
    expect(tracksByElection(statewide, STATE, 'Governor of Mississippi')[1]).toEqual([
      '2027-08-03',
      'primary',
      'republican',
      [['party_primary', '2027-01-04', '2027-02-01']],
    ]);
    // County officers in 2027; the election commissioners of Districts Two and Four in 2027, One,
    // Three and Five in 2028 (23-15-213(2), (4)).
    const counties = capture('counties');
    expect(datesOf(counties, HINDS_COUNTY, 'Hinds County Sheriff')).toEqual(COUNTY_2027);
    expect(
      datesOf(counties, HINDS_COUNTY, 'Hinds County Election Commissioner, District 2'),
    ).toEqual(nonpartisan('2027-11-02', '2027-11-30'));
    expect(
      datesOf(counties, HINDS_COUNTY, 'Hinds County Election Commissioner, District 5'),
    ).toEqual(nonpartisan('2028-11-07', '2028-12-05'));
    // The sheriff's independent petition and the commissioners' petition are due February 1, 2027.
    expect(tracksByElection(counties, HINDS_COUNTY, 'Hinds County Sheriff')[4]).toEqual([
      '2027-11-02',
      'general',
      null,
      [['independent', '2027-01-04', '2027-02-01']],
    ]);
    expect(
      tracksByElection(counties, HINDS_COUNTY, 'Hinds County Election Commissioner, District 4')[0],
    ).toEqual(['2027-11-02', 'general', null, [['nonpartisan', null, '2027-02-01']]]);
    // Justice court judges in 2027 on the nonpartisan ballot; January 1, 2027 is a Friday, a
    // holiday, so filing opens on Monday, January 4 (23-15-977).
    expect(tracksByElection(counties, HINDS_COUNTY, 'Hinds County Justice Court Judge')).toEqual([
      ['2027-11-02', 'general', null, [['nonpartisan', '2027-01-04', '2027-02-01']]],
      ['2027-11-30', 'general_runoff', null, []],
    ]);
    // County courts with the circuit judges: 2026 (9-9-5); February 1, 2026 was a Sunday.
    expect(
      tracksByElection(counties, HINDS_COUNTY, 'Judge of the County Court of Hinds County'),
    ).toEqual([
      ['2026-11-03', 'general', null, [['nonpartisan', '2026-01-02', '2026-02-02']]],
      ['2026-12-01', 'general_runoff', null, []],
      ['2030-11-05', 'general', null, [['nonpartisan', '2030-01-02', '2030-02-01']]],
      ['2030-12-03', 'general_runoff', null, []],
    ]);
    // Municipal: the regular 2029 cycle (23-15-171(1), 23-15-173(1)); sixty days before the first
    // primary is Friday, February 2, 2029 (23-15-309(1)).
    const municipal = capture('municipal');
    expect(tracksByElection(municipal, JACKSON_CITY, 'Jackson city Mayor')).toEqual([
      ['2029-04-03', 'primary', 'democratic', [['party_primary', null, '2029-02-02']]],
      ['2029-04-03', 'primary', 'republican', [['party_primary', null, '2029-02-02']]],
      ['2029-04-24', 'primary_runoff', 'democratic', []],
      ['2029-04-24', 'primary_runoff', 'republican', []],
      ['2029-06-05', 'general', null, [['independent', null, '2029-02-02']]],
    ]);
    // Schools: Holmes County in 2027; 105 and 75 days before 2 November are 20 July and 19 August.
    expect(
      tracksByElection(
        capture('schools'),
        HOLMES_CONSOLIDATED,
        'Holmes County Consolidated School District Board of Education, District 1',
      ),
    ).toEqual([
      ['2027-11-02', 'general', null, [['nonpartisan', '2027-07-20', '2027-08-19']]],
      ['2027-11-30', 'general_runoff', null, []],
    ]);
    // Special districts: the levee general of 2 June 2026, its runoff on 23 June; the petition due
    // thirty days before, Sunday 3 May, moved to Monday 4 May. Issaquena's next year, 2028, has no
    // published date.
    const districts = capture('special-districts');
    expect(
      tracksByElection(
        districts,
        MISSISSIPPI_LEVEE,
        'Mississippi River Levee District Commissioner, Bolivar County',
      ),
    ).toEqual([
      ['2026-06-02', 'general', null, [['independent', null, '2026-05-04']]],
      ['2026-06-23', 'general_runoff', null, []],
    ]);
    expect(
      datesOf(
        districts,
        MISSISSIPPI_LEVEE,
        'Mississippi River Levee District Commissioner, Issaquena County',
      ),
    ).toEqual([]);
    // Courts: the Supreme Court's Second District regular schedule elects Position 3 in 2028
    // (Position 1 was moved off the 2026 ballot to a November 2, 2027 special election by 2026
    // 2nd Ex. Sess. S.B. 2001).
    expect(
      datesOf(
        capture('courts'),
        STATE,
        'Justice of the Supreme Court of Mississippi, Second District',
      ),
    ).toEqual([...nonpartisan('2028-11-07', '2028-12-05')]);
    // Party: the executive committees are chosen by the party, with no election.
    const party = capture('party');
    for (const office of officesOf(party, HINDS_DEMOCRATIC)) {
      expect(electionsOf(party, office.slug)).toEqual([]);
    }
  });

  it('stage 2 holds both chambers and the federal offices', () => {
    // Miss. Const. art. 4, secs. 33 to 35: 52 Senate and 122 House districts; four congressional
    // districts and two senators.
    const refs = runs.get('statewide')?.units.knownRefs ?? [];
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([52, 122, 4, 2]);
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, { run }] of runs) {
      expect(
        [...run.expand.checks, ...run.deadlines.checks]
          .filter((c) => !c.passed)
          .map((c) => `${name}: ${c.name}`),
      ).toEqual([]);
    }
  });
});

describe('Mississippi statute pass, merged', () => {
  // The seven families' fragments merged (D-950) and expanded with the composed module over each
  // family's saved units: one value each family's pass wrote, worked by hand from its fragment and
  // the cited sections of the Mississippi Code (the Legislature's prints) and Constitution.
  const BILLS = 'https://billstatus.ls.state.ms.us/documents/';
  const CONSTITUTION =
    'https://www.sos.ms.gov/sites/default/files/publications/Mississippi_Constitution.pdf';

  type PowerRow = [string, number, string | null, boolean];

  /** The office's power rows: id, relevance, source and whether a quote is carried, by power id. */
  function powers(run: PilotRun, jurisdictionKey: string, title: string): PowerRow[] {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote !== null])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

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

  function startIn(run: PilotRun, key: string, electionYear: number): string | null {
    const start = entry(run, key).term_start;
    return start === null ? null : termStartDate(start.value, electionYear);
  }

  it("statewide: the Treasurer invests the state's funds; the chambers' incompatible offices", () => {
    const r = capture('statewide');
    // 27-105-33 (Laws 2024, S.B. 2226) and 25-11-15(2)(a) (2024 H.B. 1590's print).
    expect(powers(r, STATE, 'Mississippi State Treasurer')).toEqual([
      ['pension-investment', 2, `${BILLS}2024/html/HB/1500-1599/HB1590CS.htm`, true],
      ['public-fund-investment', 3, `${BILLS}2024/html/SB/2200-2299/SB2226SG.htm`, true],
    ]);
    // 7-1-1's "Tuesday next after the first day of the legislative session" has no rule form:
    // held, none written.
    expect(entry(r, 'governor').term_start).toBeNull();
    // Const. art. 1, sec. 2, added to each chamber's job restrictions beside the wave's rows.
    for (const chamber of ['state-senate', 'state-house'] as const) {
      expect(
        chamberEligibility(r.template, chamber, `state:MS|${chamber}`)
          ?.filter((e) => e.kind === 'outside_employment_ban')
          .map((e) => [e.value, e.source_url]),
        chamber,
      ).toEqual([
        [
          'may not hold an office in the executive or judicial department: accepting one vacates the seat',
          CONSTITUTION,
        ],
      ]);
    }
  });

  it('counties: the sheriff keeps the jail; the election commissioners start in January', () => {
    const r = capture('counties');
    // 19-25-69(1): the type's one default, now quoted.
    expect(powers(r, HINDS_COUNTY, 'Hinds County Sheriff')).toEqual([
      ['jail-and-patrol', 3, `${BILLS}2003/html/HB/0100-0199/HB0150IN.htm`, true],
    ]);
    // 23-15-213(1): the first Monday of January after the election; District 2's commissioner,
    // elected on 2 November 2027, takes office on Monday 3 January 2028.
    expect(startIn(r, 'election-commissioner-district-2', 2027)).toBe('2028-01-03');
    // Miss. Code Ann. § 25-1-5: sheriff also starts on the first Monday of January after election.
    expect(startIn(r, 'sheriff', 2027)).toBe('2028-01-03');
  });

  it("municipal: the mayor's veto and the employees' pay; the July start is held", () => {
    const r = capture('municipal');
    // 21-3-15(2)(b) and 21-3-5; the rent default is not carried (21-17-5(2)(h)).
    expect(powers(r, JACKSON_CITY, 'Jackson city Mayor')).toEqual([
      ['public-employee-bargaining', 2, `${BILLS}2018/html/HB/1100-1199/HB1114SG.htm`, true],
      ['zoning-land-use', 2, `${BILLS}2023/html/SB/2700-2799/SB2735PS.htm`, true],
    ]);
    // 21-15-1: first day of July after the general election that is not on a weekend (roll rule).
    expect(entry(r, 'municipal-mayor').term_start?.value).toEqual({
      kind: 'roll',
      month: 7,
      day: 1,
      skip: 'weekend',
      year_offset: 0,
    });
    expect(startIn(r, 'municipal-mayor', 2029)).toBe('2029-07-02');
  });

  it("schools: a board's four powers, its January start and $112 a meeting", () => {
    const r = capture('schools');
    const title = 'Holmes County Consolidated School District Board of Education, District 1';
    // 37-7-301(a), (w), (uu) (Laws 2026, S.B. 2294) and 37-57-104(1) (Laws 2024, H.B. 4130).
    const SB2294 = `${BILLS}2026/html/SB/2200-2299/SB2294SG.htm`;
    expect(powers(r, HOLMES_CONSOLIDATED, title)).toEqual([
      ['property-tax-levy', 2, `${BILLS}2024/html/HB/4100-4199/HB4130SG.htm`, true],
      ['public-employee-bargaining', 2, SB2294, true],
      ['public-fund-investment', 3, SB2294, true],
      ['school-governance', 3, SB2294, true],
    ]);
    // 37-5-7(4): elected 2 November 2027, in office Monday 3 January 2028.
    expect(startIn(r, 'holmes-county-board-of-education', 2027)).toBe('2028-01-03');
    // 37-6-13(1) (Laws 2023, S.B. 2749): $112 a meeting; its ceilings are held, so no maximum.
    const office = officeByTitle(r, HOLMES_CONSOLIDATED, title);
    expect([
      office.pay_kind,
      office.pay_amount_cents,
      office.pay_period,
      office.pay_max_cents,
      office.pay_max_period,
    ]).toEqual(['per_meeting', 11200, 'meeting', null, null]);
  });

  it('special districts: the levee boards fix the acreage tax; the per diem is held', () => {
    const r = capture('special-districts');
    // Const. art. 11, sec. 236, on the Secretary of State's other print of the Constitution.
    const title = 'Mississippi River Levee District Commissioner, Bolivar County';
    expect(powers(r, MISSISSIPPI_LEVEE, title)).toEqual([
      [
        'property-tax-levy',
        2,
        'https://sos.ms.gov/content/documents/ed_pubs/pubs/Mississippi_Constitution.pdf',
        true,
      ],
    ]);
    // No pay written (the Yazoo-Mississippi Delta per diem is held; this district's was not read).
    const office = officeByTitle(r, MISSISSIPPI_LEVEE, title);
    expect([office.pay_kind, office.pay_max_cents]).toEqual([null, null]);
  });

  it('courts: a county court hears evictions; chancellors decree real-estate possession', () => {
    const r = capture('courts');
    const HARRISON = 'census:168569';
    // 9-9-21(1) (2026 H.B. 1668's print): criminal matters assigned (2), unlawful entry and
    // detainer exclusively (3).
    const HB1668 = `${BILLS}2026/html/HB/1600-1699/HB1668IN.htm`;
    expect(powers(r, HARRISON, 'Judge of the County Court of Harrison County')).toEqual([
      ['bail-and-sentencing', 2, HB1668, true],
      ['housing-court', 3, HB1668, true],
    ]);
    // Const. art. VI, sec. 160 grants real-estate possession jurisdiction, replacing the defaults.
    expect(powers(r, STATE, 'Chancellor of the First Chancery Court District')).toEqual([
      ['housing-court', 2, CONSTITUTION, true],
    ]);
    // 9-5-1: January 1 after the election (a 2026 chancellor takes office on 1 January 2027).
    expect(startIn(r, 'chancellor-district-1', 2026)).toBe('2027-01-01');
  });

  it("party: a county committee member's temporary-committee qualifications and resignation", () => {
    const r = capture('party');
    const office = officeByTitle(
      r,
      HINDS_DEMOCRATIC,
      'Hinds County Democratic Party Executive Committee Member',
    );
    // 23-15-1054(1) (Laws 2017, H.B. 467) replaces the Constitution's common qualified-elector row;
    // 23-15-263(2) (2019 S.B. 2394's print) adds the resignation on qualifying.
    const HB467 = `${BILLS}2017/html/HB/0400-0499/HB0467SG.htm`;
    expect(
      (office.eligibility ?? [])
        .map((e) => [e.kind, e.source_url])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
    ).toEqual([
      [
        'other',
        'https://www.sos.ms.gov/content/documents/Elections/Political%20Party%20Pamphlet.pdf',
      ],
      ['party_member', HB467],
      ['registered_voter', HB467],
      ['resign_to_run', `${BILLS}2019/html/SB/2300-2399/SB2394IN.htm`],
    ]);
  });
});
