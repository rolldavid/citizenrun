// Georgia's special-district fragment checked alone and expanded in process over saved special
// districts (two of the soil and water conservation districts written county by county, one one-
// county and one Columbia County district whose elected seats no source counts, and five that no
// block classifies) with the family's own rules part, before the folder is the state (D-950).
// Every expected value below is worked by hand from the fragment and the saved listing rows; the
// test asserts on this family's units only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { gaRules } from '@citizenrun/rules/states/ga';
import { gaSpecialDistrictsPart } from '@citizenrun/rules/states/ga/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ga', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ga',
  'special-districts',
);

// One saved unit of each kind of block of the fragment.
const ALTAMAHA = 'census:144715'; // 88 - SOIL AND WATER CONSERVATION, five counties
const FLINT_RIVER = 'census:144790'; // 99 - OTHER MULTI-FUNCTION DISTRICTS, nine counties
const DEKALB_SWCD = 'census:124561'; // 88, a one-county district
const COLUMBIA_SWCD = 'census:144774'; // 97 - NATURAL RESOURCES AND WATER SUPPLY, one county
// And five that no block classifies, one of them inactive.
const DEKALB_HOSPITAL = 'census:144785'; // 40 - HOSPITALS
const DEKALB_HOUSING = 'census:102282'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT
const ASSEMBLY_CID = 'census:249081'; // 99, a community improvement district
const SOUTHEAST_DEVELOPMENT = 'census:198334'; // 99, a regional development authority
const SOUTHWEST_JDA = 'census:198375'; // 99, inactive in the listing

const ALTAMAHA_COUNTIES = ['Appling', 'Bacon', 'Coffee', 'Jeff Davis', 'Telfair'];
const FLINT_RIVER_COUNTIES = [
  'Baker',
  'Calhoun',
  'Decatur',
  'Dougherty',
  'Early',
  'Grady',
  'Miller',
  'Mitchell',
  'Seminole',
];

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(gaSpecialDistrictsPart.schedules);
  const trackSets = new Set(gaSpecialDistrictsPart.trackSets);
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
    state: 'GA',
    holidays: (year) => ({ state: 'GA', year, holidays: federalHolidays(year) }),
    parts: [gaSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'ga-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'ga.yaml');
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
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => a[0].localeCompare(b[0]));
}

function supervisors(key: string, name: string, counties: readonly string[]): Row[] {
  return counties.map((county): Row => [
    `${name} Supervisor, ${county} County`,
    'soil-water-conservation-board',
    1,
    false,
    `county_approx:${key}`,
  ]);
}

function placeholder(key: string, title: string): Row[] {
  return [[title, 'special-district-other', 1, true, `county_approx:${key}`]];
}

describe('Georgia special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'GA' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...gaSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...gaSpecialDistrictsPart.trackSets,
    ]);
    // Twenty-two multi-county districts with one elected supervisor per county (139 entries),
    // two one- and two-county district blocks with unknown seat count, one Jackson County fire
    // advisory board block, and three appointed authority blocks.
    expect(template.special_districts).toHaveLength(28);
    expect(entries).toHaveLength(142);
    expect(template.special_districts.filter((b) => b.elected.value)).toHaveLength(25);
    expect(template.special_districts.filter((b) => !b.elected.value).map((b) => b.key)).toEqual([
      'housing-authority',
      'hospital-authority',
      'development-authority',
    ]);
    const fixedEntries = entries.filter((e) => e.seat_count_known !== false);
    const unknownSeatEntries = entries.filter((e) => e.seat_count_known === false);
    expect(fixedEntries).toHaveLength(140);
    expect(unknownSeatEntries).toHaveLength(2);
    const swcdFixedEntries = fixedEntries.filter(
      (e) => e.key !== 'jackson-county-fire-advisory-board-posts',
    );
    expect(swcdFixedEntries).toHaveLength(139);
    for (const entry of swcdFixedEntries) {
      expect(entry.office_type).toBe('soil-water-conservation-board');
      expect(entry.seats.count?.value).toBe(1);
      expect(entry.term_years?.value).toBe(4);
      expect(entry.partisan?.value).toBe(false);
      expect(entry.elected_in_part?.value).toBe(true);
      expect(entry.stagger).toEqual([]);
    }
    const fireEntry = fixedEntries.find(
      (e) => e.key === 'jackson-county-fire-advisory-board-posts',
    );
    expect(fireEntry?.office_type).toBe('fire-district-board');
    expect(fireEntry?.seats.count?.value).toBe(5);
    expect(fireEntry?.term_years?.value).toBe(4);
    expect(fireEntry?.partisan?.value).toBe(false);
    for (const entry of unknownSeatEntries) {
      expect(entry.office_type).toBe('soil-water-conservation-board');
      expect(entry.seats.count).toBeNull();
      expect(entry.stagger).toEqual([]);
    }
  });

  it('each saved unit expands to its offices: a district written county by county', () => {
    expect(offices(ALTAMAHA)).toEqual(
      supervisors(ALTAMAHA, 'Altamaha Soil and Water Conservation District', ALTAMAHA_COUNTIES),
    );
    expect(offices(FLINT_RIVER)).toEqual(
      supervisors(
        FLINT_RIVER,
        'Flint River Soil and Water Conservation District',
        FLINT_RIVER_COUNTIES,
      ),
    );
    // Elected in part at each even-year election (D-993 item 1): no seat count is up yet.
    for (const office of [...officesOf(run, ALTAMAHA), ...officesOf(run, FLINT_RIVER)]) {
      expect(office.seats_up_next, office.title).toBeNull();
    }
  });

  it('a one-county district whose elected seats no source counts gets a board with unknown seat count', () => {
    expect(offices(DEKALB_SWCD)).toEqual([
      [
        'Dekalb County Soil and Water Conservation District Board',
        'soil-water-conservation-board',
        1,
        false,
        `county_approx:${DEKALB_SWCD}`,
      ],
    ]);
    expect(offices(COLUMBIA_SWCD)).toEqual([
      [
        'Columbia County Conservation District Board',
        'soil-water-conservation-board',
        1,
        false,
        `county_approx:${COLUMBIA_SWCD}`,
      ],
    ]);
  });

  it('appointed authorities get no office and an unclassified special district gets a placeholder', () => {
    expect(offices(DEKALB_HOSPITAL)).toEqual([]);
    expect(offices(DEKALB_HOUSING)).toEqual([]);
    expect(offices(SOUTHEAST_DEVELOPMENT)).toEqual([]);
    expect(offices(ASSEMBLY_CID)).toEqual(
      placeholder(ASSEMBLY_CID, 'Assembly Community Improvement District'),
    );
    // An inactive unit is skipped.
    expect(offices(SOUTHWEST_JDA)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // From 2026-01-15, the window runs back 400 days (to 2024-12-11) and ahead 1,095 days (to
    // 2029-01-14): the November elections of 2026 and 2028.
    for (const office of [
      ...officesOf(run, ALTAMAHA),
      ...officesOf(run, FLINT_RIVER),
      ...officesOf(run, DEKALB_SWCD),
      ...officesOf(run, COLUMBIA_SWCD),
    ]) {
      expect(
        electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
        office.title,
      ).toEqual([
        ['2026-11-03', 'general', null],
        ['2028-11-07', 'general', null],
      ]);
    }
    for (const key of [DEKALB_HOSPITAL, DEKALB_HOUSING, ASSEMBLY_CID, SOUTHEAST_DEVELOPMENT]) {
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
  });

  it('the petition track of the 2026 election', () => {
    const [office] = officesOf(run, FLINT_RIVER);
    const [election] = electionsOf(run, office?.slug ?? '');
    const tracks = run.deadlines.tracks.filter((t) => t.election_key === election?.source_key);
    expect(
      tracks.map((t) => [t.track, t.closes_on, t.closes_time, t.petition_due, t.signatures]),
    ).toEqual([['nonpartisan', '2026-03-06', '12:00', '2026-03-06', 25]]);
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/ga), expanded with the
// registered Georgia module over this family's saved units. The Code is read in the Legislative
// Counsel's copy of Titles 1 to 3 that Public.Resource.Org publishes; every expected value is
// written by hand from the fragment's cited sections.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ga');
const OCGA_V3 = 'https://archive.org/download/gov.ga.ocga.2024/T01-T03%20%28V3%29%202019.txt';

// An office's power rows, compared sorted by power id.
type PowerRow = [string, number, string | null, string | null];

const SUPERVISOR_POWERS: readonly PowerRow[] = [
  [
    'public-employee-bargaining',
    2,
    'With the approval of the commission they may employ additional employees and agents, permanent and temporary, as they may require and may determine their qualifications, duties, and compensation.',
    OCGA_V3,
  ],
  [
    'soil-water-conservation',
    2,
    'To develop comprehensive plans for the conservation of soil resources and for the control and prevention of soil erosion within the district',
    OCGA_V3,
  ],
];

type PayRow = [string | null, number | null, string | null, number | null, string | null];

describe('Georgia statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: gaRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function powersOf(jurisdictionKey: string): PowerRow[][] {
    return officesOf(merged, jurisdictionKey).map((office) =>
      merged.expand.officePowers
        .filter((p) => p.office_key === office.slug)
        .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
        .sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)),
    );
  }

  function payOf(jurisdictionKey: string): PayRow[] {
    return officesOf(merged, jurisdictionKey).map((office): PayRow => [
      office.pay_kind,
      office.pay_amount_cents,
      office.pay_period,
      office.pay_max_cents,
      office.pay_max_period,
    ]);
  }

  function supervisorEntries() {
    return merged.template.template.special_districts
      .flatMap((b) => b.offices)
      .filter((o) => o.office_type === 'soil-water-conservation-board');
  }

  function fixedSupervisorEntries() {
    return supervisorEntries().filter((o) => o.seat_count_known !== false);
  }

  function unknownSeatBoardEntries() {
    return supervisorEntries().filter((o) => o.seat_count_known === false);
  }

  it('statute powers carry their quotes', () => {
    // 2-6-33(8) and 2-6-32(a): the supervisors' list replaces the type's default, which it carries
    // (soil-water-conservation) with its quote. Every power of 2-6-33 waits for the commission's
    // written approval of the district's program, and hiring for its approval, so both are shared
    // (2). Altamaha serves five counties, Flint River nine.
    expect(powersOf(ALTAMAHA)).toEqual(ALTAMAHA_COUNTIES.map(() => SUPERVISOR_POWERS));
    expect(powersOf(FLINT_RIVER)).toEqual(FLINT_RIVER_COUNTIES.map(() => SUPERVISOR_POWERS));
    // One-county districts carry no quoted powers on their `soil-water-conservation-board` office,
    // so they keep the type's unquoted national default.
    expect(powersOf(DEKALB_SWCD)).toEqual([[['soil-water-conservation', 3, null, null]]]);
    // Appointed hospital authorities get no office; an unclassified placeholder gets no power row.
    expect(powersOf(DEKALB_HOSPITAL)).toEqual([]);
    expect(powersOf(ASSEMBLY_CID)).toEqual([[]]);
    // Every fixed-count supervisor entry of the fragment carries the same two powers; the two
    // unknown-seat-count board entries carry none.
    const entries = fixedSupervisorEntries();
    expect(entries).toHaveLength(139);
    for (const entry of entries) {
      expect(
        entry.powers.map((p) => [p.power, p.relevance, p.citation]),
        entry.key,
      ).toEqual([
        ['soil-water-conservation', 2, 'O.C.G.A. § 2-6-33(8)'],
        ['public-employee-bargaining', 2, 'O.C.G.A. § 2-6-32(a)'],
      ]);
    }
    const unknown = unknownSeatBoardEntries();
    expect(unknown).toHaveLength(2);
    for (const entry of unknown) {
      expect(entry.powers, entry.key).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // 2-6-31(b)(1): elected at the general election before the terms expire, the successors "take
    // office the first day of January immediately following that election".
    const entries = fixedSupervisorEntries();
    expect(entries).toHaveLength(139);
    for (const entry of entries) {
      expect(entry.term_start, entry.key).toEqual({
        value: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
        source_url: OCGA_V3,
        quote:
          'Successors to elected supervisors shall be elected at the general election immediately preceding the expiration of terms and shall take office the first day of January immediately following that election.',
        citation: 'O.C.G.A. § 2-6-31(b)(1)',
      });
    }
    for (const entry of unknownSeatBoardEntries()) {
      expect(entry.term_start?.value, entry.key).toEqual({
        month: 1,
        day: 1,
        nth_weekday: null,
        year_offset: 1,
      });
    }
    const rule = entries[0]?.term_start?.value;
    expect(rule).toBeDefined();
    if (rule) {
      expect(termStartDate(rule, 2026)).toBe('2027-01-01');
      expect(termStartDate(rule, 2028)).toBe('2029-01-01');
    }
  });

  it('school and district pay and ceilings', () => {
    // Georgia Soil and Water Conservation Commission Election FAQ Sheet (under O.C.G.A.
    // § 2-6-31): district supervisors are unpaid state officials, with no statutory ceiling.
    expect(payOf(ALTAMAHA)).toEqual(
      ALTAMAHA_COUNTIES.map((): PayRow => ['none', 0, 'year', null, null]),
    );
    expect(payOf(FLINT_RIVER)).toEqual(
      FLINT_RIVER_COUNTIES.map((): PayRow => ['none', 0, 'year', null, null]),
    );
    for (const entry of fixedSupervisorEntries()) {
      expect(entry.pay, entry.key).toMatchObject({
        kind: 'none',
        amount_cents: 0,
        period: 'year',
        source_url: 'https://gaswcc.georgia.gov/document/document/election-faq-sheet/download',
        citation:
          'Georgia Soil and Water Conservation Commission, Election FAQ Sheet (under O.C.G.A. § 2-6-31)',
      });
    }
    for (const entry of unknownSeatBoardEntries()) {
      expect(entry.pay, entry.key).toBeNull();
    }
  });
});
