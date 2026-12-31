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
import { vtRules } from '@citizenrun/rules/states/vt';
import { vtMunicipalPart } from '@citizenrun/rules/states/vt/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appliesTo } from '../expand/offices.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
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
    // 102 entries: 15 city entries, 7 town officers in 7 Australian and 5 floor groups, and 3
    // Barre Town charter entries (selectboard, clerk, and moderator).
    expect(named).toHaveLength(102);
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

  it('keeps town duties distinct and grounds moderator vote declarations', () => {
    for (const key of [JAMAICA, WESTFORD, BRATTLEBORO, COLCHESTER]) {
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
        'Town moderator': [['election-administration', 1, '02658']],
        'Town treasurer': [['public-fund-investment', 2, '01571']],
      });
    }
    const entries = fragment.template.government_types.find((t) => t.key === 'town')?.offices ?? [];
    expect(entries.filter((o) => o.powers.length > 0)).toHaveLength(63);
    for (const { key, powers } of entries) {
      if (key.startsWith('town-selectboard-')) {
        expect(powers[1]?.quote).toContain('except as to their own pay');
      } else if (key.startsWith('town-treasurer-')) {
        expect(powers[0]?.quote).toContain('with the approval of the legislative body');
      } else if (key.startsWith('town-moderator-')) {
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
    // Its charter holds the annual meeting on the third Tuesday in May (24 V.S.A. App. ch. 207 § 4)
    // and elects every officer there but the collector of taxes, whom the trustees appoint (§ 5(b)).
    for (const { slug, title } of officesOf(run, BELLOWS_FALLS)) {
      expect(electionDates(BELLOWS_FALLS, title), title).toEqual(
        title.startsWith('Village collector')
          ? []
          : [
              '2026-05-19 general',
              '2027-05-18 general',
              '2028-05-16 general',
              '2029-05-15 general',
            ],
      );
      for (const election of electionsOf(run, slug)) {
        expect(tracksOf(run, election.source_key), title).toEqual([]);
      }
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
        if (unit.name === 'Barre town') {
          // Barre Town's charter elects only Selectboard (5), Clerk, and Moderator in May.
          expect(entries.map((e) => e.key).sort(), unit.name).toEqual([
            'barre-town-clerk',
            'barre-town-moderator',
            'barre-town-selectboard',
          ]);
          const selectboard = entries.find((e) => e.key === 'barre-town-selectboard');
          expect(selectboard?.seats.count?.value).toBe(5);
          expect(selectboard?.schedule).toBe('vt_muni_barre_town_may');
        } else {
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
        }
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

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: every power and term start is quoted from the Vermont Statutes or a city charter in
// Title 24 Appendix on the General Assembly's site; every expected value is written by hand from
// those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'vt');
const VSA = (path: string) => `https://legislature.vermont.gov/statutes/section/${path}`;

type PowerRow = [string, number];

describe('Vermont statute pass, municipal', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: vtRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's entry with this key on the city or town type. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .filter((t) => t.key === 'city' || t.key === 'town')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no municipal entry ${key}`);
    }
    return found;
  }

  function townEntries(pattern: RegExp): OfficeEntry[] {
    return merged.template.template.government_types
      .filter((t) => t.key === 'town')
      .flatMap((t) => t.offices)
      .filter((o) => pattern.test(o.key));
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    const office = found[0];
    if (office === undefined) {
      throw new Error(`no office titled ${title}`);
    }
    return office;
  }

  function powersOf(unit: string, title: string) {
    const office = mergedOffice(unit, title);
    return merged.expand.officePowers.filter((p) => p.office_key === office.slug);
  }

  // The selectboard: the transportation plan and capital budget it prepares for the voters (19
  // V.S.A. § 304(a)(19)) and the pay of town employees when the town has not set it (24 V.S.A.
  // § 933).
  const SELECTBOARD: PowerRow[] = [
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 1],
  ];
  // Burlington's council: zoning with the Mayor's approval (§ 4442(c); charter § 45); the tax it
  // assesses after the budget (charter § 98(a)); the police and streets taxes within the voters'
  // ceilings (§§ 102a, 102b); the local board of health (18 V.S.A. § 604); bargaining.
  const BURLINGTON_COUNCIL: PowerRow[] = [
    ['zoning-land-use', 2],
    ['property-tax-levy', 2],
    ['police-jail-budget', 2],
    ['local-transport-funding', 2],
    ['public-health-programs', 2],
    ['public-employee-bargaining', 2],
  ];
  // Rutland's aldermen: zoning and building codes, each subject to the Mayor's veto (charter
  // § 4.6); the taxes within the voters' ceilings (§ 8.5); water rates (§ 24.5(a)); bargaining.
  const RUTLAND_ALDERMEN: PowerRow[] = [
    ['zoning-land-use', 2],
    ['building-energy-codes', 2],
    ['property-tax-levy', 2],
    ['water-supply-rates', 2],
    ['public-employee-bargaining', 2],
  ];

  type PowerCase = [unit: string, title: string, key: string, powers: PowerRow[]];
  const CASES: PowerCase[] = [
    [
      BRATTLEBORO,
      'Selectboard member, Brattleboro town',
      'town-selectboard-australian-1',
      SELECTBOARD,
    ],
    [JAMAICA, 'Selectboard member, Jamaica town', 'town-selectboard-floor-2', SELECTBOARD],
    [JAMAICA, 'Town clerk, Jamaica town', 'town-clerk-floor-2', [['election-administration', 2]]],
    [
      COLCHESTER,
      'Town treasurer, Colchester town',
      'town-treasurer-australian-2',
      [['public-fund-investment', 2]],
    ],
    [WESTFORD, 'Lister, Westford town', 'town-listers-floor-5', [['property-assessment', 3]]],
    [
      JAMAICA,
      'Town moderator, Jamaica town',
      'town-moderator-floor-2',
      [['election-administration', 1]],
    ],
    [
      BURLINGTON,
      'Mayor, Burlington city',
      'burlington-mayor',
      [
        ['zoning-land-use', 2],
        ['public-employee-bargaining', 2],
      ],
    ],
    [
      BURLINGTON,
      'City Councilor, Burlington city Ward 1',
      'burlington-council-ward',
      BURLINGTON_COUNCIL,
    ],
    [
      BURLINGTON,
      'City Councilor, Burlington city City District 1',
      'burlington-council-district',
      BURLINGTON_COUNCIL,
    ],
    [
      SOUTH_BURLINGTON,
      'City Council member, South Burlington city',
      'south-burlington-council',
      [
        ['zoning-land-use', 3],
        ['tax-abatements', 3],
        ['property-tax-levy', 2],
        ['public-health-programs', 2],
        ['public-employee-bargaining', 2],
      ],
    ],
    [
      RUTLAND,
      'Mayor, Rutland city',
      'rutland-mayor',
      [
        ['zoning-land-use', 2],
        ['building-energy-codes', 2],
        ['property-tax-levy', 2],
      ],
    ],
    [
      RUTLAND,
      'Alderman at large, Rutland city (odd-year seats)',
      'rutland-aldermen-odd',
      RUTLAND_ALDERMEN,
    ],
    [
      RUTLAND,
      'Alderman at large, Rutland city (even-year seats)',
      'rutland-aldermen-even',
      RUTLAND_ALDERMEN,
    ],
    [
      BELLOWS_FALLS,
      'Village trustee, Bellows Falls village',
      'village-trustees',
      [
        ['zoning-land-use', 3],
        ['building-energy-codes', 2],
        ['property-tax-levy', 2],
        ['public-employee-bargaining', 2],
      ],
    ],
  ];

  it('statute powers carry their quotes', () => {
    for (const [unit, title, key, powers] of CASES) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p): PowerRow => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      const rows = powersOf(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(),
        title,
      ).toEqual(written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort());
      for (const row of rows) {
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
        expect(row.source_url ?? '', `${title} ${row.power_id}`).toMatch(
          /^https:\/\/legislature\.vermont\.gov\/statutes\/section\/[0-9]+(APPENDIX)?\/[0-9]+\/[0-9]+(\.[0-9]+)?[a-z]?$/,
        );
      }
    }
    // The sections are general law for every town, so each of the twelve method groups carries the
    // same list for each officer.
    for (const officer of ['selectboard', 'clerk', 'treasurer', 'listers']) {
      const group = townEntries(new RegExp(`^town-${officer}-(australian|floor)-[0-9]+$`));
      expect(group, officer).toHaveLength(12);
      for (const entry of group) {
        expect(entry.powers, entry.key).toEqual(group[0]?.powers);
      }
    }
    const cited = (key: string, id: string) => {
      const found = mergedEntry(key).powers.find((p) => p.power === id);
      return [found?.citation, found?.source_url];
    };
    expect(cited('town-selectboard-floor-1', 'local-transport-funding')).toEqual([
      '19 V.S.A. § 304(a)(19), selectboard duties',
      VSA('19/003/00304'),
    ]);
    expect(cited('town-selectboard-floor-1', 'public-employee-bargaining')).toEqual([
      '24 V.S.A. § 933, town employees when the town has not set pay, excluding the board’s own pay',
      VSA('24/033/00933'),
    ]);
    expect(cited('town-clerk-australian-1', 'election-administration')).toEqual([
      '17 V.S.A. § 2534(b)',
      VSA('17/051/02534'),
    ]);
    expect(cited('town-listers-australian-1', 'property-assessment')).toEqual([
      '32 V.S.A. § 4041, property appraisal by listers',
      VSA('32/129/04041'),
    ]);
    expect(cited('town-treasurer-floor-1', 'public-fund-investment')).toEqual([
      '24 V.S.A. § 1571(b), subject to legislative body approval',
      VSA('24/051/01571'),
    ]);
    expect(cited('south-burlington-council', 'tax-abatements')).toEqual([
      '24 V.S.A. App. ch. 13, § 1505',
      VSA('24APPENDIX/013/01505'),
    ]);
    expect(cited('rutland-aldermen-odd', 'water-supply-rates')).toEqual([
      '24 V.S.A. App. ch. 9, § 24.5(a)',
      VSA('24APPENDIX/009/00024.05'),
    ]);
    expect(cited('burlington-council-ward', 'police-jail-budget')).toEqual([
      '24 V.S.A. App. ch. 3, § 102a',
      VSA('24APPENDIX/003/00102a'),
    ]);
    expect(
      powersOf(WESTFORD, 'Lister, Westford town').find((r) => r.power_id === 'property-assessment')
        ?.quote,
    ).toBe(
      'On April 1, the listers shall proceed to take up such inventories and make such personal examination of the property that they are required to appraise as will enable them to appraise it at its fair market value.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Mayor of Burlington: the type's rent-rules default is not carried (no section read grants
    // it); zoning is carried at 2, the Mayor approving the Council's bylaws (charter § 45).
    const mayor = powersOf(BURLINGTON, 'Mayor, Burlington city');
    expect([...(defaults.get('mayor')?.keys() ?? [])].sort()).toEqual([
      'public-employee-bargaining',
      'rent-tenant-rules',
      'zoning-land-use',
    ]);
    expect(mayor.map((r) => r.power_id)).not.toContain('rent-tenant-rules');
    expect([
      defaults.get('mayor')?.get('zoning-land-use'),
      mayor.find((r) => r.power_id === 'zoning-land-use')?.relevance,
    ]).toEqual([3, 2]);
    // A city council's defaults not quoted are dropped: none of these is in Burlington's list.
    const council = powersOf(BURLINGTON, 'City Councilor, Burlington city Ward 1');
    for (const id of [
      'rent-tenant-rules',
      'local-wage-labor-standards',
      'utility-rates',
      'local-campaign-finance',
      'building-energy-codes',
      'tax-abatements',
    ]) {
      expect(defaults.get('city-council')?.has(id), id).toBe(true);
      expect(
        council.map((r) => r.power_id),
        id,
      ).not.toContain(id);
    }
    expect(council.every((r) => r.quote !== null)).toBe(true);
    // A city officer is not a core type: Rutland's City Treasurer keeps the type's default,
    // unquoted.
    const treasurer = powersOf(RUTLAND, 'City Treasurer, Rutland city');
    expect(treasurer.map((r): PowerRow => [r.power_id, r.relevance])).toEqual([
      ['public-fund-investment', 2],
    ]);
    expect(treasurer.every((r) => r.quote === null)).toBe(true);
    // `township-officer` and `township-board` have no national default: the auditors and the first
    // constable hold no power of the list, while town moderators (floor and Australian-ballot)
    // carry 17 V.S.A. § 2658 at relevance 1.
    expect(defaults.get('township-officer')).toBeUndefined();
    expect(defaults.get('township-board')).toBeUndefined();
    expect(powersOf(JAMAICA, 'Auditor, Jamaica town')).toEqual([]);
    expect(powersOf(JAMAICA, 'First constable, Jamaica town')).toEqual([]);
    expect(
      powersOf(BRATTLEBORO, 'Town moderator, Brattleboro town').map((r) => [
        r.power_id,
        r.relevance,
        r.source_url,
        r.quote,
      ]),
    ).toEqual([
      [
        'election-administration',
        1,
        VSA('17/055/02658'),
        'The moderator shall be the presiding officer of municipal meetings, shall decide questions of order and shall make public declaration of votes taken, except in elections using the Australian ballot system.',
      ],
    ]);
    expect(mergedEntry('town-moderator-australian-1').powers).toEqual([
      {
        power: 'election-administration',
        relevance: 1,
        source_url: VSA('17/055/02658'),
        quote:
          'The moderator shall be the presiding officer of municipal meetings, shall decide questions of order and shall make public declaration of votes taken, except in elections using the Australian ballot system.',
        citation: '17 V.S.A. § 2658, moderator at municipal meetings without an Australian ballot',
      },
    ]);
    // The charter placeholder's office takes no powers.
    expect(powersOf(WINOOSKI, 'City Council, Winooski city')).toEqual([]);
  });

  it('terms start as the law says', () => {
    const start = (key: string, year: number) => {
      const found = mergedEntry(key).term_start;
      return found === null ? null : termStartDate(found.value, year);
    };
    // Burlington charter § 125: the Mayor "for the term of three years from the first Monday in
    // April next following such election"; each councilor's term begins on the first Monday in
    // April following the election.
    expect(mergedEntry('burlington-mayor').term_start).toEqual({
      value: { month: 4, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 0 },
      source_url: VSA('24APPENDIX/003/00125'),
      quote:
        'On the first Tuesday in March 2003 and triennially thereafter, the legal voters of the City shall, from among the legal voters thereof, elect a Mayor who shall hold office for the term of three years from the first Monday in April next following such election.',
      citation: '24 V.S.A. App. ch. 3, § 125(a)',
    });
    expect(start('burlington-mayor', 2027)).toBe('2027-04-05');
    expect(start('burlington-council-ward', 2026)).toBe('2026-04-06');
    expect(start('burlington-council-district', 2027)).toBe('2027-04-05');
    expect(mergedOffice(BURLINGTON, 'Mayor, Burlington city').term_years).toBe(3);
    // Rutland charter § 15.5(a): every elective officer holds office from 15 March of the year of
    // the election.
    for (const key of [
      'rutland-mayor',
      'rutland-treasurer',
      'rutland-assessor',
      'rutland-aldermen-odd',
      'rutland-aldermen-even',
    ]) {
      expect(mergedEntry(key).term_start?.citation, key).toBe('24 V.S.A. App. ch. 9, § 15.5(a)');
    }
    expect(start('rutland-mayor', 2027)).toBe('2027-03-15');
    expect(start('rutland-aldermen-even', 2026)).toBe('2026-03-15');
    // Town officers serve from the annual town meeting on the first Tuesday in March (17 V.S.A.
    // 2646); South Burlington's charter and villages stay null.
    const firstTueMarch = {
      month: 3,
      day: null,
      nth_weekday: { n: 1, weekday: 'tue' },
      year_offset: 0,
    };
    for (const key of [
      'town-selectboard-floor-1',
      'town-clerk-australian-1',
      'town-listers-floor-3',
    ]) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(firstTueMarch);
      expect(mergedEntry(key).term_start?.citation, key).toBe('17 V.S.A. 2646');
    }
    for (const key of ['south-burlington-council', 'village-trustees', 'village-clerk']) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // The town officers the voters elect beside the selectboard (17 V.S.A. §§ 2646, 2649), as
    // `township-officer`; their pay is the town's vote or the selectboard's (24 V.S.A. §§ 932, 933).
    for (const [unit, name] of [
      [JAMAICA, 'Jamaica town'],
      [BRATTLEBORO, 'Brattleboro town'],
    ] as const) {
      expect(
        officesOf(merged, unit)
          .filter((o) => o.office_type_id === 'township-officer')
          .map((o) => [o.title, o.seats])
          .sort(),
        name,
      ).toEqual([
        [`Auditor, ${name}`, 3],
        [`First constable, ${name}`, 1],
        [`Lister, ${name}`, 3],
        [`Town clerk, ${name}`, 1],
        [`Town moderator, ${name}`, 1],
        [`Town treasurer, ${name}`, 1],
      ]);
      expect(mergedOffice(unit, `Selectboard member, ${name}`).office_type_id).toBe(
        'township-board',
      );
    }
    const officers = townEntries(
      /^town-(moderator|clerk|treasurer|listers|auditors|first-constable)-(australian|floor)-[0-9]+$/,
    );
    expect(officers).toHaveLength(72);
    for (const entry of officers) {
      expect(entry.pay, entry.key).toMatchObject({
        local: true,
        set_by: 'town_meeting',
        citation: '24 V.S.A. § 932',
      });
    }
  });

  it('Barre Town charter elects only a five-member selectboard, clerk, and moderator in May', () => {
    const townType = fragment.template.government_types.find((t) => t.key === 'town');
    const matching = (townType?.offices ?? []).filter((entry, j) =>
      appliesTo(entry, `government_types.1.offices.${String(j)}`, 'Barre town', 7923),
    );
    expect(
      matching.map((entry) => [
        entry.key,
        entry.seats.count?.value ?? null,
        entry.body_size?.value ?? null,
        entry.schedule,
        entry.track_set,
      ]),
    ).toEqual([
      ['barre-town-selectboard', 5, 5, 'vt_muni_barre_town_may', 'vt_muni_australian'],
      ['barre-town-clerk', 1, null, 'vt_muni_barre_town_may', 'vt_muni_australian'],
      ['barre-town-moderator', 1, null, 'vt_muni_barre_town_may', 'vt_muni_australian'],
    ]);
    const contests2027 = vtRules.contests({
      office: {
        state: 'VT',
        templateKey: 'barre-town-selectboard',
        officeTypeId: 'township-board',
        jurisdictionKind: 'township',
        countyGeoid: '50023',
        schedule: 'vt_muni_barre_town_may',
        trackSet: 'vt_muni_australian',
        partisan: false,
        staggerGroup: null,
        termYears: 3,
        payAnnualCents: null,
        population: null,
        derivedCycle: null,
      },
      year: 2027,
    });
    expect(contests2027.map((c) => [c.date, c.kind])).toEqual([['2027-05-11', 'general']]);
  });
});
