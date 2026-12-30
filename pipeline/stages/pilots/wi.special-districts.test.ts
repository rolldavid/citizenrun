// Wisconsin's special-district fragment checked alone and expanded in process over saved special
// districts (one of each of the thirteen blocks, a second town sanitary district and a second lake
// district, and one that no block classifies) with the family's own rules part, before the folder
// is the state (D-950). Every expected value below is worked by hand from the fragment, the cited
// sections and the saved listing rows; the test asserts on this family's units only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wiRules } from '@citizenrun/rules/states/wi';
import { wiSpecialDistrictsPart } from '@citizenrun/rules/states/wi/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wi', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'wi',
  'special-districts',
);

// The elected block: two lake protection and rehabilitation districts (Dane County).
const LAKE_WINDSOR = 'census:159646'; // 59 - OTHER NATURAL RESOURCES
const DUNKIRK_DAM = 'census:218605'; // 59 - OTHER NATURAL RESOURCES
// The elected block with no office entry: two town sanitary districts (Brown County).
const LEDGEVIEW_SANITARY = 'census:218600'; // 98 - SEWERAGE AND WATER SUPPLY
const WRIGHTSTOWN_SANITARY = 'census:159607'; // 80 - SEWERAGE
// One saved unit of each of the eleven appointed blocks.
const NORTH_SHORE_FIRE = 'census:220783'; // 24 - LOCAL FIRE PROTECTION, Milwaukee
const CENTRAL_BROWN_WATER = 'census:220549'; // 91 - WATER SUPPLY UTILITY, Brown
const GREEN_BAY_HOUSING = 'census:207390'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT, Brown
const WINDSOR_CDA = 'census:220188'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT, Dane
const DANE_DRAINAGE = 'census:249471'; // 51 - DRAINAGE, Dane
const MILWAUKEE_MSD = 'census:159769'; // 80 - SEWERAGE, Milwaukee
const MADISON_MSD = 'census:159645'; // 80 - SEWERAGE, Dane
const WPPI = 'census:115331'; // 92 - ELECTRIC POWER UTILITY, Dane
const BASEBALL_PARK = 'census:214878'; // 61 - PARKS AND RECREATION, Milwaukee
const FOOTBALL_STADIUM = 'census:214879'; // 61 - PARKS AND RECREATION, Brown
const WISCONSIN_CENTER = 'census:140896'; // 61 - PARKS AND RECREATION, Milwaukee
// And one that no block classifies.
const WINDSOR_WATER_UTILITY = 'census:245743'; // 91 - WATER SUPPLY UTILITY, Dane

const APPOINTED = [
  NORTH_SHORE_FIRE,
  CENTRAL_BROWN_WATER,
  GREEN_BAY_HOUSING,
  WINDSOR_CDA,
  DANE_DRAINAGE,
  MILWAUKEE_MSD,
  MADISON_MSD,
  WPPI,
  BASEBALL_PARK,
  FOOTBALL_STADIUM,
  WISCONSIN_CENTER,
] as const;

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(wiSpecialDistrictsPart.schedules);
  const trackSets = new Set(wiSpecialDistrictsPart.trackSets);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(named.map((e) => e.schedule))].filter((id) => !schedules.has(id)),
    trackSets: [...new Set(named.map((e) => e.track_set))].filter((id) => !trackSets.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'WI',
    holidays: (year) => ({ state: 'WI', year, holidays: federalHolidays(year) }),
    parts: [wiSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'wi-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'wi.yaml');
  await writeFile(path, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(named),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

type Row = [string, string, number, boolean, string];

function offices(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function placeholder(key: string, title: string): Row[] {
  return [[title, 'special-district-other', 1, true, `county_approx:${key}`]];
}

describe('Wisconsin special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'WI' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...wiSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...wiSpecialDistrictsPart.trackSets].sort(),
    );
    // D-321's order: fire, water (the joint water authority, then the town sanitary districts,
    // the state's water and sewer districts); no hospital or soil and water conservation district
    // kind exists; then the rest, largest first (the 2026 listing's active units: 228 lake
    // districts, 130 housing authorities, 26 community development authorities, 23 drainage
    // boards, 1 and 5 metropolitan sewerage districts, 3 electric companies, and one each of the
    // three chapter 229 districts).
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['joint-fire-department', false],
      ['water-authority', false],
      ['elected-town-sanitary-district', true],
      ['town-sanitary-district', true],
      ['lake-district', true],
      ['housing-authority', false],
      ['community-development-authority', false],
      ['county-drainage-board', false],
      ['milwaukee-metropolitan-sewerage-district', false],
      ['metropolitan-sewerage-district', false],
      ['municipal-electric-company', false],
      ['professional-baseball-park-district', false],
      ['professional-football-stadium-district', false],
      ['exposition-district', false],
    ]);
    // Elected town sanitary districts and lake districts carry explicit office entries.
    expect(template.special_districts.map((b) => b.offices.map((o) => o.key))).toEqual([
      [],
      [],
      ['sanitary-district-commissioners', 'sanitary-district-commissioners-even'],
      [],
      ['lake-district-commissioners'],
      [],
      [],
      [],
      [],
      [],
      [],
      [],
      [],
      [],
    ]);
    const sanitaryBlock = template.special_districts.find(
      (b) => b.key === 'elected-town-sanitary-district',
    );
    expect(sanitaryBlock?.classifier.unit_keys).toHaveLength(34);
  });

  it('each saved unit expands to its offices', () => {
    // Sixteen special districts: two lake district boards, two sanitary district placeholders,
    // eleven appointed boards with no office, one unclassified placeholder.
    const all = [
      LAKE_WINDSOR,
      DUNKIRK_DAM,
      LEDGEVIEW_SANITARY,
      WRIGHTSTOWN_SANITARY,
      ...APPOINTED,
      WINDSOR_WATER_UTILITY,
    ];
    expect(all).toHaveLength(16);
    expect(all.map((key) => officesOf(run, key).length)).toEqual([
      1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
    ]);
  });

  it('a special district of each block gets its board: the lake districts', () => {
    // 33.28(2)(c): three commissioners elected at large; the title is the fragment's
    // '{jurisdiction} Elected Commissioners'; the board serves the whole district.
    expect(offices(LAKE_WINDSOR)).toEqual([
      [
        'Lake Windsor Protection and Rehabilitation District Elected Commissioners',
        'special-district-other',
        3,
        false,
        'county_approx:census:159646',
      ],
    ]);
    expect(offices(DUNKIRK_DAM)).toEqual([
      [
        'Dunkirk Dam Lake District Elected Commissioners',
        'special-district-other',
        3,
        false,
        'county_approx:census:218605',
      ],
    ]);
    const [board] = officesOf(run, LAKE_WINDSOR);
    expect(board?.body_size).toBeNull();
    expect(board?.partisan).toBe(false);
    expect(board?.term_years).toBe(3);
  });

  it('a town sanitary district takes the placeholder office', () => {
    // 60.74(1): the town board appoints the commissioners, provides for their election or sits as
    // the commission; with no office entry, PIPE-expand step 3 gives each district one placeholder.
    expect(offices(LEDGEVIEW_SANITARY)).toEqual(
      placeholder(LEDGEVIEW_SANITARY, 'Ledgeview Sanitary District 2'),
    );
    expect(offices(WRIGHTSTOWN_SANITARY)).toEqual(
      placeholder(WRIGHTSTOWN_SANITARY, 'Wrightstown Sanitary District 2'),
    );
  });

  it('an appointed district gets no office', () => {
    // Each block's board is appointed: by contract (66.0301, 66.0823, 66.0825), by the mayor
    // (66.1201, 66.1335, 200.23), by the circuit court (88.17), by county boards or executive
    // councils (200.09), or by state and local officers (229.66, 229.822, 229.42). The blocks are
    // `elected: false`, so no unit of them gets an office or a placeholder.
    for (const key of APPOINTED) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // A village water utility is neither a water authority nor a sanitary district by name: it
    // falls to PIPE-expand step 3.
    expect(offices(WINDSOR_WATER_UTILITY)).toEqual(
      placeholder(WINDSOR_WATER_UTILITY, 'Windsor Water Utility'),
    );
  });

  it('elections follow the schedules', () => {
    // The commissioners are elected at each district's annual meeting, on a date the district
    // schedules (33.30(1)): the schedule gives no contest, so no election row. Placeholders have
    // no schedule.
    for (const key of [
      LAKE_WINDSOR,
      DUNKIRK_DAM,
      LEDGEVIEW_SANITARY,
      WRIGHTSTOWN_SANITARY,
      ...APPOINTED,
      WINDSOR_WATER_UTILITY,
    ]) {
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
  });
});

// D-942: the statute pass on the merged folder with the registered module, over the same saved
// units. Every expected row is written by hand from subchapter IV of chapter 33 of the Wisconsin
// Statutes as the Legislative Reference Bureau publishes each section.
const MERGED = join(repoRoot(), 'data', 'templates', 'wi');
const STAT = 'https://docs.legis.wisconsin.gov/document/statutes/';

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string, quote: string];

/** The lake district commissioners' powers, in the fragment's order. */
const LAKE_POWERS: readonly PowerRow[] = [
  [
    'soil-water-conservation',
    3,
    `${STAT}33.29`,
    'Adopting and carrying out lake protection and rehabilitation plans and obtaining any necessary permits therefor;',
  ],
  [
    'property-tax-levy',
    2,
    `${STAT}33.32`,
    'Special assessments for the purpose of carrying out district protection and rehabilitation projects, or for other lake management or sanitary service activities undertaken by the district, may be levied by the commissioners as an exercise of the district’s police powers in the following manner:',
  ],
];

describe('Wisconsin statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: wiRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 240_000);

  function commissionersEntry() {
    const found = merged.template.template.special_districts
      .flatMap((b) => b.offices)
      .filter((o) => o.key === 'lake-district-commissioners');
    const [entry] = found;
    if (entry === undefined || found.length !== 1) {
      throw new Error(`expected one lake district entry, got ${String(found.length)}`);
    }
    return entry;
  }

  function onlyOffice(jurisdictionKey: string) {
    const found = officesOf(merged, jurisdictionKey);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office for ${jurisdictionKey}, got ${String(found.length)}`);
    }
    return office;
  }

  function powerRows(jurisdictionKey: string): PowerRow[] {
    const slug = onlyOffice(jurisdictionKey).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url ?? '', p.quote ?? '']);
  }

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(MERGED);
    expect(text).toContain('Wis. Stat. 33.29(1)(d)');
    expect(merged.template.template.special_districts.map((b) => b.key)).toContain('lake-district');
  });

  it('statute powers carry their quotes', () => {
    // 33.29 (1) (d): the board adopts and carries out the lake protection and rehabilitation
    // plans, the district's conservation program (relevance 3). 33.32 (1): the commissioners levy
    // special assessments, but only for work the annual or a special meeting approved, and the
    // annual meeting itself votes the district's tax (33.30 (4) (a)): relevance 2.
    const entry = commissionersEntry();
    expect(
      entry.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.quote]),
    ).toEqual(LAKE_POWERS);
    expect(entry.powers.map((p) => p.citation)).toEqual([
      'Wis. Stat. 33.29(1)(d)',
      'Wis. Stat. 33.32(1)',
    ]);
    // Each lake district's board carries the same rows, quote and page included (the stage writes
    // them in power id order).
    const byPower = [...LAKE_POWERS].sort((a, b) => a[0].localeCompare(b[0]));
    for (const key of [LAKE_WINDSOR, DUNKIRK_DAM]) {
      expect(onlyOffice(key).office_type_id, key).toBe('special-district-other');
      expect(powerRows(key), key).toEqual(byPower);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    // `special-district-other` has no national default, so the placeholder of a town sanitary
    // district and of an unclassified district takes no power row, and the lake district rows are
    // only the statute's.
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect(defaults.has('special-district-other')).toBe(false);
    for (const key of [LEDGEVIEW_SANITARY, WRIGHTSTOWN_SANITARY, WINDSOR_WATER_UTILITY]) {
      expect(onlyOffice(key).placeholder, key).toBe(true);
      expect(powerRows(key), key).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // Wis. Stat. 33.28(2)(c) and 33.30(1): lake district annual meetings are scheduled between
    // May 22 and September 8 of the election year.
    expect(commissionersEntry().term_start?.value).toEqual({
      kind: 'window',
      not_before: { kind: 'fixed', month: 5, day: 22, year_offset: 0 },
      not_after: { kind: 'fixed', month: 9, day: 8, year_offset: 0 },
    });
    expect(commissionersEntry().term_start?.citation).toBe('Wis. Stat. 33.28(2)(c), 33.30(1)');
  });

  it('school and district pay and ceilings', () => {
    // 33.28 (5): expenses plus such compensation as the annual meeting establishes, with no amount
    // and no cap in the statute. The entry is local with no range, and no pay column of a lake
    // district board or of a placeholder is set.
    const entry = commissionersEntry();
    expect([entry.pay, entry.pay_range]).toEqual([{ local: true }, null]);
    for (const key of [
      LAKE_WINDSOR,
      DUNKIRK_DAM,
      LEDGEVIEW_SANITARY,
      WRIGHTSTOWN_SANITARY,
      WINDSOR_WATER_UTILITY,
    ]) {
      const office = onlyOffice(key);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        key,
      ).toEqual([null, null, null, null, null]);
    }
  });
});
