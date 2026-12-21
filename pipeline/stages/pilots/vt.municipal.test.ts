// Vermont's municipal family (D-950): the fragment `data/templates/vt/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Chittenden (50007), Rutland (50021) and Windham (50025) Counties: the towns of Brattleboro and
// Colchester (officers by Australian ballot), Jamaica and Westford (nominations from the floor), the
// village of Bellows Falls, and the cities of Burlington, South Burlington, Rutland and Winooski.
// Every expected value below is written by hand from the fragment, its cited sections and the
// capture's rows, never computed by the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { vtMunicipalPart } from '@citizenrun/rules/states/vt/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appliesTo } from '../expand/offices.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'vt', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'vt', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const BRATTLEBORO = 'census:194169'; // town, Australian ballot (Windham County)
const COLCHESTER = 'census:187832'; // town, Australian ballot (Chittenden County)
const JAMAICA = 'census:176652'; // town, floor ("No" in the 2026 voting methods list)
const WESTFORD = 'census:114416'; // town, floor ("Contact Town Clerk" in the list)
const BELLOWS_FALLS = 'census:176562'; // incorporated village
const BURLINGTON = 'census:176546';
const SOUTH_BURLINGTON = 'census:176549';
const WINOOSKI = 'census:176548'; // a city on the charter placeholder
const RUTLAND = 'census:135936';
const ALL = [
  BRATTLEBORO,
  COLCHESTER,
  JAMAICA,
  WESTFORD,
  BELLOWS_FALLS,
  BURLINGTON,
  SOUTH_BURLINGTON,
  WINOOSKI,
  RUTLAND,
];

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['vt_state_general', 'vt_state_primary'],
  trackSets: ['vt_partisan', 'vt_nonpartisan', 'vt_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'vt-municipal-'));
  const templatePath = join(dir, 'vt.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'VT',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'VT', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, vtMunicipalPart],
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

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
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

/** The seven officers a town elects at its annual meeting (17 V.S.A. §§ 2646, 2649). */
function townRows(name: string): Row[] {
  return [
    [`Auditor, ${name}`, 'township-officer', 3, false],
    [`First constable, ${name}`, 'township-officer', 1, false],
    [`Lister, ${name}`, 'township-officer', 3, false],
    [`Selectboard member, ${name}`, 'township-board', 3, false],
    [`Town clerk, ${name}`, 'township-officer', 1, false],
    [`Town moderator, ${name}`, 'township-officer', 1, false],
    [`Town treasurer, ${name}`, 'township-officer', 1, false],
  ];
}

/** The annual meetings in the window (400 days back to 1,095 ahead of 2026-12-01). */
const TOWN_MEETINGS = [
  '2026-03-03 general',
  '2027-03-02 general',
  '2028-03-07 general',
  '2029-03-06 general',
];

describe('Vermont municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'VT' },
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
      [...vtMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...vtMunicipalPart.trackSets].sort(),
    );
    // 99 entries: 15 city entries and 7 town officers in 7 Australian and 5 floor groups.
    expect(named).toHaveLength(99);
  });

  it('a town on the default method', () => {
    for (const [key, name] of [
      [JAMAICA, 'Jamaica town'],
      [WESTFORD, 'Westford town'],
    ] as const) {
      expect(rows(key)).toEqual(townRows(name));
      for (const office of officesOf(run, key)) {
        // Nominated from the floor: an election each annual meeting and no paper to file.
        const elections = electionsOf(run, office.slug);
        expect(elections.map((e) => `${e.election_date} ${e.kind}`)).toEqual(TOWN_MEETINGS);
        for (const e of elections) {
          expect(tracksOf(run, e.source_key)).toEqual([]);
        }
      }
    }
  });

  it('a cited Australian-ballot town takes its own entries', () => {
    for (const [key, name] of [
      [BRATTLEBORO, 'Brattleboro town'],
      [COLCHESTER, 'Colchester town'],
    ] as const) {
      // One office per officer: the negative of the floor groups holds (no office twice).
      expect(rows(key)).toEqual(townRows(name));
      const board = officeTitled(key, `Selectboard member, ${name}`);
      expect([board.body_size, board.term_years]).toEqual([3, 3]);
      const elections = electionsOf(run, board.slug);
      expect(elections.map((e) => `${e.election_date} ${e.kind}`)).toEqual(TOWN_MEETINGS);
      const next = elections.find((e) => e.election_date === '2027-03-02');
      // 17 V.S.A. § 2681: the sixth Monday before 2 March 2027 is 25 January, 5:00 p.m.
      expect(
        tracksOf(run, next?.source_key ?? '').map((t) => [
          t.track,
          t.closes_on,
          t.closes_time,
          t.signatures,
          t.where_to_file,
        ]),
      ).toEqual([['nonpartisan', '2027-01-25', '17:00', null, 'the municipal clerk']]);
      const [petition] = tracksOf(run, next?.source_key ?? '');
      expect(petition?.petition_due).toBe('2027-01-25');
      expect(petition?.field_meta.petition_due?.rule_citation).toContain(
        'one percent of the legal voters of the municipality, whichever is less',
      );
    }
  });

  it('limits vote declarations to floor elections and keeps the other town duties distinct', () => {
    for (const key of [JAMAICA, WESTFORD, BRATTLEBORO, COLCHESTER]) {
      const floor = key === JAMAICA || key === WESTFORD;
      const rows = officesOf(run, key).map((office) => {
        const powers = run.expand.officePowers.filter((p) => p.office_key === office.slug);
        return [
          office.title.split(',')[0],
          powers.map((p) => [p.power_id, p.relevance, p.source_url?.split('/').at(-1)]).sort(),
        ];
      });
      expect(Object.fromEntries(rows)).toEqual({
        Auditor: [],
        'First constable': [],
        Lister: [['property-assessment', 3, '04041']],
        'Selectboard member': [
          ['local-transport-funding', 2, '00304'],
          ['public-employee-bargaining', 1, '00933'],
        ],
        'Town clerk': [['election-administration', 2, '02534']],
        'Town moderator': floor ? [['election-administration', 1, '02658']] : [],
        'Town treasurer': [['public-fund-investment', 2, '01571']],
      });
    }
    const entries = fragment.template.government_types.find((t) => t.key === 'town')?.offices ?? [];
    expect(entries.filter((o) => o.powers.length > 0)).toHaveLength(53);
    for (const { key, powers } of entries) {
      if (key.startsWith('town-selectboard-')) {
        expect(powers[1]?.quote).toContain('except as to their own pay');
      } else if (key.startsWith('town-treasurer-')) {
        expect(powers[0]?.quote).toContain('with the approval of the legislative body');
      } else if (key.startsWith('town-moderator-australian-')) {
        expect(powers).toEqual([]);
      } else if (key.startsWith('town-moderator-floor-')) {
        expect(powers[0]?.quote).toContain(
          'except in elections using the Australian ballot system',
        );
      }
    }
  });

  it('town officers serve the terms the statute gives', () => {
    const term = (title: string) => officeTitled(JAMAICA, title).term_years;
    expect(term('Town clerk, Jamaica town')).toBe(1);
    expect(term('Town treasurer, Jamaica town')).toBe(1);
    expect(term('Town moderator, Jamaica town')).toBe(1);
    expect(term('First constable, Jamaica town')).toBe(1);
    expect(term('Lister, Jamaica town')).toBe(3);
    expect(term('Auditor, Jamaica town')).toBe(3);
  });

  it('an incorporated village gets the officers of the general village law', () => {
    expect(rows(BELLOWS_FALLS)).toEqual([
      ['Village clerk, Bellows Falls village', 'city-officer', 1, false],
      ['Village collector of taxes, Bellows Falls village', 'city-officer', 1, false],
      ['Village presiding officer, Bellows Falls village', 'city-officer', 1, false],
      ['Village treasurer, Bellows Falls village', 'city-officer', 1, false],
      ['Village trustee, Bellows Falls village', 'city-council', 5, false],
    ]);
    // The village's bylaws set its meeting day (24 V.S.A. § 1305): no election is computed.
    for (const office of officesOf(run, BELLOWS_FALLS)) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it("Burlington's wards fall back to the city", () => {
    const wards = officesOf(run, BURLINGTON)
      .filter((o) => o.title.startsWith('City Councilor, Burlington city Ward'))
      .map((o) => [o.title, o.district_key, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(wards).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [
        `City Councilor, Burlington city Ward ${String(n)}`,
        `parent_fallback:${BURLINGTON}:ward-${String(n)}`,
        1,
      ]),
    );
    const districts = officesOf(run, BURLINGTON)
      .filter((o) => o.title.startsWith('City Councilor, Burlington city City District'))
      .map((o) => o.district_key)
      .sort();
    expect(districts).toEqual(
      [1, 2, 3, 4].map((n) => `parent_fallback:${BURLINGTON}:city-district-${String(n)}`),
    );
    // Charter § 3: the Mayor in 2027 (2003 and every third year); the districts in odd years;
    // the wards in even years.
    expect(electionDates(BURLINGTON, 'Mayor, Burlington city')).toEqual(['2027-03-02 general']);
    expect(electionDates(BURLINGTON, 'City Councilor, Burlington city City District 1')).toEqual([
      '2027-03-02 general',
      '2029-03-06 general',
    ]);
    expect(electionDates(BURLINGTON, 'City Councilor, Burlington city Ward 1')).toEqual([
      '2026-03-03 general',
      '2028-03-07 general',
    ]);
    const mayorElection = electionsOf(run, officeTitled(BURLINGTON, 'Mayor, Burlington city').slug);
    expect(
      tracksOf(run, mayorElection[0]?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.signatures,
      ]),
    ).toEqual([['nonpartisan', '2027-01-25', 150]]);
    expect(rows(BURLINGTON).filter((r) => r[3])).toEqual([]);
    expect(rows(BURLINGTON)).toHaveLength(13);
  });

  it("Rutland's charter officers", () => {
    expect(rows(RUTLAND)).toEqual([
      ['Alderman at large, Rutland city (even-year seats)', 'city-council', 5, false],
      ['Alderman at large, Rutland city (odd-year seats)', 'city-council', 6, false],
      ['City Assessor, Rutland city', 'city-officer', 1, false],
      ['City Treasurer, Rutland city', 'city-officer', 1, false],
      ['Mayor, Rutland city', 'mayor', 1, false],
    ]);
    expect(electionDates(RUTLAND, 'Mayor, Rutland city')).toEqual([
      '2027-03-02 general',
      '2029-03-06 general',
    ]);
    expect(electionDates(RUTLAND, 'Alderman at large, Rutland city (even-year seats)')).toEqual([
      '2026-03-03 general',
      '2028-03-07 general',
    ]);
  });

  it('South Burlington elects its council on the day its Council sets', () => {
    expect(rows(SOUTH_BURLINGTON)).toEqual([
      ['City Council member, South Burlington city', 'city-council', 5, false],
    ]);
    const [council] = officesOf(run, SOUTH_BURLINGTON);
    expect(electionsOf(run, council?.slug ?? '')).toEqual([]);
  });

  it("a city whose charter no entry reads gets its council's placeholder", () => {
    expect(rows(WINOOSKI)).toEqual([['City Council, Winooski city', 'city-council', 1, true]]);
  });

  it("the family's share of the full-state check: every unit gets an office", async () => {
    type Unit = {
      readonly key: string;
      readonly kind: string;
      readonly name: string;
      readonly POPULATION: number | null;
    };
    const units = JSON.parse(await readFile(join(FIXTURE, 'units.json'), 'utf8')) as Unit[];
    expect(units.filter((u) => u.kind === 'township')).toHaveLength(237);
    expect(units.filter((u) => u.kind === 'city')).toHaveLength(39);
    const types = fragment.template.government_types;
    const placeholderCities: string[] = [];
    for (const unit of units) {
      const type = types.find((t) => t.kind === unit.kind);
      expect(type, unit.key).toBeDefined();
      const entries = (type?.offices ?? []).filter(
        (e, i) =>
          e.placeholder !== true &&
          appliesTo(e, `offices.${String(i)}`, unit.name, unit.POPULATION),
      );
      if (unit.kind === 'township') {
        // Each of the seven officers exactly once: the town's method groups never overlap.
        expect(
          entries.map((e) => e.key.replace(/-(australian|floor)-\d+$/, '')).sort(),
          unit.name,
        ).toEqual([
          'town-auditors',
          'town-clerk',
          'town-first-constable',
          'town-listers',
          'town-moderator',
          'town-selectboard',
          'town-treasurer',
        ]);
      } else if (entries.length === 0) {
        placeholderCities.push(unit.name);
      }
    }
    // The seven cities whose charters no entry reads take the council placeholder; every village
    // and Burlington, South Burlington and Rutland take entries: 0 units without an office.
    expect(placeholderCities.sort()).toEqual([
      'Barre city',
      'Essex Junction city',
      'Montpelier city',
      'Newport city',
      'St. Albans city',
      'Vergennes city',
      'Winooski city',
    ]);
    for (const key of ALL) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
  });
});
