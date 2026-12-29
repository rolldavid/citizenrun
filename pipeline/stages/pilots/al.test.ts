// Alabama's template, the folder data/templates/al/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the Alabama rules module's
// schedules: the primary of a gubernatorial year is the Tuesday before Memorial Day (Ala. Code
// § 17-13-3(a) as Act 2025-283 left it: 19 May 2026), its runoff the fourth Tuesday after (16 June),
// the general the Tuesday after the first Monday in November (3 November); a party candidate's
// declaration is due 116 days before the primary (23 January 2026, § 17-13-5(a)) and an
// independent's petition on the day of the primary (§ 17-9-3(a)(3)); the municipal election is
// the fourth Tuesday in August of 2025 and every fourth year (§ 11-46-21(a)), qualifying from the
// second Tuesday in June to the fourth (§§ 11-46-22(a), 11-46-25(g)).
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { alRules } from '@citizenrun/rules/states/al';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'al');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'al');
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

const STATE = 'state:AL';
const STATE_DISTRICT = 'tiger:state:01';
const MOBILE = 'census:160533'; // a local act gives a license commissioner (counties family)
const BARBOUR = 'census:189541'; // the general-law county offices
const JEFFERSON = 'census:160527'; // district judges by division (courts family)
const PHENIX_CITY = 'census:122582'; // council by district under its local act
const ECLECTIC = 'census:203914'; // a town of 1,213: five aldermen at large (§ 11-43-2)
const AUBURN = 'census:160662'; // elections at another time: PIPE-expand step 3's placeholder
const CULLMAN = 'census:115625'; // a county board by district under its local act
const GULF_SHORES = 'census:250371'; // a city system: step 3's placeholder
const CYBER_SCHOOL = 'census:251544'; // the state residential school: an appointed board
const COMMUNITY_WEST_FIRE = 'census:198798'; // the one elected district board
const COOK_SPRINGS_WATER = 'census:100178'; // no block classifies it
const ELMORE_DEMOCRATS = 'party:AL:01051:democratic';
const ELMORE_REPUBLICANS = 'party:AL:01051:republican';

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
        rules: alRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

// The 2026 partisan cycle: each major party's primary on 19 May with the declaration due 23
// January, the runoffs on 16 June with no filing, the general on 3 November with the independent's
// petition due on the day of the primary.
const PARTY_2026: TrackRow[] = [['party_primary', null, '2026-01-23']];
const PARTISAN_2026: ElectionRow[] = [
  ['2026-05-19', 'primary', 'democratic', PARTY_2026],
  ['2026-05-19', 'primary', 'republican', PARTY_2026],
  ['2026-06-16', 'primary_runoff', 'democratic', []],
  ['2026-06-16', 'primary_runoff', 'republican', []],
  ['2026-11-03', 'general', null, [['independent', null, '2026-05-19']]],
];
// The 2025 municipal election: 26 August, its runoff four weeks later on 23 September, qualifying
// from 10 June (the second Tuesday in June) to 24 June (the fourth).
const MUNICIPAL_2025: ElectionRow[] = [
  ['2025-08-26', 'general', null, [['nonpartisan', '2025-06-10', '2025-06-24']]],
  ['2025-09-23', 'general_runoff', null, []],
  ['2029-08-28', 'general', null, [['nonpartisan', '2029-06-12', '2029-06-26']]],
  ['2029-09-25', 'general_runoff', null, []],
];

describe('Alabama, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'AL',
      officeTypeIds,
      powerIds,
      rules: alRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['AL', 'Alabama', 'al']);
    expect(template.government_types.map((g) => [g.key, g.kind, g.elected.value])).toEqual([
      ['county', 'county', true],
      ['municipality', 'city', true],
      ['state-residential-school', 'school_district', false],
      ['school-district', 'school_district', true],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // The counties family's 40 district-attorney sets and the courts family's 41 circuits.
    expect(template.county_sets).toHaveLength(81);
    // Every statewide entry on a county union names no Wikidata position (validator rule 6).
    for (const entry of template.statewide.filter((e) => e.district?.county_union !== undefined)) {
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
    // D-321's order: fire first; only the Shelby County fire districts' board is elected.
    expect(template.special_districts).toHaveLength(12);
    expect(template.special_districts[0]?.key).toBe('shelby-county-fire-district');
    expect(template.special_districts.filter((b) => b.elected.value).map((b) => b.key)).toEqual([
      'shelby-county-fire-district',
    ]);
    expect(template.county_pay).toBe('local');
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect(template.party_committee.offices.map((o) => o.office_type)).toEqual([
      'party-committee',
      'party-committee',
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('AL')).toBe(alRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the executive officers, the Public Service Commission (president, two places and
    // the seven districts the 2026 Act creates), the retirement systems' member-elected trustees,
    // the schools family's State Board of Education and the courts family's appellate courts.
    const board = (n: number): Row => [
      `State Board of Education Member, District ${String(n)}`,
      'state-education-board',
      1,
      false,
      `parent_fallback:${STATE}:district-${String(n)}`,
    ];
    const psc = (n: number): Row => [
      `Public Service Commissioner, District ${String(n)}`,
      'utility-commission',
      1,
      false,
      `parent_fallback:${STATE}:district-${String(n)}`,
    ];
    expect(rows(capture('statewide'), STATE)).toEqual(
      [
        [
          'Associate Justice of the Supreme Court of Alabama',
          'state-appellate-judge',
          8,
          false,
          STATE_DISTRICT,
        ],
        ['Attorney General of Alabama', 'attorney-general', 1, false, STATE_DISTRICT],
        [
          'Chief Justice of the Supreme Court of Alabama',
          'state-appellate-judge',
          1,
          false,
          STATE_DISTRICT,
        ],
        [
          'Commissioner of Agriculture and Industries of Alabama',
          'statewide-executive-other',
          1,
          false,
          STATE_DISTRICT,
        ],
        [
          "Employees' Retirement System Board of Control, trustees elected by the employees of participating local employers",
          'pension-board',
          4,
          false,
          STATE_DISTRICT,
        ],
        [
          "Employees' Retirement System Board of Control, trustees elected by the retired beneficiaries",
          'pension-board',
          2,
          false,
          STATE_DISTRICT,
        ],
        [
          "Employees' Retirement System Board of Control, trustees elected by the state employees",
          'pension-board',
          2,
          false,
          STATE_DISTRICT,
        ],
        ['Governor of Alabama', 'governor', 1, false, STATE_DISTRICT],
        [
          'Judge of the Alabama Court of Civil Appeals',
          'state-appellate-judge',
          5,
          false,
          STATE_DISTRICT,
        ],
        [
          'Judge of the Alabama Court of Criminal Appeals',
          'state-appellate-judge',
          5,
          false,
          STATE_DISTRICT,
        ],
        ['Lieutenant Governor of Alabama', 'statewide-executive-other', 1, false, STATE_DISTRICT],
        ['President, Public Service Commission', 'utility-commission', 1, false, STATE_DISTRICT],
        ...[1, 2, 3, 4, 5, 6, 7].map(psc),
        ['Public Service Commissioner, Place 1', 'utility-commission', 1, false, STATE_DISTRICT],
        ['Public Service Commissioner, Place 2', 'utility-commission', 1, false, STATE_DISTRICT],
        ['Secretary of State of Alabama', 'secretary-of-state', 1, false, STATE_DISTRICT],
        ['State Auditor of Alabama', 'statewide-executive-other', 1, false, STATE_DISTRICT],
        ...[1, 2, 3, 4, 5, 6, 7, 8].map(board),
        ['State Treasurer of Alabama', 'state-treasurer', 1, false, STATE_DISTRICT],
        [
          "Teachers' Retirement System Board of Control, trustees elected by the members of the system",
          'pension-board',
          12,
          false,
          STATE_DISTRICT,
        ],
      ].sort(byFirst),
    );

    // Counties: the general-law offices of the counties family (the commission graduated with
    // seat_count_known: false, size by local act), Mobile's license commissioner by its local act,
    // and the courts family's judge of probate and district judges (six in Mobile, as the courts
    // fragment counts them).
    const mobile = 'tiger:county:01097';
    expect(rows(capture('counties'), MOBILE)).toEqual(
      [
        ['Mobile County Circuit Clerk', 'county-row-other', 1, false, mobile] as Row,
        ['Mobile County Commission', 'county-commission', 1, false, mobile] as Row,
        ...Array.from({ length: 80 }, (_, i): Row => [
          `Mobile County Constable, Precinct ${String(i + 1)}`,
          'county-row-other',
          1,
          false,
          `parent_fallback:${MOBILE}:precinct-${String(i + 1)}`,
        ]),
        ['Mobile County Coroner', 'county-row-other', 1, false, mobile] as Row,
        ['Mobile County District Judge', 'trial-judge', 6, false, mobile] as Row,
        ['Mobile County License Commissioner', 'county-row-other', 1, false, mobile] as Row,
        ['Mobile County Probate Judge', 'trial-judge', 1, false, mobile] as Row,
        ['Mobile County Revenue Commissioner', 'county-assessor', 1, false, mobile] as Row,
        ['Mobile County Sheriff', 'sheriff', 1, false, mobile] as Row,
      ].sort(byFirst),
    );
    const barbour = 'tiger:county:01005';
    expect(rows(capture('counties'), BARBOUR)).toEqual(
      [
        ['Barbour County Circuit Clerk', 'county-row-other', 1, false, barbour] as Row,
        ['Barbour County Commission', 'county-commission', 1, false, barbour] as Row,
        ...[
          'Precinct 1',
          'Precinct 2',
          'Precinct 3',
          'Precinct 4',
          'Precinct 5',
          'Precinct 6',
          'Precinct 7',
          'Precinct 8',
          'Precinct 8A',
          'Precinct 9',
          'Precinct 10',
          'Precinct 10A',
          'Precinct 11',
        ].map((label): Row => [
          `Barbour County Constable, ${label}`,
          'county-row-other',
          1,
          false,
          `parent_fallback:${BARBOUR}:${label.toLowerCase().replace(/\s+/gu, '-')}`,
        ]),
        ['Barbour County Coroner', 'county-row-other', 1, false, barbour] as Row,
        ['Barbour County District Judge', 'trial-judge', 1, false, barbour] as Row,
        ['Barbour County Probate Judge', 'trial-judge', 1, false, barbour] as Row,
        ['Barbour County Revenue Commissioner', 'county-assessor', 1, false, barbour] as Row,
        ['Barbour County Sheriff', 'sheriff', 1, false, barbour] as Row,
      ].sort(byFirst),
    );
    // Jefferson: the tax assessor and collector, the district judges by division, and 16 constables.
    const jefferson = 'tiger:county:01073';
    expect(rows(capture('courts'), JEFFERSON)).toEqual(
      [
        ['Jefferson County Circuit Clerk', 'county-row-other', 1, false, jefferson] as Row,
        ['Jefferson County Commission', 'county-commission', 1, false, jefferson] as Row,
        ...[15, 16, 44, 45, 46, 47, 48, 51, 52, 54, 55, 56, 57, 58, 59, 60].map((n): Row => [
          `Jefferson County Constable, District ${String(n)}`,
          'county-row-other',
          1,
          false,
          `parent_fallback:${JEFFERSON}:district-${String(n)}`,
        ]),
        ['Jefferson County Coroner', 'county-row-other', 1, false, jefferson] as Row,
        [
          'Jefferson County District Judge, Bessemer Division',
          'trial-judge',
          3,
          false,
          jefferson,
        ] as Row,
        [
          'Jefferson County District Judge, Birmingham Division',
          'trial-judge',
          9,
          false,
          jefferson,
        ] as Row,
        ['Jefferson County Probate Judge', 'trial-judge', 1, false, jefferson] as Row,
        ['Jefferson County Sheriff', 'sheriff', 1, false, jefferson] as Row,
        ['Jefferson County Tax Assessor', 'county-assessor', 1, false, jefferson] as Row,
        ['Jefferson County Tax Collector', 'county-treasurer', 1, false, jefferson] as Row,
      ].sort(byFirst),
    );

    // Municipal: Phenix City's mayor, three district seats and one at large; Eclectic's mayor and
    // five aldermen at large; Auburn, whose elections fall at another time, on step 3's placeholder.
    expect(rows(capture('municipal'), PHENIX_CITY)).toEqual([
      ['Phenix City Council Member at Large', 'city-council', 1, false, 'tiger:place:0159472'],
      ...[1, 2, 3].map((n): Row => [
        `Phenix City Council Member, District ${String(n)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${PHENIX_CITY}:district-${String(n)}`,
      ]),
      ['Phenix City Mayor', 'mayor', 1, false, 'tiger:place:0159472'],
    ]);
    expect(rows(capture('municipal'), ECLECTIC)).toEqual([
      ['Eclectic town Council', 'city-council', 5, false, 'tiger:place:0122816'],
      ['Eclectic town Mayor', 'mayor', 1, false, 'tiger:place:0122816'],
    ]);
    expect(rows(capture('municipal'), AUBURN)).toEqual([
      ['Auburn city', 'city-council', 1, true, 'tiger:place:0103076'],
    ]);

    // Schools: Cullman County's board of seven districts and its elected superintendent; a city
    // system on step 3's placeholder; the state residential school (appointed) with no office.
    expect(rows(capture('schools'), CULLMAN)).toEqual([
      ...[1, 2, 3, 4, 5, 6, 7].map((n): Row => [
        `Cullman County Board of Education Member, District ${String(n)}`,
        'school-board',
        1,
        false,
        `parent_fallback:${CULLMAN}:district-${String(n)}`,
      ]),
      [
        'Cullman County Superintendent of Education',
        'school-superintendent',
        1,
        false,
        'tiger:unsd:0101020',
      ],
    ]);
    expect(rows(capture('schools'), GULF_SHORES)).toEqual([
      ['Gulf Shores City School District', 'school-board', 1, true, 'tiger:unsd:0100202'],
    ]);
    expect(rows(capture('schools'), CYBER_SCHOOL)).toEqual([]);

    // Special districts: the Shelby County fire district's five trustees (§ 45-58-140.09(a)); an
    // unclassified district's placeholder.
    const districts = capture('special-districts');
    expect(rows(districts, COMMUNITY_WEST_FIRE)).toEqual([
      [
        'Community West Fire and Rescue District Board of Trustees',
        'fire-district-board',
        5,
        false,
        `county_approx:${COMMUNITY_WEST_FIRE}`,
      ],
    ]);
    expect(rows(districts, COOK_SPRINGS_WATER)).toEqual([
      [
        'Cook Springs Water Authority Inc',
        'special-district-other',
        1,
        true,
        `county_approx:${COOK_SPRINGS_WATER}`,
      ],
    ]);

    // Party: the county and the state executive committee members per county and party, each the
    // placeholder entry with one seat in place of the per-beat count (§ 17-13-45).
    for (const [key, label] of [
      [ELMORE_DEMOCRATS, 'Democratic'],
      [ELMORE_REPUBLICANS, 'Republican'],
    ] as const) {
      expect(rows(capture('party'), key)).toEqual([
        [
          `Elmore County ${label} Party Executive Committee Member`,
          'party-committee',
          1,
          true,
          `county_approx:${key}`,
        ],
        [
          `Elmore County ${label} Party State Executive Committee Member`,
          'party-committee',
          1,
          true,
          `county_approx:${key}`,
        ],
      ]);
    }
  });

  it('district attorneys and circuit judges sit on their circuit county unions', () => {
    const courts = capture('courts');
    const keys = new Set(
      officesOf(courts, STATE)
        .map((o) => o.district_key)
        .filter((k) => k.startsWith('county_union:')),
    );
    // The courts capture holds Autauga, Bibb, Jefferson and Madison: the 4th, 10th, 19th and 23rd
    // circuits of the courts family, and the counties family's district-attorney sets that hold
    // them (the tenth circuit has none: its two divisions are left for later).
    expect([...keys].filter((k) => k.includes(':court-circuit-')).sort()).toEqual([
      'county_union:AL:court-circuit-10',
      'county_union:AL:court-circuit-19',
      'county_union:AL:court-circuit-23',
      'county_union:AL:court-circuit-4',
    ]);
    expect([...keys].some((k) => k.includes(':da-circuit-'))).toBe(true);
    expect([...keys].some((k) => k.endsWith(':da-circuit-10'))).toBe(false);
    for (const office of officesOf(courts, STATE).filter((o) =>
      o.district_key.startsWith('county_union:'),
    )) {
      expect(['trial-judge', 'district-attorney'], office.title).toContain(office.office_type_id);
    }
  });

  it('elections follow the schedules', () => {
    // Statewide and county partisan offices elected in 2026.
    expect(elections(capture('statewide'), STATE, 'Governor of Alabama')).toEqual(PARTISAN_2026);
    expect(elections(capture('counties'), MOBILE, 'Mobile County Sheriff')).toEqual(PARTISAN_2026);
    // A county board member of the district elected in 2026, and the State Board's district 2.
    expect(
      elections(
        capture('schools'),
        CULLMAN,
        'Cullman County Board of Education Member, District 2',
      ),
    ).toEqual(PARTISAN_2026);
    // The 2025 municipal election and its runoff.
    expect(elections(capture('municipal'), PHENIX_CITY, 'Phenix City Mayor')).toEqual(
      MUNICIPAL_2025,
    );
    // The fire district's trustees on the second Tuesday of September of each even year, the
    // notice of candidacy due July 15 (§ 45-58-140.09(a), (b)).
    expect(
      elections(
        capture('special-districts'),
        COMMUNITY_WEST_FIRE,
        'Community West Fire and Rescue District Board of Trustees',
      ),
    ).toEqual([
      ['2026-09-08', 'general', null, [['nonpartisan', null, '2026-07-15']]],
      ['2028-09-12', 'general', null, [['nonpartisan', null, '2028-07-15']]],
    ]);
    // Committee members on their own party's 2026 primary ballot only (§ 17-13-45).
    expect(
      elections(
        capture('party'),
        ELMORE_DEMOCRATS,
        'Elmore County Democratic Party Executive Committee Member',
      ),
    ).toEqual([['2026-05-19', 'primary', 'democratic', PARTY_2026]]);
    // Placeholders of step 3 have no election; the circuit clerk's next election is 2030.
    expect(elections(capture('municipal'), AUBURN, 'Auburn city')).toEqual([]);
    expect(elections(capture('schools'), GULF_SHORES, 'Gulf Shores City School District')).toEqual(
      [],
    );
    expect(elections(capture('counties'), MOBILE, 'Mobile County Circuit Clerk')).toEqual([
      ['2030-05-21', 'primary', 'democratic', [['party_primary', null, '2030-01-25']]],
      ['2030-05-21', 'primary', 'republican', [['party_primary', null, '2030-01-25']]],
      ['2030-06-18', 'primary_runoff', 'democratic', []],
      ['2030-06-18', 'primary_runoff', 'republican', []],
      ['2030-11-05', 'general', null, [['independent', null, '2030-05-21']]],
    ]);
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

describe('Alabama statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed (the special-district and
  // party fragments are unchanged), each reading on the merged expansion over that family's saved
  // units one value the family wrote, worked by hand from its fragment and the section it quotes.
  const CODE = (section: string) =>
    `https://alison.legislature.state.al.us/code-of-alabama?section=${section}`;
  const CONSTITUTION =
    'https://alison.legislature.state.al.us/files/pdf/lsa/proposed-constitution/2022-constitution-statewide.pdf';
  const BIBB_SCHOOLS = 'census:209947'; // Bibb County School District: an elected superintendent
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

  it("statewide: the Governor's veto, a share of the trust fund and the energy secretary", () => {
    // Const. § 125, 2; § 219.02, § 3(a), 2; § 37-1-12(a) as Act 2026 (HB475) amended it, 1.
    const rows = powersOf('statewide', STATE, 'Governor of Alabama');
    expect(rows.map((r) => [r[0], r[1]])).toEqual([
      ['public-fund-investment', 2],
      ['state-legislation', 2],
      ['utility-rates', 1],
    ]);
    expect(rows.find((r) => r[0] === 'state-legislation')).toEqual([
      'state-legislation',
      2,
      'Every bill which shall have passed both houses of the legislature, except as otherwise provided in this Constitution, shall be presented to the governor; if he approve, he shall sign it; but if not, he shall return it with his objections to the house in which it originated, which shall enter the objections at large upon the journal and proceed to reconsider it.',
      CONSTITUTION,
    ]);
  });

  it("counties: the sheriff keeps the jail, and the tax collector's term starts on 1 October", () => {
    // § 14-6-1: the sheriff's custody of the jail, 3.
    expect(powersOf('counties', BARBOUR, 'Barbour County Sheriff')).toEqual([
      [
        'jail-and-patrol',
        3,
        'The sheriff has the legal custody and charge of the jail in his or her county and all prisoners committed thereto, except in cases otherwise provided by law.',
        CODE('14-6-1'),
      ],
    ]);
    // § 36-3-6: "six years from October 1 next after his election": elected on 3 November 2026,
    // the collector takes office on 1 October 2027.
    const county = capture('counties').template.template.government_types.find(
      (g) => g.key === 'county',
    );
    const rule = county?.offices.find((o) => o.key === 'tax-collector')?.term_start ?? null;
    expect(rule === null ? null : termStartDate(rule.value, 2026)).toBe('2027-10-01');
    expect(rule?.source_url).toBe(CODE('36-3-6'));
  });

  it('municipal: the council decides zoning, and holds nine powers', () => {
    // § 11-52-76: the legislative body provides for the zoning districts and their rules, 3.
    const council = powersOf('municipal', ECLECTIC, 'Eclectic town Council');
    expect(council.find((r) => r[0] === 'zoning-land-use')).toEqual([
      'zoning-land-use',
      3,
      'The legislative body of such municipality shall provide for the manner in which such regulations and restrictions and the boundaries of such districts shall be determined, established, and enforced and from time to time amended, supplemented, or changed and may adopt such ordinances as may be necessary to carry into effect and make effective the provisions of this article.',
      CODE('11-52-76'),
    ]);
    expect(council.map((r) => [r[0], r[1]])).toEqual([
      ['building-energy-codes', 2],
      ['police-jail-budget', 2],
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 3],
      ['public-power-governance', 2],
      ['tax-abatements', 3],
      ['utility-rates', 2],
      ['water-supply-rates', 2],
      ['zoning-land-use', 3],
    ]);
  });

  it("schools: Cullman's commissioners are paid by the meeting day, and superintendents propose courses", () => {
    // § 45-22-100.03: $7.50 a day of a commission meeting; the 24-day ceiling has no field.
    const member = officeByTitle(
      capture('schools'),
      CULLMAN,
      'Cullman County Board of Education Member, District 2',
    );
    expect([
      member.pay_kind,
      member.pay_amount_cents,
      member.pay_period,
      member.pay_max_cents,
    ]).toEqual(['per_meeting', 750, 'meeting', null]);
    // § 16-9-21: the superintendent prescribes courses of study for the board's adoption, 2.
    expect(powersOf('schools', BIBB_SCHOOLS, 'Bibb County Superintendent of Education')).toEqual([
      [
        'school-governance',
        2,
        'Subject to the rules and regulations of the State Board of Education, the county superintendent of education shall prescribe courses of study for the schools of the county and submit the same for approval and adoption by the county board of education.',
        CODE('16-9-21'),
      ],
    ]);
  });

  it("courts: circuit judges try felonies, and the judge of probate runs the county's elections", () => {
    // § 12-11-30(2), 3, and § 35-9A-461(b), 2, on every circuit.
    expect(powersOf('courts', STATE, 'Circuit Judge, 19th Judicial Circuit')).toEqual([
      [
        'bail-and-sentencing',
        3,
        'The circuit court shall have exclusive original jurisdiction of all felony prosecutions and of misdemeanor or ordinance violations which are lesser included offenses within a felony charge or which arise from the same incident as a felony charge',
        CODE('12-11-30'),
      ],
      [
        'housing-court',
        2,
        'District courts and circuit courts, according to their respective established jurisdictions, shall have jurisdiction over eviction actions',
        CODE('35-9A-461'),
      ],
    ]);
    // § 17-1-3(b), 2, and § 17-8-1(a), 2: both of the type's defaults replaced.
    expect(powersOf('courts', JEFFERSON, 'Jefferson County Probate Judge')).toEqual([
      [
        'election-administration',
        2,
        'The judge of probate is the chief elections official of the county and shall serve as chair of the appointing board.',
        CODE('17-1-3'),
      ],
      [
        'poll-worker-appointments',
        2,
        'The appointing board, or a majority of them acting as an appointing board, not more than 20 nor less than 15 days before the holding of any election in their county, shall appoint from the qualified electors of the respective county, necessary precinct election officials',
        CODE('17-8-1'),
      ],
    ]);
  });
});
