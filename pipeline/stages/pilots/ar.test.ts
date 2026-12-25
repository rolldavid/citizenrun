// Arkansas's template, the folder data/templates/ar/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the 2026 calendar the fixtures
// reproduce: the preferential primary on 3 March 2026 (Ark. Code § 7-7-203(b), Act 405 of 2025),
// the general primary, its runoff, four weeks later on 31 March (§ 7-7-203(a)), the general on
// 3 November (§ 7-5-102) and the county and municipal runoff on 1 December (§ 7-5-106); the party
// filing period from noon Monday 3 November 2025 to noon on the eighth day, moved from Veterans Day
// to Wednesday 12 November (§ 7-1-108); the nonpartisan judicial and prosecutor elections with the
// preferential primary and their runoffs with the general; the municipal petition week ending
// ninety days before the general (§ 14-42-206(b)(1)): 29 July to 5 August 2026. The window runs to
// 2028, so two-year offices also show their 2028 cycle: preferential primary 7 March, general
// primary 4 April, general 7 November, runoff 5 December, filing 1 to 9 November 2027.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { arRules } from '@citizenrun/rules/states/ar';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ar');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ar');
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

const STATE = 'state:AR';
const STATE_DISTRICT = 'tiger:state:05';
// One county of each quorum court class of § 14-14-402 (counties family).
const CALHOUN = 'census:122822'; // population 4,690: nine districts
const BAXTER = 'census:160854'; // population 43,007: eleven districts
const CRAIGHEAD = 'census:207541'; // population 115,852: thirteen districts
const PULASKI = 'census:160880'; // population 401,209: fifteen districts
const LITTLE_ROCK = 'census:100435'; // a city of the first class of 50,000 or more
const ALEXANDER = 'census:161047'; // a city of the first class of 2,500 to 49,999
const WRIGHTSVILLE = 'census:122922'; // a city under 2,500
const POYEN = 'census:100388'; // an incorporated town
const SCRANTON = 'census:100596'; // a school district
const CARROLL_CONSERVATION = 'census:141497'; // the conservation district block (elected)
const CONWAY_REGIONAL_WATER = 'census:192370'; // the regional water distribution block (elected)
const DICKSON_STREET = 'census:195484'; // a property owners' improvement district: no office
const CONWAY_LEVEE = 'census:100475'; // a levee district no block classifies
const CALHOUN_DEMOCRATS = 'party:AR:05013:democratic';
const CALHOUN_REPUBLICANS = 'party:AR:05013:republican';

type Row = [string, string, number, boolean, string];
type TrackRow = [string, string | null, string | null];
type ElectionRow = [string, string, string | null, TrackRow[]];

const runs = new Map<Capture, PilotRun>();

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

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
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

/** Each election of the office with its tracks: kind, the opening day and the closing day. */
function elections(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e): ElectionRow => [
    e.election_date,
    e.kind,
    e.party,
    tracksOf(run, e.source_key).map((t): TrackRow => [t.track, t.opens_on, t.closes_on]),
  ]);
}

beforeAll(async () => {
  for (const name of CAPTURES) {
    const units = await loadPilotUnits(join(FIXTURE, name));
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: arRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

const PARTY_2026: TrackRow[] = [['party_primary', '2025-11-03', '2025-11-12']];
const INDEPENDENT_2026: TrackRow[] = [['independent', '2025-11-03', '2025-11-12']];
// The 2026 partisan cycle of a four-year county office: the preferential primary per party, the
// general primary (a runoff) with no filing, the general with the independent's track and the
// county runoff.
const COUNTY_2026: ElectionRow[] = [
  ['2026-03-03', 'primary', 'democratic', PARTY_2026],
  ['2026-03-03', 'primary', 'republican', PARTY_2026],
  ['2026-03-31', 'primary_runoff', 'democratic', []],
  ['2026-03-31', 'primary_runoff', 'republican', []],
  ['2026-11-03', 'general', null, INDEPENDENT_2026],
  ['2026-12-01', 'general_runoff', null, []],
];
// The same cycle in 2028, for the two-year justices of the peace: filing 1 to 9 November 2027.
const PARTY_2028: TrackRow[] = [['party_primary', '2027-11-01', '2027-11-09']];
const COUNTY_2028: ElectionRow[] = [
  ['2028-03-07', 'primary', 'democratic', PARTY_2028],
  ['2028-03-07', 'primary', 'republican', PARTY_2028],
  ['2028-04-04', 'primary_runoff', 'democratic', []],
  ['2028-04-04', 'primary_runoff', 'republican', []],
  ['2028-11-07', 'general', null, [['independent', '2027-11-01', '2027-11-09']]],
  ['2028-12-05', 'general_runoff', null, []],
];
// A nonpartisan judicial or prosecutor seat of 2026: elected at the preferential primary, the
// general its runoff with no filing.
const NONPARTISAN_2026: ElectionRow[] = [
  ['2026-03-03', 'primary', null, [['nonpartisan', '2025-11-03', '2025-11-12']]],
  ['2026-11-03', 'general', null, []],
];

describe('Arkansas, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'AR',
      officeTypeIds,
      powerIds,
      rules: arRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'AR',
      'Arkansas',
      'ar',
    ]);
    expect(template.government_types.map((g) => [g.key, g.kind, g.elected.value])).toEqual([
      ['county', 'county', true],
      ['municipality', 'city', true],
      ['school-district', 'school_district', true],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // The counties family's prosecuting attorneys' districts and the courts family's 76 sets.
    expect(template.county_sets).toHaveLength(104);
    // Every statewide entry on a county union names no Wikidata position (validator rule 6).
    for (const entry of template.statewide.filter((e) => e.district?.county_union !== undefined)) {
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
    // D-321's order: water first (no fire block), then the rest; two blocks elect their boards.
    expect(template.special_districts).toHaveLength(19);
    expect(template.special_districts[0]?.key).toBe('regional-water-distribution-district');
    expect(template.special_districts.filter((b) => b.elected.value).map((b) => b.key)).toEqual([
      'regional-water-distribution-district',
      'conservation-district',
    ]);
    expect(template.county_pay).toBe('local');
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect(template.party_committee.offices.map((o) => [o.key, o.office_type])).toEqual([
      ['county-committee-member', 'party-precinct-committee'],
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('AR')).toBe(arRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the constitutional officers, the retirement systems' member-elected trustees and
    // the courts family's Supreme Court.
    const justice = (n: number): Row => [
      `Associate Justice of the Arkansas Supreme Court, Position ${String(n)}`,
      'state-appellate-judge',
      1,
      false,
      STATE_DISTRICT,
    ];
    expect(rows(capture('statewide'), STATE)).toEqual(
      [
        [
          "Arkansas State Highway Employees' Retirement System Board of Trustees, elected members",
          'pension-board',
          3,
          false,
          STATE_DISTRICT,
        ],
        [
          'Arkansas State Police Retirement System Board of Trustees, member trustees',
          'pension-board',
          2,
          false,
          STATE_DISTRICT,
        ],
        [
          'Arkansas Teacher Retirement System Board of Trustees, elected members',
          'pension-board',
          11,
          false,
          STATE_DISTRICT,
        ],
        ...[2, 3, 4, 5, 6, 7].map(justice),
        ['Attorney General of Arkansas', 'attorney-general', 1, false, STATE_DISTRICT],
        ['Auditor of State of Arkansas', 'statewide-executive-other', 1, false, STATE_DISTRICT],
        [
          'Chief Justice of the Arkansas Supreme Court',
          'state-appellate-judge',
          1,
          false,
          STATE_DISTRICT,
        ],
        [
          'Commissioner of State Lands of Arkansas',
          'oil-gas-land-commission',
          1,
          false,
          STATE_DISTRICT,
        ],
        ['Governor of Arkansas', 'governor', 1, false, STATE_DISTRICT],
        ['Lieutenant Governor of Arkansas', 'statewide-executive-other', 1, false, STATE_DISTRICT],
        ['Secretary of State of Arkansas', 'secretary-of-state', 1, false, STATE_DISTRICT],
        ['Treasurer of State of Arkansas', 'state-treasurer', 1, false, STATE_DISTRICT],
      ].sort(byFirst),
    );

    // Counties: the county officers (the county clerk on its placeholder entry) and one justice of
    // the peace per quorum court district, by the population classes of § 14-14-402.
    const calhoun = 'tiger:county:05013';
    const jp = (key: string, county: string, n: number): Row => [
      `${county} County Justice of the Peace, District ${String(n)}`,
      'county-commission',
      1,
      false,
      `parent_fallback:${key}:district-${String(n)}`,
    ];
    expect(rows(capture('counties'), CALHOUN)).toEqual(
      [
        ['Calhoun County Assessor', 'county-assessor', 1, false, calhoun],
        ['Calhoun County Circuit Clerk', 'county-row-other', 1, false, calhoun],
        ['Calhoun County Clerk', 'county-clerk', 1, true, calhoun],
        ['Calhoun County Constable', 'county-row-other', 1, false, calhoun],
        ['Calhoun County Coroner', 'county-row-other', 1, false, calhoun],
        ['Calhoun County Judge', 'county-executive', 1, false, calhoun],
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => jp(CALHOUN, 'Calhoun', n)),
        ['Calhoun County Sheriff', 'sheriff', 1, false, calhoun],
        ['Calhoun County Surveyor', 'county-row-other', 1, false, calhoun],
        ['Calhoun County Treasurer', 'county-treasurer', 1, false, calhoun],
      ].sort(byFirst),
    );
    const quorumCourt = (key: string) =>
      officesOf(capture('counties'), key).filter((o) => o.office_type_id === 'county-commission')
        .length;
    expect([CALHOUN, BAXTER, CRAIGHEAD, PULASKI].map(quorumCourt)).toEqual([9, 11, 13, 15]);

    // Municipal: each class's mayor, clerk or recorder-treasurer, treasurer and attorney, and the
    // council on the class's placeholder entry (its wards and positions are each city's).
    const place = (geoid: string) => `tiger:place:${geoid}`;
    expect(rows(capture('municipal'), LITTLE_ROCK)).toEqual([
      ['Little Rock city City Attorney', 'city-officer', 1, false, place('0541000')],
      ['Little Rock city City Clerk', 'city-officer', 1, false, place('0541000')],
      ['Little Rock city City Council', 'city-council', 1, false, place('0541000')],
      ['Little Rock city City Treasurer', 'city-officer', 1, false, place('0541000')],
      ['Little Rock city Mayor', 'mayor', 1, false, place('0541000')],
    ]);
    expect(rows(capture('municipal'), ALEXANDER)).toEqual([
      ['Alexander city City Attorney', 'city-officer', 1, false, place('0500580')],
      ['Alexander city City Clerk', 'city-officer', 1, false, place('0500580')],
      ['Alexander city City Council', 'city-council', 1, false, place('0500580')],
      ['Alexander city City Treasurer', 'city-officer', 1, false, place('0500580')],
      ['Alexander city Mayor', 'mayor', 1, false, place('0500580')],
    ]);
    expect(rows(capture('municipal'), WRIGHTSVILLE)).toEqual([
      ['Wrightsville city City Attorney', 'city-officer', 1, false, place('0576970')],
      ['Wrightsville city City Council', 'city-council', 1, false, place('0576970')],
      ['Wrightsville city Mayor', 'mayor', 1, false, place('0576970')],
      [
        'Wrightsville city Treasurer or Clerk-Treasurer',
        'city-officer',
        1,
        false,
        place('0576970'),
      ],
    ]);
    expect(rows(capture('municipal'), POYEN)).toEqual([
      ['Poyen town Mayor', 'mayor', 1, false, place('0557080')],
      ['Poyen town Recorder-Treasurer', 'city-officer', 1, false, place('0557080')],
      ['Poyen town Town Attorney', 'city-officer', 1, false, place('0557080')],
      ['Poyen town Town Council', 'city-council', 1, false, place('0557080')],
    ]);

    // Schools: the board of directors on its placeholder entry (zones and positions are each
    // district's).
    expect(rows(capture('schools'), SCRANTON)).toEqual([
      [
        'Scranton School District Board of Directors',
        'school-board',
        1,
        false,
        'tiger:unsd:0512180',
      ],
    ]);

    // Special districts: the conservation district's three elected directors; the regional water
    // distribution district's real board entry (seat_count_known: false); a property owners'
    // district with no office; a levee district no block classifies on its placeholder.
    const districts = capture('special-districts');
    expect(rows(districts, CARROLL_CONSERVATION)).toEqual([
      [
        'Carroll County Conservation District Director',
        'soil-water-conservation-board',
        3,
        false,
        `county_approx:${CARROLL_CONSERVATION}`,
      ],
    ]);
    expect(rows(districts, CONWAY_REGIONAL_WATER)).toEqual([
      [
        'Conway County Regional Water Distribution District Board',
        'water-district-board',
        1,
        false,
        `county_approx:${CONWAY_REGIONAL_WATER}`,
      ],
    ]);
    expect(rows(districts, DICKSON_STREET)).toEqual([]);
    expect(rows(districts, CONWAY_LEVEE)).toEqual([
      [
        'Conway County Levee District 1',
        'special-district-other',
        1,
        true,
        `county_approx:${CONWAY_LEVEE}`,
      ],
    ]);

    // Party: one county committee member per county and party, the placeholder entry with one
    // seat in place of the per-precinct seats.
    for (const [key, label] of [
      [CALHOUN_DEMOCRATS, 'Democratic'],
      [CALHOUN_REPUBLICANS, 'Republican'],
    ] as const) {
      expect(rows(capture('party'), key)).toEqual([
        [
          `Calhoun County ${label} Party County Committee Member`,
          'party-precinct-committee',
          1,
          true,
          `county_approx:${key}`,
        ],
      ]);
    }
  });

  it('prosecuting attorneys and judges sit on their district county unions', () => {
    const courts = capture('courts');
    const onUnions = officesOf(courts, STATE).filter((o) =>
      o.district_key.startsWith('county_union:'),
    );
    // The courts capture holds Pulaski, Craighead, Baxter and Calhoun: the 6th, 2nd, 14th and 13th
    // circuits and prosecuting attorney districts, Court of Appeals districts 6, 1, 2 and 5 and
    // state district court districts 31, 19, 10 and 34.
    expect([...new Set(onUnions.map((o) => o.district_key))].sort()).toEqual([
      'county_union:AR:court-appeals-1',
      'county_union:AR:court-appeals-2',
      'county_union:AR:court-appeals-5',
      'county_union:AR:court-appeals-6',
      'county_union:AR:court-circuit-13',
      'county_union:AR:court-circuit-14',
      'county_union:AR:court-circuit-2',
      'county_union:AR:court-circuit-6',
      'county_union:AR:court-district-10',
      'county_union:AR:court-district-19',
      'county_union:AR:court-district-31',
      'county_union:AR:court-district-34',
      'county_union:AR:pa-district-13',
      'county_union:AR:pa-district-14',
      'county_union:AR:pa-district-2',
      'county_union:AR:pa-district-6',
    ]);
    for (const office of onUnions) {
      expect(['trial-judge', 'state-appellate-judge', 'district-attorney'], office.title).toContain(
        office.office_type_id,
      );
    }
    expect(
      onUnions
        .filter((o) => o.office_type_id === 'district-attorney')
        .map((o) => o.title)
        .sort(),
    ).toEqual([
      'Prosecuting Attorney, Fourteenth Judicial District',
      'Prosecuting Attorney, Second Judicial District',
      'Prosecuting Attorney, Sixth Judicial District',
      'Prosecuting Attorney, Thirteenth Judicial District',
    ]);
  });

  it('elections follow the schedules', () => {
    // A statewide constitutional officer: the 2026 cycle, no December runoff.
    expect(elections(capture('statewide'), STATE, 'Governor of Arkansas')).toEqual(
      COUNTY_2026.slice(0, 5),
    );
    // County officers for four years, elected in 2026, and the county clerk's placeholder entry
    // with its schedule.
    expect(elections(capture('counties'), PULASKI, 'Pulaski County Sheriff')).toEqual(COUNTY_2026);
    expect(elections(capture('counties'), PULASKI, 'Pulaski County Clerk')).toEqual(COUNTY_2026);
    // A justice of the peace, elected every two years.
    expect(
      elections(capture('counties'), PULASKI, 'Pulaski County Justice of the Peace, District 1'),
    ).toEqual([...COUNTY_2026, ...COUNTY_2028]);
    // Nonpartisan: a Supreme Court position, a circuit and a prosecuting attorney of 2026.
    expect(
      elections(
        capture('statewide'),
        STATE,
        'Associate Justice of the Arkansas Supreme Court, Position 3',
      ),
    ).toEqual(NONPARTISAN_2026);
    expect(
      elections(capture('courts'), STATE, 'Prosecuting Attorney, Sixth Judicial District'),
    ).toEqual(NONPARTISAN_2026);
    expect(elections(capture('courts'), STATE, 'Circuit Judge, Sixth Judicial Circuit')).toEqual([
      ...NONPARTISAN_2026,
      ['2028-03-07', 'primary', null, [['nonpartisan', '2027-11-01', '2027-11-09']]],
      ['2028-11-07', 'general', null, []],
    ]);
    // The town council: the nonpartisan general and its runoff, the petition week ending ninety
    // days before (5 August 2026; 9 August 2028).
    expect(elections(capture('municipal'), POYEN, 'Poyen town Town Council')).toEqual([
      ['2026-11-03', 'general', null, [['independent', '2026-07-29', '2026-08-05']]],
      ['2026-12-01', 'general_runoff', null, []],
      ['2028-11-07', 'general', null, [['independent', '2028-08-02', '2028-08-09']]],
      ['2028-12-05', 'general_runoff', null, []],
    ]);
    // The annual school election with the preferential primary, its runoff with the general.
    expect(
      elections(capture('schools'), SCRANTON, 'Scranton School District Board of Directors'),
    ).toEqual([
      ['2026-03-03', 'general', null, [['nonpartisan', '2025-11-03', '2025-11-12']]],
      ['2026-11-03', 'general_runoff', null, []],
      ['2028-03-07', 'general', null, [['nonpartisan', '2027-11-01', '2027-11-09']]],
      ['2028-11-07', 'general_runoff', null, []],
    ]);
    // Committee members on their own party's preferential primary ballot, every two years.
    expect(
      elections(
        capture('party'),
        CALHOUN_DEMOCRATS,
        'Calhoun County Democratic Party County Committee Member',
      ),
    ).toEqual([
      ['2026-03-03', 'primary', 'democratic', PARTY_2026],
      ['2028-03-07', 'primary', 'democratic', PARTY_2028],
    ]);
    // The conservation directors' schedule returns no contest; step 3's placeholders have none.
    const districts = capture('special-districts');
    for (const key of [CARROLL_CONSERVATION, CONWAY_REGIONAL_WATER, CONWAY_LEVEE]) {
      expect(
        officesOf(districts, key).flatMap((o) => electionsOf(districts, o.slug)),
        key,
      ).toEqual([]);
    }
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

describe('Arkansas statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed in a value (the
  // special-district fragment is unchanged and the party fragment gained a comment only), each
  // reading on the merged expansion over that family's saved units one value the family wrote,
  // worked by hand from its fragment and the section it quotes.
  const ELC =
    'https://www.sos.arkansas.gov/uploads/elections/Arkansas_Election_Laws_and_Constitution_2025_Edition.pdf';
  const ACT_419 =
    'https://arkleg.state.ar.us/Acts/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2F&file=419.pdf&ddBienniumSession=2025%2F2025R';
  const LAND_STATUTES =
    'https://coslstorage.blob.core.windows.net/web-resources/mineral-leasing/Natural%20Recources%20statutes%20(for%20web)%202-2026.pdf';
  const AUDIT_REPRINT =
    'https://arklegaudit.gov/docs/Compliance_Report_Ark_Code_Ann_014-58-101.pdf';
  const CIRCUIT_COURTS = 'https://arcourts.gov/courts/circuit-courts';
  const DISTRICT_COURTS = 'https://arcourts.gov/courts/district-courts';
  const ORDER_18 =
    'Supreme Court Administrative Order 18 provides that a state district court judge may be referred matters pending in circuit court including but not limited to protective orders, forcible entry, and detainer, unlawful detainer, and matters of an emergency or uncontested nature.';
  type PowerRow = [string, number, string | null, string | null];

  /** The office's power rows as the expansion writes them, by power id. */
  function powersOf(name: Capture, key: string, title: string): PowerRow[] {
    const run = capture(name);
    const slug = officeByTitle(run, key, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  it('statewide: the Treasurer invests State Treasury funds and the land commissioner leases', () => {
    // § 19-3-404(b) as Act 419 of 2025 recodified it, 2 (the State Board of Finance sets policy).
    expect(powersOf('statewide', STATE, 'Treasurer of State of Arkansas')).toEqual([
      [
        'public-fund-investment',
        2,
        '(b) The Treasurer of State may invest or deposit funds in the State',
        ACT_419,
      ],
    ]);
    // § 22-5-801(a), in the Commissioner's own publication of the subchapter, 3; the type's
    // `oil-gas-permits` default is not carried.
    expect(
      powersOf('statewide', STATE, 'Commissioner of State Lands of Arkansas').map((r) => [
        r[0],
        r[1],
        r[3],
      ]),
    ).toEqual([['state-land-leasing', 3, LAND_STATUTES]]);
  });

  it('counties: the sheriff commits offenders to jail, and the quorum court holds four powers', () => {
    // § 14-14-1301(a)(5)(B)(i), in the Secretary of State's compilation, 3.
    expect(powersOf('counties', CRAIGHEAD, 'Craighead County Sheriff')).toEqual([
      [
        'jail-and-patrol',
        3,
        'The sheriff shall: (i) Apprehend and commit to jail all felons and other offenders;',
        ELC,
      ],
    ]);
    // Art. 7, § 30, 2; Amendment 61, 2; Amendment 55, § 4, 3; Amendment 32, § 2, 1: every
    // justice of the peace of the nine-district class, all quoted from the compilation.
    const justice = powersOf(
      'counties',
      CALHOUN,
      'Calhoun County Justice of the Peace, District 1',
    );
    expect(justice.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['local-transport-funding', 2, ELC],
      ['property-tax-levy', 2, ELC],
      ['public-employee-bargaining', 3, ELC],
      ['public-hospital-governance', 1, ELC],
    ]);
    expect(justice.every((r) => (r[2]?.length ?? 0) > 0)).toBe(true);
  });

  it('municipal: the mayor proposes the budget, vetoes ordinances, appoints department heads, and sits on the depository board', () => {
    expect(powersOf('municipal', LITTLE_ROCK, 'Little Rock city Mayor')).toEqual([
      [
        'police-jail-budget',
        2,
        'On or before December 1 of each year, the mayor of all cities and incorporated towns having the mayor-council form of government shall submit to the governing body of the city or town, for its approval or disapproval, a proposed budget for operation of the city or town from January 1 to December 31 of the forthcoming year.',
        AUDIT_REPRINT,
      ],
      [
        'property-tax-levy',
        2,
        '(A) A mayor may veto within five (5) days, Sundays excepted, after the action of the city council thereon, any ordinance, resolution, or order adopted or made by the council, or any part thereof, which in his or her judgment is contrary to the public interest',
        ELC,
      ],
      [
        'public-employee-bargaining',
        2,
        "(a)(1) Mayors in cities of the first class and second class and incorporated towns shall have the power to appoint and remove all department heads, including city and town marshals when an ordinance has been passed making city and town marshals appointed, unless the city or town council shall vote by a two-thirds majority of the total membership of the council to override the mayor's action.",
        ELC,
      ],
      [
        'public-fund-investment',
        2,
        '(1) Except as provided in subdivision (b)(2) of this section, the following persons shall constitute a three-member board to designate depositories and supervise the depositing of municipal funds: (A) A mayor;',
        AUDIT_REPRINT,
      ],
      [
        'zoning-land-use',
        2,
        '(A) A mayor may veto within five (5) days, Sundays excepted, after the action of the city council thereon, any ordinance, resolution, or order adopted or made by the council, or any part thereof, which in his or her judgment is contrary to the public interest',
        ELC,
      ],
    ]);
    // The council entry has seat_count_known: false and expands its statutory powers.
    expect(
      powersOf('municipal', LITTLE_ROCK, 'Little Rock city City Council').map((r) => [r[0], r[1]]),
    ).toEqual([
      ['police-jail-budget', 2],
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['public-fund-investment', 1],
      ['zoning-land-use', 3],
    ]);
  });

  it("schools: the board's budget and proposed rate are quoted, on its placeholder entry", () => {
    // Ark. Const. art. 14, § 3(c)(1), 3 and 2, in the compilation; the entry is the type's
    // placeholder, so Scranton's board office carries no power row.
    const board = capture('schools')
      .template.template.government_types.find((g) => g.key === 'school-district')
      ?.offices.find((o) => o.key === 'board-of-directors');
    expect(board?.powers.map((p) => [p.power, p.relevance, p.source_url, p.citation])).toEqual([
      ['school-governance', 3, ELC, 'Ark. Const. art. 14, § 3(c)(1)'],
      ['property-tax-levy', 2, ELC, 'Ark. Const. art. 14, § 3(c)(1)'],
    ]);
    expect(board?.partisan?.source_url).toBe(ELC);
    expect(
      powersOf('schools', SCRANTON, 'Scranton School District Board of Directors').map((r) => [
        r[0],
        r[1],
        r[3],
      ]),
    ).toEqual([
      ['property-tax-levy', 2, ELC],
      ['school-governance', 3, ELC],
    ]);
  });

  it('courts: circuit judges sentence felonies, and district judges hear misdemeanours', () => {
    // Amendment 80 as the circuit courts page states it, 3; Administrative Order 18, 2.
    expect(powersOf('courts', STATE, 'Circuit Judge, Sixth Judicial Circuit')).toEqual([
      [
        'bail-and-sentencing',
        3,
        'Circuit courts are general jurisdiction trial courts. Effective January 1, 2002, circuit courts shall consist of five subject matter divisions: criminal, civil, probate, domestic relations, and juvenile.',
        CIRCUIT_COURTS,
      ],
      ['housing-court', 2, ORDER_18, DISTRICT_COURTS],
    ]);
    // The district courts page: misdemeanours and preliminary felony matters, 2 (below the
    // type's default 3); unlawful detainer on referral, 2.
    expect(powersOf('courts', STATE, 'State District Judge, District 31, Little Rock')).toEqual([
      [
        'bail-and-sentencing',
        2,
        'These courts have subject matter jurisdiction over traffic violations, misdemeanors offenses, violations of state law and local ordinances, preliminary felony matters',
        DISTRICT_COURTS,
      ],
      ['housing-court', 2, ORDER_18, DISTRICT_COURTS],
    ]);
  });
});
