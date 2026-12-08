// Missouri's template, the folder data/templates/mo/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the Missouri rules module's
// schedules: the primary is the first Tuesday after the first Monday in August of even years
// (RSMo 115.121.2), the general the Tuesday after the first Monday in November, the general
// municipal election the first Tuesday after the first Monday in April (115.121.3); RSMo 115.349
// and 115.127.5 count the filing windows from them.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { moRules } from '@citizenrun/rules/states/mo';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'mo');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mo');
/** Each family's saved units, by the folder that holds them. */
const CAPTURES = {
  statewide: 'statewide',
  counties: join('counties', 'general-law'),
  municipal: 'municipal',
  schools: join('schools', 'metro'),
  'special-districts': 'special-districts',
  courts: 'courts',
  party: 'party',
} as const;
type Capture = keyof typeof CAPTURES;

const STATE = 'state:MO';
const STATE_DISTRICT = 'tiger:state:29';
const ADAIR = 'census:168723'; // a third-class county without a charter
const ANDREW = 'census:208591'; // in the Fifth Circuit
const ST_LOUIS = 'census:169159'; // St. Louis city
const HOUSTON = 'census:208658'; // no charter read: the city's placeholder entries
const PLATO = 'census:213284'; // a village
const CASS_TOWNSHIP = 'census:186274'; // a township of Texas County
const LEES_SUMMIT = 'census:188352'; // a seven-director district
const SSD_ST_LOUIS_COUNTY = 'census:203381'; // board chosen by a governing council: no entry
const CLAY_WATER_8 = 'census:150444';
const NEW_LIBERTY_HOSPITAL = 'census:150454';
const NORTH_KANSAS_CITY_LEVEE = 'census:150449'; // landowners vote (245.060): no public office
const KEARNEY_FIRE = 'census:129759'; // no default board size (321.120): placeholder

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

/** The April elections of 2026 to 2029 in the window of 7 December 2026 (115.121.3, 115.127.5). */
const APRILS: ElectionRow[] = [
  [
    '2026-04-07',
    'general',
    null,
    [
      ['nonpartisan', '2025-12-09', '2025-12-30'],
      ['write_in', null, '2026-03-27'],
    ],
  ],
  [
    '2027-04-06',
    'general',
    null,
    [
      ['nonpartisan', '2026-12-15', '2027-01-05'],
      ['write_in', null, '2027-03-26'],
    ],
  ],
  [
    '2028-04-04',
    'general',
    null,
    [
      ['nonpartisan', '2027-12-14', '2028-01-04'],
      ['write_in', null, '2028-03-24'],
    ],
  ],
  [
    '2029-04-03',
    'general',
    null,
    [
      ['nonpartisan', '2028-12-12', '2029-01-02'],
      ['write_in', null, '2029-03-23'],
    ],
  ],
];

beforeAll(async () => {
  for (const [name, folder] of Object.entries(CAPTURES) as [Capture, string][]) {
    const units = await loadPilotUnits(join(FIXTURE, folder));
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: moRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

describe('Missouri, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'MO',
      officeTypeIds,
      powerIds,
      rules: moRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'MO',
      'Missouri',
      'mo',
    ]);
    expect(template.government_types.map((g) => [g.key, g.kind])).toEqual([
      ['county', 'county'],
      ['municipality', 'city'],
      ['township', 'township'],
      ['school-district', 'school_district'],
      ['community-college-district', 'school_district'],
      ['special-school-district', 'school_district'],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // Every statewide entry on a county union names no Wikidata position (validator rule 6).
    const onUnions = template.statewide.filter((e) => e.district !== null);
    expect(onUnions.length).toBe(85);
    for (const entry of onUnions) {
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
    expect(template.county_pay).toBe('mixed');
    expect(template.party_committee.offices.map((o) => o.key)).toEqual([
      'st-louis-committee-member',
      'county-committee-member',
    ]);
    // The bodies each unit sets with no default (08 section 5.6 rule 2).
    const placeholders = template.government_types.flatMap((g) =>
      g.offices.filter((o) => o.placeholder === true).map((o) => [g.key, o.key, o.office_type]),
    );
    expect(placeholders).toEqual([
      ['municipality', 'city-mayor-1', 'mayor'],
      ['municipality', 'city-mayor-2', 'mayor'],
      ['municipality', 'city-mayor-3', 'mayor'],
      ['municipality', 'city-mayor-4', 'mayor'],
      ['municipality', 'city-council-1', 'city-council'],
      ['municipality', 'city-council-2', 'city-council'],
      ['municipality', 'city-council-3', 'city-council'],
      ['municipality', 'city-council-4', 'city-council'],
      ['municipality', 'city-elected-officers-1', 'city-officer'],
      ['municipality', 'city-elected-officers-2', 'city-officer'],
      ['municipality', 'city-elected-officers-3', 'city-officer'],
      ['municipality', 'city-elected-officers-4', 'city-officer'],
      ['community-college-district', 'board-of-trustees-subdistricts', 'community-college-board'],
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('MO')).toBe(moRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the Governor on the state.
    const governor = officeByTitle(capture('statewide'), STATE, 'Governor of Missouri');
    expect([governor.office_type_id, governor.seats, governor.district_key]).toEqual([
      'governor',
      1,
      STATE_DISTRICT,
    ]);

    // Counties: Adair County, third class, with no charter: the commission and the row offices
    // its class elects, and the courts family's associate circuit judge (RSMo 478.320.1: one in
    // a county of thirty thousand or less).
    const adair = 'tiger:county:29001';
    const county = (title: string, type: string): Row => [
      `Adair County ${title}`,
      type,
      1,
      false,
      adair,
    ];
    expect(rows(capture('counties'), ADAIR)).toEqual(
      [
        ['Associate Circuit Judge, Adair County', 'trial-judge', 1, false, adair] as Row,
        county('Presiding Commissioner', 'county-commission'),
        [
          'Adair County Commissioner, District 1',
          'county-commission',
          1,
          false,
          `parent_fallback:${ADAIR}:district-1`,
        ] as Row,
        [
          'Adair County Commissioner, District 2',
          'county-commission',
          1,
          false,
          `parent_fallback:${ADAIR}:district-2`,
        ] as Row,
        county('Clerk of the County Commission', 'county-clerk'),
        county('Assessor', 'county-assessor'),
        county('Prosecuting Attorney', 'district-attorney'),
        county('Sheriff', 'sheriff'),
        county('Public Administrator', 'county-row-other'),
        county('Collector of Revenue', 'county-treasurer'),
        county('Treasurer', 'county-treasurer'),
        county('Circuit Clerk', 'county-row-other'),
        county('Recorder of Deeds', 'county-row-other'),
        county('Coroner', 'county-row-other'),
        county('Surveyor', 'county-row-other'),
      ].sort(byFirst),
    );

    // Municipal: the City of St. Louis's charter offices and its fourteen wards' alderpersons, each
    // on its ward (no ward geometry in the base, so a district under the city).
    const stLouis = 'tiger:place:2965000';
    expect(rows(capture('municipal'), ST_LOUIS)).toEqual(
      [
        ['St. Louis Comptroller', 'city-officer', 1, false, stLouis] as Row,
        ['St. Louis Mayor', 'mayor', 1, false, stLouis] as Row,
        ['St. Louis President of the Board of Aldermen', 'city-officer', 1, false, stLouis] as Row,
        ...Array.from({ length: 14 }, (_, i): Row => [
          `St. Louis Alderperson, Ward ${String(i + 1)}`,
          'city-council',
          1,
          false,
          `parent_fallback:${ST_LOUIS}:ward-${String(i + 1)}`,
        ]),
      ].sort(byFirst),
    );
    // A village's five trustees (RSMo 80.040).
    expect(rows(capture('municipal'), PLATO)).toEqual([
      ['Plato village Board of Trustees', 'city-council', 5, false, 'tiger:place:2958088'],
    ]);

    // Schools: a seven-director district's board (RSMo 162.459).
    expect(rows(capture('schools'), LEES_SUMMIT)).toEqual([
      [
        "Lee's Summit R-VII School District Board of Education",
        'school-board',
        7,
        false,
        'tiger:unsd:2918300',
      ],
    ]);

    // Special districts: a public water supply district's five directors (247.060), a hospital
    // district's six (206.090), no office for a levee district, and a placeholder for a fire
    // protection district, which no block classifies.
    const districts = capture('special-districts');
    expect(rows(districts, CLAY_WATER_8)).toEqual([
      [
        'Clay County Public Water Supply District 8 Board of Directors',
        'water-district-board',
        5,
        false,
        `county_approx:${CLAY_WATER_8}`,
      ],
    ]);
    expect(rows(districts, NEW_LIBERTY_HOSPITAL)).toEqual([
      [
        'New Liberty Hospital District Board of Directors',
        'hospital-district-board',
        6,
        false,
        `county_approx:${NEW_LIBERTY_HOSPITAL}`,
      ],
    ]);
    expect(rows(districts, NORTH_KANSAS_CITY_LEVEE)).toEqual([]);
    expect(rows(districts, KEARNEY_FIRE)).toEqual([
      [
        'Kearney Fire and Rescue Protection District',
        'special-district-other',
        1,
        true,
        `county_approx:${KEARNEY_FIRE}`,
      ],
    ]);

    // Party: one committee seat's office per county and established party (RSMo 115.607).
    for (const [party, label] of [
      ['democratic', 'Democratic'],
      ['libertarian', 'Libertarian'],
      ['republican', 'Republican'],
    ] as const) {
      const key = `party:MO:29201:${party}`;
      expect(rows(capture('party'), key)).toEqual([
        [
          `Scott County ${label} Party Committeeman or Committeewoman`,
          'party-precinct-committee',
          1,
          true,
          `county_approx:${key}`,
        ],
      ]);
    }
  });

  it('a township takes its officers', () => {
    // RSMo 65.110: one trustee (ex officio treasurer), one clerk and two board members, elected in
    // April of the odd-numbered years: April 6, 2027 and April 3, 2029 in the window.
    const township = 'tiger:cousub:2921511854';
    const titles = [
      'Cass township Board Members',
      'Cass township Clerk',
      'Cass township Trustee and Treasurer',
    ];
    expect(rows(capture('municipal'), CASS_TOWNSHIP)).toEqual([
      [titles[0], 'township-board', 2, false, township],
      [titles[1], 'township-officer', 1, false, township],
      [titles[2], 'township-officer', 1, false, township],
    ]);
    for (const title of titles) {
      expect(elections(capture('municipal'), CASS_TOWNSHIP, title), title).toEqual([
        APRILS[1],
        APRILS[3],
      ]);
    }
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // The Special School District of St. Louis County: its board is chosen by a governing council
    // (RSMo 162.867.2), so no entry applies and the unit takes PIPE-expand step 3's placeholder.
    const [office, ...more] = officesOf(capture('schools'), SSD_ST_LOUIS_COUNTY);
    expect(more).toEqual([]);
    expect([office?.office_type_id, office?.placeholder, office?.seats]).toEqual([
      'school-board',
      true,
      1,
    ]);
    expect(electionsOf(capture('schools'), office?.slug ?? '')).toEqual([]);
  });

  it('circuit judges sit on their county union', () => {
    const judge = officeByTitle(capture('courts'), STATE, 'Circuit Judge, Circuit 5, Division 2');
    expect([judge.office_type_id, judge.seats, judge.placeholder, judge.district_key]).toEqual([
      'trial-judge',
      1,
      false,
      'county_union:MO:court-circuit-5',
    ]);
    // Andrew County, in the Fifth Circuit, has its own associate circuit judge and its county
    // offices beside it.
    expect(
      officesOf(capture('courts'), ANDREW)
        .filter((o) => o.office_type_id === 'trial-judge')
        .map((o) => [o.title, o.seats, o.district_key]),
    ).toEqual([['Associate Circuit Judge, Andrew County', 1, 'tiger:county:29003']]);
  });

  it('elections follow the schedules', () => {
    // The Governor: the 2028 primaries on August 8, filed from 8:00 a.m. on the last Tuesday in
    // February (the 29th, a leap year) to 5:00 p.m. on the last Tuesday in March (the 28th).
    const governor = elections(capture('statewide'), STATE, 'Governor of Missouri');
    expect(governor[0]).toEqual([
      '2028-08-08',
      'primary',
      'democratic',
      [['party_primary', '2028-02-29', '2028-03-28']],
    ]);
    // A county office elected in 2026: the August 4 primaries, filed from February 24 to March 31.
    expect(elections(capture('counties'), ADAIR, 'Adair County Presiding Commissioner')[0]).toEqual(
      ['2026-08-04', 'primary', 'democratic', [['party_primary', '2026-02-24', '2026-03-31']]],
    );
    // A village board, every April, elected in part (RSMo 80.040).
    expect(elections(capture('municipal'), PLATO, 'Plato village Board of Trustees')).toEqual(
      APRILS,
    );
    // A city's council placeholder takes the same April elections.
    expect(
      elections(capture('municipal'), HOUSTON, 'Houston city Council or Board of Aldermen'),
    ).toEqual(APRILS);
    // A seven-director board, every April.
    expect(
      elections(
        capture('schools'),
        LEES_SUMMIT,
        "Lee's Summit R-VII School District Board of Education",
      ),
    ).toEqual(APRILS);
    // A water supply board every April (247.180), with the declaration window and no write-in
    // track: no published April calendar states the write-in day for a district.
    expect(
      elections(
        capture('special-districts'),
        CLAY_WATER_8,
        'Clay County Public Water Supply District 8 Board of Directors',
      ),
    ).toEqual(
      APRILS.map(([date, kind, party, tracks]): ElectionRow => [
        date,
        kind,
        party,
        tracks.filter(([track]) => track !== 'write_in'),
      ]),
    );
    // The Fifth Circuit's division two in 2028 (RSMo 478.370), on the party primaries.
    expect(elections(capture('courts'), STATE, 'Circuit Judge, Circuit 5, Division 2')[0]).toEqual([
      '2028-08-08',
      'primary',
      'democratic',
      [['party_primary', '2028-02-29', '2028-03-28']],
    ]);
    // Committee seats on the 2026 and 2028 primaries (RSMo 115.609), the write-in declaration by
    // the second Friday before the primary (115.453(4)).
    expect(
      elections(
        capture('party'),
        'party:MO:29201:democratic',
        'Scott County Democratic Party Committeeman or Committeewoman',
      ),
    ).toEqual([
      [
        '2026-08-04',
        'primary',
        'democratic',
        [
          ['party_primary', '2026-02-24', '2026-03-31'],
          ['write_in', null, '2026-07-24'],
        ],
      ],
      [
        '2028-08-08',
        'primary',
        'democratic',
        [
          ['party_primary', '2028-02-29', '2028-03-28'],
          ['write_in', null, '2028-07-28'],
        ],
      ],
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
