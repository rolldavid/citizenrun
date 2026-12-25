// Maryland's template, the folder data/templates/md/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the Maryland rules module's schedules.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { mdRules } from '@citizenrun/rules/states/md';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'md');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'md');
const CAPTURES = [
  'statewide',
  'counties',
  'municipal/main',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];

const STATE = 'state:MD';
const STATE_DISTRICT = 'tiger:state:24';
const MONTGOMERY = 'census:190427';
const CALVERT = 'census:105976';
const CARROLL = 'census:105977';
const BALTIMORE_CITY = 'census:208246';
const BALTIMORE_CITY_PLACE = 'tiger:place:2404000';
const FREDERICK = 'census:166390';
const WALKERSVILLE = 'census:128038';
const MONTGOMERY_SCHOOLS = 'census:189051';
const BALTIMORE_COUNTY_SCHOOLS = 'census:160322';
const FRIENDSHIP_HEIGHTS = 'census:128082';
const NASSAWANGO_DITCH = 'census:128095'; // 51 - DRAINAGE, no block's name form

type Row = [string, string, number, boolean, string];
type ElectionRow = [string, string, string | null];

const runs = new Map<Capture, { units: PilotUnits; run: PilotRun }>();

function capture(name: Capture): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found.run;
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

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e): ElectionRow => [e.election_date, e.kind, e.party]);
}

/** Each election of the office with its tracks: kind and closing day. */
function tracksByElection(
  run: PilotRun,
  jurisdictionKey: string,
  title: string,
): [string, string, [string, string | null][]][] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e) => [
    e.election_date,
    e.kind,
    tracksOf(run, e.source_key).map((t): [string, string | null] => [t.track, t.closes_on]),
  ]);
}

/** The four constitutional offices of a county or of Baltimore City, on its own district. */
function rowOffices(name: string, district: string): Row[] {
  return [
    [`Clerk of the Circuit Court for ${name}`, 'county-row-other', 1, false, district],
    [`Register of Wills for ${name}`, 'county-row-other', 1, false, district],
    [`Sheriff of ${name}`, 'sheriff', 1, false, district],
    [`State's Attorney for ${name}`, 'district-attorney', 1, false, district],
  ];
}

// The window runs from 400 days before 7 December 2026 to 1,095 days after it. The gubernatorial
// primary is the fourth Tuesday in June (Election Law § 8-201(a)(2)(i)), 23 June 2026, and the
// general the Tuesday after the first Monday in November, 3 November 2026 (Const. art. XVII, § 2);
// the presidential primary of 2028 is the fourth Tuesday in April, 25 April 2028, and the general
// 7 November 2028.
const GUBERNATORIAL_2026: ElectionRow[] = [
  ['2026-06-23', 'primary', 'democratic'],
  ['2026-06-23', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];

beforeAll(async () => {
  for (const name of CAPTURES) {
    const units = await loadPilotUnits(join(FIXTURE, name));
    runs.set(name, {
      units,
      run: await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: mdRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    });
  }
}, 240_000);

describe('Maryland, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'MD',
      officeTypeIds,
      powerIds,
      rules: mdRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'MD',
      'Maryland',
      'md',
    ]);
    // Md. Const. art. II and V's executive officers, the State Retirement and Pension System's
    // member-elected trustees (State Personnel and Pensions § 21-104), the Supreme Court's seven
    // justices and the Appellate Court's seven circuit judges by appellate judicial circuit
    // (art. IV, § 14; Courts and Judicial Proceedings § 1-402) and its eight at large.
    const circuits = [1, 2, 3, 4, 5, 6, 7];
    expect(template.statewide.map((e) => e.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'comptroller',
      'attorney-general',
      'srps-trustee-employees',
      'srps-trustee-teachers',
      'srps-trustee-state-police',
      ...circuits.map((n) => `supreme-court-justice-${String(n)}`),
      ...circuits.map((n) => `appellate-court-judge-${String(n)}`),
      'appellate-court-judge-at-large',
    ]);
    expect(template.county_sets.map((s) => s.id)).toEqual(
      circuits.map((n) => `court-appellate-circuit-${String(n)}`),
    );
    // Every statewide entry on a county union names no Wikidata position (validator rule 6).
    for (const entry of template.statewide.filter((e) => e.district !== null)) {
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
    // Art. III, §§ 2 and 3 and State Government § 2-202: the Senate's 47 single-member districts
    // and the House's three delegates in most districts, two or one in each sub-district; both
    // chambers elected every four years from 2022 (art. XVII, § 2).
    expect(
      template.legislature.map((c) => [
        c.office_type,
        c.schedule,
        c.track_set,
        c.term_years?.value ?? null,
        c.district_groups.map((g) => [g.group, g.every, g.first]),
        c.seats_per_district?.count.value ?? null,
        (c.seats_by_district ?? []).map((s) => [s.count.value, s.districts.length]),
      ]),
    ).toEqual([
      ['state-senate', 'md_gubernatorial', 'md_partisan', 4, [['A', 4, 2022]], null, []],
      [
        'state-house',
        'md_gubernatorial',
        'md_partisan',
        4,
        [['A', 4, 2022]],
        3,
        [
          [2, 12],
          [1, 30],
        ],
      ],
    ]);
    expect(template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['county', 'county'],
      ['municipality', 'city'],
      ['school-district', 'school_district'],
      ['community-college', 'school_district'],
    ]);
    // The municipal family's legislative body and mayor placeholders for unread charters.
    expect(
      template.government_types.flatMap((t) =>
        t.offices.filter((o) => o.placeholder === true).map((o) => [t.key, o.key, o.office_type]),
      ),
    ).toEqual([
      ['municipality', 'municipal-legislative-body', 'city-council'],
      ['municipality', 'municipal-mayor', 'mayor'],
    ]);
    expect(template.county_pay).toBe('mixed');
    expect([
      template.party_committee.selection.value,
      template.party_committee.unit,
      template.party_committee.parties,
    ]).toEqual(['primary_ballot', 'county', ['democratic', 'republican']]);
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    // Drainage and watershed associations and soil conservation districts are not elected by the
    // district's voters (Local Gov't §§ 26-302(c), 25-302(c); Agric. § 8-302(c)); the two
    // Montgomery County village boards are.
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['public-drainage-association', false],
      ['public-watershed-association', false],
      ['soil-conservation-district', false],
      ['village-of-friendship-heights', true],
      ['village-of-drummond', true],
      ['housing-authority', false],
      ['northeast-maryland-waste-disposal-authority', false],
      ['drainage-or-benefit-association', false],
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
    const exported = new Set([...mdRules.schedules, ...mdRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    // The registered module is the one composed here.
    expect(rulesFor('MD')).toBe(mdRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the Governor on the state, with the 2022 resolution's pay from January 2027.
    const statewide = capture('statewide');
    const governor = officeByTitle(statewide, STATE, 'Governor of Maryland');
    expect([governor.office_type_id, governor.seats, governor.district_key]).toEqual([
      'governor',
      1,
      STATE_DISTRICT,
    ]);
    expect(datesOf(statewide, STATE, 'Governor of Maryland')).toEqual([
      ...GUBERNATORIAL_2026,
      ['2030-06-25', 'primary', 'democratic'],
      ['2030-06-25', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);

    // Counties: Calvert County's commissioners (two at large, three by district), its elected
    // treasurer and row offices from the counties family, and the courts family's circuit court
    // (three judges, Courts and Judicial Proceedings § 1-503) and orphans' court (three, art. IV,
    // § 40) on the same county.
    const calvertDistrict = 'tiger:county:24009';
    expect(rows(capture('counties'), CALVERT)).toEqual(
      (
        [
          [
            'Calvert County Board of County Commissioners, At Large',
            'county-commission',
            2,
            false,
            calvertDistrict,
          ],
          ...[1, 2, 3].map((n): Row => [
            `Calvert County Board of County Commissioners, District ${String(n)}`,
            'county-commission',
            1,
            false,
            `parent_fallback:${CALVERT}:district-${String(n)}`,
          ]),
          ['Calvert County Treasurer', 'county-treasurer', 1, false, calvertDistrict],
          [
            'Judge of the Circuit Court for Calvert County',
            'trial-judge',
            3,
            false,
            calvertDistrict,
          ],
          [
            "Judge of the Orphans' Court for Calvert County",
            'trial-judge',
            3,
            false,
            calvertDistrict,
          ],
          ...rowOffices('Calvert County', calvertDistrict),
        ] as Row[]
      ).sort(byFirst),
    );
    // Montgomery County: its charter's executive and council (four at large, seven districts), its
    // 24 circuit judges, and no orphans' court (art. IV, § 40(a) excepts it).
    const montgomery = 'tiger:county:24031';
    expect(rows(capture('counties'), MONTGOMERY)).toEqual(
      (
        [
          ['Montgomery County Council, At Large', 'county-commission', 4, false, montgomery],
          ...[1, 2, 3, 4, 5, 6, 7].map((n): Row => [
            `Montgomery County Council, District ${String(n)}`,
            'county-commission',
            1,
            false,
            `parent_fallback:${MONTGOMERY}:district-${String(n)}`,
          ]),
          ['Montgomery County Executive', 'county-executive', 1, false, montgomery],
          [
            'Judge of the Circuit Court for Montgomery County',
            'trial-judge',
            24,
            false,
            montgomery,
          ],
          ...rowOffices('Montgomery County', montgomery),
        ] as Row[]
      ).sort(byFirst),
    );

    // Municipal: Baltimore City on the city type with its charter offices (mayor, comptroller,
    // council president and 14 districts) and the county-level offices the Constitution gives it
    // (the row offices, 35 circuit judges and three orphans' court judges), none on a county.
    const municipal = capture('municipal/main');
    expect(rows(municipal, BALTIMORE_CITY)).toEqual(
      (
        [
          ...Array.from({ length: 14 }, (_, i): Row => [
            `Baltimore city City Council Member, District ${String(i + 1)}`,
            'city-council',
            1,
            false,
            `parent_fallback:${BALTIMORE_CITY}:district-${String(i + 1)}`,
          ]),
          ['Baltimore city City Council President', 'city-council', 1, false, BALTIMORE_CITY_PLACE],
          ['Baltimore city Comptroller', 'city-officer', 1, false, BALTIMORE_CITY_PLACE],
          ['Baltimore city Mayor', 'mayor', 1, false, BALTIMORE_CITY_PLACE],
          [
            'Judge of the Circuit Court for Baltimore City',
            'trial-judge',
            35,
            false,
            BALTIMORE_CITY_PLACE,
          ],
          [
            "Judge of the Orphans' Court for Baltimore City",
            'trial-judge',
            3,
            false,
            BALTIMORE_CITY_PLACE,
          ],
          ...rowOffices('Baltimore City', BALTIMORE_CITY_PLACE),
        ] as Row[]
      ).sort(byFirst),
    );
    // Frederick's charter (a mayor and five aldermen at large); Walkersville, whose charter was not
    // read, on the legislative body's placeholder entry.
    expect(rows(municipal, FREDERICK)).toEqual([
      ['Frederick city Board of Aldermen', 'city-council', 5, false, 'tiger:place:2430325'],
      ['Frederick city Mayor', 'mayor', 1, false, 'tiger:place:2430325'],
    ]);
    expect(rows(municipal, WALKERSVILLE)).toEqual([
      ['Walkersville town Legislative Body', 'city-council', 1, true, 'tiger:place:2481275'],
      ['Walkersville town Mayor', 'mayor', 1, true, 'tiger:place:2481275'],
    ]);
    expect(
      electionsOf(
        municipal,
        officeByTitle(municipal, WALKERSVILLE, 'Walkersville town Legislative Body').slug,
      ),
    ).toEqual([]);

    // Schools: Montgomery's seven members at large (Education § 3-901) and Baltimore County's
    // seven district members (§ 3-2B-01); the appointed members are not offices.
    const schools = capture('schools');
    expect(rows(schools, MONTGOMERY_SCHOOLS)).toEqual([
      [
        'Montgomery County Public Schools Board of Education',
        'school-board',
        7,
        false,
        'tiger:unsd:2400480',
      ],
    ]);
    expect(rows(schools, BALTIMORE_COUNTY_SCHOOLS)).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n): Row => [
        `Baltimore County Public Schools Board of Education, District ${String(n)}`,
        'school-board',
        1,
        false,
        `parent_fallback:${BALTIMORE_COUNTY_SCHOOLS}:district-${String(n)}`,
      ]),
    );

    // Special districts: the Friendship Heights Village Council of seven (Montgomery County Code
    // § 66-4), and a placeholder for a drainage unit no block classifies.
    const districts = capture('special-districts');
    expect(rows(districts, FRIENDSHIP_HEIGHTS)).toEqual([
      [
        'Friendship Heights Village Council',
        'special-district-other',
        7,
        false,
        `county_approx:${FRIENDSHIP_HEIGHTS}`,
      ],
    ]);
    expect(rows(districts, NASSAWANGO_DITCH)).toEqual([
      ['Nassawango Ditch', 'special-district-other', 1, true, `county_approx:${NASSAWANGO_DITCH}`],
    ]);

    // Courts: the Seventh Appellate Judicial Circuit's justice and judge on Montgomery County's
    // union, and the eight judges at large on the state.
    const courts = capture('courts');
    expect(
      officesOf(courts, STATE)
        .filter((o) => o.office_type_id === 'state-appellate-judge')
        .map((o) => [o.title, o.seats, o.district_key])
        .filter(
          ([, , key]) =>
            key === 'county_union:MD:court-appellate-circuit-7' || key === STATE_DISTRICT,
        )
        .sort(byFirst),
    ).toEqual([
      ['Judge of the Appellate Court of Maryland, At Large', 8, STATE_DISTRICT],
      [
        'Judge of the Appellate Court of Maryland, Seventh Appellate Judicial Circuit',
        1,
        'county_union:MD:court-appellate-circuit-7',
      ],
      [
        'Justice of the Supreme Court of Maryland, Seventh Appellate Judicial Circuit',
        1,
        'county_union:MD:court-appellate-circuit-7',
      ],
    ]);
    // Carroll County's orphans' court and circuit court beside its commissioners.
    expect(rows(courts, CARROLL).filter(([, type]) => type === 'trial-judge')).toEqual([
      [
        'Judge of the Circuit Court for Carroll County',
        'trial-judge',
        4,
        false,
        'tiger:county:24013',
      ],
      [
        "Judge of the Orphans' Court for Carroll County",
        'trial-judge',
        3,
        false,
        'tiger:county:24013',
      ],
    ]);

    // Party: one jurisdiction per principal party in each captured county, Baltimore City's (a
    // county with no county government) among them; Carroll County's Republican central committee
    // of nine at large (Election Law § 4-203), every other on the placeholder entry.
    const party = capture('party');
    expect(
      party.expand.jurisdictions
        .filter((j) => j.kind === 'party')
        .map((j) => j.source_key)
        .sort(),
    ).toEqual([
      'party:MD:24013:democratic',
      'party:MD:24013:republican',
      'party:MD:24510:democratic',
      'party:MD:24510:republican',
    ]);
    expect(rows(party, 'party:MD:24013:republican')).toEqual([
      [
        'Carroll County Republican Party Central Committee Member',
        'party-committee',
        9,
        false,
        'county_approx:party:MD:24013:republican',
      ],
    ]);
    expect(rows(party, 'party:MD:24510:democratic')).toEqual([
      [
        'Baltimore city Democratic Party Central Committee Member',
        'party-committee',
        1,
        true,
        'county_approx:party:MD:24510:democratic',
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    const counties = capture('counties');
    // The county offices at the 2026 gubernatorial elections: the certificate of candidacy on the
    // last Tuesday in February, 24 February 2026 (Election Law § 5-303(a)(1)); the petition on the
    // first Monday in August, 3 August (§ 5-703(d)(1), (f)(1)); the write-in certificate on the
    // seventh day before early voting begins on 22 October, 15 October (§ 5-303(c)(2)).
    expect(tracksByElection(counties, MONTGOMERY, 'Sheriff of Montgomery County')).toEqual([
      ['2026-06-23', 'primary', [['party_primary', '2026-02-24']]],
      ['2026-06-23', 'primary', [['party_primary', '2026-02-24']]],
      [
        '2026-11-03',
        'general',
        [
          ['independent', '2026-08-03'],
          ['write_in', '2026-10-15'],
        ],
      ],
      ['2030-06-25', 'primary', [['party_primary', '2030-02-26']]],
      ['2030-06-25', 'primary', [['party_primary', '2030-02-26']]],
      [
        '2030-11-05',
        'general',
        [
          ['independent', '2030-08-05'],
          ['write_in', '2030-10-17'],
        ],
      ],
    ]);
    // Montgomery County circuit judges derive their even-year elections from stored odd term ends
    // (Md. Const. art. IV, § 5): 2026 and 2032 primary/general (2028 remains held).
    expect(
      datesOf(counties, MONTGOMERY, 'Judge of the Circuit Court for Montgomery County'),
    ).toEqual([
      ['2026-06-23', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2032-04-27', 'primary', null],
      ['2032-11-02', 'general', null],
    ]);
    // Baltimore City's charter offices at the presidential elections of 2028 (the 95th day before
    // the 25 April primary is Friday 21 January), its county-level offices in 2026.
    const municipal = capture('municipal/main');
    expect(datesOf(municipal, BALTIMORE_CITY, 'Baltimore city Mayor')).toEqual([
      ['2028-04-25', 'primary', 'democratic'],
      ['2028-04-25', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    expect(tracksByElection(municipal, BALTIMORE_CITY, 'Baltimore city Mayor')[0]?.[2]).toEqual([
      ['party_primary', '2028-01-21'],
    ]);
    expect(datesOf(municipal, BALTIMORE_CITY, 'Sheriff of Baltimore City')).toEqual([
      ...GUBERNATORIAL_2026,
      ['2030-06-25', 'primary', 'democratic'],
      ['2030-06-25', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    // A charter municipality's own election days are left to its charter (D-330): none.
    expect(datesOf(municipal, FREDERICK, 'Frederick city Mayor')).toEqual([]);
    // Montgomery's board of education, nonpartisan, at the 2026 and 2028 elections.
    expect(
      tracksByElection(
        capture('schools'),
        MONTGOMERY_SCHOOLS,
        'Montgomery County Public Schools Board of Education',
      ),
    ).toEqual([
      ['2026-06-23', 'primary', [['nonpartisan', '2026-02-24']]],
      ['2026-11-03', 'general', [['write_in', '2026-10-15']]],
      ['2028-04-25', 'primary', [['nonpartisan', '2028-01-21']]],
      ['2028-11-07', 'general', [['write_in', '2028-10-19']]],
    ]);
    // The Friendship Heights council on the second Monday in May of odd years.
    expect(
      datesOf(
        capture('special-districts'),
        FRIENDSHIP_HEIGHTS,
        'Friendship Heights Village Council',
      ),
    ).toEqual([
      ['2027-05-10', 'general', null],
      ['2029-05-14', 'general', null],
    ]);
    // A central committee member at the 2026 gubernatorial primary of the office's own party.
    expect(
      datesOf(
        capture('party'),
        'party:MD:24013:republican',
        'Carroll County Republican Party Central Committee Member',
      ),
    ).toEqual([
      ['2026-06-23', 'primary', 'republican'],
      ['2030-06-25', 'primary', 'republican'],
    ]);
    // The pension trustees: elections under the board's own procedures, so none.
    for (const office of officesOf(capture('statewide'), STATE).filter(
      (o) => o.office_type_id === 'pension-board',
    )) {
      expect(electionsOf(capture('statewide'), office.slug), office.title).toEqual([]);
    }
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, { run }] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

// The statute pass (D-942, D-950) on the merged folder: one value each family wrote in its fragment,
// read on the merged expansion over that family's saved units. Every expected value is written by
// hand from the fragments and the cited sections.
describe('Maryland statute pass, merged', () => {
  const STATUTE = (article: string, section: string) =>
    `https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=${article}&section=${section}&enactments=false`;
  const FREDERICK_CHARTER =
    'https://mgaleg.maryland.gov/Pubs/LegisLegal/Muni-Charters/2024-municipal-charter-frederick.pdf';
  const CHAPTER_66 =
    'https://friendshipheightsmd.gov/wp-content/uploads/2026/04/montgomerycounty-md-1.pdf';

  type PowerRow = [string, number, string | null];

  /** The office's power rows as `[power, relevance, source]`, by power id. */
  function powersOf(run: PilotRun, slug: string): PowerRow[] {
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url])
      .sort(byFirst);
  }

  /** The entry's list as written, by power id. */
  function listed(list: PowerRow[]): PowerRow[] {
    return [...list].sort(byFirst);
  }

  function quoteOf(run: PilotRun, slug: string, power: string): string | null | undefined {
    return run.expand.officePowers.find((p) => p.office_key === slug && p.power_id === power)
      ?.quote;
  }

  it("statewide: the Governor's powers", () => {
    // Art. II, § 17(a); Public Utilities § 2-102(a); Insurance § 2-103(a)(1); Education
    // § 2-202(a); State Personnel and Pensions § 21-104(b)(3).
    const run = capture('statewide');
    const governor = officeByTitle(run, STATE, 'Governor of Maryland');
    expect(powersOf(run, governor.slug)).toEqual(
      listed([
        ['state-legislation', 2, STATUTE('c2', '17')],
        ['utility-rates', 1, STATUTE('gpu', '2-102')],
        ['insurance-rate-review', 1, STATUTE('gin', '2-103')],
        ['state-education-policy', 1, STATUTE('ged', '2-202')],
        ['pension-investment', 1, STATUTE('gsp', '21-104')],
      ]),
    );
    expect(quoteOf(run, governor.slug, 'utility-rates')).toBe(
      '(a) The Commission consists of five commissioners, appointed by the Governor with the advice and consent of the Senate.',
    );
  });

  it("counties: the Montgomery council's seven powers, zoning as the regional district's", () => {
    // Land Use § 22-104(a) (the district council); Public Safety § 12-504(a)(1); Correctional
    // Services § 11-102(a); Health-General § 3-201(a); Tax-Property § 6-302(a); Education
    // § 5-102(b)(1); Local Government § 17-101(c)(1)(i).
    const run = capture('counties');
    const council = officeByTitle(run, MONTGOMERY, 'Montgomery County Council, At Large');
    expect(powersOf(run, council.slug)).toEqual(
      listed([
        ['zoning-land-use', 3, STATUTE('glu', '22-104')],
        ['building-energy-codes', 2, STATUTE('gps', '12-504')],
        ['police-jail-budget', 2, STATUTE('gcs', '11-102')],
        ['public-health-programs', 2, STATUTE('ghg', '3-201')],
        ['property-tax-levy', 3, STATUTE('gtp', '6-302')],
        ['school-governance', 1, STATUTE('ged', '5-102')],
        ['public-fund-investment', 2, STATUTE('glg', '17-101')],
      ]),
    );
  });

  it("municipal: the Frederick Board of Aldermen's charter powers", () => {
    // Charter Art. XIV, § 4; Art. VII, §§ 11(c), 10(c), 3(a); Art. VIII, § 11.
    const run = capture('municipal/main');
    const aldermen = officeByTitle(run, FREDERICK, 'Frederick city Board of Aldermen');
    expect(powersOf(run, aldermen.slug)).toEqual(
      listed([
        ['zoning-land-use', 3, FREDERICK_CHARTER],
        ['property-tax-levy', 3, FREDERICK_CHARTER],
        ['tax-abatements', 3, FREDERICK_CHARTER],
        ['police-jail-budget', 2, FREDERICK_CHARTER],
        ['public-employee-bargaining', 2, FREDERICK_CHARTER],
      ]),
    );
    expect(quoteOf(run, aldermen.slug, 'zoning-land-use')).toBe(
      'The Board of Aldermen may divide the City into districts and zones in accordance with the Land Use Article of the Annotated Code of Maryland.',
    );
  });

  it("schools: a Baltimore County member's powers and statutory pay", () => {
    // Education §§ 4-108(3), 6-406(c)(1)(i); § 3-2B-06(a)(1)(i) as in effect from 1 July 2026:
    // $16,500 a year for a member who is not the chair.
    const run = capture('schools');
    const member = officeByTitle(
      run,
      BALTIMORE_COUNTY_SCHOOLS,
      'Baltimore County Public Schools Board of Education, District 1',
    );
    expect(powersOf(run, member.slug)).toEqual(
      listed([
        ['school-governance', 3, STATUTE('ged', '4-108')],
        ['public-employee-bargaining', 2, STATUTE('ged', '6-406')],
      ]),
    );
    expect([member.pay_kind, member.pay_amount_cents, member.pay_max_cents]).toEqual([
      'salary',
      1_650_000,
      null,
    ]);
  });

  it("special districts: the Friendship Heights Village Council's powers", () => {
    // Montgomery County Code §§ 66-2, 66-9(b), 66-7, 66-4(d), 66-12.
    const run = capture('special-districts');
    const council = officeByTitle(run, FRIENDSHIP_HEIGHTS, 'Friendship Heights Village Council');
    expect(powersOf(run, council.slug)).toEqual(
      listed([
        ['property-tax-levy', 2, CHAPTER_66],
        ['local-transport-funding', 2, CHAPTER_66],
        ['building-energy-codes', 2, CHAPTER_66],
        ['poll-worker-appointments', 3, CHAPTER_66],
        ['public-fund-investment', 3, CHAPTER_66],
      ]),
    );
  });

  it("courts: a county's circuit court powers", () => {
    // Courts and Judicial Proceedings § 1-501; Real Property § 8-401(i)(1).
    const run = capture('courts');
    const judges = officeByTitle(run, CARROLL, 'Judge of the Circuit Court for Carroll County');
    expect(powersOf(run, judges.slug)).toEqual(
      listed([
        ['bail-and-sentencing', 3, STATUTE('gcj', '1-501')],
        ['housing-court', 2, STATUTE('grp', '8-401')],
      ]),
    );
    expect(quoteOf(run, judges.slug, 'bail-and-sentencing')).toBe(
      'Each has full common-law and equity powers and jurisdiction in all civil and criminal cases within its county',
    );
  });

  it("party: a central committee member's Election Law qualifications", () => {
    // Election Law § 5-202 (a registered voter at an address meeting the office's residence
    // requirement) in place of the constitution's common row, and § 5-201 (the party's bylaws).
    const run = capture('party');
    const member = officeByTitle(
      run,
      'party:MD:24013:republican',
      'Carroll County Republican Party Central Committee Member',
    );
    expect(
      (member.eligibility ?? [])
        .filter((e) => e.kind === 'registered_voter' || e.kind === 'other')
        .map((e) => [e.kind, e.source_url]),
    ).toEqual([
      ['registered_voter', STATUTE('gel', '5-202')],
      ['other', STATUTE('gel', '5-201')],
    ]);
  });
});
