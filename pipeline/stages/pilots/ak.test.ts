// Alaska's template, the folder data/templates/ak/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the calendars the fixtures reproduce: the
// top-four primary on the third Tuesday of August with no party (AS 15.25.010, 15.25.020),
// 18 August 2026 and 15 August 2028; the general on the Tuesday after the first Monday in November
// (AS 15.15.020), 3 November 2026 and 7 November 2028; regular municipal and school elections on
// the first Tuesday of October (AS 29.26.040), 6 October 2026, 5 October 2027, 3 October 2028 and
// 2 October 2029; Anchorage's on the first Tuesday of April (AMC 28.20.010A). The window runs from
// 400 days before 15 December 2026 (10 November 2025) to 1,095 days after it (14 December 2029).
// Stage 2 ran before the state had a template, so its legislative and congressional refs carry no
// schedule; the test gives the ones it reads what stage 2 gives a ref from the statewide
// fragment's entries, written by hand.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { akRules } from '@citizenrun/rules/states/ak';
import { beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ak');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ak');
/** Each family's saved units, by the folder that holds them. */
const CAPTURES = [
  'statewide',
  'counties/boroughs',
  'counties/unified',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];
type Family = keyof typeof FAMILY_OFFICE_TYPES;

const STATE = 'state:AK';
const STATE_DISTRICT = 'tiger:state:02';
// Counties family: organized boroughs (county units) and the unified municipalities the listing
// holds as cities.
const MATSU = 'census:122698'; // Matanuska-Susitna Borough
const FAIRBANKS_BOROUGH = 'census:100208'; // Fairbanks North Star Borough
const HAINES_BOROUGH = 'census:122697'; // Haines Borough, no sourced assembly size
const ANCHORAGE = 'census:194463'; // Anchorage municipality, a city unit
const JUNEAU = 'census:160762'; // Juneau city and borough, a city unit
// Municipal family.
const FAIRBANKS_CITY = 'census:100216'; // a home rule city with its own entries
const NORTH_POLE = 'census:122711'; // a home rule city on the placeholder entry
const NOME = 'census:122719'; // a first class city
const SAVOONGA = 'census:160779'; // a second class city
// Schools family.
const HAINES_SCHOOLS = 'census:115646'; // a borough school district
const DILLINGHAM_SCHOOLS = 'census:207418'; // a city school district
const LOWER_KUSKOKWIM = 'census:226328'; // a regional educational attendance area
const ANCHORAGE_SCHOOLS = 'census:183691'; // no sourced board size: step 3's placeholder
const ILISAGVIK = 'census:183696'; // appointed directors
// Special-districts family.
const COOK_INLET_RHA = 'census:141310'; // a regional housing authority, appointed
const SEAPA = 'census:216548'; // electric power, no block classifies it

const TOP_FOUR: Partial<OfficeRefRow> = { track_set: 'ak_top_four', partisan: true };
const FEDERAL: Partial<OfficeRefRow> = { ...TOP_FOUR, schedule: 'ak_federal' };
/** What stage 2 gives a ref from the statewide fragment (PIPE-known-bodies), written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Senate District A, group B: elected in 2026 and every fourth year.
  'tiger:sldu:0200A': {
    ...TOP_FOUR,
    schedule: 'ak_legislature',
    stagger: [{ group: 'B', seats: 1, every: 4, first: 2026 }],
    stagger_group: 'B',
    term_years: 4,
  },
  // Senate District T, group A: elected in 2024 (H03) and every fourth year.
  'tiger:sldu:0200T': {
    ...TOP_FOUR,
    schedule: 'ak_legislature',
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'A',
    term_years: 4,
  },
  // The House every even year (Alaska Const. art. II, § 3).
  'tiger:sldl:02001': {
    ...TOP_FOUR,
    schedule: 'ak_legislature',
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:0200': FEDERAL,
};

type Row = [string, string, number, boolean];

const runs = new Map<Capture, PilotRun>();
let refs: readonly OfficeRefRow[] = [];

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

/** The unit's offices, as [title, type, seats, placeholder], sorted; of one family when given. */
function rows(run: PilotRun, jurisdictionKey: string, family?: Family): Row[] {
  return officesOf(run, jurisdictionKey)
    .filter((o) => family === undefined || FAMILY_OFFICE_TYPES[family].includes(o.office_type_id))
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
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

/** The tracks of the office's election on `date`, as [track, opens, closes, time]. */
function tracksOn(
  run: PilotRun,
  slug: string,
  date: string,
): [string, string | null, string | null, string | null][] {
  const election = electionsOf(run, slug).find((e) => e.election_date === date);
  if (election === undefined) {
    throw new Error(`no election on ${date}`);
  }
  return tracksOf(run, election.source_key)
    .map((t): [string, string | null, string | null, string | null] => [
      t.track,
      t.opens_on,
      t.closes_on,
      t.closes_time,
    ])
    .sort(byFirst);
}

function refOf(districtKey: string): OfficeRefRow {
  const found = refs.filter((r) => r.district_key === districtKey);
  const [only] = found;
  if (only === undefined || found.length !== 1) {
    throw new Error(`expected one ref of ${districtKey}, got ${String(found.length)}`);
  }
  return only;
}

function districts(prefix: string, n: number, seats: number): Row[] {
  return Array.from({ length: n }, (_, i): Row => [
    `${prefix}, District ${String(i + 1)}`,
    'county-commission',
    seats,
    false,
  ]).sort(byFirst);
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
              ...(FROM_FRAGMENT[ref.district_key] ??
                (ref.office_type_id === 'us-senate' ? FEDERAL : {})),
            })),
          }
        : loaded;
    if (name === 'statewide') {
      refs = units.knownRefs;
    }
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: akRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 300_000);

const cycle = (primary: string, general: string) => [
  `${primary} primary null`,
  `${general} general null`,
];
const Y2026 = cycle('2026-08-18', '2026-11-03');
const Y2028 = cycle('2028-08-15', '2028-11-07');
const OCTOBERS = [
  '2026-10-06 general null',
  '2027-10-05 general null',
  '2028-10-03 general null',
  '2029-10-02 general null',
];

describe('Alaska, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'AK',
      officeTypeIds,
      powerIds,
      rules: akRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['AK', 'Alaska', 'ak']);
    expect(template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
    // The top-four primary nominates for no party (AS 15.25.010).
    expect(template.parties_with_primaries).toEqual([]);
    expect(template.county_pay).toBe('local');
    expect(template.statewide.map((entry) => entry.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'supreme-court-justice',
      'court-of-appeals-judge',
    ]);
    // The trial courts' judicial districts are not unions of county-equivalents: no court set.
    expect(template.county_sets).toEqual([]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('AK')).toBe(akRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide and courts: the Governor and the Lieutenant Governor (art. III, §§ 1, 8), the five
    // justices (AS 22.05.020(a)) and the four Court of Appeals judges (AS 22.07.010), on the
    // state's district; nothing else on the state.
    for (const name of ['statewide', 'courts'] as const) {
      const run = capture(name);
      expect(rows(run, STATE), name).toEqual([
        ['Governor of Alaska', 'governor', 1, false],
        ['Judge of the Alaska Court of Appeals', 'state-appellate-judge', 4, false],
        ['Justice of the Alaska Supreme Court', 'state-appellate-judge', 5, false],
        ['Lieutenant Governor of Alaska', 'statewide-executive-other', 1, false],
      ]);
      expect(
        officesOf(run, STATE).every((o) => o.district_key === STATE_DISTRICT),
        name,
      ).toBe(true);
    }
    // Stage 2's refs: 20 Senate and 40 House districts, the at-large U.S. House seat and the two
    // U.S. Senate seats.
    const count = (type: string) => refs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([20, 40, 1, 2]);

    // Counties: the Matanuska-Susitna Borough's seven districts and mayor, the Fairbanks North Star
    // Borough's nine-member assembly and mayor; Anchorage's six two-member districts (Charter
    // § 4.01) and mayor; Juneau's eight-member assembly and mayor.
    const boroughs = capture('counties/boroughs');
    expect(rows(boroughs, MATSU)).toEqual(
      [
        ...districts('Matanuska-Susitna Borough Assembly Member', 7, 1),
        ['Matanuska-Susitna Borough Mayor', 'county-executive', 1, false] as Row,
      ].sort(byFirst),
    );
    expect(rows(boroughs, FAIRBANKS_BOROUGH)).toEqual([
      ['Fairbanks North Star Borough Assembly', 'county-commission', 9, false],
      ['Fairbanks North Star Borough Mayor', 'county-executive', 1, false],
    ]);
    const unified = capture('counties/unified');
    expect(rows(unified, ANCHORAGE)).toEqual(
      [
        ...districts('Anchorage Assembly Member', 6, 2),
        ['Anchorage Community Council Officer (Advisory)', 'city-council', 1, true] as Row,
        ['Mayor of Anchorage', 'county-executive', 1, false] as Row,
      ].sort(byFirst),
    );
    expect(rows(unified, JUNEAU)).toEqual([
      ['Juneau Assembly', 'county-commission', 8, false],
      ['Mayor of Juneau', 'county-executive', 1, false],
    ]);

    // Municipal: Fairbanks's own entries, a first class city's six (AS 29.20.130), and a small
    // second class city (population <= 1,000) expanding as a placeholder because ch. 59 SLA 2026
    // § 6 lets it set its council size (3 to 7) by ordinance.
    const municipal = capture('municipal');
    expect(rows(municipal, FAIRBANKS_CITY)).toEqual([
      ['Fairbanks city City Council', 'city-council', 6, false],
      ['Fairbanks city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(municipal, NOME)).toEqual([
      ['Nome city City Council', 'city-council', 6, false],
      ['Nome city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(municipal, SAVOONGA)).toEqual([
      ['Savoonga city City Council', 'city-council', 1, true],
    ]);

    // Schools: seven members for Haines (AS 14.12.030(a) local ordinance), five for Dillingham,
    // nine on the Lower Kuskokwim regional board; Ilisagvik College's directors are appointed.
    const schools = capture('schools');
    expect(rows(schools, HAINES_SCHOOLS)).toEqual([
      ['Haines Borough School District School Board', 'school-board', 7, false],
    ]);
    expect(rows(schools, DILLINGHAM_SCHOOLS)).toEqual([
      ['Dillingham City School District School Board', 'school-board', 5, false],
    ]);
    expect(rows(schools, LOWER_KUSKOKWIM)).toEqual([
      ['Lower Kuskokwim School District Regional School Board', 'school-board', 9, false],
    ]);
    expect(rows(schools, ILISAGVIK)).toEqual([]);

    // Special districts: a regional housing authority's board is appointed; a power agency no
    // block classifies gets its placeholder on its county approximation.
    const special = capture('special-districts');
    expect(officesOf(special, COOK_INLET_RHA)).toEqual([]);
    expect(
      officesOf(special, SEAPA).map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.placeholder,
        o.district_key,
      ]),
    ).toEqual([
      [
        'Southeast Alaska Power Agency',
        'special-district-other',
        1,
        true,
        `county_approx:${SEAPA}`,
      ],
    ]);

    // Courts: no trial judge anywhere until the judicial districts have a shape.
    for (const [name, run] of runs) {
      expect(
        run.expand.offices.filter((o) => o.office_type_id === 'trial-judge'),
        name,
      ).toEqual([]);
    }

    // Party: the code leaves party organization to each party's rules (AS 15.10.170(a)), so no
    // party office is created on any capture.
    for (const [name, run] of runs) {
      expect(
        run.expand.offices.filter((o) => FAMILY_OFFICE_TYPES.party.includes(o.office_type_id)),
        name,
      ).toEqual([]);
    }
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // Anchorage's school board size is set by ordinance (AS 14.12.030(b)) and no count was read:
    // PIPE-expand step 3's placeholder, with no election.
    const schools = capture('schools');
    const offices = officesOf(schools, ANCHORAGE_SCHOOLS);
    expect(offices.map((o) => [o.office_type_id, o.title, o.seats, o.placeholder])).toEqual([
      ['school-board', 'Anchorage School District', 1, true],
    ]);
    expect(electionsOf(schools, offices[0]?.slug ?? '')).toEqual([]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    // The Haines Borough: the borough mayor entry and the assembly placeholder entry.
    const boroughs = capture('counties/boroughs');
    expect(rows(boroughs, HAINES_BOROUGH)).toEqual([
      ['Haines Borough Assembly', 'county-commission', 1, true],
      ['Haines Borough Mayor', 'county-executive', 1, false],
    ]);
    const assembly = officeByTitle(boroughs, HAINES_BOROUGH, 'Haines Borough Assembly');
    expect([assembly.seats_up_next, assembly.partisan, assembly.pay_annual_cents]).toEqual([
      null,
      false,
      null,
    ]);
    // Its regular election is the borough's (AS 29.26.040).
    expect(datesOf(boroughs, HAINES_BOROUGH, 'Haines Borough Assembly')).toEqual(OCTOBERS);
    // North Pole moves regular municipal elections to November starting in 2027; its governing
    // body stays on a placeholder until council seat count is sourced.
    const municipal = capture('municipal');
    expect(rows(municipal, NORTH_POLE)).toEqual([
      ['North Pole city Governing Body', 'city-council', 1, true],
      ['North Pole city Mayor', 'mayor', 1, false],
    ]);
    expect(datesOf(municipal, NORTH_POLE, 'North Pole city Governing Body')).toEqual([
      '2027-11-02 general null',
      '2028-11-07 general null',
      '2029-11-06 general null',
    ]);
    // Anchorage carries only the advisory community council placeholder; Juneau has no placeholder.
    const unified = capture('counties/unified');
    expect(
      officesOf(unified, ANCHORAGE)
        .filter((o) => o.placeholder)
        .map((o) => o.title),
      ANCHORAGE,
    ).toEqual(['Anchorage Community Council Officer (Advisory)']);
    expect(
      officesOf(unified, JUNEAU).filter((o) => o.placeholder),
      JUNEAU,
    ).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The Governor and the Lieutenant Governor: every fourth year from 2022, so 2026 only.
    const statewide = capture('statewide');
    for (const title of ['Governor of Alaska', 'Lieutenant Governor of Alaska']) {
      expect(datesOf(statewide, STATE, title), title).toEqual([
        ...Y2026,
        '2030-08-20 primary null',
        '2030-11-05 general null',
      ]);
    }
    // Senate District A (group B) in 2026; Senate District T (group A) in 2028; the House and the
    // U.S. House every even year.
    expect(dates(statewide, refOf('tiger:sldu:0200A').slug)).toEqual([
      ...Y2026,
      '2030-08-20 primary null',
      '2030-11-05 general null',
    ]);
    expect(dates(statewide, refOf('tiger:sldu:0200T').slug)).toEqual(Y2028);
    expect(dates(statewide, refOf('tiger:sldl:02001').slug)).toEqual([...Y2026, ...Y2028]);
    expect(dates(statewide, refOf('tiger:cd:0200').slug)).toEqual([...Y2026, ...Y2028]);
    // The federal and state primaries carry no party.
    const primaries = statewide.expand.elections.filter((e) => e.kind === 'primary');
    expect(primaries.length).toBeGreaterThan(0);
    expect(primaries.filter((e) => e.party !== null)).toEqual([]);
    // Retention: each seat's year follows its judge's appointment, which no source read gives, so
    // the window holds no retention election (D-923).
    for (const title of [
      'Justice of the Alaska Supreme Court',
      'Judge of the Alaska Court of Appeals',
    ]) {
      expect(datesOf(capture('courts'), STATE, title), title).toEqual([]);
    }
    // Boroughs and unified municipalities: Fairbanks moves from October to November starting in
    // 2027 (Proposition 2, Oct. 6, 2026); Juneau elects part of its assembly every October; the
    // mayors of Juneau and Anchorage, elected in 2024 for three years, in 2027 (Anchorage on the
    // first Tuesday of April, 6 April 2027).
    const boroughs = capture('counties/boroughs');
    const unified = capture('counties/unified');
    expect(datesOf(boroughs, FAIRBANKS_BOROUGH, 'Fairbanks North Star Borough Assembly')).toEqual([
      '2026-10-06 general null',
      '2027-11-02 general null',
      '2028-11-07 general null',
      '2029-11-06 general null',
    ]);
    expect(datesOf(unified, JUNEAU, 'Juneau Assembly')).toEqual(OCTOBERS);
    expect(datesOf(unified, JUNEAU, 'Mayor of Juneau')).toEqual(['2027-10-05 general null']);
    expect(datesOf(unified, ANCHORAGE, 'Mayor of Anchorage')).toEqual(['2027-04-06 general null']);
    // A borough mayor with no cited year waits for a cycle a source anchors (D-923).
    expect(datesOf(boroughs, MATSU, 'Matanuska-Susitna Borough Mayor')).toEqual([]);
    // Schools: the regional and borough boards every first Tuesday of October.
    const schools = capture('schools');
    for (const [key, title] of [
      [HAINES_SCHOOLS, 'Haines Borough School District School Board'],
      [LOWER_KUSKOKWIM, 'Lower Kuskokwim School District Regional School Board'],
    ] as const) {
      expect(datesOf(schools, key, title), title).toEqual(OCTOBERS);
    }
    // No special district has a contest.
    const special = capture('special-districts');
    expect(
      [COOK_INLET_RHA, SEAPA].flatMap((key) =>
        officesOf(special, key).flatMap((o) => electionsOf(special, o.slug)),
      ),
    ).toEqual([]);
  });

  it('filing tracks follow the rules', () => {
    // A state representative's 2026 papers: the one declaration by 5:00 p.m. on Monday, 1 June
    // (AS 15.25.040(a)), and the write-in letter five days before the general, Thursday,
    // 29 October (AS 15.25.105(c)). No party_primary track.
    const statewide = capture('statewide');
    const house = refOf('tiger:sldl:02001').slug;
    expect(tracksOn(statewide, house, '2026-08-18')).toEqual([
      ['nonpartisan', null, '2026-06-01', '17:00'],
    ]);
    expect(tracksOn(statewide, house, '2026-11-03')).toEqual([
      ['write_in', null, '2026-10-29', null],
    ]);
    expect(statewide.deadlines.tracks.filter((t) => t.track === 'party_primary')).toEqual([]);
    // Anchorage's mayor files from the 81st to the 67th day before 6 April 2027: Friday,
    // 15 January to Friday, 29 January at 5:00 p.m. (AMC 28.30.030C).
    const unified = capture('counties/unified');
    const mayor = officeByTitle(unified, ANCHORAGE, 'Mayor of Anchorage');
    expect(tracksOn(unified, mayor.slug, '2027-04-06')).toEqual([
      ['nonpartisan', '2027-01-15', '2027-01-29', '17:00'],
    ]);
    // The Lower Kuskokwim regional board, 5 October 2027: the declaration by the first Friday of
    // August (August 1, 2027 is a Sunday, so Friday, August 6) and the write-in letter five days
    // before the election, Thursday, 30 September (6 AAC 27.035, 27.036).
    const schools = capture('schools');
    const regional = officeByTitle(
      schools,
      LOWER_KUSKOKWIM,
      'Lower Kuskokwim School District Regional School Board',
    );
    expect(tracksOn(schools, regional.slug, '2027-10-05')).toEqual([
      ['nonpartisan', null, '2027-08-06', null],
      ['write_in', null, '2027-09-30', null],
    ]);
    // A borough school board files as the borough's ordinance provides: no track.
    const haines = officeByTitle(
      schools,
      HAINES_SCHOOLS,
      'Haines Borough School District School Board',
    );
    expect(tracksOn(schools, haines.slug, '2027-10-05')).toEqual([]);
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

describe('Alaska statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed (statewide, counties,
  // municipal, schools, courts and party; the special-districts fragment did not change), each
  // reading on the merged expansion over that family's saved units the rows the family wrote,
  // worked by hand from its fragment and the section it quotes. An entry with a `powers` list
  // replaces its type's defaults; an entry with none keeps them, unquoted (PIPE-data-relevance).
  const AS = (first: string, last: string) =>
    `https://www.akleg.gov/basis/statutes.asp?media=print&secStart=${first}&secEnd=${last}`;
  const CONSTITUTION = 'https://ltgov.alaska.gov/information/alaskas-constitution/';
  type PowerRow = [string, number, string | null, string | null];

  /** The office's power rows as the expansion writes them: [power, relevance, quote, source_url]. */
  function powersOf(name: Capture, key: string, title: string): PowerRow[] {
    const run = capture(name);
    const slug = officeByTitle(run, key, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** The rows without their quotes: [power, relevance, source_url]. */
  function cited(name: Capture, key: string, title: string) {
    return powersOf(name, key, title).map((r) => [r[0], r[1], r[3]]);
  }

  it('statewide: the Lieutenant Governor runs the elections, the Governor appoints and vetoes', () => {
    // AS 15.10.105(a) at 3 and AS 44.19.020(1) at 2.
    expect(powersOf('statewide', STATE, 'Lieutenant Governor of Alaska')).toEqual([
      [
        'election-administration',
        3,
        'The lieutenant governor shall control and supervise the division of elections.',
        AS('15.10.105', '15.10.125'),
      ],
      [
        'election-rules-enforcement',
        2,
        'The lieutenant governor shall (1) administer state election laws;',
        AS('44.19.010', '44.19.030'),
      ],
    ]);
    // The veto (art. II, § 15) and the treasury's investment (art. IX, § 16) at 2; five boards and
    // commissions the Governor appoints at 1.
    expect(cited('statewide', STATE, 'Governor of Alaska')).toEqual([
      ['election-rules-enforcement', 1, AS('15.13.020', '15.13.030')],
      ['oil-gas-permits', 1, AS('31.05.005', '31.05.009')],
      ['pension-investment', 1, AS('37.10.210', '37.10.220')],
      ['public-fund-investment', 2, CONSTITUTION],
      ['state-education-policy', 1, AS('14.07.085', '14.07.125')],
      ['state-legislation', 2, CONSTITUTION],
      ['utility-rates', 1, AS('42.04.020', '42.04.030')],
    ]);
  });

  it("counties: the assembly's eight rows, the mayor's veto, Juneau's mayor sits in the Assembly", () => {
    // AS 29.35.180, 29.35.144(b), 29.45.050(m), 29.45.010(a), 29.35.010(1), 14.14.060(c),
    // 29.45.200(a), 29.35.015; the defaults with no grant read are not carried.
    const assembly = [
      ['assessment-appeals', 2, AS('29.45.160', '29.45.250')],
      ['building-energy-codes', 2, AS('29.35.010', '29.35.490')],
      ['property-tax-levy', 2, AS('29.45.010', '29.45.110')],
      ['public-employee-bargaining', 2, AS('29.35.010', '29.35.490')],
      ['public-fund-investment', 2, AS('29.35.010', '29.35.490')],
      ['school-governance', 1, AS('14.14.060', '14.14.065')],
      ['tax-abatements', 2, AS('29.45.010', '29.45.110')],
      ['zoning-land-use', 3, AS('29.35.010', '29.35.490')],
    ];
    expect(
      cited('counties/boroughs', MATSU, 'Matanuska-Susitna Borough Assembly Member, District 1'),
    ).toEqual(assembly);
    // The mayor names the planning commission (29.40.020(a)) and vetoes the levy (29.20.270(a)).
    expect(powersOf('counties/boroughs', MATSU, 'Matanuska-Susitna Borough Mayor')).toEqual([
      [
        'property-tax-levy',
        2,
        'the mayor may veto an ordinance, resolution, motion, or other action of the governing body and may strike or reduce appropriation items.',
        AS('29.20.010', '29.20.640'),
      ],
      [
        'zoning-land-use',
        1,
        'A member shall be appointed by the borough mayor for a term of three years subject to confirmation by the assembly, except that a member from a home rule or first class city shall be selected from a list of recommendations submitted by the council.',
        AS('29.40.010', '29.40.200'),
      ],
    ]);
    // The Haines assembly placeholder takes no power row (PIPE-expand step 2).
    const haines = officeByTitle(
      capture('counties/boroughs'),
      HAINES_BOROUGH,
      'Haines Borough Assembly',
    );
    expect(
      capture('counties/boroughs').expand.officePowers.filter((p) => p.office_key === haines.slug),
    ).toEqual([]);
    // The Mayor of Juneau is a member of the Assembly: the Assembly's rows, the same quotes.
    expect(cited('counties/unified', JUNEAU, 'Mayor of Juneau')).toEqual(assembly);
  });

  it("municipal: a first class council's eight rows, a second class city levies by referendum", () => {
    // AS 29.40.010(b), 29.45.010(b), 29.45.050(m), 29.35.144(b), 29.35.100(a), 29.35.070(a),
    // 23.40.255(a), 15.13.010(c), each 2.
    expect(cited('municipal', NOME, 'Nome city City Council')).toEqual([
      ['building-energy-codes', 2, AS('29.35.010', '29.35.490')],
      ['local-campaign-finance', 2, AS('15.13.010', '15.13.012')],
      ['police-jail-budget', 2, AS('29.35.010', '29.35.490')],
      ['property-tax-levy', 2, AS('29.45.010', '29.45.710')],
      ['public-employee-bargaining', 2, AS('23.40.070', '23.40.260')],
      ['tax-abatements', 2, AS('29.45.010', '29.45.710')],
      ['utility-rates', 2, AS('29.35.010', '29.35.490')],
      ['zoning-land-use', 2, AS('29.40.010', '29.40.200')],
    ]);
    // The first class mayor's veto (AS 29.20.270(a)) reaches the budget and the levy.
    expect(cited('municipal', NOME, 'Nome city Mayor')).toEqual([
      ['police-jail-budget', 2, AS('29.20.010', '29.20.640')],
      ['property-tax-levy', 2, AS('29.20.010', '29.20.640')],
    ]);
    // Savoonga (population <= 1,000) is a placeholder office and carries no powers; the larger
    // second class council entry still carries the AS 29.45.590 referendum levy power.
    expect(powersOf('municipal', SAVOONGA, 'Savoonga city City Council')).toEqual([]);
    const secondClassEntry = capture('municipal')
      .template.template.government_types.flatMap((g) => g.offices)
      .find((o) => o.key === 'second-class-city-council-l-z');
    const levy = secondClassEntry?.powers.find((p) => p.power === 'property-tax-levy');
    expect(
      levy === undefined ? undefined : [levy.power, levy.relevance, levy.quote, levy.source_url],
    ).toEqual([
      'property-tax-levy',
      2,
      'A second class city may by referendum levy property taxes as provided for first class cities.',
      AS('29.45.010', '29.45.710'),
    ]);
    // Fairbanks's charter was not read: its mayor keeps the `mayor` defaults, unquoted.
    expect(powersOf('municipal', FAIRBANKS_CITY, 'Fairbanks city Mayor')).toEqual([
      ['public-employee-bargaining', 2, null, null],
      ['rent-tenant-rules', 3, null, null],
      ['zoning-land-use', 3, null, null],
    ]);
  });

  it('schools: a regional board governs its schools and controls its employees', () => {
    // AS 14.08.041(a) and 14.08.101(4), each 3; the levy and abatement defaults are not carried.
    expect(
      powersOf('schools', LOWER_KUSKOKWIM, 'Lower Kuskokwim School District Regional School Board'),
    ).toEqual([
      [
        'public-employee-bargaining',
        3,
        'appoint, compensate, and otherwise control all school employees in accordance with this title; these employees are not subject to AS 39.25 (State Personnel Act)',
        AS('14.08.011', '14.08.171'),
      ],
      [
        'school-governance',
        3,
        'A regional educational attendance area shall be operated on an areawide basis under the management and control of a regional school board.',
        AS('14.08.011', '14.08.171'),
      ],
    ]);
  });

  it('courts: the Court of Appeals reviews sentences, every justice and judge retires at seventy', () => {
    // AS 22.07.020(b) and AS 22.05.010(a), both at 2.
    expect(cited('courts', STATE, 'Judge of the Alaska Court of Appeals')).toEqual([
      ['bail-and-sentencing', 2, AS('22.07.010', '22.07.100')],
    ]);
    expect(powersOf('courts', STATE, 'Justice of the Alaska Supreme Court')).toEqual([
      [
        'bail-and-sentencing',
        2,
        'The supreme court has final appellate jurisdiction in all actions and proceedings.',
        AS('22.05.010', '22.05.200'),
      ],
    ]);
    // Alaska Const. art. IV, § 11.
    for (const title of [
      'Justice of the Alaska Supreme Court',
      'Judge of the Alaska Court of Appeals',
    ]) {
      const office = officeByTitle(capture('courts'), STATE, title);
      expect(
        (office.eligibility ?? [])
          .filter((item) => item.source_url === CONSTITUTION)
          .map((item) => [item.kind, item.value, item.quote]),
        title,
      ).toEqual([
        [
          'other',
          'retires at the age of seventy',
          'Justices and judges shall be retired at the age of seventy except as provided in this article.',
        ],
      ]);
    }
  });

  it('party: no committee entry has a term start, and no party office is made', () => {
    // Title 15 fixes no day a committee member's term begins; the selection stays `none`.
    const run = capture('party');
    const committee = run.template.template.party_committee;
    expect(committee.selection.value).toBe('none');
    expect(committee.offices.map((o) => [o.key, o.term_start])).toEqual([
      ['precinct-party-committee-member', null],
      ['party-district-committee-member', null],
    ]);
    expect(run.expand.jurisdictions.filter((j) => j.kind === 'party')).toEqual([]);
  });
});
