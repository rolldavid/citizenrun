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
import { nhMunicipalPart } from '@citizenrun/rules/states/nh/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appliesTo } from '../expand/offices.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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

/** The six officers RSA 669:15 and 31:22 make elective in every town. */
function townRows(name: string, selectmen: number): Row[] {
  const out: Row[] = [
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
    // 9 city entries; 20 town entries: 6 default, 5 official-ballot officers, Wilton's and
    // Goffstown's boards and Salem's 7.
    expect(named).toHaveLength(29);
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
    // No transfer of selectmen’s statutory powers to Salem’s charter council.
    const salem = officesOf(run, SALEM).map((o) => o.slug);
    expect(run.expand.officePowers.filter((p) => salem.includes(p.office_key))).toEqual([]);
  });

  it('a town gets its defaults', () => {
    for (const [key, name] of [
      [BOW, 'Bow town'],
      [WEARE, 'Weare town'],
    ] as const) {
      expect(rows(key)).toEqual(townRows(name, 3));
      // The unofficial ballot: nominations from the floor, nothing filed (RSA 669:11, 669:54).
      for (const office of officesOf(run, key)) {
        for (const e of electionsOf(run, office.slug)) {
          expect(tracksOf(run, e.source_key)).toEqual([]);
        }
      }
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
