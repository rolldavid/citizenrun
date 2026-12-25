// Massachusetts's special-district fragment checked alone and expanded in process over saved special
// districts (each block of the fragment, and the kinds no block classifies: housing authorities of
// towns with a city form of government and regional ones, fire and water districts created by
// their own acts, and bodies whose enabling act was not read) with the family's own rules part,
// before the folder is the state (D-950, D-951). Every expected value below is worked by hand from
// the fragment, the saved listing rows and the part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { maRules } from '@citizenrun/rules/states/ma';
import { maSpecialDistrictsPart } from '@citizenrun/rules/states/ma/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ma', 'special-districts.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ma');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ma',
  'special-districts',
);

// Town housing authorities: three members elected by the town (M.G.L. c. 121B, § 5).
const BEDFORD_HOUSING = 'census:149569';
const FALMOUTH_HOUSING = 'census:206613';
// Blocks with no public vote: city housing authorities (c. 121B, § 5), conservation district
// supervisors elected by land occupiers (c. 21, § 22), regional transit authority advisory boards
// (c. 161B, § 5), and a municipal lighting plant cooperative's directors elected by its members
// (c. 164, § 47C).
const CAMBRIDGE_HOUSING = 'census:128197';
const PITTSFIELD_HOUSING = 'census:206616';
const MIDDLESEX_CONSERVATION = 'census:128199';
const CAPE_COD_CONSERVATION = 'census:106183';
const CAPE_COD_TRANSIT = 'census:204632';
const LOWELL_TRANSIT = 'census:201910';
const BERKSHIRE_WIND = 'census:243431';
// No block: a town with a city form of government (whether c. 121B, § 5 treats it as a city or a
// town was not settled), and a regional housing authority (its act not read).
const BARNSTABLE_TOWN_HOUSING = 'census:201905';
const WATERTOWN_HOUSING = 'census:206634';
const BERKSHIRE_REGIONAL_HOUSING = 'census:149488';
// No block: fire districts choose a prudential committee whose size no general law fixes
// (c. 48, § 71), and water districts are created by their own acts (c. 40, § 1A).
const HYANNIS_FIRE = 'census:185847';
const BARNSTABLE_FIRE = 'census:128164';
const CHELMSFORD_WATER = 'census:106212';
// No block: a refuse district's committee is organized by its agreement (c. 40, § 44G), and bodies
// whose enabling act was not read.
const SOUTHERN_BERKSHIRE_WASTE = 'census:149489';
const WHITIN_RESERVOIR = 'census:237983';
const WOBURN_GOLF = 'census:204642';
const HOOSAC_LAKE = 'census:149490';

const tmpDirs: string[] = [];
let run: PilotRun;
let named: readonly { schedule: string; track_set: string }[];

/**
 * The family's part with the ids of the stubbed sections (the fixture template's county, township,
 * chambers, federal block and party committee) declared to answer nothing, so the lone fragment
 * validates; this family's offices name only the part's ids.
 */
function rulesWithStubs(entries: readonly { schedule: string; track_set: string }[]): StateRules {
  const own = new Set([...maSpecialDistrictsPart.schedules, ...maSpecialDistrictsPart.trackSets]);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(entries.map((e) => e.schedule))].filter((id) => !own.has(id)),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter((id) => !own.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'MA',
    holidays: (year) => ({ state: 'MA', year, holidays: federalHolidays(year) }),
    parts: [maSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'ma-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'ma.yaml');
  await writeFile(path, text);
  named = [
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

function placeholder(jurisdictionKey: string, name: string): Row[] {
  return [[name, 'special-district-other', 1, true, `county_approx:${jurisdictionKey}`]];
}

describe('MA special-districts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'MA' })).toEqual({
      ok: true,
    });
  });

  it('the fragment names exactly the part ids', async () => {
    type Fragment = { special_districts: { offices: { schedule: string; track_set: string }[] }[] };
    const fragment = parseYaml(
      await readFile(FRAGMENT, 'utf8'),
      'special-districts.yaml',
    ) as Fragment;
    const entries = fragment.special_districts.flatMap((block) => block.offices);
    expect([...new Set(entries.map((e) => e.schedule))]).toEqual([
      ...maSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((e) => e.track_set))]).toEqual([
      ...maSpecialDistrictsPart.trackSets,
    ]);
    // The stubbed sections name none of the family's ids.
    for (const id of [...maSpecialDistrictsPart.schedules, ...maSpecialDistrictsPart.trackSets]) {
      expect(named.some((e) => e.schedule === id || e.track_set === id)).toBe(false);
    }
  });

  it('each saved unit expands to its offices', () => {
    // Three members elected by the town, of a board of five, at large (M.G.L. c. 121B, § 5).
    expect(offices(BEDFORD_HOUSING)).toEqual([
      [
        'Bedford Housing Authority Member',
        'special-district-other',
        3,
        false,
        `county_approx:${BEDFORD_HOUSING}`,
      ],
    ]);
    expect(offices(FALMOUTH_HOUSING)).toEqual([
      [
        'Falmouth Housing Authority Member',
        'special-district-other',
        3,
        false,
        `county_approx:${FALMOUTH_HOUSING}`,
      ],
    ]);
  });

  it('a board with no public vote gets no office', () => {
    for (const key of [
      CAMBRIDGE_HOUSING,
      PITTSFIELD_HOUSING,
      MIDDLESEX_CONSERVATION,
      CAPE_COD_CONSERVATION,
      CAPE_COD_TRANSIT,
      LOWELL_TRANSIT,
      BERKSHIRE_WIND,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('a housing authority outside the town rule gets a board with unknown seat count', () => {
    for (const [key, name] of [
      [BARNSTABLE_TOWN_HOUSING, 'Barnstable Town Housing Authority'],
      [WATERTOWN_HOUSING, 'Watertown Housing Authority'],
      [BERKSHIRE_REGIONAL_HOUSING, 'Berkshire County Regional Housing Authority'],
    ] as const) {
      expect(offices(key), name).toEqual([
        [`${name} Board`, 'special-district-other', 1, false, `county_approx:${key}`],
      ]);
    }
  });

  it('a fire or water district gets a board with unknown seat count', () => {
    for (const [key, name] of [
      [HYANNIS_FIRE, 'Hyannis Fire District'],
      [BARNSTABLE_FIRE, 'Barnstable Fire District'],
      [CHELMSFORD_WATER, 'Chelmsford Water District'],
    ] as const) {
      expect(offices(key), name).toEqual([
        [`${name} Board`, 'fire-district-board', 1, false, `county_approx:${key}`],
      ]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    for (const [key, name] of [
      [SOUTHERN_BERKSHIRE_WASTE, 'Southern Berkshire Solid Waste Management District'],
      [WHITIN_RESERVOIR, 'Whitin Reservoir Watershed'],
      [WOBURN_GOLF, 'Woburn Golf and Ski Authority'],
      [HOOSAC_LAKE, 'Hoosac Lake Restoration and Preservation District'],
    ] as const) {
      expect(offices(key), name).toEqual(placeholder(key, name));
    }
  });

  it('elections follow the schedules', () => {
    // `ma_district_town_election` gives no contest: each town holds its annual election on a day
    // it sets (M.G.L. c. 39, § 9); a placeholder office has no schedule. So no office of this
    // family has an election.
    const keys = run.expand.offices
      .filter((o) => o.jurisdiction_key.startsWith('census:'))
      .map((o) => o.slug);
    // Two town housing authority boards, six boards with unknown seat count and four placeholders.
    expect(keys).toHaveLength(12);
    for (const slug of keys) {
      expect(electionsOf(run, slug), slug).toEqual([]);
    }
  });
});

// The statute pass on the merged template (D-942): the town housing authority members' powers from
// M.G.L. c. 121B, §§ 7, 11 and 32, and their compensation left to each authority by c. 121B, § 7.
// No section fixes a calendar day on which a member's term begins (c. 121B, § 5 counts five years
// from the predecessor's expiration, and each town sets its own election day), so no term-start
// case is written.
describe('Massachusetts statute pass, special-district', () => {
  const C121B = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleXVII/Chapter121B';
  const POWERS = [
    {
      power: 'rent-tenant-rules',
      relevance: 2,
      source_url: `${C121B}/Section32`,
      quote:
        'To this end, an authority shall fix the rents for dwelling units in its projects in accordance with regulations issued by the department',
      citation: 'M.G.L. c. 121B, § 32',
    },
    {
      power: 'public-employee-bargaining',
      relevance: 3,
      source_url: `${C121B}/Section7`,
      quote:
        'may employ counsel, an executive director who shall be ex officio secretary of the authority, a treasurer who may be a member of the authority and such other officers, agents and employees as it deems necessary or proper, and shall determine their qualifications, duties and compensation',
      citation: 'M.G.L. c. 121B, § 7',
    },
    {
      power: 'public-fund-investment',
      relevance: 3,
      source_url: `${C121B}/Section11`,
      quote:
        'To invest in securities legal for the investment of funds of savings banks any funds held by it and not required for immediate disbursement',
      citation: 'M.G.L. c. 121B, § 11(i)',
    },
  ];
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: maRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function membersEntry() {
    const block = merged.template.template.special_districts.find(
      (b) => b.key === 'town-housing-authority',
    );
    const entry = block?.offices.find((o) => o.key === 'town-housing-authority-members');
    if (entry === undefined) {
      throw new Error('no town-housing-authority-members entry in the merged template');
    }
    return entry;
  }

  function members(jurisdictionKey: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => !o.placeholder);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one housing authority board, got ${String(found.length)}`);
    }
    return office;
  }

  function powerRows(slug: string) {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url]);
  }

  it('statute powers carry their quotes', () => {
    expect(membersEntry().powers).toEqual(POWERS);
    for (const key of [BEDFORD_HOUSING, FALMOUTH_HOUSING]) {
      const board = members(key);
      expect(board.office_type_id, key).toBe('special-district-other');
      // The expansion writes one row a power id, in power id order.
      expect(powerRows(board.slug), key).toEqual(
        POWERS.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort((a, b) =>
          String(a[0]).localeCompare(String(b[0])),
        ),
      );
    }
  });

  it('a placeholder district carries no powers', () => {
    // Unclassified districts take the placeholder office: no statute was read for their boards,
    // and `special-district-other` has no national defaults.
    for (const key of [SOUTHERN_BERKSHIRE_WASTE, WHITIN_RESERVOIR, WOBURN_GOLF, HOOSAC_LAKE]) {
      const [office] = officesOf(merged, key);
      expect(office?.placeholder, key).toBe(true);
      expect(powerRows(office?.slug ?? ''), key).toEqual([]);
    }
    // Housing authorities outside the town rule and fire or water districts get non-placeholder
    // boards whose office types also carry no national defaults and no template powers yet.
    for (const key of [BARNSTABLE_TOWN_HOUSING, HYANNIS_FIRE, CHELMSFORD_WATER]) {
      const [office] = officesOf(merged, key);
      expect(office?.placeholder, key).toBe(false);
      expect(powerRows(office?.slug ?? ''), key).toEqual([]);
    }
  });

  it('school and district pay and ceilings', () => {
    // "A housing authority may compensate its members" (c. 121B, § 7) within the section's daily
    // and yearly caps: each authority sets the pay, so the entry is `{ local: true }` and no amount
    // is stored as pay (D-317). No section fixes when a term begins.
    expect(membersEntry().pay).toEqual({ local: true });
    expect(membersEntry().term_start).toBeNull();
    const board = members(BEDFORD_HOUSING);
    expect([
      board.pay_kind,
      board.pay_amount_cents,
      board.pay_period,
      board.pay_annual_cents,
    ]).toEqual([null, null, null, null]);
  });
});
