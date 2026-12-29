// New Hampshire's municipal family (D-950): the fragment `data/templates/nh/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Hillsborough (33011), Merrimack (33013) and Rockingham (33015) Counties: the towns of Bow and
// Weare (the unofficial ballot, by default), Goffstown and Wilton (the non-partisan official ballot),
// Salem (its charter), and the cities of Manchester, Concord and Nashua. Every expected value below
// is written by hand from the fragment, its cited sections and the capture's rows, never computed by
// the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { nhRules } from '@citizenrun/rules/states/nh';
import { nhMunicipalPart } from '@citizenrun/rules/states/nh/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appliesTo } from '../expand/offices.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nh', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nh', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const MANCHESTER = 'census:170001';
const NASHUA = 'census:108944'; // a city whose charter no entry reads
const CONCORD = 'census:204917';
const SALEM = 'census:170082'; // town council by charter, official ballot
const GOFFSTOWN = 'census:170049'; // five selectmen, official ballot
const WILTON = 'census:170060'; // three selectmen, official ballot
const BOW = 'census:170063'; // the default
const WEARE = 'census:130749'; // the default
const ALL = [MANCHESTER, NASHUA, CONCORD, SALEM, GOFFSTOWN, WILTON, BOW, WEARE];

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['nh_state_general', 'nh_state_primary'],
  trackSets: ['nh_partisan', 'nh_nonpartisan', 'nh_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'nh-municipal-'));
  const templatePath = join(dir, 'nh.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'NH',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'NH', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, nhMunicipalPart],
    }),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [title: string, type: string, seats: number, placeholder: boolean];

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) throw new Error(title);
  return only;
}

function electionDates(key: string, title: string): string[] {
  return electionsOf(run, officeTitled(key, title).slug).map((e) => `${e.election_date} ${e.kind}`);
}

function trackRows(key: string, title: string, date: string) {
  const election = electionsOf(run, officeTitled(key, title).slug).find(
    (e) => e.election_date === date,
  );
  return tracksOf(run, election?.source_key ?? '').map((t) => [
    t.track,
    t.opens_on,
    t.closes_on,
    t.closes_time,
    t.where_to_file,
  ]);
}

/** The second Tuesdays of March in the window (400 days back to 1,095 ahead of 2026-12-01). */
const TOWN_ELECTIONS = [
  '2026-03-10 general',
  '2027-03-09 general',
  '2028-03-14 general',
  '2029-03-13 general',
];

/** The six officers RSA 669:15 and 31:22 make elective in every town, plus RSA 202-A:6 library trustees for towns with a public municipal library. */
function townRows(name: string, selectmen: number): Row[] {
  const out: Row[] = [
    [`Library trustee, ${name}`, 'township-officer', 1, false],
    [`Selectman, ${name}`, 'township-board', selectmen, false],
    [`Supervisor of the checklist, ${name}`, 'township-officer', 3, false],
    [`Town clerk, ${name}`, 'township-officer', 1, false],
    [`Town moderator, ${name}`, 'township-officer', 1, false],
    [`Town treasurer, ${name}`, 'township-officer', 1, false],
    [`Trustee of trust funds, ${name}`, 'township-officer', 3, false],
  ];
  return out.sort(byTitle);
}

describe('New Hampshire municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'NH' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    expect(fragment.template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['city', 'city'],
      ['town', 'township'],
    ]);
    const named = fragment.template.government_types.flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...nhMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...nhMunicipalPart.trackSets].sort(),
    );
    // 9 city entries; 22 town entries: 6 default, 5 official-ballot officers, Wilton's and
    // Goffstown's boards, Salem's 7, and 2 municipal library trustee entries (floor and ballot).
    expect(named).toHaveLength(31);
  });

  it('grounds each town power in the officer’s own duties across both ballot systems', () => {
    for (const key of [BOW, WEARE, WILTON, GOFFSTOWN]) {
      const powers = officesOf(run, key).map((office) => {
        const rows = run.expand.officePowers.filter((p) => p.office_key === office.slug);
        const title = office.title.split(',')[0];
        const actual = rows.map((p) => {
          expect(p.quote).toBeTruthy();
          return [p.power_id, p.relevance, p.source_url?.split('/').at(-1)];
        });
        return [title, actual.sort()];
      });
      expect(Object.fromEntries(powers)).toEqual({
        'Library trustee': [],
        [key === GOFFSTOWN ? 'Select Board member' : 'Selectman']: [
          ['public-fund-investment', 2, '41-9.htm'],
        ],
        'Supervisor of the checklist': [['election-administration', 3, '654-25.htm']],
        'Town clerk': [['election-administration', 2, '657-15.htm']],
        'Town moderator': [
          ['election-administration', 3, '659-9.htm'],
          ['poll-worker-appointments', 2, '658-7.htm'],
        ],
        'Town treasurer': [['public-fund-investment', 3, '41-29.htm']],
        'Trustee of trust funds': [['public-fund-investment', 3, '31-25.htm']],
      });
    }
    // Salem's charter council and elected town officers carry the same statutory town powers,
    // while library trustees have no power id in the list.
    const salemPowers = officesOf(run, SALEM).map((office) => {
      const rows = run.expand.officePowers.filter((p) => p.office_key === office.slug);
      const title = office.title.split(',')[0];
      const actual = rows.map((p) => {
        expect(p.quote).toBeTruthy();
        return [p.power_id, p.relevance, p.source_url?.split('/').at(-1)];
      });
      return [title, actual.sort()];
    });
    expect(Object.fromEntries(salemPowers)).toEqual({
      'Library trustee': [],
      'Supervisor of the checklist': [['election-administration', 3, '654-25.htm']],
      'Town Councilor': [['public-fund-investment', 2, '41-9.htm']],
      'Town clerk': [['election-administration', 2, '657-15.htm']],
      'Town moderator': [
        ['election-administration', 3, '659-9.htm'],
        ['poll-worker-appointments', 2, '658-7.htm'],
      ],
      'Town treasurer': [['public-fund-investment', 3, '41-29.htm']],
      'Trustee of trust funds': [['public-fund-investment', 3, '31-25.htm']],
    });
  });

  it('a town gets its defaults', () => {
    for (const [key, name] of [
      [BOW, 'Bow town'],
      [WEARE, 'Weare town'],
    ] as const) {
      expect(rows(key)).toEqual(townRows(name, 3));
      // Towns whose ballot vs. floor status is unverified show the RSA 669:19 filing period with
      // instructions to confirm with the town clerk (RSA 669:11, 669:19, 669:54).
      expect(trackRows(key, `Selectman, ${name}`, '2027-03-09')).toEqual([
        [
          'nonpartisan',
          '2027-01-20',
          '2027-01-29',
          '17:00',
          'ask the town clerk (official-ballot towns file under RSA 669:19; unofficial-ballot towns nominate from the floor under RSA 669:54)',
        ],
      ]);
      // One selectman, one trustee, the clerk and the treasurer each year (RSA 41:8, 31:22,
      // 41:16, 41:26); a supervisor in even years (RSA 41:46-a).
      expect(electionDates(key, `Selectman, ${name}`)).toEqual(TOWN_ELECTIONS);
      expect(electionDates(key, `Town clerk, ${name}`)).toEqual(TOWN_ELECTIONS);
      expect(electionDates(key, `Trustee of trust funds, ${name}`)).toEqual(TOWN_ELECTIONS);
      expect(electionDates(key, `Supervisor of the checklist, ${name}`)).toEqual([
        '2026-03-10 general',
        '2028-03-14 general',
      ]);
      // The moderator serves two or three years and no source gives the town's years (D-923).
      expect(electionDates(key, `Town moderator, ${name}`)).toEqual([]);
    }
  });

  it('a five-selectman town takes its own entries, and none of the default', () => {
    const board: Row = ['Select Board member, Goffstown town', 'township-board', 5, false];
    expect(rows(GOFFSTOWN)).toEqual(
      [board, ...townRows('Goffstown town', 3).filter((r) => !r[0].startsWith('Selectman'))].sort(
        byTitle,
      ),
    );
    expect(electionDates(GOFFSTOWN, 'Select Board member, Goffstown town')).toEqual(TOWN_ELECTIONS);
    // RSA 669:19: the seventh Wednesday (20 January 2027) to the Friday of the following week
    // (29 January), before 5 o'clock (RSA 652:20).
    expect(trackRows(GOFFSTOWN, 'Select Board member, Goffstown town', '2027-03-09')).toEqual([
      ['nonpartisan', '2027-01-20', '2027-01-29', '17:00', 'the town clerk'],
    ]);
    expect(trackRows(GOFFSTOWN, 'Town clerk, Goffstown town', '2026-03-10')).toEqual([
      ['nonpartisan', '2026-01-21', '2026-01-30', '17:00', 'the town clerk'],
    ]);
  });

  it('an official-ballot town on the default body', () => {
    expect(rows(WILTON)).toEqual(townRows('Wilton town', 3));
    expect(trackRows(WILTON, 'Selectman, Wilton town', '2028-03-14')).toEqual([
      ['nonpartisan', '2028-01-26', '2028-02-04', '17:00', 'the town clerk'],
    ]);
  });

  it("Salem's charter officers", () => {
    expect(rows(SALEM)).toEqual([
      ['Library trustee, Salem town', 'township-officer', 3, false],
      ['Supervisor of the checklist, Salem town', 'township-officer', 3, false],
      ['Town Councilor, Salem town', 'township-board', 9, false],
      ['Town clerk, Salem town', 'township-officer', 1, false],
      ['Town moderator, Salem town', 'township-officer', 1, false],
      ['Town treasurer, Salem town', 'township-officer', 1, false],
      ['Trustee of trust funds, Salem town', 'township-officer', 3, false],
    ]);
    expect(electionDates(SALEM, 'Town Councilor, Salem town')).toEqual(TOWN_ELECTIONS);
    // Charter § 2.3: one supervisor at each odd-year town election.
    expect(electionDates(SALEM, 'Supervisor of the checklist, Salem town')).toEqual([
      '2027-03-09 general',
      '2029-03-13 general',
    ]);
    // A three-year clerk and treasurer and a two-year moderator whose years no source gives.
    for (const title of ['Town clerk', 'Town treasurer', 'Town moderator']) {
      expect(electionDates(SALEM, `${title}, Salem town`)).toEqual([]);
    }
    expect(trackRows(SALEM, 'Town Councilor, Salem town', '2026-03-10')).toEqual([
      ['nonpartisan', '2026-01-21', '2026-01-30', '17:00', 'the town clerk'],
    ]);
  });

  it("Manchester's wards fall back to the city", () => {
    const wards = (prefix: string) =>
      officesOf(run, MANCHESTER)
        .filter((o) => o.title.startsWith(prefix))
        .map((o) => [o.title, o.district_key, o.seats])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    const twelve = (title: string, seats: number) =>
      [1, 10, 11, 12, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [
        `${title}, Manchester city Ward ${String(n)}`,
        `parent_fallback:${MANCHESTER}:ward-${String(n)}`,
        seats,
      ]);
    expect(wards('Alderman, ')).toEqual(twelve('Alderman', 1));
    expect(wards('Ward moderator, ')).toEqual(twelve('Ward moderator', 1));
    expect(wards('Ward clerk, ')).toEqual(twelve('Ward clerk', 1));
    expect(wards('Ward selectman, ')).toEqual(twelve('Ward selectman', 3));
    expect(rows(MANCHESTER).filter((r) => !r[0].includes(' Ward '))).toEqual([
      ['Alderman at large, Manchester city', 'city-council', 2, false],
      ['Mayor, Manchester city', 'mayor', 1, false],
    ]);
    expect(rows(MANCHESTER)).toHaveLength(50);
    // The third Tuesday of September and the Tuesday after the first Monday of November, odd years;
    // the window opens on 27 October 2025, after the 2025 primary.
    const municipal = [
      '2025-11-04 general',
      '2027-09-21 primary',
      '2027-11-02 general',
      '2029-09-18 primary',
      '2029-11-06 general',
    ];
    expect(electionDates(MANCHESTER, 'Mayor, Manchester city')).toEqual(municipal);
    expect(electionDates(MANCHESTER, 'Alderman, Manchester city Ward 1')).toEqual(municipal);
    expect(trackRows(MANCHESTER, 'Mayor, Manchester city', '2027-11-02')).toEqual([]);
  });

  it("Concord's council and Mayor", () => {
    expect(rows(CONCORD).filter((r) => !r[0].startsWith('Ward Councilor'))).toEqual([
      ['City Councilor at large, Concord city', 'city-council', 4, false],
      ['Mayor, Concord city', 'mayor', 1, false],
    ]);
    const wards = officesOf(run, CONCORD)
      .filter((o) => o.title.startsWith('Ward Councilor'))
      .map((o) => o.district_key)
      .sort();
    expect(wards).toEqual(
      [1, 10, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `parent_fallback:${CONCORD}:ward-${String(n)}`),
    );
    const novembers = ['2025-11-04 general', '2027-11-02 general', '2029-11-06 general'];
    expect(electionDates(CONCORD, 'Ward Councilor, Concord city Ward 1')).toEqual(novembers);
    expect(electionDates(CONCORD, 'City Councilor at large, Concord city')).toEqual(novembers);
    expect(electionDates(CONCORD, 'Mayor, Concord city')).toEqual([
      '2025-11-04 general',
      '2025-11-15 general_runoff',
      '2027-11-02 general',
      '2027-11-13 general_runoff',
      '2029-11-06 general',
      '2029-11-17 general_runoff',
    ]);
    // Charter § 6: by five o'clock on the fiftieth day before, a $5 fee or 50 voters' petition.
    const election = electionsOf(run, officeTitled(CONCORD, 'Mayor, Concord city').slug).find(
      (e) => e.election_date === '2027-11-02',
    );
    expect(
      tracksOf(run, election?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([['nonpartisan', '2027-09-13', '17:00', 'the City Clerk']]);
  });

  it('a city whose charter no entry reads gets its placeholder', () => {
    expect(rows(NASHUA)).toEqual([['Nashua city', 'city-council', 1, true]]);
    const [placeholder] = officesOf(run, NASHUA);
    expect(electionsOf(run, placeholder?.slug ?? '')).toEqual([]);
  });

  it("the family's share of the full-state check: every unit gets an office", async () => {
    type Unit = {
      readonly key: string;
      readonly kind: string;
      readonly name: string;
      readonly POPULATION: number | null;
    };
    const units = JSON.parse(await readFile(join(FIXTURE, 'units.json'), 'utf8')) as Unit[];
    expect(units.filter((u) => u.kind === 'township')).toHaveLength(221);
    expect(units.filter((u) => u.kind === 'city')).toHaveLength(13);
    const types = fragment.template.government_types;
    const placeholderCities: string[] = [];
    for (const unit of units) {
      const type = types.find((t) => t.kind === unit.kind);
      expect(type, unit.key).toBeDefined();
      const entries = (type?.offices ?? []).filter((e, i) =>
        appliesTo(e, `offices.${String(i)}`, unit.name, unit.POPULATION),
      );
      if (unit.kind === 'township') {
        // Each town gets one governing board and its officers, never two entries for one office.
        const stems = entries.map(
          (e) => e.office_type + ':' + e.title.replace(/, \{jurisdiction\}$/, ''),
        );
        expect(new Set(stems).size, unit.name).toBe(stems.length);
        expect(
          entries.filter((e) => e.office_type === 'township-board'),
          unit.name,
        ).toHaveLength(1);
        expect(entries.length, unit.name).toBeGreaterThanOrEqual(6);
      } else if (entries.length === 0) {
        placeholderCities.push(unit.name);
      }
    }
    // The eleven cities whose charters no entry reads get PIPE-expand step 3's placeholder, decided
    // per unit; every town takes entries: 0 units without an office.
    expect(placeholderCities.sort()).toEqual([
      'Berlin city',
      'Claremont city',
      'Dover city',
      'Franklin city',
      'Keene city',
      'Laconia city',
      'Lebanon city',
      'Nashua city',
      'Portsmouth city',
      'Rochester city',
      'Somersworth city',
    ]);
    for (const key of ALL) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
  });
});

const rsa = (path: string) => `https://gc.nh.gov/rsa/html/${path}`;
const CONCORD_CHARTER = 'https://www.concordnh.gov/DocumentCenter/View/103';

/** A power row as [power id, relevance, source_url, citation]. */
type PowerRow = [string, number, string, string];

const BARGAINING: PowerRow = [
  'public-employee-bargaining',
  2,
  rsa('XXIII/273-A/273-A-1.htm'),
  'RSA 273-A:1, II',
];
// The town entries' lists: the selectmen's investment policy (RSA 41:9, VII), the moderator's
// conduct of voting and assistants (659:9, 658:7), the supervisors' checklist (654:25), the
// clerk's absentee ballots (657:15), the treasurer's and the trustees' investments (41:29, 31:25).
const SELECT_BOARD: PowerRow[] = [
  ['public-fund-investment', 2, rsa('III/41/41-9.htm'), 'RSA 41:9, VII'],
];
const MODERATOR: PowerRow[] = [
  ['election-administration', 3, rsa('LXIII/659/659-9.htm'), 'RSA 659:9'],
  ['poll-worker-appointments', 2, rsa('LXIII/658/658-7.htm'), 'RSA 658:7, state elections'],
];
const SUPERVISORS: PowerRow[] = [
  ['election-administration', 3, rsa('LXIII/654/654-25.htm'), 'RSA 654:25'],
];
const CLERK: PowerRow[] = [
  ['election-administration', 2, rsa('LXIII/657/657-15.htm'), 'RSA 657:15, I'],
];
const TREASURER: PowerRow[] = [
  [
    'public-fund-investment',
    3,
    rsa('III/41/41-29.htm'),
    'RSA 41:29, IV, excess funds not immediately needed for expenditure',
  ],
];
const TRUSTEES: PowerRow[] = [
  ['public-fund-investment', 3, rsa('III/31/31-25.htm'), 'RSA 31:25, trust funds in their custody'],
];

const ZONING: PowerRow = ['zoning-land-use', 2, rsa('LXIV/674/674-mrg.htm'), 'RSA 674:16, I'];
// The local legislative body may add a nationally recognized code the state code leaves out.
const BUILDING_CODE: PowerRow = [
  'building-energy-codes',
  2,
  rsa('XII/155-A/155-A-mrg.htm'),
  'RSA 155-A:3, I',
];
const CITY_INVESTMENT: PowerRow = [
  'public-fund-investment',
  2,
  rsa('III/47/47-mrg.htm'),
  'RSA 47:6, II',
];
const TRANSIT: PowerRow = [
  'local-transport-funding',
  2,
  rsa('III/47/47-mrg.htm'),
  'RSA 47:11-a, I',
];
const POLICE: PowerRow = ['police-jail-budget', 2, rsa('III/47/47-mrg.htm'), 'RSA 47:13'];
// Concord's Mayor sits and votes in the City Council (charter §§ 11, 13), so it carries the
// council's list.
const CONCORD_COUNCIL: PowerRow[] = [
  ZONING,
  BUILDING_CODE,
  ['property-tax-levy', 2, CONCORD_CHARTER, 'Concord City Charter § 36'],
  BARGAINING,
  CITY_INVESTMENT,
  TRANSIT,
  ['local-campaign-finance', 3, CONCORD_CHARTER, 'Concord City Charter § 10'],
];
const MANCHESTER_ALDERMEN: PowerRow[] = [
  ZONING,
  BUILDING_CODE,
  POLICE,
  BARGAINING,
  CITY_INVESTMENT,
  TRANSIT,
];
const MANCHESTER_MAYOR: PowerRow[] = [ZONING, BUILDING_CODE, POLICE, BARGAINING];
const WARD: PowerRow = ['election-administration', 2, rsa('III/44/44-mrg.htm'), 'RSA 44:12'];
const ALTERNATES: PowerRow = [
  'poll-worker-appointments',
  2,
  rsa('LXIII/658/658-mrg.htm'),
  'RSA 658:5',
];

describe('New Hampshire statute pass, municipal', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'nh');
  let mergedTemplate: StateTemplate;
  let merged: PilotRun;

  beforeAll(async () => {
    mergedTemplate = StateTemplateSchema.parse(
      parseYaml(await readTemplateFile(MERGED), 'data/templates/nh'),
    );
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: nhRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function municipalEntries(): OfficeEntry[] {
    return mergedTemplate.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
  }

  function mergedEntry(key: string): OfficeEntry {
    const found = municipalEntries().filter((o) => o.key === key);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  /** The merged template's entry behind one office of the run. */
  function entryOf(unit: string, title: string): OfficeEntry {
    const slug = mergedOffice(unit, title).slug;
    const ref = merged.expand.officeRefs.find((r) => r.slug === slug);
    return mergedEntry(ref?.template_key ?? '');
  }

  function powerRows(unit: string, title: string) {
    const slug = mergedOffice(unit, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  const rowsOf = (entry: OfficeEntry) =>
    entry.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.citation]);

  // The expansion orders an office's rows by power id, not by the entry's order.
  const byPower = <T extends readonly unknown[]>(a: T, b: T) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

  it('statute powers carry their quotes', () => {
    const expected: [string, string, readonly PowerRow[]][] = [
      [BOW, 'Selectman, Bow town', SELECT_BOARD],
      [WILTON, 'Selectman, Wilton town', SELECT_BOARD],
      [GOFFSTOWN, 'Select Board member, Goffstown town', SELECT_BOARD],
      [WEARE, 'Town moderator, Weare town', MODERATOR],
      [GOFFSTOWN, 'Town moderator, Goffstown town', MODERATOR],
      [BOW, 'Supervisor of the checklist, Bow town', SUPERVISORS],
      [BOW, 'Town clerk, Bow town', CLERK],
      [WILTON, 'Town clerk, Wilton town', CLERK],
      [WEARE, 'Town treasurer, Weare town', TREASURER],
      [BOW, 'Trustee of trust funds, Bow town', TRUSTEES],
      [SALEM, 'Town Councilor, Salem town', SELECT_BOARD],
      [SALEM, 'Town moderator, Salem town', MODERATOR],
      [SALEM, 'Supervisor of the checklist, Salem town', SUPERVISORS],
      [SALEM, 'Town clerk, Salem town', CLERK],
      [SALEM, 'Town treasurer, Salem town', TREASURER],
      [SALEM, 'Trustee of trust funds, Salem town', TRUSTEES],
      [CONCORD, 'Mayor, Concord city', CONCORD_COUNCIL],
      [CONCORD, 'City Councilor at large, Concord city', CONCORD_COUNCIL],
      [CONCORD, 'Ward Councilor, Concord city Ward 3', CONCORD_COUNCIL],
      [MANCHESTER, 'Mayor, Manchester city', MANCHESTER_MAYOR],
      [MANCHESTER, 'Alderman at large, Manchester city', MANCHESTER_ALDERMEN],
      [MANCHESTER, 'Alderman, Manchester city Ward 4', MANCHESTER_ALDERMEN],
      [MANCHESTER, 'Ward moderator, Manchester city Ward 1', [WARD]],
      [MANCHESTER, 'Ward clerk, Manchester city Ward 12', [WARD]],
      [MANCHESTER, 'Ward selectman, Manchester city Ward 2', [WARD, ALTERNATES]],
    ];
    for (const [unit, title, powers] of expected) {
      const entry = entryOf(unit, title);
      expect(rowsOf(entry), title).toEqual(powers);
      const rows = powerRows(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.source_url]),
        title,
      ).toEqual(powers.map(([id, relevance, url]) => [id, relevance, url]).sort(byPower));
      // Each row carries its entry's own quote and page.
      expect(
        rows.map((r) => [r.power_id, r.quote, r.source_url]),
        title,
      ).toEqual(entry.powers.map((p) => [p.power, p.quote, p.source_url]).sort(byPower));
    }
    expect(
      powerRows(BOW, 'Supervisor of the checklist, Bow town').find(
        (r) => r.power_id === 'election-administration',
      )?.quote,
    ).toBe('the supervisors of the checklist shall compile and correct the checklist.');
    expect(
      powerRows(CONCORD, 'Mayor, Concord city').find((r) => r.power_id === 'local-campaign-finance')
        ?.quote,
    ).toBe(
      'The City Council shall by Ordinance regulate the reporting of contributions to, and expenditures by, a candidate or political committee made for the purpose of influencing the election of any candidate for the office of Mayor, Councilor-at-large or Ward Councilor, or any person or committee for the purpose of influencing the passage of any ballot or referendum question.',
    );
    // Every entry of the family carries statute powers except the three library-trustee entries.
    const bare = municipalEntries()
      .filter((o) => o.powers.length === 0)
      .map((o) => o.key);
    expect(bare).toEqual([
      'salem-library-trustees',
      'town-library-trustees-floor',
      'town-library-trustees-ballot',
    ]);
    expect(municipalEntries()).toHaveLength(31);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The mayor's and the council's defaults that no section read grants a New Hampshire city are
    // not carried.
    for (const [unit, title, type, dropped] of [
      [MANCHESTER, 'Mayor, Manchester city', 'mayor', ['rent-tenant-rules']],
      [CONCORD, 'Mayor, Concord city', 'mayor', ['rent-tenant-rules']],
      [
        CONCORD,
        'City Councilor at large, Concord city',
        'city-council',
        ['rent-tenant-rules', 'utility-rates', 'tax-abatements', 'local-wage-labor-standards'],
      ],
      [
        MANCHESTER,
        'Alderman, Manchester city Ward 7',
        'city-council',
        ['rent-tenant-rules', 'utility-rates', 'public-health-programs', 'local-campaign-finance'],
      ],
      // A ward officer runs elections; the type's treasury default is not carried.
      [
        MANCHESTER,
        'Ward clerk, Manchester city Ward 5',
        'city-officer',
        ['public-fund-investment'],
      ],
    ] as const) {
      const ids = powerRows(unit, title).map((r) => r.power_id);
      for (const id of dropped) {
        expect(defaults.get(type)?.has(id), `${type} ${id}`).toBe(true);
        expect(ids, `${title} ${id}`).not.toContain(id);
      }
      expect(
        powerRows(unit, title).every((r) => r.quote !== null),
        title,
      ).toBe(true);
    }
    // Salem's library trustees: no default for the type and no power id, so no rows.
    expect(defaults.get('township-officer')).toBeUndefined();
    expect(entryOf(SALEM, 'Library trustee, Salem town').powers).toEqual([]);
    expect(powerRows(SALEM, 'Library trustee, Salem town')).toEqual([]);
    // A city whose charter no entry reads keeps its placeholder, with no powers (PIPE-expand
    // step 2).
    const [placeholder] = officesOf(merged, NASHUA);
    expect(placeholder?.placeholder).toBe(true);
    expect(merged.expand.officePowers.filter((p) => p.office_key === placeholder?.slug)).toEqual(
      [],
    );
  });

  it('terms start as the law says', () => {
    // Concord City Charter § 11: "Newly elected members of the City Council shall assume office on
    // the first day of January in each even numbered year." The Mayor is a member (§ 11).
    for (const key of ['concord-mayor', 'concord-councilors-at-large', 'concord-councilors-ward']) {
      const start = mergedEntry(key).term_start;
      expect([start?.value, start?.citation, start?.source_url], key).toEqual([
        { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
        'Concord City Charter § 11',
        CONCORD_CHARTER,
      ]);
      expect(start?.quote, key).toBe(
        'Newly elected members of the City Council shall assume office on the first day of January in each even numbered year.',
      );
    }
    // Elected in November 2027, the Council takes office on 1 January 2028.
    const concord = mergedEntry('concord-mayor').term_start?.value;
    expect(concord === undefined ? null : termStartDate(concord, 2027)).toBe('2028-01-01');
    // General-law town officers take office on qualification within 30 days after the March town
    // meeting (RSA 669:10, 42:3, 42:6: 0-to-30-day window); charter cities and unread town
    // charters stay null.
    const unruled = municipalEntries()
      .filter((o) => o.term_start === null)
      .map((o) => o.key);
    expect(unruled).toHaveLength(14);
    expect(unruled).not.toContain('concord-mayor');
    for (const key of ['town-selectmen-floor', 'town-clerk-floor']) {
      expect(mergedEntry(key).term_start?.value, key).toEqual({
        kind: 'window',
        not_before: { kind: 'days_after_election', days: 0 },
        not_after: { kind: 'days_after_election', days: 30 },
      });
    }
    expect(mergedEntry('salem-town-council').term_start).toBeNull();
  });

  it('elected superintendents, regents and township officers', () => {
    // The town officers RSA 669:15 and 31:22 make elective in every town are township officers of
    // the town, each with its statute powers (Salem's library trustees have no power id); no
    // superintendent or regent reaches a town or city.
    const officers = (unit: string) =>
      officesOf(merged, unit)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => [
          o.title,
          o.seats,
          powerRows(unit, o.title)
            .map((r) => `${r.power_id} ${String(r.relevance)}`)
            .join(', '),
        ])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(officers(BOW)).toEqual([
      ['Library trustee, Bow town', 1, ''],
      ['Supervisor of the checklist, Bow town', 3, 'election-administration 3'],
      ['Town clerk, Bow town', 1, 'election-administration 2'],
      ['Town moderator, Bow town', 1, 'election-administration 3, poll-worker-appointments 2'],
      ['Town treasurer, Bow town', 1, 'public-fund-investment 3'],
      ['Trustee of trust funds, Bow town', 3, 'public-fund-investment 3'],
    ]);
    expect(officers(SALEM)).toEqual([
      ['Library trustee, Salem town', 3, ''],
      ['Supervisor of the checklist, Salem town', 3, 'election-administration 3'],
      ['Town clerk, Salem town', 1, 'election-administration 2'],
      ['Town moderator, Salem town', 1, 'election-administration 3, poll-worker-appointments 2'],
      ['Town treasurer, Salem town', 1, 'public-fund-investment 3'],
      ['Trustee of trust funds, Salem town', 3, 'public-fund-investment 3'],
    ]);
    for (const unit of ALL) {
      expect(
        officesOf(merged, unit).filter(
          (o) =>
            o.office_type_id === 'school-superintendent' ||
            o.office_type_id === 'university-regent',
        ),
        unit,
      ).toEqual([]);
    }
  });
});
