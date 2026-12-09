// Iowa's template, the folder data/templates/ia/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the Iowa rules module's
// schedules: the primary is the first Tuesday after the first Monday in June (Iowa Code 43.7), the
// general the Tuesday after the first Monday in November (39.1); state candidates file from the
// ninety-ninth to the eighty-first day before the primary (43.11(2)), county candidates from the
// ninety-second to the seventy-fourth (43.11(1)), and a petition candidate from the same first day
// to the primary day (44.4(1), from 2025); a soil and water, extension or hospital candidate's
// petition is due on the sixty-ninth day before the general; city and school candidates file from
// the seventy-first to the forty-seventh day before the regular city and school election, the
// general election day of each odd year (376.4(1), 277.4).
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { iaRules } from '@citizenrun/rules/states/ia';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ia');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ia');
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

const STATE = 'state:IA';
const STATE_DISTRICT = 'tiger:state:19';
const POLK = 'census:104326'; // a county with its own board (a cited exception)
const DES_MOINES_COUNTY = 'census:126541'; // a county whose board no read source sizes
const WAYNE = 'census:126555'; // a county whose elected hospital board is confirmed
const DES_MOINES = 'census:208056'; // a city with its own form (a cited exception)
const ALTOONA = 'census:208055'; // a city on the default mayor-council form
const NORTH_LINN = 'census:104614'; // a community school district
const DMACC = 'census:126839'; // a merged area with its own director districts
const HAWKEYE = 'census:179370'; // a merged area no read source sizes
const POLK_SWCD = 'census:104556'; // a soil and water conservation district
const FOX_CREEK_WATER = 'census:204497'; // a benefited water district
const LAKE_PANORAMA_RIZ = 'census:218776'; // a rural improvement zone
const XENIA_RURAL_WATER = 'census:147752'; // a rural water district: members elect its board
const PIGEON_CREEK_DRAINAGE = 'census:126802'; // a drainage district: landowners elect its trustees
const METRO_WASTE = 'census:224839'; // a solid waste agency: no block classifies it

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

/** A partisan office's year: each party's primary with its window, and the petition track. */
function partisanYear(primary: string, general: string, window: [string, string]): ElectionRow[] {
  return [
    [primary, 'primary', 'democratic', [['party_primary', ...window]]],
    [primary, 'primary', 'republican', [['party_primary', ...window]]],
    [general, 'general', null, [['independent', window[0], primary]]],
  ];
}

// 2026: the primary June 2, the general November 3. State offices: February 23 (99 days) to
// March 13 (81 days); county offices: March 2 (92 days) to March 20 (74 days).
const STATE_2026 = partisanYear('2026-06-02', '2026-11-03', ['2026-02-23', '2026-03-13']);
const COUNTY_2026 = partisanYear('2026-06-02', '2026-11-03', ['2026-03-02', '2026-03-20']);
// 2028: the primary June 6, the general November 7; county offices March 6 to March 24.
const COUNTY_2028 = partisanYear('2028-06-06', '2028-11-07', ['2028-03-06', '2028-03-24']);
// A petition due on the sixty-ninth day before the general: August 26, 2026; August 30, 2028.
const DISTRICT_PETITION: ElectionRow[] = [
  ['2026-11-03', 'general', null, [['nonpartisan', null, '2026-08-26']]],
  ['2028-11-07', 'general', null, [['nonpartisan', null, '2028-08-30']]],
];
// The regular city and school election: November 4, 2025 (August 25 to September 18), November 2,
// 2027 (August 23 to September 16), November 6, 2029 (August 27 to September 20).
const ODD_YEARS: ElectionRow[] = [
  ['2025-11-04', 'general', null, [['nonpartisan', '2025-08-25', '2025-09-18']]],
  ['2027-11-02', 'general', null, [['nonpartisan', '2027-08-23', '2027-09-16']]],
  ['2029-11-06', 'general', null, [['nonpartisan', '2029-08-27', '2029-09-20']]],
];

/** The county officers of 39.17 every county elects, with the extension council of 176A. */
function countyOffices(name: string, geoid: string): Row[] {
  const county = `tiger:county:${geoid}`;
  return [
    [`${name} Agricultural Extension Council`, 'special-district-other', 9, false, county],
    [`${name} Attorney`, 'district-attorney', 1, false, county],
    [`${name} Auditor`, 'county-clerk', 1, false, county],
    [`${name} Recorder`, 'county-row-other', 1, false, county],
    [`${name} Sheriff`, 'sheriff', 1, false, county],
    [`${name} Treasurer`, 'county-treasurer', 1, false, county],
  ];
}

beforeAll(async () => {
  for (const name of CAPTURES) {
    const units = await loadPilotUnits(join(FIXTURE, name));
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: iaRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

describe('Iowa, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'IA',
      officeTypeIds,
      powerIds,
      rules: iaRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['IA', 'Iowa', 'ia']);
    expect(template.government_types.map((g) => [g.key, g.kind])).toEqual([
      ['county', 'county'],
      ['city', 'city'],
      ['school-district', 'school_district'],
      ['merged-area', 'school_district'],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // The seven elected state officers, the two member-elected PORS trustees, and the two
    // appellate courts.
    expect(template.statewide.map((e) => e.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'auditor-of-state',
      'treasurer-of-state',
      'secretary-of-agriculture',
      'attorney-general',
      'pors-active-member-trustee',
      'pors-retired-member-trustee',
      'supreme-court-justice',
      'court-of-appeals-judge',
    ]);
    expect(template.county_pay).toBe('local');
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect(template.party_committee.selection.value).toBe('caucus');
    expect(template.party_committee.offices.map((o) => [o.key, o.placeholder === true])).toEqual([
      ['precinct-committee-member', false],
      ['county-convention-delegate', true],
    ]);
    // The bodies each unit sets with no default (08 section 5.6 rule 2): the board of
    // supervisors, a merged area's board, and the county public hospital trustees.
    const placeholders = template.government_types.flatMap((g) =>
      g.offices.filter((o) => o.placeholder === true).map((o) => [g.key, o.key, o.office_type]),
    );
    expect(placeholders).toEqual([
      ['county', 'county-commission-placeholder', 'county-commission'],
      ['county', 'county-public-hospital-trustees', 'hospital-district-board'],
      ['merged-area', 'community-college-board-placeholder', 'community-college-board'],
    ]);
    // D-321's order, fire, water and soil and water first; three blocks elect a board.
    expect(template.special_districts.map((s) => [s.key, s.elected.value])).toEqual([
      ['benefited-fire-district', false],
      ['benefited-water-district', true],
      ['rural-water-district', false],
      ['soil-and-water-conservation-district', true],
      ['joint-911-service-board', false],
      ['municipal-housing-agency', false],
      ['watershed-management-authority', false],
      ['drainage-or-levee-district', false],
      ['rural-improvement-zone', true],
      ['airport-authority', false],
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('IA')).toBe(iaRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the executive offices, the PORS trustees and the appellate courts, on the state's
    // own district.
    expect(rows(capture('statewide'), STATE)).toEqual(
      (
        [
          ['Governor of Iowa', 'governor', 1],
          ['Iowa Attorney General', 'attorney-general', 1],
          ['Iowa Auditor of State', 'statewide-executive-other', 1],
          [
            'Iowa Peace Officers’ Retirement, Accident, and Disability System Board of Trustees, Active Member Trustee',
            'pension-board',
            1,
          ],
          [
            'Iowa Peace Officers’ Retirement, Accident, and Disability System Board of Trustees, Retired Member Trustee',
            'pension-board',
            1,
          ],
          ['Iowa Secretary of Agriculture', 'statewide-executive-other', 1],
          ['Iowa Secretary of State', 'secretary-of-state', 1],
          ['Iowa Treasurer of State', 'state-treasurer', 1],
          ['Judge of the Iowa Court of Appeals', 'state-appellate-judge', 9],
          ['Justice of the Iowa Supreme Court', 'state-appellate-judge', 7],
          ['Lieutenant Governor of Iowa', 'statewide-executive-other', 1],
        ] as [string, string, number][]
      ).map(([title, type, seats]): Row => [title, type, seats, false, STATE_DISTRICT]),
    );

    // Counties: Polk's own five districts (no default board) with the county officers and the
    // extension council; Des Moines County's board on the placeholder entry.
    expect(rows(capture('counties'), POLK)).toEqual(
      [
        ...[1, 2, 3, 4, 5].map((n): Row => [
          `Polk County Board of Supervisors, District ${String(n)}`,
          'county-commission',
          1,
          false,
          `parent_fallback:${POLK}:district-${String(n)}`,
        ]),
        ...countyOffices('Polk County', '19153'),
      ].sort(byFirst),
    );
    expect(rows(capture('counties'), DES_MOINES_COUNTY)).toEqual(
      [
        [
          'Des Moines County Board of Supervisors',
          'county-commission',
          1,
          true,
          'tiger:county:19057',
        ] as Row,
        ...countyOffices('Des Moines County', '19057'),
      ].sort(byFirst),
    );
    // Wayne County: the hospital trustees' placeholder office beside the other families' offices.
    expect(rows(capture('special-districts'), WAYNE)).toEqual(
      [
        ['Wayne County Board of Supervisors', 'county-commission', 1, true, 'tiger:county:19185'],
        [
          'Wayne County Hospital Trustees',
          'hospital-district-board',
          1,
          true,
          'tiger:county:19185',
        ],
        ...countyOffices('Wayne County', '19185'),
      ].sort(byFirst) as Row[],
    );
    // The courts family adds no county office: Polk's offices in its capture are the same.
    expect(rows(capture('courts'), POLK)).toEqual(rows(capture('counties'), POLK));

    // Municipal: Des Moines's mayor, two members at large and four wards; Altoona on the default
    // form, a mayor and five council members at large.
    const desMoines = 'tiger:place:1921000';
    expect(rows(capture('municipal'), DES_MOINES)).toEqual([
      ['Des Moines city Council, At Large', 'city-council', 2, false, desMoines],
      ...[1, 2, 3, 4].map((n): Row => [
        `Des Moines city Council, Ward ${String(n)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${DES_MOINES}:ward-${String(n)}`,
      ]),
      ['Des Moines city Mayor', 'mayor', 1, false, desMoines],
    ]);
    const altoona = 'tiger:place:1901630';
    expect(rows(capture('municipal'), ALTOONA)).toEqual([
      ['Altoona city Council', 'city-council', 5, false, altoona],
      ['Altoona city Mayor', 'mayor', 1, false, altoona],
    ]);

    // Schools: a district's board of five; DMACC's nine director districts; Hawkeye on the
    // merged areas' placeholder entry.
    expect(rows(capture('schools'), NORTH_LINN)).toEqual([
      [
        'North Linn Community School District Board of Directors',
        'school-board',
        5,
        false,
        'tiger:unsd:1920820',
      ],
    ]);
    expect(rows(capture('schools'), DMACC)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Row => [
        `Des Moines Area Community College Board of Directors, District ${String(n)}`,
        'community-college-board',
        1,
        false,
        `parent_fallback:${DMACC}:district-${String(n)}`,
      ]),
    );
    expect(rows(capture('schools'), HAWKEYE)).toEqual([
      [
        'Hawkeye Community College Board of Directors',
        'community-college-board',
        1,
        true,
        `county_approx:${HAWKEYE}`,
      ],
    ]);

    // Special districts: the soil and water commissioners, a benefited water district's and a
    // rural improvement zone's trustees; no office where members or landowners elect the board;
    // the placeholder for a district no block classifies.
    const sd = capture('special-districts');
    expect(rows(sd, POLK_SWCD)).toEqual([
      [
        'Polk County Soil Conservation District Commissioners',
        'soil-water-conservation-board',
        5,
        false,
        `county_approx:${POLK_SWCD}`,
      ],
    ]);
    expect(rows(sd, FOX_CREEK_WATER)).toEqual([
      [
        'Fox Creek Benefited Water District Board of Trustees',
        'water-district-board',
        3,
        false,
        `county_approx:${FOX_CREEK_WATER}`,
      ],
    ]);
    expect(rows(sd, LAKE_PANORAMA_RIZ)).toEqual([
      [
        'Lake Panorama Rural Improvement Zone Board of Trustees',
        'special-district-other',
        5,
        false,
        `county_approx:${LAKE_PANORAMA_RIZ}`,
      ],
    ]);
    expect(rows(sd, XENIA_RURAL_WATER)).toEqual([]);
    expect(rows(sd, PIGEON_CREEK_DRAINAGE)).toEqual([]);
    expect(rows(sd, METRO_WASTE)).toEqual([
      [
        'Des Moines Metro Waste Authority',
        'special-district-other',
        1,
        true,
        `county_approx:${METRO_WASTE}`,
      ],
    ]);
  });

  it('caucus seats have offices and no elections', () => {
    const run = capture('party');
    expect(
      run.expand.jurisdictions.filter((j) => j.kind === 'party').map((j) => j.source_key),
    ).toEqual([
      'party:IA:19003:democratic',
      'party:IA:19003:republican',
      'party:IA:19153:democratic',
      'party:IA:19153:republican',
    ]);
    for (const party of ['democratic', 'republican']) {
      const key = `party:IA:19153:${party}`;
      const name = `Polk County ${party === 'democratic' ? 'Democratic' : 'Republican'} Party`;
      expect(rows(run, key)).toEqual([
        [
          `${name} Delegate to the County Convention`,
          'party-precinct-committee',
          1,
          true,
          `county_approx:${key}`,
        ],
        [
          `${name} Precinct Committee Member`,
          'party-precinct-committee',
          2,
          false,
          `county_approx:${key}`,
        ],
      ]);
      for (const office of officesOf(run, key)) {
        expect(office.party_selection).toBe('caucus');
        expect(electionsOf(run, office.slug)).toEqual([]);
      }
    }
  });

  it('elections follow the schedules', () => {
    // The Governor: 2026 (every fourth year from 2022, Iowa Code 39.9).
    expect(elections(capture('statewide'), STATE, 'Governor of Iowa')).toEqual(STATE_2026);
    // The Lieutenant Governor is nominated at the party's state convention (43.123): the general
    // only, with the petition track.
    expect(elections(capture('statewide'), STATE, 'Lieutenant Governor of Iowa')).toEqual([
      ['2026-11-03', 'general', null, [['independent', '2026-02-23', '2026-06-02']]],
    ]);
    // Retained justices and member-elected trustees: no election the sources date in the window.
    for (const title of [
      'Justice of the Iowa Supreme Court',
      'Judge of the Iowa Court of Appeals',
      'Iowa Peace Officers’ Retirement, Accident, and Disability System Board of Trustees, Active Member Trustee',
    ]) {
      expect(elections(capture('statewide'), STATE, title), title).toEqual([]);
    }
    // County officers (39.17): the treasurer, recorder and attorney in 2026, the auditor and
    // sheriff in 2028; a placeholder board at every general election.
    const counties = capture('counties');
    expect(elections(counties, POLK, 'Polk County Treasurer')).toEqual(COUNTY_2026);
    expect(elections(counties, POLK, 'Polk County Attorney')).toEqual(COUNTY_2026);
    expect(elections(counties, POLK, 'Polk County Sheriff')).toEqual(COUNTY_2028);
    expect(elections(counties, POLK, 'Polk County Auditor')).toEqual(COUNTY_2028);
    expect(
      elections(counties, DES_MOINES_COUNTY, 'Des Moines County Board of Supervisors'),
    ).toEqual([...COUNTY_2026, ...COUNTY_2028].sort(byFirst));
    // The extension council, the hospital trustees and the soil and water commissioners: every
    // general election, the petition due 69 days before.
    expect(elections(counties, POLK, 'Polk County Agricultural Extension Council')).toEqual(
      DISTRICT_PETITION,
    );
    expect(
      elections(capture('special-districts'), WAYNE, 'Wayne County Hospital Trustees'),
    ).toEqual(DISTRICT_PETITION);
    expect(
      elections(
        capture('special-districts'),
        POLK_SWCD,
        'Polk County Soil Conservation District Commissioners',
      ),
    ).toEqual(DISTRICT_PETITION);
    // A benefited water district's trustees are elected at a meeting its board calls by notice:
    // no dated election.
    expect(
      elections(
        capture('special-districts'),
        FOX_CREEK_WATER,
        'Fox Creek Benefited Water District Board of Trustees',
      ),
    ).toEqual([]);
    // City and school offices: the odd-year regular city and school election.
    expect(elections(capture('municipal'), DES_MOINES, 'Des Moines city Mayor')).toEqual(ODD_YEARS);
    expect(elections(capture('municipal'), ALTOONA, 'Altoona city Council')).toEqual(ODD_YEARS);
    expect(
      elections(
        capture('schools'),
        NORTH_LINN,
        'North Linn Community School District Board of Directors',
      ),
    ).toEqual(ODD_YEARS);
    expect(
      elections(capture('schools'), HAWKEYE, 'Hawkeye Community College Board of Directors'),
    ).toEqual(ODD_YEARS);
    // A special-district placeholder office has no election.
    const [waste] = officesOf(capture('special-districts'), METRO_WASTE);
    expect(electionsOf(capture('special-districts'), waste?.slug ?? '')).toEqual([]);
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});
