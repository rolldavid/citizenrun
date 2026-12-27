import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { InventoryRowSchema, buildInventory, pickBoardSizeFromInventory } from './inventory.ts';
import type { ContestGroup } from './inventory.ts';
import { unitIndex } from './resolve.ts';
import type { LocalContestRule } from './rules.ts';

function jurisdiction(pid6: string, kind: BJurisdiction['kind'], name: string): BJurisdiction {
  return {
    source_key: `census:${pid6}`,
    kind,
    name,
    state: 'ZZ',
    census_id: pid6,
    parent_key: null,
    population: null,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  };
}

const UNITS = unitIndex([
  jurisdiction('900010', 'city', 'Fixtureville city'),
  jurisdiction('900011', 'city', 'Fixture Springs town'),
  jurisdiction('900020', 'school_district', 'Fixture County Schools'),
]);

const COUNCIL: LocalContestRule = {
  state: 'ZZ',
  source: 'medsl',
  office_pattern: '^CITY OF (?<unit>.+) COUNCIL$',
  office_type_id: 'city-council',
  unit_kind: 'city',
  unit_from: 'unit',
  strip_words: ['city', 'town'],
  district_from: 'district',
  title: 'Council',
};

const RULES: readonly LocalContestRule[] = [
  COUNCIL,
  {
    state: 'ZZ',
    source: 'medsl',
    office_pattern: '^(?<unit>.+) BOARD OF EDUCATION$',
    office_type_id: 'school-board',
    unit_kind: 'school_district',
    unit_from: 'unit',
    strip_words: ['county schools', 'county'],
    district_from: 'district',
    title: 'Board of Education',
  },
];

const MEDSL_URL = 'https://doi.org/10.7910/DVN/FIXTURE';

function group(overrides: Partial<ContestGroup>): ContestGroup {
  return {
    source: 'medsl',
    electionDate: '2024-11-05',
    kind: 'general',
    special: false,
    officeText: 'CITY OF FIXTUREVILLE COUNCIL',
    districtText: 'WARD 3',
    jurisdictionText: 'FIXTURE',
    countyFips: '99001',
    magnitude: 1,
    sourceUrl: MEDSL_URL,
    rows: 3,
    ...overrides,
  };
}

describe('buildInventory', () => {
  it('one row per unit, type and label', () => {
    const { rows, unplaced } = buildInventory(
      [
        group({ electionDate: '2022-11-08' }),
        group({}),
        // The same 2024 contest as its rows in a second county report it.
        group({ countyFips: '99003', rows: 1 }),
      ],
      RULES,
      UNITS,
      'ZZ',
    );
    expect(unplaced).toEqual([]);
    expect(rows).toEqual([
      {
        key: 'ZZ|census:900010|city-council|ward-3',
        state: 'ZZ',
        jurisdiction_key: 'census:900010',
        office_type_id: 'city-council',
        label: 'WARD 3',
        title: 'Fixtureville city Council, Ward 3',
        body_text: 'CITY OF FIXTUREVILLE COUNCIL',
        magnitudes: [1],
        special_only: false,
        contests: [
          {
            source: 'medsl',
            election_date: '2024-11-05',
            kind: 'general',
            office_text: 'CITY OF FIXTUREVILLE COUNCIL',
            district_text: 'WARD 3',
            source_url: MEDSL_URL,
            magnitude: 1,
          },
          {
            source: 'medsl',
            election_date: '2022-11-08',
            kind: 'general',
            office_text: 'CITY OF FIXTUREVILLE COUNCIL',
            district_text: 'WARD 3',
            source_url: MEDSL_URL,
            magnitude: 1,
          },
        ],
        first_seen: '2022-11-08',
        last_seen: '2024-11-05',
      },
    ]);
  });

  it('an at-large multi-seat body keeps every magnitude seen', () => {
    const { rows } = buildInventory(
      [
        group({ districtText: null, magnitude: 3, electionDate: '2022-11-08' }),
        group({ districtText: null, magnitude: 2 }),
        group({ districtText: null, magnitude: null, electionDate: '2023-11-07' }),
        group({ districtText: null, magnitude: 3, electionDate: '2020-11-03' }),
      ],
      RULES,
      UNITS,
      'ZZ',
    );
    expect(rows.map((row) => [row.key, row.label, row.title, row.magnitudes])).toEqual([
      ['ZZ|census:900010|city-council|all', null, 'Fixtureville city Council', [2, 3]],
    ]);
  });

  it('special-only rows are marked', () => {
    const special = buildInventory(
      [group({ special: true }), group({ special: true, electionDate: '2023-04-04' })],
      RULES,
      UNITS,
      'ZZ',
    );
    expect(special.rows.map((row) => row.special_only)).toEqual([true]);
    const mixed = buildInventory(
      [group({ special: true }), group({ electionDate: '2022-11-08' })],
      RULES,
      UNITS,
      'ZZ',
    );
    expect(mixed.rows.map((row) => row.special_only)).toEqual([false]);
  });

  it('contests are newest first and capped at 20', () => {
    const groups = Array.from({ length: 25 }, (_, i) =>
      group({ electionDate: `${String(2000 + i)}-11-0${String((i % 7) + 1)}` }),
    );
    const { rows } = buildInventory(groups, RULES, UNITS, 'ZZ');
    const [row] = rows;
    expect(row?.contests).toHaveLength(20);
    expect(row?.contests.slice(0, 3).map((c) => c.election_date)).toEqual([
      '2024-11-04',
      '2023-11-03',
      '2022-11-02',
    ]);
    expect(row?.contests.at(-1)?.election_date).toBe('2005-11-06');
    expect(row?.first_seen).toBe('2000-11-01');
    expect(row?.last_seen).toBe('2024-11-04');
  });

  it('a tie on the date is ordered by source id', () => {
    const { rows } = buildInventory(
      [
        group({ source: 'medsl' }),
        group({ source: 'zz-results', sourceUrl: 'https://example.test/zz' }),
      ],
      [...RULES, { ...COUNCIL, source: 'zz-results' }],
      UNITS,
      'ZZ',
    );
    expect(rows[0]?.contests.map((c) => c.source)).toEqual(['medsl', 'zz-results']);
  });

  it('rows are sorted by key and keys are unique', () => {
    const { rows, unplaced } = buildInventory(
      [
        group({ officeText: 'FIXTURE COUNTY BOARD OF EDUCATION', districtText: '002' }),
        group({ officeText: 'CITY OF FIXTURE SPRINGS COUNCIL', districtText: null }),
        group({ districtText: '001' }),
        group({ officeText: 'FIXTURE COUNTY BOARD OF EDUCATION', districtText: '001' }),
        group({ districtText: '001', electionDate: '2022-11-08' }),
        group({ officeText: 'FIXTURE QUESTION 1' }),
        group({ officeText: 'CITY OF NOWHERE COUNCIL' }),
        group({ districtText: 'NORTH SIDE' }),
      ],
      RULES,
      UNITS,
      'ZZ',
    );
    const keys = rows.map((row) => row.key);
    expect(keys).toEqual([
      'ZZ|census:900010|city-council|001',
      'ZZ|census:900011|city-council|all',
      'ZZ|census:900020|school-board|001',
      'ZZ|census:900020|school-board|002',
    ]);
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of rows) {
      expect(InventoryRowSchema.safeParse(row).success).toBe(true);
    }
    expect(rows[2]?.title).toBe('Fixture County Schools Board of Education, 001');
    expect(unplaced.map((u) => [u.group.officeText, u.reason])).toEqual([
      ['FIXTURE QUESTION 1', 'no_rule'],
      ['CITY OF NOWHERE COUNCIL', 'unit_not_found'],
      ['CITY OF FIXTUREVILLE COUNCIL', 'label_unreadable'],
    ]);
  });

  it('nothing placed gives no row', () => {
    expect(buildInventory([], RULES, UNITS, 'ZZ')).toEqual({ rows: [], unplaced: [] });
  });

  it('joins bare number and DISTRICT n labels of the same unit and office type (Trinity/Flat Rock/Fletcher style), keeping the key that already has a page', () => {
    const stateRule: LocalContestRule = { ...COUNCIL, source: 'zz-results' };
    const bothRules = [...RULES, stateRule];
    const groups = [
      group({
        source: 'medsl',
        electionDate: '2022-11-08',
        districtText: '003',
        magnitude: 1,
      }),
      group({
        source: 'zz-results',
        electionDate: '2024-11-05',
        districtText: 'DISTRICT 3',
        magnitude: 1,
        sourceUrl: 'https://example.test/zz-results',
      }),
    ];

    // With no pre-existing page, keeps the explicitly labelled DISTRICT 3 key and merges contests.
    const fresh = buildInventory(groups, bothRules, UNITS, 'ZZ');
    expect(fresh.rows).toHaveLength(1);
    expect(fresh.rows[0]).toMatchObject({
      key: 'ZZ|census:900010|city-council|district-3',
      label: 'DISTRICT 3',
      first_seen: '2022-11-08',
      last_seen: '2024-11-05',
    });
    expect(fresh.rows[0]?.contests).toHaveLength(2);

    // When 003 already has a registered page, keeps 003 as the canonical key and merges DISTRICT 3 into it.
    const keepBare = buildInventory(groups, bothRules, UNITS, 'ZZ', {
      existingKeys: new Set(['ZZ|census:900010|city-council|003']),
    });
    expect(keepBare.rows).toHaveLength(1);
    expect(keepBare.rows[0]).toMatchObject({
      key: 'ZZ|census:900010|city-council|003',
      label: '003',
      first_seen: '2022-11-08',
      last_seen: '2024-11-05',
    });
    expect(keepBare.rows[0]?.contests).toHaveLength(2);

    // When both already have pages, prefers the explicitly labelled key.
    const keepLabelled = buildInventory(groups, bothRules, UNITS, 'ZZ', {
      existingKeys: new Set([
        'ZZ|census:900010|city-council|003',
        'ZZ|census:900010|city-council|district-3',
      ]),
    });
    expect(keepLabelled.rows).toHaveLength(1);
    expect(keepLabelled.rows[0]?.key).toBe('ZZ|census:900010|city-council|district-3');

    // Distinct explicit seat kinds (DISTRICT 1 vs SEAT 1) on the same board stay separate.
    const distinctKinds = buildInventory(
      [
        group({ districtText: 'DISTRICT 1', electionDate: '2024-11-05' }),
        group({ districtText: 'SEAT 1', electionDate: '2024-11-05' }),
      ],
      bothRules,
      UNITS,
      'ZZ',
    );
    expect(distinctKinds.rows.map((r) => r.key)).toEqual([
      'ZZ|census:900010|city-council|district-1',
      'ZZ|census:900010|city-council|seat-1',
    ]);

    // County board seats across years (`DISTRICT 1..6` and `DISTRICT 01..06` + at-large) produce
    // 7 distinct seats with zero padded-zero duplicates, while District 10 stays apart from 1 and
    // Ward 4 stays apart from District 4.
    const countyRule: LocalContestRule = {
      state: 'ZZ',
      source: 'medsl',
      office_pattern: '^FIXTURE COUNTY BOARD OF COMMISSIONERS$',
      office_type_id: 'county-commission',
      unit_kind: 'county',
      unit_from: 'county',
      strip_words: ['county'],
      district_from: 'district',
      title: 'Board of Commissioners',
    };
    const countyUnits = unitIndex(
      [jurisdiction('900001', 'county', 'Fixture County')],
      new Map([['900001', { fips_state: '99', fips_county: '001' }]]),
    );
    const countyBoard = buildInventory(
      [
        group({
          officeText: 'FIXTURE COUNTY BOARD OF COMMISSIONERS',
          districtText: 'AT-LARGE',
          electionDate: '2024-11-05',
        }),
        ...[1, 2, 3, 4, 5, 6].flatMap((n) => [
          group({
            officeText: 'FIXTURE COUNTY BOARD OF COMMISSIONERS',
            districtText: `DISTRICT ${String(n)}`,
            electionDate: '2016-11-08',
          }),
          group({
            officeText: 'FIXTURE COUNTY BOARD OF COMMISSIONERS',
            districtText: `DISTRICT 0${String(n)}`,
            electionDate: '2024-11-05',
          }),
        ]),
        group({
          officeText: 'FIXTURE COUNTY BOARD OF COMMISSIONERS',
          districtText: 'DISTRICT 10',
          electionDate: '2024-11-05',
        }),
        group({
          officeText: 'FIXTURE COUNTY BOARD OF COMMISSIONERS',
          districtText: 'WARD 04',
          electionDate: '2024-11-05',
        }),
      ],
      [countyRule],
      countyUnits,
      'ZZ',
    );
    expect(countyBoard.rows.map((r) => r.key)).toEqual([
      'ZZ|census:900001|county-commission|all',
      'ZZ|census:900001|county-commission|district-1',
      'ZZ|census:900001|county-commission|district-10',
      'ZZ|census:900001|county-commission|district-2',
      'ZZ|census:900001|county-commission|district-3',
      'ZZ|census:900001|county-commission|district-4',
      'ZZ|census:900001|county-commission|district-5',
      'ZZ|census:900001|county-commission|district-6',
      'ZZ|census:900001|county-commission|ward-4',
    ]);
  });
});

describe('pickBoardSizeFromInventory', () => {
  it('picks a unique size from one ballot for a 4-or-6 half-board schedule', () => {
    const { rows } = buildInventory(
      [group({ districtText: null, magnitude: 2, electionDate: '2023-11-07' })],
      RULES,
      UNITS,
      'ZZ',
    );
    expect(pickBoardSizeFromInventory(rows, [4, 6])).toEqual({
      size: 4,
      basis: 'single_ballot',
      sourceUrl: MEDSL_URL,
    });
  });

  it('sums consecutive regular elections when one ballot is ambiguous (e.g. vote for 3 on [5, 7])', () => {
    const oneBallot = buildInventory(
      [group({ districtText: null, magnitude: 3, electionDate: '2024-11-05' })],
      RULES,
      UNITS,
      'ZZ',
    ).rows;
    expect(pickBoardSizeFromInventory(oneBallot, [5, 7])).toBeNull();

    const fullCycle = buildInventory(
      [
        group({ districtText: null, magnitude: 3, electionDate: '2022-11-08' }),
        group({ districtText: null, magnitude: 4, electionDate: '2024-11-05' }),
      ],
      RULES,
      UNITS,
      'ZZ',
    ).rows;
    expect(pickBoardSizeFromInventory(fullCycle, [5, 7])).toEqual({
      size: 7,
      basis: 'cycle_sum',
      sourceUrl: MEDSL_URL,
    });
  });

  it('ignores special and unexpired contests and rejects sums outside the legal list', () => {
    const { rows } = buildInventory(
      [
        group({ districtText: null, magnitude: 2, electionDate: '2022-11-08' }),
        group({
          districtText: null,
          magnitude: 1,
          electionDate: '2023-11-07',
          officeText: 'CITY OF FIXTUREVILLE COUNCIL UNEXPIRED TERM',
        }),
        group({ districtText: null, magnitude: 2, electionDate: '2024-11-05' }),
      ],
      RULES,
      UNITS,
      'ZZ',
    );
    expect(pickBoardSizeFromInventory(rows, [4, 6])).toEqual({
      size: 4,
      basis: 'cycle_sum',
      sourceUrl: MEDSL_URL,
    });
    expect(pickBoardSizeFromInventory(rows, [5, 7])).toBeNull();
  });

  it('counts unique regular district labels against the legal list', () => {
    const { rows } = buildInventory(
      [
        group({ districtText: 'WARD 1', electionDate: '2022-11-08' }),
        group({ districtText: 'WARD 2', electionDate: '2022-11-08' }),
        group({ districtText: 'WARD 3', electionDate: '2024-11-05' }),
        group({ districtText: 'WARD 4', electionDate: '2024-11-05' }),
        group({ districtText: 'WARD 5', electionDate: '2024-11-05' }),
      ],
      RULES,
      UNITS,
      'ZZ',
    );
    expect(pickBoardSizeFromInventory(rows, [3, 5, 7])).toEqual({
      size: 5,
      basis: 'district_labels',
      sourceUrl: MEDSL_URL,
    });
  });
});
