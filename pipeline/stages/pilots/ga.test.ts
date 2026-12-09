// Georgia's template, the folder data/templates/ga/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the Georgia rules module's
// schedules: the November election is the Tuesday after the first Monday in November (O.C.G.A.
// § 21-2-2(15)), the general primary the Tuesday of the twenty-fourth week before it (168 days,
// § 21-2-150), each runoff the twenty-eighth day after the election it follows (§ 21-2-501(a)(1));
// qualifying opens on the Monday of the eleventh week before the primary (78 days) and closes on
// the Friday after it (§§ 21-2-132(c), 21-2-153(c)(1)(A)); a write-in notice is due on the Tuesday
// after the first Monday in September (§ 21-2-133(a)); the general municipal election is the
// November election day of each odd year (§ 21-2-9(c)), its qualifying from the third Monday in
// August to the Friday after (§ 21-2-132(c)(3)(A)).
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { gaRules } from '@citizenrun/rules/states/ga';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ga');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ga');
/** Each family's saved units, by the folder that holds them. */
const CAPTURES = {
  statewide: 'statewide',
  counties: 'counties',
  consolidated: join('counties', 'consolidated'),
  municipal: 'municipal',
  schools: 'schools',
  'special-districts': 'special-districts',
  courts: 'courts',
  party: 'party',
} as const;
type Capture = keyof typeof CAPTURES;

const STATE = 'state:GA';
const STATE_DISTRICT = 'tiger:state:13';
const FULTON = 'census:124409';
const CLAYTON = 'census:124403'; // a consolidated law enforcement county (no coroner)
const ATKINSON = 'census:124400'; // a county on every default
const MACON_BIBB = 'census:102163'; // a consolidated government, a city unit of the base load
const ATHENS_CLARKE = 'census:161834'; // a unified government, a city unit of the base load
const ATLANTA = 'census:194678';
const MOUNTAIN_PARK = 'census:124466'; // a city whose charter was not read
const GWINNETT_SCHOOLS = 'census:178656';
const BUFORD_SCHOOLS = 'census:116110'; // a school system whose Act was not read
const ALTAMAHA = 'census:144715'; // a soil and water conservation district of five counties
const DEKALB_HOSPITAL = 'census:144785'; // a hospital authority: no block classifies it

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
  return electionsOf(run, office.slug)
    .map((e): ElectionRow => [
      e.election_date,
      e.kind,
      e.party,
      tracksOf(run, e.source_key).map((t): TrackRow => [t.track, t.opens_on, t.closes_on]),
    ])
    .sort(byFirst);
}

/**
 * A partisan office's even year: each party's primary with its qualifying week, the primary
 * runoffs, the November election with the independent's notice week (the same week, thirty-five
 * weeks before November) and, where the office takes one, the write-in notice, and its runoff.
 */
function partisanYear(
  primary: string,
  general: string,
  qualifying: [string, string],
  writeIn: string | null,
): ElectionRow[] {
  const runoff = (date: string, days: number) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const generalTracks: TrackRow[] = [['independent', ...qualifying]];
  if (writeIn !== null) {
    generalTracks.push(['write_in', `${general.slice(0, 4)}-01-01`, writeIn]);
  }
  return [
    [primary, 'primary', 'democratic', [['party_primary', ...qualifying]]],
    [primary, 'primary', 'republican', [['party_primary', ...qualifying]]],
    [runoff(primary, 28), 'primary_runoff', 'democratic', []],
    [runoff(primary, 28), 'primary_runoff', 'republican', []],
    [general, 'general', null, generalTracks],
    [runoff(general, 28), 'general_runoff', null, []],
  ];
}

// 2026: November 3; the primary 168 days before, May 19; qualifying from Monday, March 2 to
// Friday, March 6; the write-in notice by Tuesday, September 8 (Labor Day is September 7).
const Y2026 = (writeIn: boolean) =>
  partisanYear(
    '2026-05-19',
    '2026-11-03',
    ['2026-03-02', '2026-03-06'],
    writeIn ? '2026-09-08' : null,
  );
// 2028: November 7; the primary May 23; qualifying March 6 to 10; the write-in notice by Tuesday,
// September 5 (Labor Day is September 4).
const Y2028 = (writeIn: boolean) =>
  partisanYear(
    '2028-05-23',
    '2028-11-07',
    ['2028-03-06', '2028-03-10'],
    writeIn ? '2028-09-05' : null,
  );

/** The nonpartisan election on the general primary date, with its runoff 28 days later. */
const NONPARTISAN: ElectionRow[] = [
  ['2026-05-19', 'general', null, [['nonpartisan', '2026-03-02', '2026-03-06']]],
  ['2026-06-16', 'general_runoff', null, []],
  ['2028-05-23', 'general', null, [['nonpartisan', '2028-03-06', '2028-03-10']]],
  ['2028-06-20', 'general_runoff', null, []],
];

beforeAll(async () => {
  for (const [name, folder] of Object.entries(CAPTURES) as [Capture, string][]) {
    const units = await loadPilotUnits(join(FIXTURE, folder));
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: gaRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

describe('Georgia, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'GA',
      officeTypeIds,
      powerIds,
      rules: gaRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['GA', 'Georgia', 'ga']);
    expect(template.government_types.map((g) => [g.key, g.kind])).toEqual([
      ['county', 'county'],
      ['municipality', 'city'],
      ['school-district', 'school_district'],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // Statewide: the twelve executive entries (the five Public Service Commission seats among
    // them), the State School Superintendent, the two appellate courts, and the 51 judicial
    // circuits' superior courts and district attorneys on their county unions.
    expect(template.statewide).toHaveLength(117);
    expect(template.statewide.filter((e) => e.office_type === 'utility-commission')).toHaveLength(
      5,
    );
    const onUnions = template.statewide.filter((e) => e.district !== null);
    expect(onUnions).toHaveLength(102);
    for (const entry of onUnions) {
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
    expect(template.county_pay).toBe('local');
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect(template.party_committee.offices.map((o) => [o.key, o.placeholder])).toEqual([
      ['county-executive-committee-member', true],
    ]);
    // The bodies each unit sets with no default (08 section 5.6 rule 2): the county governing
    // authority. Cities and school systems with no entry take step 3's placeholder.
    const placeholders = template.government_types.flatMap((g) =>
      g.offices.filter((o) => o.placeholder === true).map((o) => [g.key, o.key, o.office_type]),
    );
    expect(placeholders).toEqual([
      ['county', 'county-commission-placeholder', 'county-commission'],
    ]);
    // The soil and water conservation districts are the only elected special-district blocks.
    expect(template.special_districts).toHaveLength(23);
    expect(template.special_districts.every((s) => s.elected.value)).toBe(true);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('GA')).toBe(gaRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the executive offices, the Commission's five seats, the State School
    // Superintendent and the appellate courts on the state's own district.
    expect(rows(capture('statewide'), STATE)).toEqual([
      ['Attorney General of Georgia', 'attorney-general', 1, false, STATE_DISTRICT],
      [
        'Commissioner of Agriculture of Georgia',
        'statewide-executive-other',
        1,
        false,
        STATE_DISTRICT,
      ],
      ['Commissioner of Insurance of Georgia', 'insurance-commissioner', 1, false, STATE_DISTRICT],
      ['Commissioner of Labor of Georgia', 'labor-commissioner', 1, false, STATE_DISTRICT],
      ['Governor of Georgia', 'governor', 1, false, STATE_DISTRICT],
      [
        'Judge of the Court of Appeals of Georgia',
        'state-appellate-judge',
        15,
        false,
        STATE_DISTRICT,
      ],
      [
        'Justice of the Supreme Court of Georgia',
        'state-appellate-judge',
        9,
        false,
        STATE_DISTRICT,
      ],
      ['Lieutenant Governor of Georgia', 'statewide-executive-other', 1, false, STATE_DISTRICT],
      ...[1, 2, 3, 4, 5].map((n): Row => [
        `Public Service Commissioner, District ${String(n)}`,
        'utility-commission',
        1,
        false,
        STATE_DISTRICT,
      ]),
      ['Secretary of State of Georgia', 'secretary-of-state', 1, false, STATE_DISTRICT],
      ['State School Superintendent', 'state-education-board', 1, false, STATE_DISTRICT],
    ]);

    // Counties: Fulton's commission (a chairman at large and six districts), its row officers,
    // and the courts family's state court (ten judges), probate judge and chief magistrate.
    const fulton = 'tiger:county:13121';
    expect(rows(capture('counties'), FULTON)).toEqual([
      ['Chief Magistrate of Fulton County', 'trial-judge', 1, false, fulton],
      ['Fulton County Board of Commissioners, Chairman', 'county-commission', 1, false, fulton],
      ...[1, 2, 3, 4, 5, 6].map((n): Row => [
        `Fulton County Board of Commissioners, District ${String(n)}`,
        'county-commission',
        1,
        false,
        `parent_fallback:${FULTON}:district-${String(n)}`,
      ]),
      ['Fulton County Clerk of Superior Court', 'county-row-other', 1, false, fulton],
      ['Fulton County Coroner', 'county-row-other', 1, false, fulton],
      ['Fulton County Sheriff', 'sheriff', 1, false, fulton],
      ['Fulton County Tax Commissioner', 'county-treasurer', 1, false, fulton],
      ['Judge of the Probate Court of Fulton County', 'trial-judge', 1, false, fulton],
      ['Judge of the State Court of Fulton County', 'trial-judge', 10, false, fulton],
    ]);
    // Clayton: no coroner (a consolidated law enforcement county), its solicitor-general and
    // surveyor from its notice, the governing authority on the placeholder entry, and its state
    // court of five judges.
    const clayton = 'tiger:county:13063';
    expect(rows(capture('counties'), CLAYTON)).toEqual([
      ['Chief Magistrate of Clayton County', 'trial-judge', 1, false, clayton],
      ['Clayton County Clerk of Superior Court', 'county-row-other', 1, false, clayton],
      ['Clayton County Governing Authority', 'county-commission', 1, true, clayton],
      ['Clayton County Sheriff', 'sheriff', 1, false, clayton],
      ['Clayton County Solicitor-General', 'district-attorney', 1, false, clayton],
      ['Clayton County Surveyor', 'county-row-other', 1, false, clayton],
      ['Clayton County Tax Commissioner', 'county-treasurer', 1, false, clayton],
      ['Judge of the Probate Court of Clayton County', 'trial-judge', 1, false, clayton],
      ['Judge of the State Court of Clayton County', 'trial-judge', 5, false, clayton],
    ]);

    // Courts: Atkinson County on every default, with no state court (none in its circuit).
    const atkinson = 'tiger:county:13003';
    expect(rows(capture('courts'), ATKINSON)).toEqual([
      ['Atkinson County Clerk of Superior Court', 'county-row-other', 1, false, atkinson],
      ['Atkinson County Coroner', 'county-row-other', 1, false, atkinson],
      ['Atkinson County Governing Authority', 'county-commission', 1, true, atkinson],
      ['Atkinson County Sheriff', 'sheriff', 1, false, atkinson],
      ['Atkinson County Tax Commissioner', 'county-treasurer', 1, false, atkinson],
      ['Chief Magistrate of Atkinson County', 'trial-judge', 1, false, atkinson],
      ['Judge of the Probate Court of Atkinson County', 'trial-judge', 1, false, atkinson],
    ]);
    // The superior courts and district attorneys of the two circuits the capture holds, each on
    // its circuit's union of counties (O.C.G.A. § 15-6-2: twenty judges in Atlanta, two in Alapaha).
    expect(
      rows(capture('courts'), STATE).filter(
        (r) =>
          r[0].startsWith('Judge of the Superior Court') || r[0].startsWith('District Attorney'),
      ),
    ).toEqual([
      [
        'District Attorney, Alapaha Judicial Circuit',
        'district-attorney',
        1,
        false,
        'county_union:GA:court-alapaha-circuit',
      ],
      [
        'District Attorney, Atlanta Judicial Circuit',
        'district-attorney',
        1,
        false,
        'county_union:GA:court-atlanta-circuit',
      ],
      [
        'Judge of the Superior Court, Alapaha Judicial Circuit',
        'trial-judge',
        2,
        false,
        'county_union:GA:court-alapaha-circuit',
      ],
      [
        'Judge of the Superior Court, Atlanta Judicial Circuit',
        'trial-judge',
        20,
        false,
        'county_union:GA:court-atlanta-circuit',
      ],
    ]);

    // Municipal: Atlanta's mayor, council president, three posts at large and twelve districts.
    const atlanta = 'tiger:place:1304000';
    expect(rows(capture('municipal'), ATLANTA)).toEqual(
      [
        ...Array.from({ length: 12 }, (_, i): Row => [
          `Atlanta city City Council Member, District ${String(i + 1)}`,
          'city-council',
          1,
          false,
          `parent_fallback:${ATLANTA}:district-${String(i + 1)}`,
        ]),
        ...[1, 2, 3].map((n): Row => [
          `Atlanta city City Council Member, Post ${String(n)} At Large`,
          'city-council',
          1,
          false,
          atlanta,
        ]),
        ['Atlanta city City Council President', 'city-council', 1, false, atlanta],
        ['Atlanta city Mayor', 'mayor', 1, false, atlanta],
      ].sort(byFirst),
    );
    // A city whose charter was not read: step 3's placeholder.
    expect(rows(capture('municipal'), MOUNTAIN_PARK)).toEqual([
      ['Mountain Park city', 'city-council', 1, true, 'tiger:place:1353172'],
    ]);

    // Schools: Gwinnett's five districts; Buford on step 3's placeholder.
    expect(rows(capture('schools'), GWINNETT_SCHOOLS)).toEqual(
      [1, 2, 3, 4, 5].map((n): Row => [
        `Gwinnett County Board of Education Member, District ${String(n)}`,
        'school-board',
        1,
        false,
        `parent_fallback:${GWINNETT_SCHOOLS}:district-${String(n)}`,
      ]),
    );
    expect(rows(capture('schools'), BUFORD_SCHOOLS)).toEqual([
      ['Buford City School District', 'school-board', 1, true, 'tiger:unsd:1300600'],
    ]);

    // Special districts: one supervisor for each of Altamaha's five counties; a hospital
    // authority no block classifies takes the placeholder.
    const altamaha = `county_approx:${ALTAMAHA}`;
    expect(rows(capture('special-districts'), ALTAMAHA)).toEqual(
      ['Appling', 'Bacon', 'Coffee', 'Jeff Davis', 'Telfair'].map((county): Row => [
        `Altamaha Soil and Water Conservation District Supervisor, ${county} County`,
        'soil-water-conservation-board',
        1,
        false,
        altamaha,
      ]),
    );
    expect(rows(capture('special-districts'), DEKALB_HOSPITAL)).toEqual([
      [
        'Dekalb County Hospital Authority',
        'special-district-other',
        1,
        true,
        `county_approx:${DEKALB_HOSPITAL}`,
      ],
    ]);

    // Party: one county executive committee member placeholder per party and county
    // (PIPE-expand step 6).
    for (const party of ['democratic', 'republican']) {
      const key = `party:GA:13121:${party}`;
      expect(rows(capture('party'), key).map((r) => [r[1], r[2], r[3], r[4]])).toEqual([
        ['party-committee', 1, true, `county_approx:${key}`],
      ]);
    }
  });

  it('a consolidated government takes the county officers and its charter governing body', () => {
    // The seven consolidated and unified governments are city units of the base load. The
    // counties family's consolidated officers and the courts family's probate judge, chief
    // magistrate and state court hold for them; the municipal family's entries give the mayor and
    // commission of the four whose charters were read (Athens-Clarke §§ 2-101, 3-101, 6-201;
    // Macon-Bibb §§ 5, 9(a)).
    const athens = 'tiger:concity:1303436';
    const athensDistricts = [1, 10, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Row => [
      `Athens-Clarke County unified government Commissioner, District ${String(n)}`,
      'city-council',
      1,
      false,
      `parent_fallback:${ATHENS_CLARKE}:district-${String(n)}`,
    ]);
    expect(rows(capture('municipal'), ATHENS_CLARKE)).toEqual([
      [
        'Athens-Clarke County unified government Clerk of Superior Court',
        'county-row-other',
        1,
        false,
        athens,
      ],
      ...athensDistricts,
      ['Athens-Clarke County unified government Mayor', 'mayor', 1, false, athens],
      ['Athens-Clarke County unified government Sheriff', 'sheriff', 1, false, athens],
      [
        'Athens-Clarke County unified government Tax Commissioner',
        'county-treasurer',
        1,
        false,
        athens,
      ],
      ['Chief Magistrate of Clarke County', 'trial-judge', 1, false, athens],
      ['Judge of the Probate Court of Clarke County', 'trial-judge', 1, false, athens],
      ['Judge of the State Court of Clarke County', 'trial-judge', 2, false, athens],
    ]);
    const macon = 'tiger:place:1349008';
    const maconDistricts = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Row => [
      `Macon-Bibb County Commissioner, District ${String(n)}`,
      'city-council',
      1,
      false,
      `parent_fallback:${MACON_BIBB}:district-${String(n)}`,
    ]);
    expect(rows(capture('consolidated'), MACON_BIBB)).toEqual([
      ['Chief Magistrate of Bibb County', 'trial-judge', 1, false, macon],
      ['Judge of the Probate Court of Bibb County', 'trial-judge', 1, false, macon],
      ['Judge of the State Court of Bibb County', 'trial-judge', 2, false, macon],
      ['Macon-Bibb County Clerk of Superior Court', 'county-row-other', 1, false, macon],
      ...maconDistricts,
      ['Macon-Bibb County Mayor', 'mayor', 1, false, macon],
      ['Macon-Bibb County Sheriff', 'sheriff', 1, false, macon],
      ['Macon-Bibb County Tax Commissioner', 'county-treasurer', 1, false, macon],
    ]);
  });

  it('a consolidated government elects with the nonpartisan general election of its charter years', () => {
    // Macon-Bibb: the first mayor and commissioners took office in January 2014 for three years
    // (charter §§ 9(c), 10(b)), so their successors are elected in 2016 and every fourth year. In
    // the window, 2028: the nonpartisan election on the general primary, Tuesday 23 May 2028 (168
    // days before 7 November), its runoff on 20 June 2028; qualifying from Monday 6 March to Friday
    // 10 March (O.C.G.A. § 21-2-132(c)(2)), no filing for the runoff.
    const year2028: ElectionRow[] = [
      ['2028-05-23', 'general', null, [['nonpartisan', '2028-03-06', '2028-03-10']]],
      ['2028-06-20', 'general_runoff', null, []],
    ];
    expect(elections(capture('consolidated'), MACON_BIBB, 'Macon-Bibb County Mayor')).toEqual(
      year2028,
    );
    expect(
      elections(capture('consolidated'), MACON_BIBB, 'Macon-Bibb County Commissioner, District 4'),
    ).toEqual(year2028);
    // Athens-Clarke's charter states no year (§§ 9-102, 9-105): no election until a derived cycle.
    expect(
      elections(
        capture('municipal'),
        ATHENS_CLARKE,
        'Athens-Clarke County unified government Mayor',
      ),
    ).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The Governor: 2026 (Const. art. V, § I, ¶ I; elected every fourth year from 2022).
    expect(elections(capture('statewide'), STATE, 'Governor of Georgia')).toEqual(Y2026(true));
    // The State School Superintendent: 2026 as the sample ballots list it, with no write-in track.
    expect(elections(capture('statewide'), STATE, 'State School Superintendent')).toEqual(
      Y2026(false),
    );
    // The Supreme Court: a nonpartisan election on the primary date each even year.
    expect(
      elections(capture('statewide'), STATE, 'Justice of the Supreme Court of Georgia'),
    ).toEqual(NONPARTISAN);
    // Fulton's chairman in 2026 (2022 and every fourth year), its sheriff in 2028 (2024 and every
    // fourth year), its state court on the nonpartisan ballot.
    expect(
      elections(capture('counties'), FULTON, 'Fulton County Board of Commissioners, Chairman'),
    ).toEqual(Y2026(true));
    expect(elections(capture('counties'), FULTON, 'Fulton County Sheriff')).toEqual(Y2028(true));
    expect(
      elections(capture('counties'), FULTON, 'Judge of the State Court of Fulton County'),
    ).toEqual(NONPARTISAN);
    // A county governing authority on the placeholder entry: every even year.
    expect(elections(capture('courts'), ATKINSON, 'Atkinson County Governing Authority')).toEqual(
      [...Y2026(true), ...Y2028(true)].sort(byFirst),
    );
    // Atlanta's mayor: 2025 and 2029 (2021 and every fourth year). 2025: November 4, qualifying
    // August 18 to 22, the write-in notice by August 29; 2029: November 6, qualifying August 20
    // to 24, the write-in notice by August 31; each runoff 28 days later.
    expect(elections(capture('municipal'), ATLANTA, 'Atlanta city Mayor')).toEqual([
      [
        '2025-11-04',
        'general',
        null,
        [
          ['nonpartisan', '2025-08-18', '2025-08-22'],
          ['write_in', '2025-01-01', '2025-08-29'],
        ],
      ],
      ['2025-12-02', 'general_runoff', null, []],
      [
        '2029-11-06',
        'general',
        null,
        [
          ['nonpartisan', '2029-08-20', '2029-08-24'],
          ['write_in', '2029-01-01', '2029-08-31'],
        ],
      ],
      ['2029-12-04', 'general_runoff', null, []],
    ]);
    // A soil and water conservation district supervisor: the November election, the petition
    // due when the general primary's qualifying closes (March 6, 2026; March 10, 2028).
    expect(
      elections(
        capture('special-districts'),
        ALTAMAHA,
        'Altamaha Soil and Water Conservation District Supervisor, Appling County',
      ),
    ).toEqual([
      ['2026-11-03', 'general', null, [['nonpartisan', null, '2026-03-06']]],
      ['2028-11-07', 'general', null, [['nonpartisan', null, '2028-03-10']]],
    ]);
    // A placeholder office has no seats up next and no election.
    const [buford] = officesOf(capture('schools'), BUFORD_SCHOOLS);
    expect(electionsOf(capture('schools'), buford?.slug ?? '')).toEqual([]);
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});
