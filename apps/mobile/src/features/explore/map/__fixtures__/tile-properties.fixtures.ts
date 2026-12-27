// MAP-parity: the 30 feature-property sets the expression tests evaluate (TEST-map-style-parity).
// Fixture values only; no set describes a real district or office.
import { OFFICE_ART_IDS } from '@citizenrun/cards';
import { ISSUE_IDS, countKey, issueKey } from '@citizenrun/shared';

/** 2027-03-05 as a day number. */
export const FIXTURE_TODAY = 20882;

export type TilePropertyFixture = {
  set: number;
  kind: 'district' | 'cluster' | 'place';
  id: number;
  geometryType: 'Polygon' | 'Point';
  issueId: string;
  properties: Readonly<Record<string, string | number | boolean>>;
};

const DEADLINE_OFFSETS = [0, 7, 8, 14, 15, 30, 31, 60, 61, 400] as const;
const OTHER_ISSUE = 'rent-housing';

function district(
  set: number,
  issueId: string,
  properties: Readonly<Record<string, string | number | boolean>>,
): TilePropertyFixture {
  return { set, kind: 'district', id: 1000 + set, geometryType: 'Polygon', issueId, properties };
}

/** Sets 1 to 19: one per issue, the per-issue keys stepping through every bucket and deadline edge. */
const perIssue = ISSUE_IDS.map((issueId, i) =>
  district(i + 1, issueId, {
    n: 5,
    o: 4,
    e: 4,
    p: 4,
    d: FIXTURE_TODAY + 5,
    [issueKey('o', issueId)]: i % 5,
    [issueKey('e', issueId)]: (i + 1) % 5,
    [issueKey('p', issueId)]: (i + 2) % 5,
    [issueKey('d', issueId)]: FIXTURE_TODAY + (DEADLINE_OFFSETS[i % 10] ?? 0),
  }),
);

/** Sets 20 to 24: the all-issue keys only, at each bucket. */
const allIssueOnly = [0, 1, 2, 3, 4].map((bucket) =>
  district(20 + bucket, OTHER_ISSUE, {
    n: 3,
    o: bucket,
    e: bucket,
    p: bucket,
    d: FIXTURE_TODAY + 20,
  }),
);

export const TILE_PROPERTY_FIXTURES: readonly TilePropertyFixture[] = [
  ...perIssue,
  ...allIssueOnly,
  district(25, OTHER_ISSUE, { n: 2 }), // no data
  district(26, OTHER_ISSUE, { n: 0 }), // no offices
  district(27, OTHER_ISSUE, { n: 4, o: 3, e: 2 }), // pay and deadline not known
  district(28, OTHER_ISSUE, {
    n: 4,
    d: FIXTURE_TODAY - 1,
    [issueKey('d', OTHER_ISSUE)]: FIXTURE_TODAY - 1,
  }), // a passed deadline
  {
    set: 29,
    kind: 'cluster',
    id: 2 ** 50 + 9 * 2 ** 40 + 1029, // a zoom 9 number
    geometryType: 'Point',
    issueId: OTHER_ISSUE,
    properties: {
      cluster: true,
      district_id: 'fixture-district-zz-2',
      name: 'Fixture County',
      level: 'county',
      kind: 'county',
      count: 12500,
      places: 40,
      expand_zoom: 9,
      [countKey(OTHER_ISSUE)]: 480,
      o: 4,
      [issueKey('o', OTHER_ISSUE)]: 2,
      d: FIXTURE_TODAY + 3,
    },
  },
  {
    set: 30,
    kind: 'place',
    id: 1030,
    geometryType: 'Point',
    issueId: OTHER_ISSUE,
    properties: {
      cluster: false,
      count: 1,
      level: 'local',
      district_id: 'fixture-district-zz-1',
      top_type: 'city-council',
      office_id: '00000000-0000-7000-8000-000000000030',
      slug: 'fixture-city-council-zz',
      title: 'Fixture City Council',
      [countKey(OTHER_ISSUE)]: 1,
      o: 3,
      [issueKey('o', OTHER_ISSUE)]: 3,
      d: FIXTURE_TODAY + 14,
      [issueKey('d', OTHER_ISSUE)]: FIXTURE_TODAY + 14,
    },
  },
];

const FIXTURE_LEVELS = ['federal', 'state', 'county', 'local', 'special'] as const;

/**
 * Every office type draws its own illustration (E-REF-02 in its fixture form). The levels step
 * through the five in the list's order, but the place fixture's own type, which is local.
 */
export const FIXTURE_OFFICE_TYPES: readonly {
  id: string;
  illustration: string;
  level: (typeof FIXTURE_LEVELS)[number];
}[] = OFFICE_ART_IDS.map((id, index) => ({
  id,
  illustration: id,
  level:
    id === 'city-council' ? 'local' : (FIXTURE_LEVELS[index % FIXTURE_LEVELS.length] ?? 'local'),
}));

/** The sprite's names: one per illustration value (the pin glyph files), one per level, plus the dot. */
export const FIXTURE_SPRITE_NAMES: readonly string[] = [
  ...OFFICE_ART_IDS,
  'level-federal',
  'level-state',
  'level-county',
  'level-local',
  'level-special',
  'map-dot',
];

/** The filter keys of the fixture tile version: two issues, and profiles of three levels. */
export const FIXTURE_FILTER_KEYS = {
  issues: ['rent-housing', 'climate'],
  // <level><pay><day job><hours><ease>.<issue bits>
  profiles: ['l0000.1', 'l2112.1', 'c1101.2', 's3000.3'],
  days: [`${String(FIXTURE_TODAY + 10)}.l2112.1`, `${String(FIXTURE_TODAY + 60)}.c1101.2`],
  open: [`${String(FIXTURE_TODAY + 10)}.l2112.1`, '0.c1101.2'],
  // <vote day>.<seat>.<deadline day>.<profile>
  votes: [
    `${String(FIXTURE_TODAY + 25)}.1.${String(FIXTURE_TODAY + 10)}.l2112.1`,
    `${String(FIXTURE_TODAY + 80)}.0.0.c1101.2`,
  ],
};
