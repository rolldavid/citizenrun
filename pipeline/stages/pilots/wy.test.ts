// Wyoming's template, the folder data/templates/wy/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units, and the full-state check over the families' compact unit lists.
// Every expected value below is written by hand from the fragments, the captures' listing rows, the
// cited sections and the calendars the fixtures reproduce: the primary on the first Tuesday after
// the third Monday in August (W.S. 22-2-104(b)), 18 August 2026 and 22 August 2028; the general on
// the Tuesday after the first Monday in November, 3 November 2026 and 7 November 2028. The window
// runs from 400 days before 15 December 2026 (10 November 2025) to 1,095 days after it (14 December
// 2029).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { wyRules } from '@citizenrun/rules/states/wy';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { readDerivedSample } from '../../testing/saved-sample.ts';
import { matchUnit } from '../expand/match.ts';
import { appliesTo } from '../expand/offices.ts';
import type { ExpandUnit, ExpandUnitKind } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { rulesFixtureInfo } from '../shared/rules-fixtures.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'wy');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wy');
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

const STATE = 'state:WY';
const STATE_DISTRICT = 'tiger:state:56';
const LARAMIE_COUNTY = 'census:115476';
const HOT_SPRINGS_COUNTY = 'census:177836';
const SHERIDAN_COUNTY = 'census:212989';
const BIG_HORN_COUNTY = 'census:177831';
const CHEYENNE = 'census:115492';
const CASPER = 'census:136964';
const PINEDALE = 'census:136967';
const MILLS = 'census:177867';
const GILLETTE = 'census:209932';
const LARAMIE_SCHOOLS = 'census:119167';
const LARAMIE_COLLEGE = 'census:137074';
const ASPENS_PINES = 'census:115571';
const SOUTH_BIG_HORN_HOSPITAL = 'census:115511';
const MEDICINE_BOW_CONSERVATION = 'census:115519';
const BYRON_CEMETERY = 'census:115510';
const NORTH_BIG_HORN_SENIOR = 'census:220832';
const FIRE_DISTRICT_4 = 'census:115512';
const BIG_HORN_CANAL = 'census:115513';
const SOUTH_END_WATER_USERS = 'census:159975';
const PARTY_COUNTIES = [
  ['56021', 'Laramie County'],
  ['56027', 'Niobrara County'],
] as const;
const PARTIES = [
  ['constitution', 'Constitution'],
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;

type Row = [string, string, number, boolean, string];
type ElectionRow = [string, string, string | null];

const runs = new Map<Family, PilotRun>();
let template: StateTemplate;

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

// The 2026 primary ballots the Secretary of State counted (Democratic, Republican); 2028 adds the
// Constitution Party's primary (22-5-202), as the counties family worked it.
const ELECTED_2026: ElectionRow[] = [
  ['2026-08-18', 'primary', 'democratic'],
  ['2026-08-18', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
const ELECTED_2028: ElectionRow[] = [
  ['2028-08-22', 'primary', 'constitution'],
  ['2028-08-22', 'primary', 'democratic'],
  ['2028-08-22', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];
const MUNICIPAL: ElectionRow[] = [
  ['2026-08-18', 'primary', null],
  ['2026-11-03', 'general', null],
  ['2028-08-22', 'primary', null],
  ['2028-11-07', 'general', null],
];
const GENERALS: ElectionRow[] = [
  ['2026-11-03', 'general', null],
  ['2028-11-07', 'general', null],
];

/**
 * The officers of 22-2-105(a)(ii) and the board: the county and prosecuting attorney where no
 * district attorney's office exists (18-3-301(a)), the district attorney in a judicial district with
 * a county of 60,000 or more (9-1-801).
 */
function countyRows(
  county: string,
  geoid: string,
  board: number,
  districtAttorney: boolean,
): Row[] {
  const district = `tiger:county:${geoid}`;
  const prosecutor: Row = districtAttorney
    ? [`District Attorney, ${county}`, 'district-attorney', 1, false, district]
    : [`County and Prosecuting Attorney, ${county}`, 'district-attorney', 1, false, district];
  const officers: Row[] = [
    [`${county} Assessor`, 'county-assessor', 1, false, district],
    [`${county} Board of County Commissioners`, 'county-commission', board, false, district],
    [`${county} Clerk`, 'county-clerk', 1, false, district],
    [`${county} Clerk of District Court`, 'county-row-other', 1, false, district],
    [`${county} Coroner`, 'county-row-other', 1, false, district],
    [`${county} Sheriff`, 'sheriff', 1, false, district],
    [`${county} Treasurer`, 'county-treasurer', 1, false, district],
    prosecutor,
  ];
  return officers.sort(byTitle);
}

beforeAll(async () => {
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
    state: 'WY',
    officeTypeIds,
    powerIds,
    rules: wyRules,
    isFixture: false,
  });
  if (!result.ok) {
    throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('\n'));
  }
  template = result.template;
  for (const name of FAMILIES) {
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: wyRules,
        units: await loadPilotUnits(join(FIXTURE, name)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 300_000);

describe('Wyoming, the merged template', () => {
  it('keeps computed verification tied to the newest registered calendar on reruns', async () => {
    expect(await rulesFixtureInfo(repoRoot(), 'WY')).toEqual({
      files: 37,
      newestRetrievedOn: '2026-12-15',
    });
    const rerun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: wyRules,
      units: await loadPilotUnits(join(FIXTURE, 'statewide')),
      today: '2026-12-16',
      now: new Date('2026-12-16T12:00:00.000Z'),
    });
    for (const run of [family('statewide'), rerun]) {
      const governor = officeByTitle(run, STATE, 'Governor of Wyoming');
      const elections = electionsOf(run, governor.slug);
      expect(elections.length).toBeGreaterThan(0);
      for (const row of elections) {
        expect(row.field_meta['election_date']?.checked_at).toBe('2026-12-15T00:00:00.000Z');
      }
    }
  });

  it('the template validates', () => {
    expect([template.state, template.name, template.rules_module]).toEqual(['WY', 'Wyoming', 'wy']);
    // Wyo. Const. art. 4, §§ 1 and 11: the Governor, Secretary of State, Auditor, Treasurer and
    // Superintendent; art. 5: the Supreme Court; the Chancery Court; the district and circuit
    // courts by judicial district (5-3-101, 5-9-101).
    expect(template.statewide.map((e) => e.key)).toEqual([
      'governor',
      'secretary-of-state',
      'state-auditor',
      'state-treasurer',
      'superintendent-of-public-instruction',
      'supreme-court-justice',
      'chancery-court-judge',
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `district-court-${String(n)}`),
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `circuit-court-${String(n)}`),
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect(template.county_pay).toBe('local');
    expect(template.party_committee.selection.value).toBe('primary_ballot');
    expect(template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['county', 'county'],
      ['municipality', 'city'],
      ['school-district', 'school_district'],
      ['community-college-district', 'school_district'],
    ]);
    // The counties family's officers and the courts family's full-time magistrate on one type.
    expect(template.government_types[0]?.offices.map((o) => o.key)).toEqual([
      'county-commissioners',
      'sheridan-county-commissioners',
      'sublette-county-commissioners',
      'teton-county-commissioners',
      'five-member-county-commissioners',
      'county-clerk',
      'county-treasurer',
      'county-assessor',
      'sheriff',
      'coroner',
      'clerk-of-district-court',
      'county-and-prosecuting-attorney',
      'district-attorney',
      'circuit-court-magistrate',
    ]);
    // One county set per judicial district; 20 special-district blocks.
    expect(template.county_sets).toHaveLength(9);
    expect(template.special_districts).toHaveLength(20);
    expect(template.special_districts.slice(0, 4).map((b) => b.key)).toEqual([
      'fire-protection-district',
      'water-sewer-district',
      'hospital-district',
      'conservation-district',
    ]);
    // Each id an entry names is one the module exports, and each id the module exports is named.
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
    const exported = new Set([...wyRules.schedules, ...wyRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    for (const id of exported) {
      expect(named.has(id), id).toBe(true);
    }
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('WY')).toBe(wyRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide and schools and courts: the five officers, the Supreme Court and the Chancery Court
    // on the state's district (the legislators are stage 2's).
    expect(rows(family('statewide'), STATE)).toEqual([
      ['Governor of Wyoming', 'governor', 1, false, STATE_DISTRICT],
      [
        'Judge of the Chancery Court of the State of Wyoming',
        'trial-judge',
        1,
        false,
        STATE_DISTRICT,
      ],
      ['Justice of the Wyoming Supreme Court', 'state-appellate-judge', 5, false, STATE_DISTRICT],
      ['Wyoming Secretary of State', 'secretary-of-state', 1, false, STATE_DISTRICT],
      ['Wyoming State Auditor', 'statewide-executive-other', 1, false, STATE_DISTRICT],
      ['Wyoming State Treasurer', 'state-treasurer', 1, false, STATE_DISTRICT],
      [
        'Wyoming Superintendent of Public Instruction',
        'state-education-board',
        1,
        false,
        STATE_DISTRICT,
      ],
    ]);
    // Counties: a district attorney's county (five-member board), a three-member board and Sheridan's five-member board.
    const counties = family('counties');
    expect(rows(counties, LARAMIE_COUNTY)).toEqual(countyRows('Laramie County', '56021', 5, true));
    expect(rows(counties, HOT_SPRINGS_COUNTY)).toEqual(
      countyRows('Hot Springs County', '56017', 3, false),
    );
    expect(rows(counties, SHERIDAN_COUNTY)).toEqual(
      countyRows('Sheridan County', '56033', 5, false),
    );
    // Courts: a county with a full-time circuit court magistrate (5-9-208) beside its officers.
    expect(rows(family('courts'), BIG_HORN_COUNTY)).toEqual(
      [
        ...countyRows('Big Horn County', '56003', 3, false),
        [
          'Full-time magistrate of the circuit court, Big Horn County',
          'trial-judge',
          1,
          false,
          'tiger:county:56003',
        ] as Row,
      ].sort(byTitle),
    );
    // Courts: judges of the first judicial district (Laramie County) on their county union.
    const courtsState = rows(family('courts'), STATE).filter((r) => r[0].includes('First'));
    expect(courtsState).toEqual([
      [
        'Judge of the Circuit Court, First Judicial District',
        'trial-judge',
        3,
        false,
        'county_union:WY:court-judicial-district-1',
      ],
      [
        'Judge of the District Court, First Judicial District',
        'trial-judge',
        4,
        false,
        'county_union:WY:court-judicial-district-1',
      ],
    ]);
    // Municipal: a town on the default, a first class city on the council placeholder, Cheyenne's
    // mayor and wards, Casper's wards, Pinedale on its own entries.
    const municipal = family('municipal');
    expect(rows(municipal, MILLS)).toEqual([
      ['Mills town Council', 'city-council', 4, false, 'tiger:place:5653460'],
      ['Mills town Mayor', 'mayor', 1, false, 'tiger:place:5653460'],
    ]);
    expect(rows(municipal, PINEDALE)).toEqual([
      ['Pinedale town Council', 'city-council', 4, false, 'tiger:place:5661580'],
      ['Pinedale town Mayor', 'mayor', 1, false, 'tiger:place:5661580'],
    ]);
    expect(rows(municipal, GILLETTE)).toEqual([
      ['Gillette city Council', 'city-council', 1, true, 'tiger:place:5631855'],
      ['Gillette city Mayor', 'mayor', 1, false, 'tiger:place:5631855'],
    ]);
    const ward = (city: string, key: string, n: number): Row => [
      `${city} Council, Ward ${String(n)}`,
      'city-council',
      3,
      false,
      `parent_fallback:${key}:ward-${String(n)}`,
    ];
    expect(rows(municipal, CHEYENNE)).toEqual([
      ward('Cheyenne city', CHEYENNE, 1),
      ward('Cheyenne city', CHEYENNE, 2),
      ward('Cheyenne city', CHEYENNE, 3),
      ['Cheyenne city Mayor', 'mayor', 1, false, 'tiger:place:5613900'],
    ]);
    expect(rows(municipal, CASPER)).toEqual([
      ward('Casper city', CASPER, 1),
      ward('Casper city', CASPER, 2),
      ward('Casper city', CASPER, 3),
    ]);
    // Schools: a K-12 district on the trustees' placeholder entry; a college's seven trustees.
    const schools = family('schools');
    expect(rows(schools, LARAMIE_SCHOOLS)).toEqual([
      [
        'Laramie County School District 1 Board of Trustees',
        'school-board',
        1,
        false,
        'tiger:unsd:5601980',
      ],
    ]);
    expect(rows(schools, LARAMIE_COLLEGE)).toEqual([
      [
        'Laramie County Community College Board of Trustees',
        'community-college-board',
        7,
        false,
        `county_approx:${LARAMIE_COLLEGE}`,
      ],
    ]);
    // Special districts: a board of each elected block with a count, a fire district and an
    // unclassified district on the placeholder, and a landowners' irrigation district with none.
    const districts = family('special-districts');
    const board = (key: string, title: string, type: string, seats: number): Row[] => [
      [title, type, seats, false, `county_approx:${key}`],
    ];
    expect(rows(districts, ASPENS_PINES)).toEqual(
      board(
        ASPENS_PINES,
        'Aspens Pines Water and Sewer District Board of Directors',
        'water-district-board',
        5,
      ),
    );
    expect(rows(districts, SOUTH_BIG_HORN_HOSPITAL)).toEqual(
      board(
        SOUTH_BIG_HORN_HOSPITAL,
        'South Big Horn Hospital District Board of Trustees',
        'hospital-district-board',
        1,
      ),
    );
    expect(rows(districts, MEDICINE_BOW_CONSERVATION)).toEqual(
      board(
        MEDICINE_BOW_CONSERVATION,
        'Medicine Bow Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
      ),
    );
    expect(rows(districts, BYRON_CEMETERY)).toEqual(
      board(
        BYRON_CEMETERY,
        'Byron Cemetery District Board of Trustees',
        'special-district-other',
        6,
      ),
    );
    expect(rows(districts, FIRE_DISTRICT_4)).toEqual([
      [
        'Big Horn County Fire Protection District 4 Board',
        'fire-district-board',
        1,
        false,
        `county_approx:${FIRE_DISTRICT_4}`,
      ],
    ]);
    expect(rows(districts, SOUTH_END_WATER_USERS)).toEqual([
      [
        'South End Water Users and Improvement District',
        'special-district-other',
        1,
        true,
        `county_approx:${SOUTH_END_WATER_USERS}`,
      ],
    ]);
    expect(rows(districts, BIG_HORN_CANAL)).toEqual([]);
    // Party: one party jurisdiction per county and listed party, its precinct committeemen and
    // committeewomen on the primary ballot (22-4-101(b)), each count left to the precinct's vote.
    for (const [geoid, county] of PARTY_COUNTIES) {
      for (const [party, name] of PARTIES) {
        const key = `party:WY:${geoid}:${party}`;
        expect(rows(family('party'), key), key).toEqual(
          ['Committeeman', 'Committeewoman'].map((office): Row => [
            `${county} ${name} Party Precinct ${office}`,
            'party-precinct-committee',
            1,
            true,
            `county_approx:${key}`,
          ]),
        );
      }
    }
  });

  it('elections follow the schedules', () => {
    // The five officers in 2026 only (2030 is past the window); the judges stand for retention in
    // years no source gives, so no election.
    const statewide = family('statewide');
    const elected2030 = [
      ['2030-08-20', 'primary', 'constitution'],
      ['2030-08-20', 'primary', 'democratic'],
      ['2030-08-20', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    expect(datesOf(statewide, STATE, 'Governor of Wyoming')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(datesOf(statewide, STATE, 'Wyoming Superintendent of Public Instruction')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(datesOf(statewide, STATE, 'Justice of the Wyoming Supreme Court')).toEqual([]);
    // County officers in 2026; the three-member board's two groups in 2026 and 2028.
    const counties = family('counties');
    expect(datesOf(counties, LARAMIE_COUNTY, 'Laramie County Clerk')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(
      datesOf(counties, LARAMIE_COUNTY, 'Laramie County Board of County Commissioners'),
    ).toEqual([...ELECTED_2026, ...ELECTED_2028]);
    // Municipal offices at the municipal primary and general; Cheyenne's mayor in 2028; Pinedale
    // in May (22-23-202(a)(iii)); a mayor whose years no source gives and a ward office have none.
    const municipal = family('municipal');
    expect(datesOf(municipal, MILLS, 'Mills town Council')).toEqual(MUNICIPAL);
    expect(datesOf(municipal, CHEYENNE, 'Cheyenne city Mayor')).toEqual(MUNICIPAL.slice(2));
    expect(datesOf(municipal, PINEDALE, 'Pinedale town Council')).toEqual([
      ['2026-05-05', 'general', null],
      ['2028-05-02', 'general', null],
    ]);
    expect(datesOf(municipal, MILLS, 'Mills town Mayor')).toEqual([]);
    expect(datesOf(municipal, CASPER, 'Casper city Council, Ward 1')).toEqual(MUNICIPAL);
    // Trustees at each general election (22-22-102(a)).
    const schools = family('schools');
    expect(
      datesOf(schools, LARAMIE_SCHOOLS, 'Laramie County School District 1 Board of Trustees'),
    ).toEqual(GENERALS);
    expect(
      datesOf(schools, LARAMIE_COLLEGE, 'Laramie County Community College Board of Trustees'),
    ).toEqual(GENERALS);
    // Senior citizen service district trustees at the general (18-15-105(b)); a director of the
    // Special District Elections Act on the day the district chooses, so none.
    const districts = family('special-districts');
    expect(
      datesOf(
        districts,
        NORTH_BIG_HORN_SENIOR,
        'North Big Horn County Senior Citizen Service District Board of Trustees',
      ),
    ).toEqual(GENERALS);
    expect(
      datesOf(districts, ASPENS_PINES, 'Aspens Pines Water and Sewer District Board of Directors'),
    ).toEqual([]);
    // Precinct committee seats at their own party's primary.
    for (const [geoid] of PARTY_COUNTIES) {
      for (const [party] of PARTIES) {
        const key = `party:WY:${geoid}:${party}`;
        for (const office of officesOf(family('party'), key)) {
          expect(datesOf(family('party'), key, office.title), office.title).toEqual([
            ...(party === 'constitution' ? [] : [['2026-08-18', 'primary', party]]),
            ['2028-08-22', 'primary', party],
          ]);
        }
      }
    }
  });

  it('filing tracks follow the rules', () => {
    const tracksOn = (
      run: PilotRun,
      key: string,
      title: string,
      date: string,
      party: string | null,
    ) => {
      const office = officeByTitle(run, key, title);
      const election = electionsOf(run, office.slug).find(
        (e) => e.election_date === date && e.party === party,
      );
      if (election === undefined) {
        throw new Error(`no election ${date} for ${title}`);
      }
      return tracksOf(run, election.source_key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]);
    };
    // The application for nomination 96 to 81 days before the primary (22-5-209): Thursday 14 May
    // to Friday 29 May 2026; the independent petition 71 days before the general (22-5-307):
    // Monday 24 August 2026. No hour: the sections state none.
    const counties = family('counties');
    expect(
      tracksOn(counties, LARAMIE_COUNTY, 'Laramie County Sheriff', '2026-08-18', 'republican'),
    ).toEqual([['party_primary', '2026-05-14', '2026-05-29', '17:00']]);
    expect(
      tracksOn(counties, LARAMIE_COUNTY, 'Laramie County Sheriff', '2026-11-03', null),
    ).toEqual([['independent', null, '2026-08-24', null]]);
    // A municipal office's application at the 2028 primary (22-23-302): Thursday 18 May to Friday
    // 2 June 2028; the general takes none.
    const municipal = family('municipal');
    expect(tracksOn(municipal, CHEYENNE, 'Cheyenne city Mayor', '2028-08-22', null)).toEqual([
      ['nonpartisan', '2028-05-18', '2028-06-02', null],
    ]);
    expect(tracksOn(municipal, CHEYENNE, 'Cheyenne city Mayor', '2028-11-07', null)).toEqual([]);
    // A trustee's application 90 to 71 days before the general (22-22-202(a)): Wednesday 9 August
    // to Monday 28 August 2028.
    expect(
      tracksOn(
        family('schools'),
        LARAMIE_SCHOOLS,
        'Laramie County School District 1 Board of Trustees',
        '2028-11-07',
        null,
      ),
    ).toEqual([['nonpartisan', '2028-08-09', '2028-08-28', null]]);
    // A senior citizen service district trustee: 96 to 74 days before the general, Thursday 30
    // July to Friday 21 August 2026.
    expect(
      tracksOn(
        family('special-districts'),
        NORTH_BIG_HORN_SENIOR,
        'North Big Horn County Senior Citizen Service District Board of Trustees',
        '2026-11-03',
        null,
      ),
    ).toEqual([['nonpartisan', '2026-07-30', '2026-08-21', null]]);
  });

  it('every capture passes the expansion checks', () => {
    expect(runs.size).toBe(FAMILIES.length);
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

type SavedUnit = {
  readonly key: string;
  readonly kind: ExpandUnitKind;
  readonly name: string;
  readonly UNIT_TYPE?: string | null;
  readonly FUNCTION_NAME: string | null;
  readonly POPULATION: number | null;
  readonly SCHOOL_LEVEL_DESCRIPTION?: string | null;
};

function expandUnit(unit: SavedUnit): ExpandUnit {
  const code = /^(\d+)/.exec(unit.UNIT_TYPE ?? '')?.[1];
  return {
    key: unit.key,
    kind: unit.kind,
    name: unit.name,
    population: unit.POPULATION,
    censusActive: true,
    timezone: null,
    unitTypeCode: code === undefined ? null : Number(code),
    functionName: unit.FUNCTION_NAME,
    schoolLevel: unit.SCHOOL_LEVEL_DESCRIPTION ?? null,
    countyGeoid: null,
    placeGeoid: null,
    ownDistrictKey: `county_approx:${unit.key}`,
    exactViaKeys: [],
  };
}

type Coverage = 'entry' | 'placeholder entry' | 'step 3 placeholder' | 'not elected' | 'uncovered';

/** How expansion places a unit: on an entry, a `placeholder: true` entry, step 3, or nowhere. */
function coverage(unit: SavedUnit): Coverage {
  const match = matchUnit(expandUnit(unit), template);
  if (match.kind === 'special_district') {
    const block = template.special_districts[match.index];
    if (block === undefined) {
      return 'uncovered';
    }
    if (!block.elected.value) {
      return 'not elected';
    }
    // An elected block with no office entry gives each unit PIPE-expand step 3's placeholder.
    return block.offices.length > 0 ? 'entry' : 'step 3 placeholder';
  }
  if (match.kind === 'none') {
    // A special district no block classifies gets PIPE-expand step 3's placeholder office.
    return unit.kind === 'special_district' ? 'step 3 placeholder' : 'uncovered';
  }
  const type = template.government_types[match.index];
  if (type === undefined) {
    return 'uncovered';
  }
  if (!type.elected.value) {
    return 'not elected';
  }
  const applying = type.offices.filter((entry, j) =>
    appliesTo(
      entry,
      `government_types.${String(match.index)}.offices.${String(j)}`,
      unit.name,
      unit.POPULATION,
    ),
  );
  if (applying.some((entry) => entry.placeholder !== true)) {
    return 'entry';
  }
  return applying.length > 0 ? 'placeholder entry' : 'step 3 placeholder';
}

describe('Wyoming, the full-state check', () => {
  it('every unit gets an office or a placeholder', async () => {
    // Every unit of stage-out/s01-base/WY: the counties family's 23 counties, the 99 cities and
    // towns and 56 school districts saved for this check, and the special-districts family's 675
    // special districts (5 of them inactive in the listing).
    const counties = (await readFile(join(FIXTURE, 'counties', 'county-units.ndjson'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as SavedUnit);
    const citySchool = await readDerivedSample(join(FIXTURE, 'city-school-units.json'));
    const units = [
      ...counties,
      ...(JSON.parse(Buffer.from(citySchool.bytes).toString('utf8')) as readonly SavedUnit[]),
      ...(JSON.parse(
        await readFile(join(FIXTURE, 'special-districts', 'special-district-units.json'), 'utf8'),
      ) as readonly SavedUnit[]),
    ];
    expect(units).toHaveLength(853);
    const counts: Record<string, Partial<Record<Coverage, number>>> = {};
    for (const unit of units) {
      const kind = (counts[unit.kind] ??= {});
      const placed = coverage(unit);
      kind[placed] = (kind[placed] ?? 0) + 1;
    }
    expect(counts).toEqual({
      // 23 counties, each with its board, its six officers and one prosecutor.
      county: { entry: 23 },
      // 80 towns and 19 cities, each with at least its mayor or its ward councils on an entry
      // (16 first class cities' councils on the placeholder entry beside their mayors).
      city: { entry: 99 },
      // 48 K-12 districts (seat_count_known: false) and 8 colleges of seven trustees.
      school_district: { entry: 56 },
      // 436 boards on entries (including fire/improvement-service boards with seat_count_known: false);
      // 229 appointed or landowner-chosen; 10 unclassified on step 3's placeholder.
      special_district: { entry: 436, 'not elected': 229, 'step 3 placeholder': 10 },
    });
    const uncovered = units.filter((unit) => coverage(unit) === 'uncovered');
    expect(uncovered.map((unit) => unit.name)).toEqual([]);
  });
});

describe('Wyoming statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed (statewide, counties,
  // municipal, schools, special districts and courts; the party fragment did not change), each
  // reading on the merged expansion over that family's saved units the rows the family wrote,
  // worked by hand from its fragment and the section it quotes. An entry with a `powers` list
  // replaces its type's defaults; an entry with none keeps them, unquoted (PIPE-data-relevance).
  const TITLE = (n: string) => `https://wyoleg.gov/statutes/compress/title${n}.pdf`;
  type PowerRow = [string, number, string | null, string | null];

  /** The office's power rows as the expansion writes them: [power, relevance, quote, source_url]. */
  function powersOf(name: Family, key: string, title: string): PowerRow[] {
    const run = family(name);
    const slug = officeByTitle(run, key, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** The rows without their quotes: [power, relevance, source_url]. */
  function cited(name: Family, key: string, title: string) {
    return powersOf(name, key, title).map((r) => [r[0], r[1], r[3]]);
  }

  it('statewide: the Governor sits on the boards, the Secretary of State writes the rules', () => {
    // Art. 4, sec. 8 and art. 18, sec. 3 (the wave's); 9-4-716(a), 30-5-103(c), art. 5, sec. 4(b),
    // 37-2-101(a), 26-2-102(b), 9-2-2602(a), 9-3-404(b), 21-2-301(a) (the pass's).
    expect(cited('statewide', STATE, 'Governor of Wyoming')).toEqual([
      ['bail-and-sentencing', 1, TITLE('97')],
      ['insurance-rate-review', 1, TITLE('26')],
      ['labor-law-enforcement', 1, TITLE('09')],
      ['oil-gas-permits', 2, TITLE('30')],
      ['pension-investment', 1, TITLE('09')],
      ['public-fund-investment', 2, TITLE('09')],
      ['state-education-policy', 1, TITLE('21')],
      ['state-land-leasing', 2, TITLE('97')],
      ['state-legislation', 2, TITLE('97')],
      ['utility-rates', 1, TITLE('37')],
    ]);
    // 22-2-121(b) at 2, not the default 3: the campaign penalties are the filing offices'.
    const secretary = powersOf('statewide', STATE, 'Wyoming Secretary of State');
    expect(secretary.map((r) => [r[0], r[1]])).toEqual([
      ['election-administration', 2],
      ['election-rules-enforcement', 2],
      ['public-fund-investment', 2],
      ['state-land-leasing', 2],
    ]);
    expect(secretary[1]).toEqual([
      'election-rules-enforcement',
      2,
      'The secretary of state shall promulgate such rules as are necessary to maintain uniform voting and vote counting procedures and orderly voting.',
      TITLE('22'),
    ]);
    // 9-4-715(b) at 2: the Treasurer invests within the board's policy; 9-3-404(a)(i).
    expect(cited('statewide', STATE, 'Wyoming State Treasurer')).toEqual([
      ['pension-investment', 2, TITLE('09')],
      ['public-fund-investment', 2, TITLE('09')],
      ['state-land-leasing', 2, TITLE('97')],
    ]);
  });

  it('counties: the board zones and equalizes, the prosecutors charge', () => {
    // The board's nine rows on every board entry (18-5-201(a), 35-9-121(a)(i), 18-3-602(b),
    // 35-1-304(d), 18-3-504(a)(vi), 39-13-104(b)(i), 18-3-107(e), 39-13-102(c)(iv), 18-8-102(b)).
    const board = [
      ['assessment-appeals', 2, TITLE('39')],
      ['building-energy-codes', 2, TITLE('35')],
      ['local-transport-funding', 2, TITLE('18')],
      ['police-jail-budget', 2, TITLE('18')],
      ['property-tax-levy', 2, TITLE('39')],
      ['public-employee-bargaining', 2, TITLE('18')],
      ['public-health-programs', 2, TITLE('35')],
      ['public-hospital-governance', 1, TITLE('18')],
      ['zoning-land-use', 3, TITLE('18')],
    ];
    expect(
      cited('counties', LARAMIE_COUNTY, 'Laramie County Board of County Commissioners'),
    ).toEqual(board);
    expect(
      cited('counties', SHERIDAN_COUNTY, 'Sheridan County Board of County Commissioners'),
    ).toEqual(board);
    // 9-1-804(a)(i) for a district attorney; 18-3-302(b) for a county and prosecuting attorney.
    expect(powersOf('counties', LARAMIE_COUNTY, 'District Attorney, Laramie County')).toEqual([
      [
        'charging-decisions',
        3,
        '(a) In addition to other duties prescribed by law, each district attorney has exclusive jurisdiction to: (i) Act as prosecutor for the state in all felony, misdemeanor and juvenile court proceedings arising in the counties in his district, and prosecute such cases in the district courts and courts of limited jurisdiction or in other counties upon a change of venue;',
        TITLE('09'),
      ],
    ]);
    expect(
      cited('counties', HOT_SPRINGS_COUNTY, 'County and Prosecuting Attorney, Hot Springs County'),
    ).toEqual([['charging-decisions', 3, TITLE('18')]]);
    // The coroner's death inquiries match no id, and `county-row-other` has no default.
    expect(powersOf('counties', HOT_SPRINGS_COUNTY, 'Hot Springs County Coroner')).toEqual([]);
  });

  it('municipal: the council zones and fixes water rates, the mayor vetoes', () => {
    // A town's council: 15-1-601(b), 15-1-103(a)(xxv), (xxxiv), (xxix), (xi), 15-2-201(b),
    // 27-10-104, 15-7-101(a)(ii).
    const council = (levy: string) => [
      ['building-energy-codes', 2, TITLE('15')],
      ['local-transport-funding', 2, TITLE('15')],
      ['police-jail-budget', 2, TITLE('15')],
      ['property-tax-levy', 2, TITLE(levy)],
      ['public-employee-bargaining', 2, TITLE('27')],
      ['public-health-programs', 2, TITLE('15')],
      ['water-supply-rates', 2, TITLE('15')],
      ['zoning-land-use', 3, TITLE('15')],
    ];
    expect(cited('municipal', MILLS, 'Mills town Council')).toEqual(council('15'));
    // A first class city's levy is 39-13-104(k)(i), not the towns' 15-2-201(b).
    expect(cited('municipal', CHEYENNE, 'Cheyenne city Council, Ward 1')).toEqual(council('39'));
    // A town's mayor (15-2-104) and a city's (15-3-201): the same veto, a city's with a comma.
    const mayor = (veto: string): PowerRow[] => [
      [
        'police-jail-budget',
        2,
        'The mayor may veto any item of any appropriation ordinance and approve the remainder thereof.',
        TITLE('15'),
      ],
      ['property-tax-levy', 2, veto, TITLE('15')],
      ['public-employee-bargaining', 2, veto, TITLE('15')],
      ['zoning-land-use', 2, veto, TITLE('15')],
    ];
    expect(powersOf('municipal', MILLS, 'Mills town Mayor')).toEqual(
      mayor(
        'The mayor is entitled to sign or veto any ordinance passed by the governing body and to sign or veto any order, bylaw, resolution, award or vote to enter into any contract or the allowance of any claim.',
      ),
    );
    expect(powersOf('municipal', CHEYENNE, 'Cheyenne city Mayor')).toEqual(
      mayor(
        'The mayor is entitled to sign or veto any ordinance passed by the governing body and to sign or veto any order, bylaw, resolution, award or vote to enter into any contract, or the allowance of any claim.',
      ),
    );
    // A first class city's council on the placeholder entry: no power row (PIPE-expand step 2).
    expect(powersOf('municipal', GILLETTE, 'Gillette city Council')).toEqual([]);
  });

  it('schools: the college board levies a mill, the Superintendent sits on the investment board', () => {
    // 21-18-304(a)(i) (the wave's) and 21-18-303(b) at 2.
    expect(
      cited('schools', LARAMIE_COLLEGE, 'Laramie County Community College Board of Trustees'),
    ).toEqual([
      ['property-tax-levy', 2, TITLE('21')],
      ['school-governance', 3, TITLE('21')],
    ]);
    // 21-2-201(a) and art. 18, sec. 3 (the wave's); 9-4-716(a) added.
    expect(cited('schools', STATE, 'Wyoming Superintendent of Public Instruction')).toEqual([
      ['public-fund-investment', 2, TITLE('09')],
      ['state-education-policy', 3, TITLE('21')],
      ['state-land-leasing', 2, TITLE('97')],
    ]);
    // The trustees' entry (seat_count_known: false) expands its three statutory powers.
    expect(
      powersOf(
        'schools',
        LARAMIE_SCHOOLS,
        'Laramie County School District 1 Board of Trustees',
      ).map((r) => [r[0], r[1]]),
    ).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 3],
      ['school-governance', 3],
    ]);
    const trustees = template.government_types
      .find((t) => t.kind === 'school_district')
      ?.offices.find((o) => o.key === 'school-board');
    expect(trustees?.powers.map((p) => [p.power, p.relevance])).toEqual([
      ['school-governance', 3],
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 3],
    ]);
  });

  it('special districts: the water board sets the rates, the conservation board only petitions', () => {
    // 41-10-113(a)(xxi) at 3 (the default, now quoted), 41-10-114, 41-10-113(a)(xviii).
    expect(
      powersOf(
        'special-districts',
        ASPENS_PINES,
        'Aspens Pines Water and Sewer District Board of Directors',
      ),
    ).toEqual([
      [
        'property-tax-levy',
        2,
        'In addition to the other means providing revenue for such districts, the board shall have power and authority to levy and collect general (ad valorem) taxes on and against all taxable property within the district.',
        TITLE('41'),
      ],
      [
        'public-employee-bargaining',
        2,
        'To prescribe the duties of officers, agents, employees and servants, and fix their compensation provided that the compensation of district employees and officers shall be established as prevailing rates of pay for equivalent work;',
        TITLE('41'),
      ],
      [
        'water-supply-rates',
        3,
        'To fix and from time to time to increase or decrease water and sewer rates, tolls or charges, including but not necessarily limited to use charges, connection fees and standby charges, for services or facilities furnished by the district, and to pledge such revenue for the payment of any indebtedness of the district.',
        TITLE('41'),
      ],
    ]);
    // 11-16-134(b): the county levies; the supervisors petition for the election, so 1.
    expect(
      cited(
        'special-districts',
        MEDICINE_BOW_CONSERVATION,
        'Medicine Bow Conservation District Board of Supervisors',
      ),
    ).toEqual([
      ['property-tax-levy', 1, TITLE('11')],
      ['public-employee-bargaining', 3, TITLE('11')],
      ['soil-water-conservation', 3, TITLE('11')],
    ]);
    expect(
      cited(
        'special-districts',
        SOUTH_BIG_HORN_HOSPITAL,
        'South Big Horn Hospital District Board of Trustees',
      ),
    ).toEqual([
      ['property-tax-levy', 2, TITLE('35')],
      ['public-fund-investment', 2, TITLE('35')],
      ['public-hospital-governance', 3, TITLE('35')],
    ]);
    // 35-8-314(b): the cemetery district's property-tax levy via county commissioners (relevance 2).
    expect(
      powersOf('special-districts', BYRON_CEMETERY, 'Byron Cemetery District Board of Trustees'),
    ).toEqual([
      [
        'property-tax-levy',
        2,
        'The board of county commissioners, at the time of making the levy for county purposes shall levy a tax for that year upon the taxable property in such district in its county',
        TITLE('35'),
      ],
    ]);
    // The water board fixes its pay within 41-10-110(f)'s $25 a meeting: `local`, no pay column.
    const water = officeByTitle(
      family('special-districts'),
      ASPENS_PINES,
      'Aspens Pines Water and Sewer District Board of Directors',
    );
    expect([water.pay_kind, water.pay_amount_cents, water.pay_max_cents]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('courts: the district courts try felonies, the circuit courts evictions', () => {
    // Art. 5, sec. 10 at 3; the circuit court's exclusive eviction jurisdiction leaves the
    // district court no `housing-court` row.
    expect(
      powersOf('courts', STATE, 'Judge of the District Court, First Judicial District'),
    ).toEqual([
      [
        'bail-and-sentencing',
        3,
        'The district court shall have original jurisdiction of all causes both at law and in equity and in all criminal cases, of all matters of probate and insolvency and of such special cases and proceedings as are not otherwise provided for.',
        TITLE('97'),
      ],
    ]);
    // 5-9-129 at 2 and 5-9-128(a)(v) at 3.
    expect(cited('courts', STATE, 'Judge of the Circuit Court, First Judicial District')).toEqual([
      ['bail-and-sentencing', 2, TITLE('05')],
      ['housing-court', 3, TITLE('05')],
    ]);
    // 7-10-104(a): one of the officers who may admit to bail.
    expect(cited('courts', STATE, 'Justice of the Wyoming Supreme Court')).toEqual([
      ['bail-and-sentencing', 2, TITLE('07')],
    ]);
    // The chancery court's commercial jurisdiction matches no id: the `trial-judge` defaults,
    // unquoted.
    expect(
      powersOf('courts', STATE, 'Judge of the Chancery Court of the State of Wyoming'),
    ).toEqual([
      ['bail-and-sentencing', 3, null, null],
      ['housing-court', 2, null, null],
    ]);
    // 5-9-132(a) for the full-time magistrate; no eviction row.
    expect(
      cited(
        'courts',
        BIG_HORN_COUNTY,
        'Full-time magistrate of the circuit court, Big Horn County',
      ),
    ).toEqual([['bail-and-sentencing', 2, TITLE('05')]]);
    // 5-9-109: a circuit judge retained on 3 November 2026 begins the term on Monday 4 January 2027.
    const circuit = template.statewide.find((o) => o.key === 'circuit-court-1');
    const rule = circuit?.term_start?.value;
    expect(rule === undefined ? null : termStartDate(rule, 2026)).toBe('2027-01-04');
  });
});
