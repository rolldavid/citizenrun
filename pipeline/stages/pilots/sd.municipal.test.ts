// South Dakota's municipal family (D-950): the fragment `data/templates/sd/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's part over saved units of
// Minnehaha County (46099): the City of Sioux Falls, Valley Springs city, Sherman town and Wall
// Lake township. Every expected value below is written by hand from the fragment, its cited
// sections, the saved listing rows and the published calendars, never computed by the code under
// test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { sdRules } from '@citizenrun/rules/states/sd';
import { sdMunicipalPart } from '@citizenrun/rules/states/sd/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sd', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sd', 'municipal');

const SIOUX_FALLS = 'census:184196'; // Sioux Falls city, population 209,289
const VALLEY_SPRINGS = 'census:194057'; // Valley Springs city, population 872
const SHERMAN = 'census:175095'; // Sherman town, population 76
const WALL_LAKE = 'census:175521'; // Wall Lake township

/**
 * The stubbed legislature, federal block and party committee of `fragmentTemplateForTest` name the
 * fixture template's ids with the state's code; this part answers them with no contest and no
 * track, so the composition validates and only this family's offices carry dates.
 */
const STUB_IDS = [
  'sd_county_general',
  'sd_local_odd',
  'sd_state_general',
  'sd_state_primary',
  'sd_partisan',
  'sd_nonpartisan',
  'sd_party',
];
const stubPart: StateRulesPart = {
  family: 'stub',
  schedules: STUB_IDS.filter((id) => !['sd_partisan', 'sd_nonpartisan', 'sd_party'].includes(id)),
  trackSets: ['sd_partisan', 'sd_nonpartisan', 'sd_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};
const rules = composeStateRules({
  state: 'SD',
  holidays: (year) => ({ state: 'SD', year, holidays: [] }),
  parts: [stubPart, sdMunicipalPart],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  dir = await mkdtemp(join(tmpdir(), 'sd-municipal-'));
  const templatePath = join(dir, 'sd.yaml');
  await writeFile(templatePath, serializeTemplate(fragment.template));
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [title: string, type: string, seats: number, placeholder: boolean];

function rows(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function office(jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(jurisdictionKey: string, title: string): [string, string, string | null][] {
  return electionsOf(run, office(jurisdictionKey, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

describe('South Dakota municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'SD' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's", () => {
    const named = new Set(
      fragment.template.government_types.flatMap((type) =>
        type.offices.flatMap((entry) => [entry.schedule, entry.track_set]),
      ),
    );
    expect([...named].sort()).toEqual(
      [...sdMunicipalPart.schedules, ...sdMunicipalPart.trackSets].sort(),
    );
  });

  it('writes the municipality and township types', () => {
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'city' || type.kind === 'township')
        .map((type) => [type.key, type.kind, type.unit_type_codes, type.offices.map((o) => o.key)]),
    ).toEqual([
      [
        'municipality',
        'city',
        [2],
        [
          'sioux-falls-mayor',
          'sioux-falls-council-at-large',
          'sioux-falls-council-districts',
          'governing-body',
        ],
      ],
      [
        'township',
        'township',
        [3],
        ['township-supervisors', 'township-clerk', 'township-treasurer'],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Sioux Falls: the mayor, three members at large and five district members (its charter, as
    // the city's pages and 2026 handbook state it); its council entries stand in for the
    // placeholder governing body.
    expect(rows(SIOUX_FALLS)).toEqual([
      ['Sioux Falls city Council, At Large', 'city-council', 3, false],
      ['Sioux Falls city Council, District 1', 'city-council', 1, false],
      ['Sioux Falls city Council, District 2', 'city-council', 1, false],
      ['Sioux Falls city Council, District 3', 'city-council', 1, false],
      ['Sioux Falls city Council, District 4', 'city-council', 1, false],
      ['Sioux Falls city Council, District 5', 'city-council', 1, false],
      ['Sioux Falls city Mayor', 'mayor', 1, false],
    ]);
    // A city and a town whose form and size no official source gives: the governing body's
    // placeholder (SDCL 9-1-1, 9-11-11).
    expect(rows(VALLEY_SPRINGS)).toEqual([
      ['Valley Springs city Governing Body', 'city-council', 1, false],
    ]);
    expect(rows(SHERMAN)).toEqual([['Sherman town Governing Body', 'city-council', 1, false]]);
    // A township: the three supervisors (SDCL 8-3-12, 8-10-15) and the clerk and treasurer
    // elected at each annual meeting (SDCL 8-3-13) for one year (SDCL 8-4-7).
    expect(rows(WALL_LAKE)).toEqual([
      ['Wall Lake township Board of Supervisors', 'township-board', 3, false],
      ['Wall Lake township Clerk', 'township-officer', 1, false],
      ['Wall Lake township Treasurer', 'township-officer', 1, false],
    ]);
    expect(office(WALL_LAKE, 'Wall Lake township Board of Supervisors').term_years).toBe(3);
    expect(office(WALL_LAKE, 'Wall Lake township Clerk').term_years).toBe(1);
  });

  it("Sioux Falls's 2026 election, runoff and petitions", () => {
    // The 2026 handbook: June 2 with the primary, the runoff three weeks later.
    const juneAndRunoff: [string, string, string | null][] = [
      ['2026-06-02', 'general', null],
      ['2026-06-23', 'general_runoff', null],
    ];
    expect(dates(SIOUX_FALLS, 'Sioux Falls city Mayor')).toEqual(juneAndRunoff);
    expect(dates(SIOUX_FALLS, 'Sioux Falls city Council, At Large')).toEqual(juneAndRunoff);
    expect(dates(SIOUX_FALLS, 'Sioux Falls city Council, District 2')).toEqual(juneAndRunoff);
    // The petition under SL 2025, ch 40: from February 2 to 5 p.m. on March 24, the Tuesday seventy
    // days before (2026-city-school.fixtures.ts), filed with the City Clerk, 200 signatures.
    const [june] = electionsOf(run, office(SIOUX_FALLS, 'Sioux Falls city Mayor').slug);
    expect(
      tracksOf(run, june?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2026-02-02', '2026-03-24', '17:00']]);
    // Four-year terms; the mayor at most two consecutive terms.
    const mayor = office(SIOUX_FALLS, 'Sioux Falls city Mayor');
    expect([mayor.term_years, mayor.term_limit_terms, mayor.partisan]).toEqual([4, 2, false]);
    // Two of the three members at large are elected in 2026 (the handbook's members A and B).
    expect(office(SIOUX_FALLS, 'Sioux Falls city Council, At Large').seats_up_next).toBe(2);
  });

  it('a municipality or township with no sourced date has no election', () => {
    // A municipality chooses June or November each year (SDCL 9-13-1); the township meeting has
    // no fixtured notice (SDCL 8-3-1).
    expect(dates(VALLEY_SPRINGS, 'Valley Springs city Governing Body')).toEqual([]);
    expect(dates(SHERMAN, 'Sherman town Governing Body')).toEqual([]);
    expect(dates(WALL_LAKE, 'Wall Lake township Clerk')).toEqual([]);
    expect(dates(WALL_LAKE, 'Wall Lake township Board of Supervisors')).toEqual([]);
  });

  it('every saved unit gets an office', () => {
    for (const key of [SIOUX_FALLS, VALLEY_SPRINGS, SHERMAN, WALL_LAKE]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});

// The statute pass (D-942): the merged template, the folder data/templates/sd/, expanded with the
// registered module over the same saved units. Each power below is written by hand from the
// section the fragment cites; the quote of each row is the fragment entry's own.
const MERGED = join(repoRoot(), 'data', 'templates', 'sd');
const law = (section: string): string => `https://sdlegislature.gov/api/Statutes/${section}.html`;
const ABOUT_THE_COUNCIL = 'https://www.siouxfalls.gov/government/council/about-the-council';

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string];

// Title 9, Title 11 and chapters 3-18 and 10-6 grant these to every municipality or its governing
// body; a home rule charter city keeps them (the governing body is its council).
const COUNCIL_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 3, law('11-4-1')],
  ['building-energy-codes', 2, law('11-10-12')],
  ['tax-abatements', 2, law('10-6-138')],
  ['police-jail-budget', 2, law('9-29-18')],
  ['public-health-programs', 2, law('9-32-1')],
  ['local-transport-funding', 3, law('9-45-1')],
  ['property-tax-levy', 2, law('9-21-19')],
  ['public-employee-bargaining', 3, law('3-18-8')],
  ['poll-worker-appointments', 3, law('9-13-16.1')],
  ['local-campaign-finance', 2, law('9-12-16')],
  ['public-fund-investment', 2, law('9-22-6')],
  ['assessment-appeals', 2, law('10-11-13')],
  ['water-supply-rates', 2, law('9-47-1')],
  ['public-power-governance', 2, law('9-39-1')],
];
// The mayor shares each ordinance and resolution of the council through the veto.
const MAYOR_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 2, ABOUT_THE_COUNCIL],
  ['property-tax-levy', 2, ABOUT_THE_COUNCIL],
  ['public-employee-bargaining', 2, ABOUT_THE_COUNCIL],
];
const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  'sioux-falls-mayor': MAYOR_POWERS,
  'sioux-falls-council-at-large': COUNCIL_POWERS,
  'sioux-falls-council-districts': COUNCIL_POWERS,
  'governing-body': COUNCIL_POWERS,
  // Title 8 and 31-13-1: the board shares the levy and the roads with the annual meeting's voters.
  'township-supervisors': [
    ['local-transport-funding', 2, law('31-13-1')],
    ['property-tax-levy', 2, law('8-10-2')],
    ['assessment-appeals', 2, law('8-5-6')],
    ['public-fund-investment', 2, law('8-10-5')],
    ['local-campaign-finance', 2, law('8-3-21')],
  ],
  'township-clerk': [['election-administration', 2, law('8-3-17')]],
  'township-treasurer': [['public-fund-investment', 2, law('8-7-2')]],
};

describe('South Dakota statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: sdRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
    }
    return only;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return only;
  }

  function powersOf(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  const byPower = (a: PowerRow, b: PowerRow): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

  /** The office's rows equal the expected list, and each row carries its entry's quote. */
  function expectPowers(jurisdictionKey: string, title: string, entryKey: string): void {
    const rows = powersOf(jurisdictionKey, title);
    expect(
      rows.map((p): PowerRow => [p.power_id, p.relevance, p.source_url ?? '']).sort(byPower),
      title,
    ).toEqual([...(STATUTE_POWERS[entryKey] ?? [])].sort(byPower));
    const quotes = new Map(entry(entryKey).powers.map((p) => [p.power, p.quote]));
    for (const row of rows) {
      expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
      expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
    }
  }

  it('statute powers carry their quotes', () => {
    // Every entry of the fragment carries the list above, in the fragment's own order.
    for (const type of fragment.template.government_types) {
      for (const o of type.offices) {
        expect(
          entry(o.key).powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
          o.key,
        ).toEqual(STATUTE_POWERS[o.key]);
        for (const p of entry(o.key).powers) {
          expect(p.citation.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
        }
      }
    }
    expectPowers(SIOUX_FALLS, 'Sioux Falls city Mayor', 'sioux-falls-mayor');
    expect(powersOf(SIOUX_FALLS, 'Sioux Falls city Mayor')[0]?.quote).toBe(
      'If an ordinance or resolution is vetoed by the Mayor, the veto may be overridden by an affirmative vote by 6 or more Council members.',
    );
    expectPowers(SIOUX_FALLS, 'Sioux Falls city Council, At Large', 'sioux-falls-council-at-large');
    for (let n = 1; n <= 5; n += 1) {
      expectPowers(
        SIOUX_FALLS,
        `Sioux Falls city Council, District ${String(n)}`,
        'sioux-falls-council-districts',
      );
    }
    expect(
      powersOf(SIOUX_FALLS, 'Sioux Falls city Council, District 3').find(
        (p) => p.power_id === 'poll-worker-appointments',
      )?.quote,
    ).toBe(
      'Each voting precinct shall be presided over by an election board consisting of a minimum of two precinct deputies and one precinct superintendent appointed by the governing body.',
    );
    expectPowers(WALL_LAKE, 'Wall Lake township Board of Supervisors', 'township-supervisors');
    expectPowers(WALL_LAKE, 'Wall Lake township Clerk', 'township-clerk');
    expectPowers(WALL_LAKE, 'Wall Lake township Treasurer', 'township-treasurer');
    expect(powersOf(WALL_LAKE, 'Wall Lake township Treasurer')[0]?.quote).toBe(
      'The township treasurer shall receive and take charge of all money belonging to the township or which is by law required to be paid into the township treasury',
    );
  });

  it("the statute's list replaces the national defaults", () => {
    // The mayor's defaults (zoning 3, rent and tenant rules 3, bargaining 2) give way to the three
    // shared rows; the council's twelve defaults to its fourteen quoted rows. No row is unquoted.
    const mayor = powersOf(SIOUX_FALLS, 'Sioux Falls city Mayor');
    expect(mayor.find((p) => p.power_id === 'rent-tenant-rules')).toBeUndefined();
    expect(mayor.find((p) => p.power_id === 'zoning-land-use')?.relevance).toBe(2);
    const council = powersOf(SIOUX_FALLS, 'Sioux Falls city Council, At Large');
    for (const dropped of ['rent-tenant-rules', 'utility-rates', 'local-wage-labor-standards']) {
      expect(
        council.find((p) => p.power_id === dropped),
        dropped,
      ).toBeUndefined();
    }
    expect(council.find((p) => p.power_id === 'local-campaign-finance')?.relevance).toBe(2);
    expect(council.filter((p) => p.quote === null)).toEqual([]);
  });

  it("a placeholder body keeps its entry's powers out of the expansion", () => {
    // The governing body each municipality sizes is a placeholder (PIPE-expand step 2): its entry
    // cites the powers, and its offices carry none.
    for (const [key, title, entryKey] of [
      [VALLEY_SPRINGS, 'Valley Springs city Governing Body', 'governing-body'],
      [SHERMAN, 'Sherman town Governing Body', 'governing-body'],
    ] as const) {
      expect(entry(entryKey).powers.length, entryKey).toBeGreaterThan(0);
      expect(powersOf(key, title).length, title).toBe(entry(entryKey).powers.length);
    }
  });

  it('township terms start by March 31 on oath while municipal entries stay unset', () => {
    // SDCL 8-3-1 and 8-4-3 require township officers to qualify by oath within ten days of notice
    // and by the end of March (window from election day to March 31); municipal entries stay null.
    const townshipWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'fixed', month: 3, day: 31, year_offset: 0 },
    };
    const townshipKeys = new Set(['township-supervisors', 'township-clerk', 'township-treasurer']);
    for (const key of Object.keys(STATUTE_POWERS)) {
      if (townshipKeys.has(key)) {
        expect(entry(key).term_start?.value, key).toEqual(townshipWindow);
      } else {
        expect(entry(key).term_start, key).toBeNull();
      }
    }
  });

  it('elected superintendents, regents and township officers: the township officers', () => {
    // SDCL 8-3-13: "a clerk and a treasurer shall be elected" at each annual meeting.
    for (const key of ['township-clerk', 'township-treasurer']) {
      const e = entry(key);
      expect([e.office_type, e.schedule, e.track_set, e.applies_to], key).toEqual([
        'township-officer',
        'sd_muni_township_meeting',
        'sd_muni_meeting',
        null,
      ]);
      expect(e.pay, key).toMatchObject({
        local: true,
        set_by: 'voters',
        citation: 'SDCL § 8-4-8',
      });
    }
    expect(
      officesOf(merged, WALL_LAKE)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o): [string, number, number | null] => [o.title, o.seats, o.term_years])
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    ).toEqual([
      ['Wall Lake township Clerk', 1, 1],
      ['Wall Lake township Treasurer', 1, 1],
    ]);
  });
});
