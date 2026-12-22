// Delaware's special-districts fragment checked alone and expanded in process over saved special
// districts of the three counties (a unit of every block: the water and sewer authority, tax
// ditches, district libraries, housing authorities, the park district, the municipal electric
// company and the Delaware River and Bay Authority) with the family's own rules part, before the
// folder is the state (D-950, D-951). Every expected value below is worked by hand from the
// fragment, the saved listing rows and the part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { deRules } from '@citizenrun/rules/states/de';
import { deSpecialDistrictsPart } from '@citizenrun/rules/states/de/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'de', 'special-districts.yaml');
const MERGED = join(repoRoot(), 'data', 'templates', 'de');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'de',
  'special-districts',
);

// The one elected board: 9 Del. C. ch. 7.
const PARK = 'census:144355';
// Appointed or landowner-chosen boards: a block with `elected: false`, so no office.
const CAMDEN_WYOMING = 'census:192450'; // 16 Del. C. § 1405(a)(2)
const ANDREWSVILLE_DITCH = 'census:124170'; // 7 Del. C. § 4154 (Kent)
const ALBAN_PARK_DITCH = 'census:144344'; // (New Castle)
const ADAMSVILLE_DITCH = 'census:144385'; // (Sussex)
const GEORGETOWN_LIBRARY = 'census:137728'; // 14 Del. C. § 7102
const NEW_CASTLE_LIBRARY = 'census:137725';
const MILFORD_LIBRARY = 'census:144369';
const DOVER_HOUSING = 'census:144318'; // 31 Del. C. § 4303
const NCC_HOUSING = 'census:237969';
const NEWARK_HOUSING = 'census:144354'; // § 4304A
const WILMINGTON_HOUSING = 'census:101831'; // § 4304
const DEMEC = 'census:213822'; // 22 Del. C. § 1304(3)
const DRBA = 'census:124179'; // 17 Del. C. § 1701, art. V

let run: PilotRun;
let template: StateTemplate;
let scratch: string;

/**
 * The family's part with the ids of the stubbed sections (the fixture template's government type,
 * chambers, federal block and party committee) declared to answer nothing, so the lone fragment
 * validates; the family's own office names the part's ids.
 */
function rulesWithStubs(entries: readonly { schedule: string; track_set: string }[]): StateRules {
  const own = new Set([...deSpecialDistrictsPart.schedules, ...deSpecialDistrictsPart.trackSets]);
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
    state: 'DE',
    holidays: (year) => ({ state: 'DE', year, holidays: federalHolidays(year) }),
    parts: [deSpecialDistrictsPart, stub],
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
  ];
}

beforeAll(async () => {
  const fragment = await fragmentTemplateForTest(FRAGMENT);
  template = fragment.template;
  scratch = await mkdtemp(join(tmpdir(), 'de-special-districts-'));
  const path = join(scratch, 'de.yaml');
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

type Fragment = {
  special_districts: {
    key: string;
    elected: { value: boolean };
    offices: { key: string; schedule: string; track_set: string }[];
  }[];
};

describe('DE special-districts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'DE' })).toEqual({
      ok: true,
    });
  });

  it('the fragment names exactly the part ids', async () => {
    const fragment = parseYaml(
      await readFile(FRAGMENT, 'utf8'),
      'special-districts.yaml',
    ) as Fragment;
    // D-321's order: water first; then by unit count; only the park district is elected.
    expect(
      fragment.special_districts.map((b) => [b.key, b.elected.value, b.offices.length]),
    ).toEqual([
      ['water-and-sewer-authority', false, 0],
      ['tax-ditch', false, 0],
      ['district-library', false, 0],
      ['housing-authority', false, 0],
      ['park-district', true, 1],
      ['municipal-electric-company', false, 0],
      ['delaware-river-and-bay-authority', false, 0],
    ]);
    const entries = fragment.special_districts.flatMap((b) => b.offices);
    const schedules = [...new Set(entries.map((e) => e.schedule))];
    const trackSets = [...new Set(entries.map((e) => e.track_set))];
    expect(schedules).toEqual([...deSpecialDistrictsPart.schedules]);
    expect(trackSets).toEqual([...deSpecialDistrictsPart.trackSets]);
    for (const id of [...schedules, ...trackSets]) {
      expect(id).toMatch(/^de_district_[a-z0-9_]+$/);
    }
  });

  it('a park district gets its commissioners', () => {
    // 9 Del. C. § 712(a): seven commissioners, elected at large by the district's legal voters
    // (§ 713(2)b: every voter votes for seven), on the unit's own approximate district.
    expect(offices(PARK)).toEqual([
      [
        'Park commissioner, Delaware City Community Park District',
        'special-district-other',
        7,
        false,
        `county_approx:${PARK}`,
      ],
    ]);
  });

  it('a tax ditch gets no office', () => {
    // Landowners vote the dollars assessed against their land (7 Del. C. § 4154).
    for (const key of [ANDREWSVILLE_DITCH, ALBAN_PARK_DITCH, ADAMSVILLE_DITCH]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an appointed board gets no office', () => {
    for (const key of [
      CAMDEN_WYOMING,
      GEORGETOWN_LIBRARY,
      NEW_CASTLE_LIBRARY,
      MILFORD_LIBRARY,
      DOVER_HOUSING,
      NCC_HOUSING,
      NEWARK_HOUSING,
      WILMINGTON_HOUSING,
      DEMEC,
      DRBA,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // The park board's election has no published notice, so its schedule gives no contest and the
    // office has no election ("not known yet"); no other saved unit has an office.
    const family = run.expand.offices.filter((o) => o.jurisdiction_key.startsWith('census:'));
    expect(family.map((o) => o.jurisdiction_key)).toEqual([PARK]);
    expect(family.every((o) => !o.placeholder)).toBe(true);
    for (const office of family) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check over every special district of stage 1 (the
    // compact fixture special-district-units.json): each unit is classified by a block, or no
    // block takes it and it gets PIPE-expand step 3's placeholder office; so no unit is left
    // without an office unless its block is `elected: false`. Every Delaware unit is classified,
    // so no unit of the listing falls to a placeholder.
    const saved = JSON.parse(
      await readFile(join(FIXTURE, 'special-district-units.json'), 'utf8'),
    ) as readonly SavedUnit[];
    expect(saved).toHaveLength(255);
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
      'water-and-sewer-authority': 1,
      'tax-ditch': 233,
      'district-library': 14,
      'housing-authority': 4,
      'park-district': 1,
      'municipal-electric-company': 1,
      'delaware-river-and-bay-authority': 1,
    });
    // 255 classified (100 per cent by unit count), 0 on the placeholder, 0 uncovered.
    expect(placeholders).toBe(0);
    expect(uncovered).toBe(0);
  });
});

const T9C7 = 'https://delcode.delaware.gov/title9/c007/';

type PowerRow = readonly [string, number, string | null, string | null];

function byPower(rows: readonly PowerRow[]): PowerRow[] {
  return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * The park commissioners' powers: the board is the district's corporate authority (9 Del. C.
 * § 740), so the district's tax levy (§ 750(a)), staff and their pay (§ 747) and its depository
 * (§ 771(a)) are the board's to decide.
 */
const PARK_POWERS: readonly PowerRow[] = byPower([
  [
    'property-tax-levy',
    3,
    `${T9C7}sc04/index.html`,
    'Each park district shall have the power to levy and collect taxes on all the taxable property in said district for all corporate purposes.',
  ],
  [
    'public-employee-bargaining',
    3,
    `${T9C7}sc03/index.html`,
    'The board of any park district may employ such engineers, attorneys, clerks and other employees as may be required, and may define and prescribe their respective duties and compensation.',
  ],
  [
    'public-fund-investment',
    3,
    `${T9C7}sc06/index.html`,
    'Any park district, when so requested by its treasurer, shall designate a bank or banks or other depository in which the funds of the district may be deposited.',
  ],
]);

describe('Delaware statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: deRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function parkEntry() {
    const block = merged.template.template.special_districts.find((b) => b.key === 'park-district');
    const [entry] = block?.offices ?? [];
    if (entry === undefined) throw new Error('park-district has no office');
    return entry;
  }

  function powersOf(jurisdictionKey: string): PowerRow[][] {
    return officesOf(merged, jurisdictionKey).map((office) =>
      byPower(
        merged.expand.officePowers
          .filter((p) => p.office_key === office.slug)
          .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote]),
      ),
    );
  }

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(MERGED);
    expect(text).toContain('9 Del. C. § 771(a)');
    expect(text).toContain('9 Del. C. § 750(a)');
  });

  it('statute powers carry their quotes', () => {
    const entry = parkEntry();
    expect(
      byPower(entry.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.quote])),
    ).toEqual(PARK_POWERS);
    expect(entry.powers.map((p) => p.citation)).toEqual([
      '9 Del. C. § 750(a)',
      '9 Del. C. § 747',
      '9 Del. C. § 771(a)',
    ]);
    // The office takes the entry's rows, each with its quote and source; special-district-other has
    // no defaults to replace.
    expect(powersOf(PARK)).toEqual([PARK_POWERS]);
    // An appointed board's unit has no office, so no power row.
    for (const key of [ANDREWSVILLE_DITCH, DOVER_HOUSING, DEMEC, DRBA]) {
      expect(powersOf(key), key).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // Chapter 7 fixes no day a commissioner's term begins: commissioners "serve until their
    // successors are elected and qualified" (§ 719(c)) and take the oath "before entering upon the
    // duties" (§ 740). No rule is written, so the term end reads "not known yet".
    expect(parkEntry().term_start).toBeNull();
    const [office] = officesOf(merged, PARK);
    expect(office?.title).toBe('Park commissioner, Delaware City Community Park District');
  });

  it('school and district pay and ceilings', () => {
    // § 740: "The members of such governing board shall act as such without compensation"; no
    // statute sets a maximum.
    expect(parkEntry().pay).toEqual({
      kind: 'none',
      amount_cents: 0,
      period: 'year',
      source_url: `${T9C7}sc03/index.html`,
      quote: 'The members of such governing board shall act as such without compensation',
      citation: '9 Del. C. § 740',
    });
    const offices = officesOf(merged, PARK);
    expect(offices).toHaveLength(1);
    for (const office of offices) {
      expect([
        office.pay_kind,
        office.pay_amount_cents,
        office.pay_period,
        office.pay_max_cents,
        office.pay_max_period,
      ]).toEqual(['none', 0, 'year', null, null]);
    }
  });
});
