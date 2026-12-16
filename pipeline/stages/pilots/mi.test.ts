// Michigan's template, the folder data/templates/mi/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the calendars the fixtures
// reproduce: each party's August primary on the Tuesday after the first Monday in August (MCL
// 168.534), August 4, 2026 and August 8, 2028; the general on the Tuesday after the first Monday in
// November (MCL 168.641), November 3, 2026 and November 7, 2028; the fifteenth Tuesday before the
// primary for a party petition (April 21, 2026; April 25, 2028), the 110th day before the general
// for a qualifying petition (July 16, 2026; July 20, 2028), the second Friday before an election
// for a write-in declaration (MCL 168.737a(1)), and the thirteenth Tuesday before the primary for
// a precinct delegate's affidavit (MCL 168.624). Stage 2 ran before the state had a template, so
// its legislative and congressional refs carry no schedule; the test gives the three it reads what
// stage 2 gives a ref from the statewide fragment's entries, written by hand.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { miRules } from '@citizenrun/rules/states/mi';
import { beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'mi');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mi');
/** Each family's saved units, by the folder that holds them. */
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
type Family = keyof typeof FAMILY_OFFICE_TYPES;

const STATE = 'state:MI';
const STATE_DISTRICT = 'tiger:state:26';
const WAYNE = 'census:166615'; // 26163
const KEWEENAW = 'census:166594'; // 26083, the least populous county
const RAY = 'census:128475'; // a general law township under 5,000, county subdivision 2609967420
const CLINTON = 'census:106522'; // a charter township, county subdivision 2609916520
const ROMEO = 'census:190475'; // a general law village
const STERLING_HEIGHTS = 'census:166734'; // a city no source of the fragment describes
const DETROIT_SCHOOLS = 'census:248502'; // Detroit Public Schools Community District
const RIVER_ROUGE = 'census:106720'; // a school district with no cited board size
const SCHOOLCRAFT = 'census:180005'; // a community college district
const WAYNE_CONSERVATION = 'census:106639'; // 88 - SOIL AND WATER CONSERVATION
const PORT_AUTHORITY = 'census:128612'; // Detroit-Wayne County Port Authority: appointed
const PLYMOUTH_LIBRARY = 'census:149813'; // 52 - LIBRARIES: no block classifies it
const WAYNE_DEMOCRATS = 'party:MI:26163:democratic';
const MENOMINEE_REPUBLICANS = 'party:MI:26109:republican';

const PARTISAN: Partial<OfficeRefRow> = { track_set: 'mi_partisan', partisan: true };
const AUGUST_PRIMARY: Partial<OfficeRefRow> = { ...PARTISAN, schedule: 'mi_august_primary' };
/** What stage 2 gives a ref from the statewide fragment (PIPE-known-bodies), written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // A Senate district: every seat with the Governor, 2022 and every fourth year (art. IV, § 2).
  'tiger:sldu:26038': {
    ...PARTISAN,
    schedule: 'mi_gubernatorial',
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }],
    stagger_group: 'A',
    term_years: 4,
  },
  // A House district: every even year (art. IV, § 3).
  'tiger:sldl:26001': {
    ...AUGUST_PRIMARY,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2022 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:2601': AUGUST_PRIMARY,
};

type Row = [string, string, number, boolean, string];

const runs = new Map<Capture, PilotRun>();
let statewideUnits: PilotUnits;

function capture(name: Capture): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function byFirst(a: readonly unknown[], b: readonly unknown[]): number {
  const left = JSON.stringify(a);
  const right = JSON.stringify(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** The unit's offices of one family, as [title, type, seats, placeholder, district], sorted. */
function rows(run: PilotRun, jurisdictionKey: string, family: Family): Row[] {
  return officesOf(run, jurisdictionKey)
    .filter((o) => FAMILY_OFFICE_TYPES[family].includes(o.office_type_id))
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

/** Each election of the office as `date kind party`. */
function dates(run: PilotRun, slug: string): string[] {
  return electionsOf(run, slug).map((e) => `${e.election_date} ${e.kind} ${String(e.party)}`);
}

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): string[] {
  return dates(run, officeByTitle(run, jurisdictionKey, title).slug);
}

/** The tracks of the office's election on `date` (and of `party`), as [track, closes_on, time]. */
function tracksOn(
  run: PilotRun,
  slug: string,
  date: string,
  party: string | null = null,
): [string, string | null, string | null][] {
  const election = electionsOf(run, slug).find(
    (e) => e.election_date === date && e.party === party,
  );
  if (election === undefined) {
    throw new Error(`no election on ${date} for ${String(party)}`);
  }
  return tracksOf(run, election.source_key).map((t) => [t.track, t.closes_on, t.closes_time]);
}

beforeAll(async () => {
  for (const name of CAPTURES) {
    const loaded = await loadPilotUnits(join(FIXTURE, name));
    const units =
      name === 'statewide'
        ? {
            ...loaded,
            knownRefs: loaded.knownRefs.map((ref) => ({
              ...ref,
              ...(FROM_FRAGMENT[ref.district_key] ?? {}),
            })),
          }
        : loaded;
    if (name === 'statewide') {
      statewideUnits = units;
    }
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: miRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

const cycle = (primary: string, general: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${general} general null`,
];
const Y2026 = cycle('2026-08-04', '2026-11-03');
const Y2028 = cycle('2028-08-08', '2028-11-07');
const GENERALS = ['2026-11-03 general null', '2028-11-07 general null'];

describe('Michigan, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'MI',
      officeTypeIds,
      powerIds,
      rules: miRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'MI',
      'Michigan',
      'mi',
    ]);
    // The counties family's county; the municipal family's township and city types (cities and
    // villages share one); the schools family's types.
    expect(template.government_types.map((g) => [g.key, g.kind])).toEqual(
      expect.arrayContaining([
        ['county', 'county'],
        ['township', 'township'],
      ]),
    );
    expect(template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect(template.county_pay).toBe('local');
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('MI')).toBe(miRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the Governor and the three convention officers (Const. 1963, art. V, § 21) and
    // the two member-elected seat groups of the Municipal Employees' Retirement System board, three
    // seats each (MCL 38.1536(4)(c), (d)), on the state unit.
    expect(rows(capture('statewide'), STATE, 'statewide')).toEqual(
      (
        [
          ['Attorney General of Michigan', 'attorney-general', 1, false, STATE_DISTRICT],
          ['Governor of Michigan', 'governor', 1, false, STATE_DISTRICT],
          [
            'Lieutenant Governor of Michigan',
            'statewide-executive-other',
            1,
            false,
            STATE_DISTRICT,
          ],
          [
            "Municipal Employees' Retirement System of Michigan Retirement Board, employee members elected by the delegates of the participating municipalities and courts",
            'pension-board',
            3,
            false,
            STATE_DISTRICT,
          ],
          [
            "Municipal Employees' Retirement System of Michigan Retirement Board, officer members elected by the delegates of the participating municipalities and courts",
            'pension-board',
            3,
            false,
            STATE_DISTRICT,
          ],
          ['Secretary of State of Michigan', 'secretary-of-state', 1, false, STATE_DISTRICT],
        ] satisfies Row[]
      ).sort(byFirst),
    );
    // Stage 2's refs: 38 Senate districts (art. IV, § 2), 110 House districts (art. IV, § 3), 13
    // congressional districts and the two U.S. Senate seats.
    const count = (type: string) =>
      statewideUnits.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([38, 110, 13, 2]);

    // Counties: Wayne County's fifteen commissioners (one per district, MCL 46.409), its
    // executive (Charter § 9.111) and the officers of MCL 168.200 but the drain commissioner its
    // charter abolished; Keweenaw County's board on the placeholder entry (no cited count).
    const commissioners = (county: string, n: number, key: string): Row[] =>
      Array.from({ length: n }, (_, i): Row => [
        `${county} Commissioner, District ${String(i + 1)}`,
        'county-commission',
        1,
        false,
        `parent_fallback:${key}:district-${String(i + 1)}`,
      ]);
    const officer = (county: string, title: string, type: string, geoid: string): Row => [
      `${county} ${title}`,
      type,
      1,
      false,
      `tiger:county:${geoid}`,
    ];
    const officers = (county: string, geoid: string, omit: readonly string[]): Row[] =>
      (
        [
          ['Clerk', 'county-clerk'],
          ['Drain Commissioner', 'county-row-other'],
          ['Prosecuting Attorney', 'district-attorney'],
          ['Register of Deeds', 'county-row-other'],
          ['Sheriff', 'sheriff'],
          ['Surveyor', 'county-row-other'],
          ['Treasurer', 'county-treasurer'],
        ] as const
      )
        .filter(([title]) => !omit.includes(title))
        .map(([title, type]) => officer(county, title, type, geoid));
    expect(rows(capture('counties'), WAYNE, 'counties')).toEqual(
      [
        ...commissioners('Wayne County', 15, WAYNE),
        officer('Wayne County', 'Executive', 'county-executive', '26163'),
        ...officers('Wayne County', '26163', ['Drain Commissioner']),
      ].sort(byFirst),
    );
    expect(rows(capture('counties'), KEWEENAW, 'counties')).toEqual(
      [
        [
          'Keweenaw County Board of Commissioners',
          'county-commission',
          1,
          true,
          'tiger:county:26083',
        ] satisfies Row,
        ...officers('Keweenaw County', '26083', []),
      ].sort(byFirst),
    );

    // Municipal: a general law township under 5,000 elects a supervisor, a clerk, a treasurer and
    // two trustees (MCL 168.358(1), (4)); a charter township four trustees (MCL 42.5(1)); a
    // general law village a president, six trustees, a clerk and a treasurer (MCL 62.1(1)); a
    // city no source describes gets the placeholder entry's council office.
    const township = (name: string, key: string, trustees: number): Row[] =>
      (
        [
          [`${name} Clerk`, 'township-officer', 1],
          [`${name} Supervisor`, 'township-board', 1],
          [`${name} Treasurer`, 'township-officer', 1],
          [`${name} Trustee`, 'township-board', trustees],
        ] as const
      )
        .map(([title, type, seats]): Row => [title, type, seats, false, `tiger:cousub:${key}`])
        .sort(byFirst);
    const municipal = capture('municipal');
    expect(rows(municipal, RAY, 'municipal')).toEqual(township('Ray township', '2609967420', 2));
    expect(rows(municipal, CLINTON, 'municipal')).toEqual(
      township('Clinton charter township', '2609916520', 4),
    );
    expect(rows(municipal, ROMEO, 'municipal').map((r) => r.slice(0, 4))).toEqual([
      ['Romeo village Clerk', 'city-officer', 1, false],
      ['Romeo village President', 'mayor', 1, false],
      ['Romeo village Treasurer', 'city-officer', 1, false],
      ['Romeo village Trustee', 'city-council', 6, false],
    ]);
    expect(rows(municipal, STERLING_HEIGHTS, 'municipal').map((r) => r.slice(0, 4))).toEqual([
      ['Sterling Heights city', 'city-council', 1, true],
    ]);

    // Schools: Detroit's community district elects 7 (MCL 380.384(3)), a community college
    // district 7 trustees (MCL 389.54(1)); River Rouge's board is on the placeholder entry; the
    // State Board of Education and the three university boards, 8 members each, on the state
    // unit (Const. 1963, art. VIII, §§ 3, 5).
    const schools = capture('schools');
    expect(rows(schools, DETROIT_SCHOOLS, 'schools').map((r) => r.slice(0, 4))).toEqual([
      ['Detroit Public Schools Community District Board of Education', 'school-board', 7, false],
    ]);
    expect(rows(schools, RIVER_ROUGE, 'schools').map((r) => r.slice(0, 4))).toEqual([
      ['River Rouge School District Board of Education', 'school-board', 1, true],
    ]);
    expect(rows(schools, SCHOOLCRAFT, 'schools').map((r) => r.slice(0, 4))).toEqual([
      [
        'Schoolcraft Community College District Board of Trustees',
        'community-college-board',
        7,
        false,
      ],
    ]);
    expect(rows(schools, STATE, 'schools').map((r) => r.slice(0, 4))).toEqual([
      ['Governor of Wayne State University', 'university-regent', 8, false],
      ['Member of the State Board of Education', 'state-education-board', 8, false],
      ['Regent of the University of Michigan', 'university-regent', 8, false],
      ['Trustee of Michigan State University', 'university-regent', 8, false],
    ]);

    // Special districts: a conservation district's five directors (MCL 324.9307(1)) on the
    // district's own county approximation; an appointed port authority gets no office (MCL
    // 120.105(5)); a district library no block classifies gets step 3's placeholder.
    const districts = capture('special-districts');
    expect(rows(districts, WAYNE_CONSERVATION, 'special-districts')).toEqual([
      [
        'Wayne County Conservation District Director',
        'soil-water-conservation-board',
        5,
        false,
        `county_approx:${WAYNE_CONSERVATION}`,
      ],
    ]);
    expect(officesOf(districts, PORT_AUTHORITY)).toEqual([]);
    expect(rows(districts, PLYMOUTH_LIBRARY, 'special-districts')).toEqual([
      [
        'Plymouth Library District',
        'special-district-other',
        1,
        true,
        `county_approx:${PLYMOUTH_LIBRARY}`,
      ],
    ]);

    // Courts: the seven justices statewide (Const. 1963, art. VI, § 2), the Court of Appeals'
    // districts 3 and 4 (6 each, MCL 600.302), and the trial courts the capture's counties draw.
    const courts = rows(capture('courts'), STATE, 'courts');
    expect(courts).toEqual(
      expect.arrayContaining([
        ['Justice of the Supreme Court', 'state-appellate-judge', 7, false, STATE_DISTRICT],
        [
          'Judge of the Court of Appeals, District 3',
          'state-appellate-judge',
          6,
          false,
          'county_union:MI:court-appeals-district-3',
        ],
        [
          'Judge of the Court of Appeals, District 4',
          'state-appellate-judge',
          6,
          false,
          'county_union:MI:court-appeals-district-4',
        ],
        [
          'Judge of Probate, Wayne County',
          'trial-judge',
          8,
          false,
          'county_union:MI:court-probate-wayne',
        ],
        [
          'Circuit Judge, 17th Judicial Circuit',
          'trial-judge',
          11,
          false,
          'county_union:MI:court-circuit-17',
        ],
      ]),
    );
    expect(courts).toHaveLength(12);

    // Party: one precinct delegate office per county and party (MCL 168.624), on the party
    // jurisdiction's county approximation.
    expect(rows(capture('party'), WAYNE_DEMOCRATS, 'party')).toEqual([
      [
        'Wayne County Democratic Party Precinct Delegate',
        'party-precinct-committee',
        1,
        true,
        `county_approx:${WAYNE_DEMOCRATS}`,
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    const statewide = capture('statewide');
    // The Governor: four-year terms from 2022 (art. V, § 21), so 2026 only in the window, which
    // runs from November 9, 2025 to December 13, 2029. The convention officers: the general only.
    expect(datesOf(statewide, STATE, 'Governor of Michigan')).toEqual(Y2026);
    expect(datesOf(statewide, STATE, 'Attorney General of Michigan')).toEqual([
      '2026-11-03 general null',
    ]);
    const refSlug = (district: string) =>
      statewideUnits.knownRefs.find((r) => r.district_key === district)?.slug ?? '';
    // The Senate with the Governor; the House and Congress every even year.
    expect(dates(statewide, refSlug('tiger:sldu:26038'))).toEqual(Y2026);
    expect(dates(statewide, refSlug('tiger:sldl:26001'))).toEqual([...Y2026, ...Y2028]);

    // Counties: Wayne County's executive in 2026 (Charter § 8.120(b): first elected 1982); the
    // county officers in 2000 and every fourth year after (MCL 168.200(1)), so 2028.
    const counties = capture('counties');
    expect(datesOf(counties, WAYNE, 'Wayne County Executive')).toEqual(Y2026);
    expect(datesOf(counties, KEWEENAW, 'Keweenaw County Sheriff')).toEqual(Y2028);

    // Municipal: township officers every fourth year from 1980 on each party's primary (MCL
    // 168.358(1)); a general law village every even year at the general, no primary (MCL
    // 168.642(5)).
    const municipal = capture('municipal');
    expect(datesOf(municipal, RAY, 'Ray township Supervisor')).toEqual(Y2028);
    expect(datesOf(municipal, ROMEO, 'Romeo village President')).toEqual(GENERALS);

    // Schools: every even year's general (MCL 168.302); the convention boards too.
    const schools = capture('schools');
    expect(
      datesOf(
        schools,
        DETROIT_SCHOOLS,
        'Detroit Public Schools Community District Board of Education',
      ),
    ).toEqual(GENERALS);
    expect(datesOf(schools, STATE, 'Member of the State Board of Education')).toEqual(GENERALS);

    // Special districts: each board sets its annual meeting (MCL 324.9307(2)): no election.
    const districts = capture('special-districts');
    for (const office of officesOf(districts, WAYNE_CONSERVATION)) {
      expect(dates(districts, office.slug)).toEqual([]);
    }

    // Courts: the justices at every even year's general (MCL 168.396), no primary.
    const courts = capture('courts');
    expect(datesOf(courts, STATE, 'Justice of the Supreme Court')).toEqual(GENERALS);

    // Party: precinct delegates on the party's own August primary ballot, even years only.
    const party = capture('party');
    expect(
      datesOf(party, WAYNE_DEMOCRATS, 'Wayne County Democratic Party Precinct Delegate'),
    ).toEqual(['2026-08-04 primary democratic', '2028-08-08 primary democratic']);
  });

  it('filing tracks follow the rules', () => {
    // A House candidate in 2026: a party petition by 4 p.m. of the fifteenth Tuesday before
    // August 4 (April 21) and a write-in by the second Friday before (July 24); at the general a
    // qualifying petition by the 110th day before November 3 (July 16) and a write-in by October 23.
    const statewide = capture('statewide');
    const house =
      statewideUnits.knownRefs.find((r) => r.district_key === 'tiger:sldl:26001')?.slug ?? '';
    expect(tracksOn(statewide, house, '2026-08-04', 'democratic')).toEqual([
      ['party_primary', '2026-04-21', '16:00'],
      ['write_in', '2026-07-24', '16:00'],
    ]);
    expect(tracksOn(statewide, house, '2026-11-03')).toEqual([
      ['independent', '2026-07-16', '16:00'],
      ['write_in', '2026-10-23', '16:00'],
    ]);
    // A Supreme Court justice in 2028: the incumbent's affidavit 180 days before January 1, 2029
    // (Wednesday July 5), the qualifying petition by July 20 and the write-in by October 27.
    const courts = capture('courts');
    const justice = officeByTitle(courts, STATE, 'Justice of the Supreme Court');
    expect(tracksOn(courts, justice.slug, '2028-11-07')).toEqual([
      ['incumbent', '2028-07-05', null],
      ['nonpartisan', '2028-07-20', '16:00'],
      ['write_in', '2028-10-27', '16:00'],
    ]);
    // A precinct delegate in Menominee County, on Central time, gets the same local dates as one
    // in Wayne County: the affidavit by May 5, 2026 (91 days before), the write-in by July 31.
    const party = capture('party');
    const delegate = officeByTitle(
      party,
      MENOMINEE_REPUBLICANS,
      'Menominee County Republican Party Precinct Delegate',
    );
    expect(tracksOn(party, delegate.slug, '2026-08-04', 'republican')).toEqual([
      ['party_primary', '2026-05-05', '16:00'],
      ['write_in', '2026-07-31', '16:00'],
    ]);
  });

  it('every capture passes the expansion checks', () => {
    expect(runs.size).toBe(CAPTURES.length);
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});
