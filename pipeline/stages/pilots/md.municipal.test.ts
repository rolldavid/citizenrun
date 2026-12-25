// Maryland's municipal family (D-950): the fragment `data/templates/md/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units: Baltimore
// city (24510), Frederick city and Walkersville town (Frederick County, 24021), Gaithersburg city,
// Rockville city and Chevy Chase Section Three village (Montgomery County, 24031) and Bowie city
// (Prince George's County, 24033) in `main/`, and Hagerstown city (Washington County, 24043) in
// `hagerstown/`. Every expected value below is written by hand from the fragment, its cited
// sections and the saved listing rows, never computed by the code under test. Only this family's
// offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { mdRules } from '@citizenrun/rules/states/md';
import { mdMunicipalPart } from '@citizenrun/rules/states/md/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'md', 'municipal.yaml');
const FIXTURES = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'md',
  'municipal',
);

// The listing's political description: CITY, TOWN and VILLAGE, all unit type 2 - MUNICIPAL.
const BALTIMORE = 'census:208246'; // population 568,271
const FREDERICK = 'census:166390'; // population 89,537
const GAITHERSBURG = 'census:166400'; // population 70,686
const ROCKVILLE = 'census:166402'; // population 68,417
const BOWIE = 'census:128046'; // population 58,421
const HAGERSTOWN = 'census:211246'; // population 43,909
const WALKERSVILLE = 'census:128038'; // population 6,535
const CHEVY_CHASE_3 = 'census:166406'; // population 802

let fragment: FragmentTemplate;
let main: PilotRun;
let hagerstown: PilotRun;
let dir: string;

/**
 * The stubbed legislature, federal block and party committee name the fixture template's ids,
 * which another family of the state exports: a stub part answers them with nothing, so the
 * template validates and only this family's offices are asserted.
 */
function stubPart(template: FragmentTemplate['template']): StateRulesPart {
  const entries = [
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  return {
    family: 'stub',
    schedules: [...new Set(entries.map((e) => e.schedule))],
    trackSets: [...new Set(entries.map((e) => e.track_set))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  const rules = composeStateRules({
    state: 'MD',
    // The family test runs on the federal list; the state's holidays are the statewide family's.
    holidays: (year) => ({ state: 'MD', year, holidays: federalHolidays(year) }),
    parts: [mdMunicipalPart, stubPart(fragment.template)],
  });
  dir = await mkdtemp(join(tmpdir(), 'md-municipal-'));
  const templatePath = join(dir, 'md.yaml');
  await writeFile(templatePath, serializeTemplate(fragment.template));
  const run = async (folder: string) =>
    runPilotExpansion({
      templatePath,
      rules,
      units: await loadPilotUnits(join(FIXTURES, folder)),
      today: TODAY,
      now: NOW,
    });
  main = await run('main');
  hagerstown = await run('hagerstown');
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [title: string, type: string, seats: number, placeholder: boolean, district: string];

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function office(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(
  run: PilotRun,
  jurisdictionKey: string,
  title: string,
): [string, string, string | null][] {
  return electionsOf(run, office(run, jurisdictionKey, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

const byTitle = (a: Row, b: Row) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

describe('Maryland municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'MD' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...mdMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...mdMunicipalPart.trackSets].sort(),
    );
    // Maryland has no township government: the one type is the municipality, unit type 2.
    expect(
      fragment.template.government_types.map((t) => [t.key, t.kind, t.unit_type_codes]),
    ).toEqual([['municipality', 'city', [2]]]);
  });

  it('Baltimore City takes its city offices', () => {
    // Charter Art. III § 2(b): fourteen members, one from each of fourteen districts; no council
    // district layer is loaded, so each district stands in through the city's own place.
    const districts: Row[] = [];
    for (let n = 1; n <= 14; n += 1) {
      districts.push([
        `Baltimore city City Council Member, District ${String(n)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${BALTIMORE}:district-${String(n)}`,
      ]);
    }
    const city = 'tiger:place:2404000';
    expect(rows(main, BALTIMORE)).toEqual(
      [
        ...districts,
        ['Baltimore city City Council President', 'city-council', 1, false, city] as Row,
        ['Baltimore city Comptroller', 'city-officer', 1, false, city] as Row,
        ['Baltimore city Mayor', 'mayor', 1, false, city] as Row,
      ].sort(byTitle),
    );
  });

  it('the charter cities take their own offices', () => {
    expect(rows(main, FREDERICK)).toEqual([
      ['Frederick city Board of Aldermen', 'city-council', 5, false, 'tiger:place:2430325'],
      ['Frederick city Mayor', 'mayor', 1, false, 'tiger:place:2430325'],
    ]);
    expect(rows(main, GAITHERSBURG)).toEqual([
      ['Gaithersburg city Council', 'city-council', 5, false, 'tiger:place:2431175'],
      ['Gaithersburg city Mayor', 'mayor', 1, false, 'tiger:place:2431175'],
    ]);
    expect(rows(main, ROCKVILLE)).toEqual([
      ['Rockville city Council', 'city-council', 6, false, 'tiger:place:2467675'],
      ['Rockville city Mayor', 'mayor', 1, false, 'tiger:place:2467675'],
    ]);
    // Bowie § 30: four members from Council Districts 1 to 4 and two at large.
    const bowie = 'tiger:place:2408775';
    expect(rows(main, BOWIE)).toEqual([
      [
        'Bowie city Council Member, District 1',
        'city-council',
        1,
        false,
        `parent_fallback:${BOWIE}:district-1`,
      ],
      [
        'Bowie city Council Member, District 2',
        'city-council',
        1,
        false,
        `parent_fallback:${BOWIE}:district-2`,
      ],
      [
        'Bowie city Council Member, District 3',
        'city-council',
        1,
        false,
        `parent_fallback:${BOWIE}:district-3`,
      ],
      [
        'Bowie city Council Member, District 4',
        'city-council',
        1,
        false,
        `parent_fallback:${BOWIE}:district-4`,
      ],
      ['Bowie city Council Members At Large', 'city-council', 2, false, bowie],
      ['Bowie city Mayor', 'mayor', 1, false, bowie],
    ]);
    expect(rows(hagerstown, HAGERSTOWN)).toEqual([
      ['Hagerstown city Council', 'city-council', 5, false, 'tiger:place:2436075'],
      ['Hagerstown city Mayor', 'mayor', 1, false, 'tiger:place:2436075'],
    ]);
  });

  it('an unread municipality gets its legislative body and mayor placeholders', () => {
    for (const [key, name, district] of [
      [WALKERSVILLE, 'Walkersville town', 'tiger:place:2481275'],
      [CHEVY_CHASE_3, 'Chevy Chase Section Three village', 'tiger:place:2416730'],
    ] as const) {
      expect(rows(main, key), name).toEqual([
        [`${name} Legislative Body`, 'city-council', 1, true, district],
        [`${name} Mayor`, 'mayor', 1, true, district],
      ]);
      for (const body of officesOf(main, key)) {
        expect([
          body.body_size,
          body.seats_up_next,
          body.term_years,
          body.partisan,
          body.pay_annual_cents,
          body.filing_fee_cents,
          body.signatures_required,
          body.where_to_file,
        ]).toEqual([null, null, null, null, null, null, null, null]);
        expect(electionsOf(main, body.slug)).toEqual([]);
      }
    }
    // A municipality with its own council entries gets no placeholder for the body.
    for (const key of [BALTIMORE, FREDERICK, GAITHERSBURG, ROCKVILLE, BOWIE]) {
      expect(officesOf(main, key).filter((o) => o.placeholder)).toEqual([]);
    }
    expect(officesOf(hagerstown, HAGERSTOWN).filter((o) => o.placeholder)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Baltimore City: the presidential primary on the fourth Tuesday in April (Election Law
    // 8-201(b)) for each principal party, and the general election in November (Charter).
    const baltimore2028: [string, string, string | null][] = [
      ['2028-04-25', 'primary', 'democratic'],
      ['2028-04-25', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ];
    for (const title of [
      'Baltimore city Mayor',
      'Baltimore city Comptroller',
      'Baltimore city City Council President',
      'Baltimore city City Council Member, District 7',
    ]) {
      expect(dates(main, BALTIMORE, title).slice(0, 3), title).toEqual(baltimore2028);
    }
    // The charter municipalities' days are their charters' (D-330): no election is made.
    for (const [run, key] of [
      [main, FREDERICK],
      [main, GAITHERSBURG],
      [main, ROCKVILLE],
      [main, BOWIE],
      [hagerstown, HAGERSTOWN],
    ] as const) {
      for (const o of officesOf(run, key)) {
        expect(electionsOf(run, o.slug), o.title).toEqual([]);
      }
    }
  });

  it("Baltimore City's candidates file under the Election Law Article", () => {
    const mayor = office(main, BALTIMORE, 'Baltimore city Mayor');
    const [primary, , general] = electionsOf(main, mayor.slug);
    // 5-303(a)(2): 9 p.m. on the 95th day before 25 April 2028; 5-401(b)(8): a $150 fee.
    expect(
      tracksOf(main, primary?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
      ]),
    ).toEqual([['party_primary', '2028-01-21', '21:00', 15_000]]);
    // 5-703(d)(1) and (f)(1): 5 p.m. on the first Monday in August; 5-303(c)(2): 5 p.m. on the
    // 7th day before early voting begins on the second Thursday before the election.
    expect(
      tracksOf(main, general?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.petition_due,
      ]),
    ).toEqual([
      ['independent', '2028-08-07', '17:00', '2028-08-07'],
      ['write_in', '2028-10-19', '17:00', null],
    ]);
  });
});

// The statute pass (D-941, D-942): the merged template `data/templates/md` expanded with the
// registered module over the same saved units. Every list below is written by hand from the
// sections the fragment quotes: the Baltimore City Charter (Arts. II, III, IV and VI) and Tax-Property
// § 6-302(a); the Frederick, Gaithersburg, Rockville, Bowie and Hagerstown charters as the
// Department of Legislative Services publishes them; and Land Use § 4-201(a) for Gaithersburg's
// zoning, whose charter names none. Maryland has no township government, so no township case is
// written.
const MERGED = join(repoRoot(), 'data', 'templates', 'md');
const CHARTERS = 'https://mgaleg.maryland.gov/Pubs/LegisLegal/Muni-Charters/';
const FREDERICK_CHARTER = `${CHARTERS}2024-municipal-charter-frederick.pdf`;
const GAITHERSBURG_CHARTER = `${CHARTERS}2022-municipal-charter-gaithersburg.pdf`;
const ROCKVILLE_CHARTER = `${CHARTERS}2024-municipal-charter-Rockville.pdf`;
const BOWIE_CHARTER = `${CHARTERS}2022-municipal-charter-bowie.pdf`;
const HAGERSTOWN_CHARTER = `${CHARTERS}2024-municipal-charter-hagerstown.pdf`;
const BALTIMORE_CHARTER = 'https://codes.baltimorecity.gov/us/md/cities/baltimore/charter/';
const BALTIMORE_II = `${BALTIMORE_CHARTER}II/index.full.html`;
const BALTIMORE_III = `${BALTIMORE_CHARTER}III/index.full.html`;
const BALTIMORE_IV = `${BALTIMORE_CHARTER}IV/index.full.html`;
const BALTIMORE_V = `${BALTIMORE_CHARTER}V/index.full.html`;
const BALTIMORE_VI = `${BALTIMORE_CHARTER}VI/index.full.html`;
const STATUTE = 'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?';
const LAND_USE_4_201 = `${STATUTE}article=glu&section=4-201&enactments=false`;
const TAX_PROPERTY_6_302 = `${STATUTE}article=gtp&section=6-302&enactments=false`;

type PassRow = readonly [power: string, relevance: number, sourceUrl: string | null];
type QuotedRow = readonly [
  power: string,
  relevance: number,
  sourceUrl: string | null,
  quote: string | null,
];

function byPower(a: readonly [string, ...unknown[]], b: readonly [string, ...unknown[]]): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

describe('Maryland statute pass, municipal', () => {
  let merged: PilotRun;
  let mergedHagerstown: PilotRun;

  beforeAll(async () => {
    const run = async (folder: string) =>
      runPilotExpansion({
        templatePath: MERGED,
        rules: mdRules,
        units: await loadPilotUnits(join(FIXTURES, folder)),
        today: TODAY,
        now: NOW,
      });
    merged = await run('main');
    mergedHagerstown = await run('hagerstown');
  }, 120_000);

  function entry(key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.key === 'municipality')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function quoted(key: string): QuotedRow[] {
    return entry(key)
      .powers.map((p): QuotedRow => [p.power, p.relevance, p.source_url, p.quote])
      .sort(byPower);
  }

  function rowsOf(run: PilotRun, unit: string, title: string): QuotedRow[] {
    const slug = office(run, unit, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): QuotedRow => [p.power_id, p.relevance, p.source_url, p.quote])
      .sort(byPower);
  }

  const ids = (rows: readonly QuotedRow[]): PassRow[] => rows.map((r) => [r[0], r[1], r[2]]);

  it('statute powers carry their quotes', () => {
    // Each office's rows are its entry's list, quote for quote, in place of the type's defaults.
    const expected: [run: PilotRun, unit: string, title: string, key: string, rows: PassRow[]][] = [
      [
        merged,
        BALTIMORE,
        'Baltimore city Mayor',
        'baltimore-mayor',
        [
          ['police-jail-budget', 2, BALTIMORE_VI],
          ['property-tax-levy', 2, BALTIMORE_IV],
          ['public-employee-bargaining', 2, BALTIMORE_II],
        ],
      ],
      [
        merged,
        BALTIMORE,
        'Baltimore city City Council President',
        'baltimore-council-president',
        [
          ['police-jail-budget', 2, BALTIMORE_III],
          ['property-tax-levy', 2, BALTIMORE_III],
          ['public-employee-bargaining', 2, BALTIMORE_III],
        ],
      ],
      [
        merged,
        BALTIMORE,
        'Baltimore city City Council Member, District 7',
        'baltimore-council',
        [
          ['police-jail-budget', 2, BALTIMORE_VI],
          ['property-tax-levy', 2, TAX_PROPERTY_6_302],
          ['public-employee-bargaining', 2, BALTIMORE_II],
        ],
      ],
      [
        merged,
        FREDERICK,
        'Frederick city Mayor',
        'frederick-mayor',
        [
          ['police-jail-budget', 2, FREDERICK_CHARTER],
          ['property-tax-levy', 2, FREDERICK_CHARTER],
          ['zoning-land-use', 2, FREDERICK_CHARTER],
        ],
      ],
      [
        merged,
        FREDERICK,
        'Frederick city Board of Aldermen',
        'frederick-aldermen',
        [
          ['police-jail-budget', 2, FREDERICK_CHARTER],
          ['property-tax-levy', 3, FREDERICK_CHARTER],
          ['public-employee-bargaining', 2, FREDERICK_CHARTER],
          ['tax-abatements', 3, FREDERICK_CHARTER],
          ['zoning-land-use', 3, FREDERICK_CHARTER],
        ],
      ],
      [
        merged,
        GAITHERSBURG,
        'Gaithersburg city Mayor',
        'gaithersburg-mayor',
        [
          ['property-tax-levy', 2, GAITHERSBURG_CHARTER],
          ['zoning-land-use', 2, GAITHERSBURG_CHARTER],
        ],
      ],
      [
        merged,
        GAITHERSBURG,
        'Gaithersburg city Council',
        'gaithersburg-council',
        [
          ['police-jail-budget', 2, GAITHERSBURG_CHARTER],
          ['property-tax-levy', 3, GAITHERSBURG_CHARTER],
          ['zoning-land-use', 3, LAND_USE_4_201],
        ],
      ],
      [
        merged,
        ROCKVILLE,
        'Rockville city Mayor',
        'rockville-mayor',
        [
          ['property-tax-levy', 2, ROCKVILLE_CHARTER],
          ['zoning-land-use', 2, ROCKVILLE_CHARTER],
        ],
      ],
      [
        merged,
        ROCKVILLE,
        'Rockville city Council',
        'rockville-council',
        [
          ['police-jail-budget', 2, ROCKVILLE_CHARTER],
          ['property-tax-levy', 3, ROCKVILLE_CHARTER],
          ['zoning-land-use', 3, ROCKVILLE_CHARTER],
        ],
      ],
      [
        merged,
        BOWIE,
        'Bowie city Mayor',
        'bowie-mayor',
        [
          ['property-tax-levy', 2, BOWIE_CHARTER],
          ['zoning-land-use', 2, BOWIE_CHARTER],
        ],
      ],
      [
        merged,
        BOWIE,
        'Bowie city Council Members At Large',
        'bowie-council-at-large',
        [
          ['property-tax-levy', 3, BOWIE_CHARTER],
          ['public-employee-bargaining', 3, BOWIE_CHARTER],
          ['zoning-land-use', 3, BOWIE_CHARTER],
        ],
      ],
      [
        merged,
        BOWIE,
        'Bowie city Council Member, District 3',
        'bowie-council',
        [
          ['property-tax-levy', 3, BOWIE_CHARTER],
          ['public-employee-bargaining', 3, BOWIE_CHARTER],
          ['zoning-land-use', 3, BOWIE_CHARTER],
        ],
      ],
      [
        mergedHagerstown,
        HAGERSTOWN,
        'Hagerstown city Mayor',
        'hagerstown-mayor',
        [
          ['property-tax-levy', 2, HAGERSTOWN_CHARTER],
          ['zoning-land-use', 2, HAGERSTOWN_CHARTER],
        ],
      ],
      [
        mergedHagerstown,
        HAGERSTOWN,
        'Hagerstown city Council',
        'hagerstown-council',
        [
          ['police-jail-budget', 2, HAGERSTOWN_CHARTER],
          ['property-tax-levy', 3, HAGERSTOWN_CHARTER],
          ['zoning-land-use', 3, HAGERSTOWN_CHARTER],
        ],
      ],
    ];
    for (const [run, unit, title, key, rows] of expected) {
      const found = rowsOf(run, unit, title);
      expect(ids(found), title).toEqual(rows);
      expect(found, title).toEqual(quoted(key));
      for (const row of found) {
        expect(row[3]?.trim(), `${title} ${row[0]}`).toBeTruthy();
      }
    }

    // Two quotes in full: the Council's cuts to the Ordinance of Estimates (Art. VI § 4(a)(2)) and
    // Frederick's zoning (Art. XIV § 4).
    expect(
      rowsOf(merged, BALTIMORE, 'Baltimore city City Council Member, District 1').find(
        (r) => r[0] === 'police-jail-budget',
      )?.[3],
    ).toBe(
      'By a majority vote of its members, the City Council may reduce or eliminate any of the amounts in the proposed Ordinance of Estimates',
    );
    expect(
      rowsOf(merged, FREDERICK, 'Frederick city Board of Aldermen').find(
        (r) => r[0] === 'zoning-land-use',
      )?.[3],
    ).toBe(
      'The Board of Aldermen may divide the City into districts and zones in accordance with the Land Use Article of the Annotated Code of Maryland.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // No mayor or council entry keeps a national default: rent rules, wage standards and the
    // other defaults no charter read grants are not carried, and no row is unquoted.
    for (const [run, unit] of [
      [merged, BALTIMORE],
      [merged, FREDERICK],
      [merged, GAITHERSBURG],
      [merged, ROCKVILLE],
      [merged, BOWIE],
      [mergedHagerstown, HAGERSTOWN],
    ] as const) {
      for (const o of officesOf(run, unit)) {
        // The merged template also gives Baltimore City other families' offices; only this
        // family's mayors and councils are read here.
        if (o.office_type_id !== 'mayor' && o.office_type_id !== 'city-council') continue;
        const rows = rowsOf(run, unit, o.title);
        expect(rows.length, o.title).toBeGreaterThan(0);
        expect(
          rows.filter((r) => r[3] === null || r[0] === 'rent-tenant-rules'),
          o.title,
        ).toEqual([]);
      }
    }
    // The Comptroller sits on the Board of Estimates and the Board of Finance (Art. V,
    // § 3(a)-(b)), replacing the city-officer type's unquoted default.
    expect(
      entry('baltimore-comptroller').powers.map((p) => [p.power, p.relevance, p.source_url]),
    ).toEqual([['public-fund-investment', 2, BALTIMORE_V]]);
    expect(rowsOf(merged, BALTIMORE, 'Baltimore city Comptroller')).toEqual([
      [
        'public-fund-investment',
        2,
        BALTIMORE_V,
        'The Comptroller shall: (a) serve as a member of the Board of Estimates; (b) serve as a member of the Board of Finance;',
      ],
    ]);
    // An unread municipality's placeholder entry carries its statutory powers in the template,
    // while the expanded placeholder office gets no power rows.
    expect(entry('municipal-legislative-body').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['zoning-land-use', 3],
      ['property-tax-levy', 3],
      ['police-jail-budget', 2],
      ['public-fund-investment', 2],
    ]);
    expect(rowsOf(merged, WALKERSVILLE, 'Walkersville town Legislative Body')).toEqual([]);
  });

  it('terms start as the law says', () => {
    // Frederick Art. III § 1 and Art. II § 1: the second Thursday in December of the election year.
    const frederick = {
      month: 12,
      day: null,
      nth_weekday: { n: 2, weekday: 'thu' },
      year_offset: 0,
    };
    // After an election on the first Tuesday after the first Monday in November (Gaithersburg
    // § 31, Bowie §§ 29 and 30, Hagerstown § 504), the first Monday is always the second Monday of
    // November (Gaithersburg §§ 3 and 14), the second Monday the third (Bowie §§ 3 and 14) and the
    // third Monday the fourth (Hagerstown §§ 201 and 301).
    const nthMonday = (n: number) => ({
      month: 11,
      day: null,
      nth_weekday: { n, weekday: 'mon' },
      year_offset: 0,
    });
    const rules: [key: string, value: object, url: string, citation: string][] = [
      [
        'frederick-mayor',
        frederick,
        FREDERICK_CHARTER,
        'Charter of the City of Frederick, Art. III, § 1',
      ],
      [
        'frederick-aldermen',
        frederick,
        FREDERICK_CHARTER,
        'Charter of the City of Frederick, Art. II, § 1',
      ],
      ['gaithersburg-mayor', nthMonday(2), GAITHERSBURG_CHARTER, 'Gaithersburg City Charter, § 14'],
      [
        'gaithersburg-council',
        nthMonday(2),
        GAITHERSBURG_CHARTER,
        'Gaithersburg City Charter, § 3',
      ],
      ['bowie-mayor', nthMonday(3), BOWIE_CHARTER, 'Bowie City Charter, § 14'],
      ['bowie-council-at-large', nthMonday(3), BOWIE_CHARTER, 'Bowie City Charter, § 3'],
      ['bowie-council', nthMonday(3), BOWIE_CHARTER, 'Bowie City Charter, § 3'],
      [
        'hagerstown-mayor',
        nthMonday(4),
        HAGERSTOWN_CHARTER,
        'Charter of the City of Hagerstown, § 301',
      ],
      [
        'hagerstown-council',
        nthMonday(4),
        HAGERSTOWN_CHARTER,
        'Charter of the City of Hagerstown, § 201',
      ],
    ];
    for (const [key, value, url, citation] of rules) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        value,
        url,
        citation,
      ]);
    }
    const day = (key: string, year: number) => {
      const start = entry(key).term_start;
      if (start === null) {
        throw new Error(`no term start on ${key}`);
      }
      return termStartDate(start.value, year);
    };
    // Frederick 2025: Thursday 11 December. Gaithersburg 2025: elected Tuesday 4 November, in office
    // Monday 10 November; 2033: elected Tuesday 8 November, in office Monday 14 November. Bowie
    // 2027: elected Tuesday 2 November, in office on the second Monday after, 15 November.
    // Hagerstown 2028: elected Tuesday 7 November, in office on the third Monday after, 27 November.
    expect(day('frederick-mayor', 2025)).toBe('2025-12-11');
    expect(day('gaithersburg-mayor', 2025)).toBe('2025-11-10');
    expect(day('gaithersburg-council', 2033)).toBe('2033-11-14');
    expect(day('bowie-mayor', 2027)).toBe('2027-11-15');
    expect(day('hagerstown-council', 2028)).toBe('2028-11-27');
    // Baltimore City Charter: Mayor, Comptroller, and Council President start on the Tuesday next
    // after the first Monday in December (on or after Dec 2); Council starts on the Thursday next
    // after the first Monday in December (on or after Dec 4). Rockville and unread charters stay null.
    for (const key of ['baltimore-mayor', 'baltimore-comptroller', 'baltimore-council-president']) {
      expect(entry(key).term_start?.value, key).toEqual({
        kind: 'on_or_after',
        month: 12,
        from_day: 2,
        weekday: 'tue',
        year_offset: 0,
      });
    }
    expect(entry('baltimore-council').term_start?.value).toEqual({
      kind: 'on_or_after',
      month: 12,
      from_day: 4,
      weekday: 'thu',
      year_offset: 0,
    });
    for (const key of ['rockville-mayor', 'rockville-council', 'municipal-legislative-body']) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });
});
