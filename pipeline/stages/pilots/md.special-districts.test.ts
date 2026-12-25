// Maryland's special-district fragment checked alone and expanded in process over saved special
// districts (one or two per block, and three that no block classifies) with the family's own rules
// part, before the folder is the state (D-950). Every expected value below is worked by hand from
// the fragment and the saved listing rows; the test asserts on this family's units only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mdRules } from '@citizenrun/rules/states/md';
import { mdSpecialDistrictsPart } from '@citizenrun/rules/states/md/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'md', 'special-districts.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'md');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'md',
  'special-districts',
);

// One or two saved units per block of the fragment.
const SINEPUXENT = 'census:211350'; // 51 - DRAINAGE (Worcester)
const GOODWILL_TAX_DITCH = 'census:192651'; // 88 - SOIL AND WATER CONSERVATION (Worcester)
const LOWER_TAYLORVILLE = 'census:195532'; // 51 - DRAINAGE (Worcester)
const WORCESTER_SOIL = 'census:149465'; // 88 - SOIL AND WATER CONSERVATION
const WICOMICO_SOIL = 'census:149453'; // 51 - DRAINAGE
const FRIENDSHIP_HEIGHTS = 'census:128082'; // 99 - OTHER MULTI-FUNCTION DISTRICTS (Montgomery)
const DRUMMOND = 'census:201894'; // 99 - OTHER MULTI-FUNCTION DISTRICTS (Montgomery)
const ROCKVILLE_HOUSING = 'census:149432'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT
const NORTHEAST_WASTE = 'census:106019'; // 81 - SOLID WASTE MANAGEMENT (Baltimore City)
// And three that no block classifies.
const OAKMONT = 'census:106034'; // 89 - OTHER SINGLE FUNCTION DISTRICTS (Montgomery)
const NASSAWANGO_DITCH = 'census:128095'; // 51 - DRAINAGE (Worcester)
const EASTERN_SHORE_LIBRARY = 'census:192650'; // 52 - LIBRARIES (Wicomico)

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(mdSpecialDistrictsPart.schedules);
  const trackSets = new Set(mdSpecialDistrictsPart.trackSets);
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
    state: 'MD',
    holidays: (year) => ({ state: 'MD', year, holidays: federalHolidays(year) }),
    parts: [mdSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'md-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'md.yaml');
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

function elections(jurisdictionKey: string): [string, string, string, string | null][] {
  return officesOf(run, jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string, string | null] => [
      o.title,
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

function placeholder(key: string, title: string): Row[] {
  return [[title, 'special-district-other', 1, true, `county_approx:${key}`]];
}

describe('Maryland special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'MD' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...mdSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...mdSpecialDistrictsPart.trackSets,
    ]);
  });

  it('blocks keep the order of D-321', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(
      template.special_districts.map((b): [string, boolean, number] => [
        b.key,
        b.elected.value,
        b.offices.length,
      ]),
    ).toEqual([
      ['public-drainage-association', false, 0],
      ['public-watershed-association', false, 0],
      ['soil-conservation-district', false, 0],
      ['village-of-friendship-heights', true, 1],
      ['village-of-drummond', true, 1],
      ['housing-authority', false, 0],
      ['northeast-maryland-waste-disposal-authority', false, 0],
      ['drainage-or-benefit-association', false, 0],
    ]);
  });

  it('each saved unit expands to its offices: a landowner-elected district gets none', () => {
    // Local Gov't 26-302(c)(1) and 25-302(c): the landowners elect the managers or directors. Both
    // blocks are `elected: false`, so neither a drainage association, a tax ditch nor a watershed
    // association gets an office or a placeholder, whichever listing function it carries.
    expect(offices(SINEPUXENT)).toEqual([]);
    expect(offices(GOODWILL_TAX_DITCH)).toEqual([]);
    expect(offices(LOWER_TAYLORVILLE)).toEqual([]);
  });

  it('each saved unit expands to its offices: an appointed board gets none', () => {
    // Agric. 8-302(c): soil conservation district supervisors are appointed (Wicomico's district is
    // listed under drainage, Worcester's under soil and water); Hous. & Cmty. Dev. 12-302(a): the
    // chief elected official appoints a housing authority's commissioners; Nat. Res. 3-903(b): the
    // Governor appoints the waste authority's members.
    expect(offices(WORCESTER_SOIL)).toEqual([]);
    expect(offices(WICOMICO_SOIL)).toEqual([]);
    expect(offices(ROCKVILLE_HOUSING)).toEqual([]);
    expect(offices(NORTHEAST_WASTE)).toEqual([]);
  });

  it('a special taxing district of each elected block gets its board', () => {
    // Montgomery County Code 66-4(a): seven members; 65-5: three committeemen. Neither district has
    // its own geometry, so each board stands on its county approximation.
    expect(offices(FRIENDSHIP_HEIGHTS)).toEqual([
      [
        'Friendship Heights Village Council',
        'special-district-other',
        7,
        false,
        `county_approx:${FRIENDSHIP_HEIGHTS}`,
      ],
    ]);
    expect(offices(DRUMMOND)).toEqual([
      [
        "Drummond Citizens' Committee",
        'special-district-other',
        3,
        false,
        `county_approx:${DRUMMOND}`,
      ],
    ]);
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(OAKMONT)).toEqual(placeholder(OAKMONT, 'Oakmont Special Taxing District'));
    expect(offices(NASSAWANGO_DITCH)).toEqual(placeholder(NASSAWANGO_DITCH, 'Nassawango Ditch'));
    expect(offices(EASTERN_SHORE_LIBRARY)).toEqual(
      placeholder(EASTERN_SHORE_LIBRARY, 'Eastern Shore Regional Library'),
    );
  });

  it('elections follow the schedules', () => {
    // From 2026-01-15, the elections of 2025 to 2028: Friendship Heights on the second Monday in May
    // of odd years (2025-05-12, 2027-05-10); Drummond on the first Monday in May of each year
    // (2025-05-05, 2026-05-04, 2027-05-03, 2028-05-01). One general election each, with no party.
    expect(elections(FRIENDSHIP_HEIGHTS)).toEqual(ELECTIONS_FRIENDSHIP_HEIGHTS);
    expect(elections(DRUMMOND)).toEqual(ELECTIONS_DRUMMOND);
    for (const key of [
      SINEPUXENT,
      GOODWILL_TAX_DITCH,
      LOWER_TAYLORVILLE,
      WORCESTER_SOIL,
      WICOMICO_SOIL,
      ROCKVILLE_HOUSING,
      NORTHEAST_WASTE,
      OAKMONT,
      NASSAWANGO_DITCH,
      EASTERN_SHORE_LIBRARY,
    ]) {
      expect(elections(key), key).toEqual([]);
    }
  });
});

const ELECTIONS_FRIENDSHIP_HEIGHTS: [string, string, string, string | null][] = [
  ['Friendship Heights Village Council', '2025-05-12', 'general', null],
  ['Friendship Heights Village Council', '2027-05-10', 'general', null],
];
const ELECTIONS_DRUMMOND: [string, string, string, string | null][] = [
  ["Drummond Citizens' Committee", '2025-05-05', 'general', null],
  ["Drummond Citizens' Committee", '2026-05-04', 'general', null],
  ["Drummond Citizens' Committee", '2027-05-03', 'general', null],
  ["Drummond Citizens' Committee", '2028-05-01', 'general', null],
];

// The statute pass on the merged template (D-942): the powers of the two elected special taxing
// district boards from their own chapters of the Montgomery County Code (ch. 66, Friendship Heights;
// ch. 65, Drummond), on each village's copy. Neither chapter fixes the day a term begins (members
// qualify by the fourth Monday in May, § 66-4(a), or within twenty days, § 65-5) nor says what a
// member is paid, so both stay null and the family's offices carry no pay columns.
describe('Maryland statute pass, special-district', () => {
  const FH_CODE =
    'https://friendshipheightsmd.gov/wp-content/uploads/2026/04/montgomerycounty-md-1.pdf';
  const DRUMMOND_CODE =
    'https://drummondmd.gov/wp-content/uploads/2024/10/montgomerycounty-md-1.pdf';
  const FH_POWERS = [
    {
      power: 'property-tax-levy',
      relevance: 2,
      source_url: FH_CODE,
      quote:
        'the rate, not less than four cents ($0.04) nor more than twenty cents ($0.20) on each one hundred dollars ($100.00) of the assessable value of the real property other than operating real property of a public utility and not less than ten cents ($0.10) nor more than fifty cents ($0.50) on each one hundred dollars ($100.00) of the assessable value of personal property and operating real property of a public utility in the villages, which is specified to it on or before June 1 by the village council after public hearing held thereon by the village council',
      citation: 'Montgomery County Code § 66-2',
    },
    {
      power: 'local-transport-funding',
      relevance: 2,
      source_url: FH_CODE,
      quote:
        'The "Friendship Heights Village Council" may pave, grade, macadamize or otherwise improve the streets, roads, lanes, or sidewalks within the taxable area.',
      citation: 'Montgomery County Code § 66-9(b)',
    },
    {
      power: 'building-energy-codes',
      relevance: 2,
      source_url: FH_CODE,
      quote:
        'The "Friendship Heights Village Council," subject to the approval of the county council, may adopt regulations with respect to dumping of garbage, sanitation, erection of buildings, care of property',
      citation: 'Montgomery County Code § 66-7',
    },
    {
      power: 'poll-worker-appointments',
      relevance: 3,
      source_url: FH_CODE,
      quote:
        'the election shall be conducted by at least four (4) judges of election and at least four (4) clerks, and whatever assistant judges and clerks as may be necessary, to be appointed by the village council',
      citation: 'Montgomery County Code § 66-4(d)',
    },
    {
      power: 'public-fund-investment',
      relevance: 3,
      source_url: FH_CODE,
      quote:
        'shall deposit all funds coming into his hands, as such, in whatever depositary or depositaries as directed by the majority vote of the village council',
      citation: 'Montgomery County Code § 66-12',
    },
  ];
  const DRUMMOND_POWERS = [
    {
      power: 'property-tax-levy',
      relevance: 2,
      source_url: DRUMMOND_CODE,
      quote:
        'the amount of said reduction to be determined by the said committee and specified in the said notification to the county council; and upon receipt of such notification, the board of county council of Montgomery County is authorized, empowered and directed to make a levy less than the said fourteen cents ($0.14) or thirty-five cents ($0.35) in the amount determined and specified by the said committee',
      citation: 'Montgomery County Code § 65-4',
    },
    {
      power: 'local-transport-funding',
      relevance: 2,
      source_url: DRUMMOND_CODE,
      quote:
        "Said Drummond Citizens' Committee is empowered to grade, pave, macadamize or otherwise improve any existing street, road or lane, or any street, road or lane which has been or may be acquired and opened for public use, and to lay sidewalks and curbs thereon",
      citation: 'Montgomery County Code § 65-6(a)',
    },
    {
      power: 'building-energy-codes',
      relevance: 2,
      source_url: DRUMMOND_CODE,
      quote:
        'for enforcing such building, sanitary and other regulations as said committee, subject to the approval of the county council may prescribe for said village, or for any part thereof',
      citation: 'Montgomery County Code § 65-3',
    },
    {
      power: 'poll-worker-appointments',
      relevance: 3,
      source_url: DRUMMOND_CODE,
      quote:
        'said elections shall be conducted by three (3) judges of election and two (2) clerks, to be appointed by said committee',
      citation: 'Montgomery County Code § 65-5',
    },
    {
      power: 'public-fund-investment',
      relevance: 3,
      source_url: DRUMMOND_CODE,
      quote:
        'shall deposit all funds coming into his hands, as such, in depositary or depositaries as may be designated by the majority vote of the said committee',
      citation: 'Montgomery County Code § 65-11',
    },
  ];
  const BOARDS = [
    ['village-of-friendship-heights', 'friendship-heights-village-council', FRIENDSHIP_HEIGHTS],
    ['village-of-drummond', 'drummond-citizens-committee', DRUMMOND],
  ] as const;
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: mdRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function entry(blockKey: string, officeKey: string) {
    const block = merged.template.template.special_districts.find((b) => b.key === blockKey);
    const found = block?.offices.find((o) => o.key === officeKey);
    if (found === undefined) {
      throw new Error(`no ${officeKey} entry in the merged template`);
    }
    return found;
  }

  function board(jurisdictionKey: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => !o.placeholder);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one elected board, got ${String(found.length)}`);
    }
    return office;
  }

  function powerRows(slug: string) {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url]);
  }

  /** The expansion writes one row a power id, in power id order. */
  function expectedRows(powers: typeof FH_POWERS) {
    return powers
      .map((p) => [p.power, p.relevance, p.quote, p.source_url])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  }

  it('statute powers carry their quotes', () => {
    expect(entry(BOARDS[0][0], BOARDS[0][1]).powers).toEqual(FH_POWERS);
    expect(entry(BOARDS[1][0], BOARDS[1][1]).powers).toEqual(DRUMMOND_POWERS);
    const fh = board(FRIENDSHIP_HEIGHTS);
    expect([fh.title, fh.office_type_id]).toEqual([
      'Friendship Heights Village Council',
      'special-district-other',
    ]);
    expect(powerRows(fh.slug)).toEqual(expectedRows(FH_POWERS));
    const drummond = board(DRUMMOND);
    expect([drummond.title, drummond.office_type_id]).toEqual([
      "Drummond Citizens' Committee",
      'special-district-other',
    ]);
    expect(powerRows(drummond.slug)).toEqual(expectedRows(DRUMMOND_POWERS));
  });

  it('a placeholder district carries no powers', () => {
    // Districts no block classifies take the placeholder office: no chapter was read for them, and
    // `special-district-other` has no national defaults (D-319).
    for (const key of [OAKMONT, NASSAWANGO_DITCH, EASTERN_SHORE_LIBRARY]) {
      const [office] = officesOf(merged, key);
      expect(office?.placeholder, key).toBe(true);
      expect(powerRows(office?.slug ?? ''), key).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // §§ 66-4(a) and 65-5 fix when members qualify, not the day a term begins: no term start.
    for (const [blockKey, officeKey] of BOARDS) {
      expect(entry(blockKey, officeKey).term_start, officeKey).toBeNull();
    }
  });

  it('school and district pay and ceilings', () => {
    // Neither chapter sets a member's pay or a ceiling (the election judges' pay of §§ 66-4(d) and
    // 65-5 is not the board's), so each board entry is marked local (`{ local: true }`) and the
    // expanded offices carry no pay columns.
    for (const [blockKey, officeKey, unit] of BOARDS) {
      expect(entry(blockKey, officeKey).pay, officeKey).toEqual({ local: true });
      expect(entry(blockKey, officeKey).pay_range, officeKey).toBeNull();
      const office = board(unit);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_annual_cents,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        officeKey,
      ).toEqual([null, null, null, null, null, null]);
    }
  });
});
