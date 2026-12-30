// Connecticut's special-districts fragment checked alone and expanded in process over saved special
// districts of the Capitol, South Central, Southeastern and Western planning regions (the kinds
// whose boards are appointed, the fire, taxing and other districts whose officers each special act
// or district sets, and a district the listing gives no function) with the family's own rules part,
// before the folder is the state (D-950, D-951). Every expected value below is worked by hand from
// the fragment, the saved listing rows and the part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ctRules } from '@citizenrun/rules/states/ct';
import { ctSpecialDistrictsPart } from '@citizenrun/rules/states/ct/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ct', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ct',
  'special-districts',
);

// Appointed boards: a block with `elected: false`, so no office.
const MDC = 'census:101762'; // Special Act 75-73, § 2(a)
const HARTFORD_HOUSING = 'census:206207'; // Conn. Gen. Stat. § 8-41(a)
const NEW_HAVEN_HOUSING = 'census:144218';
const CHARTER_OAK = 'census:144107'; // the Housing Authority of the City of Stamford
const GREATER_HARTFORD_TRANSIT = 'census:144174'; // § 7-273c
const GREATER_NEW_HAVEN_TRANSIT = 'census:144239';
const NORWALK_TRANSIT = 'census:204166';
const CMEEC = 'census:144256'; // § 7-233c(a)
const TWEED = 'census:213789'; // § 15-120i(b)
// No block: districts whose officers each special act, charter, ordinance or agreement sets, or
// whose enabling act was not read, and a district with no listing function.
const SIMSBURY_FD = 'census:101766';
const KENSINGTON_FD = 'census:101763';
const NOANK_FD = 'census:144246';
const SALMON_BROOK = 'census:101765';
const NORWALK_SECOND = 'census:144103';
const LANSDOWNE = 'census:124083';
const RWA = 'census:144233';
const GNH_WPCA = 'census:219595';
const SCRRRA = 'census:144251';
const HRRA = 'census:213155';
const MASHANTUCKET_HOUSING = 'census:144253';

let run: PilotRun;
let template: StateTemplate;
let scratch: string;

/**
 * The family's part with the ids of the stubbed sections (the fixture template's government type,
 * chambers, federal block and party committee) declared to answer nothing, so the lone fragment
 * validates; the family's own blocks name no id.
 */
function rulesWithStubs(entries: readonly { schedule: string; track_set: string }[]): StateRules {
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(entries.map((e) => e.schedule))],
    trackSets: [...new Set(entries.map((e) => e.track_set))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'CT',
    holidays: (year) => ({ state: 'CT', year, holidays: federalHolidays(year) }),
    parts: [ctSpecialDistrictsPart, stub],
  });
}

function stubbedEntries(t: StateTemplate): readonly { schedule: string; track_set: string }[] {
  return [
    ...t.government_types.flatMap((type) => type.offices),
    ...t.statewide,
    ...t.legislature,
    t.federal.us_house,
    t.federal.us_senate,
    ...t.party_committee.offices,
    { schedule: 'ct_muni_november', track_set: 'ct_muni_partisan' },
  ];
}

beforeAll(async () => {
  const fragment = await fragmentTemplateForTest(FRAGMENT);
  template = fragment.template;
  scratch = await mkdtemp(join(tmpdir(), 'ct-special-districts-'));
  const path = join(scratch, 'ct.yaml');
  await writeFile(path, fragment.text);
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(stubbedEntries(template)),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

type Row = [string, string, number, boolean, string];

/** A unit's offices: [title, office type, seats, placeholder, district key], by title. */
function offices(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function placeholder(jurisdictionKey: string, name: string): Row[] {
  return [[name, 'special-district-other', 1, true, `county_approx:${jurisdictionKey}`]];
}

function chapter105Board(jurisdictionKey: string, name: string): Row[] {
  return [[`${name} Board`, 'fire-district-board', 1, false, `county_approx:${jurisdictionKey}`]];
}

type SavedUnit = {
  readonly key: string;
  readonly kind: string;
  readonly name: string;
  readonly FUNCTION_NAME: string | null;
};

function expandUnit(unit: SavedUnit): ExpandUnit {
  return {
    key: unit.key,
    kind: 'special_district',
    name: unit.name,
    population: null,
    censusActive: true,
    timezone: null,
    unitTypeCode: null,
    functionName: unit.FUNCTION_NAME,
    schoolLevel: null,
    countyGeoid: null,
    placeGeoid: null,
    ownDistrictKey: `county_approx:${unit.key}`,
    exactViaKeys: [],
  };
}

describe('CT special-districts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'CT' })).toEqual({
      ok: true,
    });
  });

  it('the fragment blocks and the part schedules match', async () => {
    type Fragment = {
      special_districts: { key: string; elected: { value: boolean }; offices: unknown[] }[];
    };
    const fragment = parseYaml(
      await readFile(FRAGMENT, 'utf8'),
      'special-districts.yaml',
    ) as Fragment;
    // Five appointed blocks carry no offices; chapter 105 districts carry one elected board with
    // unknown seat count on the annual-meeting schedule; Norwalk 1st/3rd/6th and 2nd taxing
    // districts carry modeled Commissioner (6-year staggered) and Treasurer (2-year) boards.
    expect(
      fragment.special_districts.map((b) => [b.key, b.elected.value, b.offices.length]),
    ).toEqual([
      ['metropolitan-district', false, 0],
      ['housing-authority', false, 0],
      ['transit-district', false, 0],
      ['municipal-electric-energy-cooperative', false, 0],
      ['tweed-new-haven-airport-authority', false, 0],
      ['district-under-chapter-105', true, 1],
      ['windham-first-taxing-district', false, 0],
      ['willimantic-taxing-district', true, 1],
      ['norwalk-taxing-districts-three-commissioners', true, 2],
      ['norwalk-second-taxing-district', true, 2],
    ]);
    expect(ctSpecialDistrictsPart.schedules).toEqual(['ct_district_meeting']);
    expect(ctSpecialDistrictsPart.trackSets).toEqual(['ct_district_meeting']);
  });

  it('an appointed board gets no office', () => {
    for (const key of [
      MDC,
      HARTFORD_HOUSING,
      NEW_HAVEN_HOUSING,
      CHARTER_OAK,
      GREATER_HARTFORD_TRANSIT,
      GREATER_NEW_HAVEN_TRANSIT,
      NORWALK_TRANSIT,
      CMEEC,
      TWEED,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('a chapter 105 fire or taxing district gets a board with unknown seat count, and Norwalk 2nd gets modeled seats', () => {
    // Conn. Gen. Stat. § 7-327(a): chapter 105 districts elect officers at annual meetings with
    // locally variable board sizes (`seat_count_known: false`).
    for (const [key, name] of [
      [SIMSBURY_FD, 'Simsbury Fire District'],
      [KENSINGTON_FD, 'Kensington Fire District'],
      [NOANK_FD, 'Noank Fire District'],
      [SALMON_BROOK, 'Salmon Brook District'],
      [LANSDOWNE, 'Lansdowne Tax District'],
    ] as const) {
      expect(offices(key), name).toEqual(chapter105Board(key, name));
    }
    // Norwalk 2nd Taxing District: 6 staggered commissioners (6-year terms) + 1 treasurer (2-year term).
    expect(offices(NORWALK_SECOND)).toEqual([
      [
        'Norwalk 2ND Tax District Commissioner',
        'special-district-other',
        6,
        false,
        `county_approx:${NORWALK_SECOND}`,
      ],
      [
        'Norwalk 2ND Tax District Treasurer',
        'special-district-other',
        1,
        false,
        `county_approx:${NORWALK_SECOND}`,
      ],
    ]);
  });

  it('an unclassified special district gets a placeholder', () => {
    for (const [key, name] of [
      [RWA, 'South Central Connecticut Regional Water Authority'],
      [GNH_WPCA, 'Greater New Haven Regional Water Pollution Control Authority'],
      [SCRRRA, 'Southeastern Ct Regional Resource Recovery Authority'],
      [HRRA, 'Housatonic Resources Recovery Authority'],
      [MASHANTUCKET_HOUSING, 'Mashantucket Pequot Indian Housing Authority'],
    ] as const) {
      expect(offices(key), name).toEqual(placeholder(key, name));
    }
  });

  it('elections follow the schedules', () => {
    // Chapter 105 annual meetings are set in each district's bylaws (no statutory date) except
    // verified fixed-date districts such as Norwalk 2nd Tax District (odd-year November).
    const family = run.expand.offices.filter((o) => o.jurisdiction_key.startsWith('census:'));
    // Five saved units on chapter 105 boards (1 office each), Norwalk 2nd Tax District (2 offices),
    // five on placeholders, nine on appointed blocks.
    expect(family).toHaveLength(12);
    expect(family.filter((o) => !o.placeholder)).toHaveLength(7);
    expect(family.filter((o) => o.placeholder)).toHaveLength(5);
    for (const office of family) {
      if (office.jurisdiction_key === NORWALK_SECOND) {
        expect(
          electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
          office.title,
        ).toEqual([
          ['2027-11-02', 'general', null],
          ['2029-11-06', 'general', null],
        ]);
      } else {
        expect(electionsOf(run, office.slug), office.title).toEqual([]);
      }
    }
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check over every special district of stage 1 (the
    // compact fixture special-district-units.json): each unit is classified by a block, or no
    // block takes it and it gets PIPE-expand step 3's placeholder office; so no unit is left
    // without an office unless its block is `elected: false`.
    const saved = JSON.parse(
      await readFile(join(FIXTURE, 'special-district-units.json'), 'utf8'),
    ) as readonly SavedUnit[];
    expect(saved).toHaveLength(416);
    const counts = new Map<string, number>();
    let placeholders = 0;
    let uncovered = 0;
    for (const unit of saved) {
      expect(unit.kind).toBe('special_district');
      const match = matchUnit(expandUnit(unit), template);
      if (match.kind !== 'special_district') {
        placeholders += 1;
        continue;
      }
      const block = template.special_districts[match.index];
      if (block === undefined) {
        throw new Error(`no block ${String(match.index)}`);
      }
      counts.set(block.key, (counts.get(block.key) ?? 0) + 1);
      if (block.elected.value && block.offices.length === 0) {
        uncovered += 1;
      }
    }
    expect(Object.fromEntries(counts)).toEqual({
      'metropolitan-district': 1,
      'housing-authority': 103,
      'transit-district': 15,
      'municipal-electric-energy-cooperative': 1,
      'tweed-new-haven-airport-authority': 1,
      'district-under-chapter-105': 272,
      'windham-first-taxing-district': 1,
      'norwalk-taxing-districts-three-commissioners': 3,
      'norwalk-second-taxing-district': 1,
    });
    // 398 classified, 18 on the placeholder, 0 uncovered.
    expect(placeholders).toBe(18);
    expect(uncovered).toBe(0);
  });
});

describe('Connecticut statute pass, special-district', () => {
  // The merged folder with the registered module, over this family's saved units. Connecticut has
  // no special district whose board the voters elect under a statute that fixes it for the kind:
  // the five blocks are appointed boards, and a fire, sewer, lighting, beach or taxing district
  // keeps the organization its own act gave it (Conn. Gen. Stat. § 7-324), fixes its officers'
  // compensation by its own ordinance (§ 7-328(a)) and stays on the placeholder. So no entry of
  // this family's types exists to carry a statute power, a term start, statute pay or a maximum,
  // and the pass's cases assert that.
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ct');
  const FAMILY_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES['special-districts']);
  const CHAPTER_105 = [SIMSBURY_FD, KENSINGTON_FD, NOANK_FD, SALMON_BROOK, LANSDOWNE];
  const PLACEHOLDERS = [RWA, GNH_WPCA, SCRRRA, HRRA, MASHANTUCKET_HOUSING];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: ctRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('chapter 105 and Norwalk taxing district blocks are elected and carry no statute pay or powers', () => {
    const t = merged.template.template;
    expect(t.special_districts.map((b) => [b.key, b.elected.value, b.offices.length])).toEqual([
      ['metropolitan-district', false, 0],
      ['housing-authority', false, 0],
      ['transit-district', false, 0],
      ['municipal-electric-energy-cooperative', false, 0],
      ['tweed-new-haven-airport-authority', false, 0],
      ['district-under-chapter-105', true, 1],
      ['windham-first-taxing-district', false, 0],
      ['willimantic-taxing-district', true, 1],
      ['norwalk-taxing-districts-three-commissioners', true, 2],
      ['norwalk-second-taxing-district', true, 2],
    ]);
    expect(t.special_districts.map((b) => b.elected.citation)).toEqual([
      'Special Act 75-73, § 2(a), as amended by Special Act 14-21, § 4',
      'Conn. Gen. Stat. § 8-41(a)',
      'Conn. Gen. Stat. § 7-273c',
      'Conn. Gen. Stat. § 7-233c(a)',
      'Conn. Gen. Stat. § 15-120i(b)',
      'C.G.S. 7-327(a) (some property owners may vote, 7-6)',
      'Town of Windham Charter, First Taxing District',
      'Town of Windham Charter, Willimantic Taxing District',
      'Conn. Gen. Stat. § 9-164(a)(1)(A)',
      'Conn. Gen. Stat. § 9-164(a)(1)(A)',
    ]);
    expect(
      templateOfficeEntries(t)
        .filter((e) => FAMILY_TYPES.has(e.entry.office_type))
        .map((e) => e.path),
    ).toEqual([
      'special_districts.5.offices.0',
      'special_districts.7.offices.0',
      'special_districts.8.offices.0',
      'special_districts.8.offices.1',
      'special_districts.9.offices.0',
      'special_districts.9.offices.1',
    ]);
  });

  it('the appointed boards carry no office, powers, pay or maximum on the merged folder', () => {
    for (const key of [
      MDC,
      HARTFORD_HOUSING,
      NEW_HAVEN_HOUSING,
      CHARTER_OAK,
      GREATER_HARTFORD_TRANSIT,
      GREATER_NEW_HAVEN_TRANSIT,
      NORWALK_TRANSIT,
      CMEEC,
      TWEED,
    ]) {
      expect(officesOf(merged, key), key).toEqual([]);
    }
  });

  it('chapter 105 and placeholder districts keep no statute power, pay or maximum', async () => {
    // Neither fire-district-board nor special-district-other has a row in
    // data/relevance-defaults.yaml, so neither carries office_powers rows without statute quotes.
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect(defaults.has('special-district-other')).toBe(false);
    expect(defaults.has('fire-district-board')).toBe(false);
    for (const key of CHAPTER_105) {
      const found = officesOf(merged, key);
      expect(
        found.map((o) => [
          o.office_type_id,
          o.placeholder,
          o.pay_kind,
          o.pay_amount_cents,
          o.pay_period,
          o.pay_max_cents,
          o.pay_max_period,
        ]),
        key,
      ).toEqual([['fire-district-board', false, null, null, null, null, null]]);
      const slugs = new Set(found.map((o) => o.slug));
      expect(
        merged.expand.officePowers.filter((p) => slugs.has(p.office_key)),
        key,
      ).toEqual([]);
    }
    for (const key of PLACEHOLDERS) {
      const found = officesOf(merged, key);
      expect(
        found.map((o) => [
          o.office_type_id,
          o.placeholder,
          o.pay_kind,
          o.pay_amount_cents,
          o.pay_period,
          o.pay_max_cents,
          o.pay_max_period,
        ]),
        key,
      ).toEqual([['special-district-other', true, null, null, null, null, null]]);
      const slugs = new Set(found.map((o) => o.slug));
      expect(
        merged.expand.officePowers.filter((p) => slugs.has(p.office_key)),
        key,
      ).toEqual([]);
    }
  });

  it('no office of a special-district type on the saved units carries statute powers or pay', () => {
    const family = merged.expand.offices.filter((o) => FAMILY_TYPES.has(o.office_type_id));
    const byKey = (a: string, b: string): number => a.localeCompare(b);
    expect(family.map((o) => o.jurisdiction_key).sort(byKey)).toEqual(
      [...CHAPTER_105, NORWALK_SECOND, NORWALK_SECOND, ...PLACEHOLDERS].sort(byKey),
    );
    expect(
      family
        .filter((o) => !o.placeholder)
        .map((o) => o.jurisdiction_key)
        .sort(byKey),
    ).toEqual([...CHAPTER_105, NORWALK_SECOND, NORWALK_SECOND].sort(byKey));
    expect(
      family
        .filter((o) => o.placeholder)
        .map((o) => o.jurisdiction_key)
        .sort(byKey),
    ).toEqual([...PLACEHOLDERS].sort(byKey));
    const slugs = new Set(family.map((o) => o.slug));
    expect(merged.expand.officePowers.filter((p) => slugs.has(p.office_key))).toEqual([]);
  });
});
