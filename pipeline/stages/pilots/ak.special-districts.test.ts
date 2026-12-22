// Alaska's special-district fragment checked alone, and every special district of the Census 2026
// listing for Alaska (15 regional housing authorities, the Southeast Alaska Power Agency and the
// Southeast Alaska Regional Solid Waste Authority) classified against it with the expand stage's
// own matcher (PIPE-expand steps 1 and 3), before the folder is the state (D-950). The units are
// built from the listing rows' PID6, UNIT_NAME, FUNCTION_NAME and county; the classifier reads only
// the kind, the name and the function. Three saved units (one of the block, the two districts no
// block classifies) are then expanded. Every expected value below is worked by hand from the
// fragment and those rows.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { akRules } from '@citizenrun/rules/states/ak';
import { akHolidays } from '@citizenrun/rules/states/ak/holidays';
import { akSpecialDistrictsPart } from '@citizenrun/rules/states/ak/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { titleCaseUnitName } from '../base/listing.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ak', 'special-districts.yaml');
const SAVED = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ak',
  'special-districts',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const COOK_INLET_RHA = 'census:141310'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT, county 02020
const SEAPA = 'census:216548'; // 92 - ELECTRIC POWER UTILITY, county 02130
const SOLID_WASTE = 'census:249218'; // 81 - SOLID WASTE MANAGEMENT, county 02275

const HOUSING = '50 - HOUSING AND COMMUNITY DEVELOPMENT';
const POWER = '92 - ELECTRIC POWER UTILITY';
const WASTE = '81 - SOLID WASTE MANAGEMENT';

/** Alaska's special districts in the 2026 listing: PID6, UNIT_NAME, FUNCTION_NAME, FIPS_COUNTY. */
const LISTING: readonly (readonly [string, string, string, string])[] = [
  ['141309', 'ALEUTIAN REGIONAL HOUSING AUTHORITY', HOUSING, '020'],
  ['141310', 'COOK INLET REGIONAL HOUSING AUTHORITY', HOUSING, '020'],
  ['141311', 'NORTH PACIFIC RIM REGIONAL HOUSING AUTHORITY', HOUSING, '020'],
  ['122734', 'AVCP REGIONAL HOUSING AUTHORITY', HOUSING, '050'],
  ['122737', 'COPPER RIVER BASIN REGIONAL HOUSING AUTHORITY', HOUSING, '066'],
  ['100235', 'BRISTOL BAY HOUSING AUTHORITY', HOUSING, '070'],
  ['141312', 'INTERIOR REGIONAL HOUSING AUTHORITY', HOUSING, '090'],
  ['100236', 'TLINGIT-HAIDA REGIONAL HOUSING AUTHORITY', HOUSING, '110'],
  ['216548', 'SOUTHEAST ALASKA POWER AGENCY', POWER, '130'],
  ['249217', 'KETCHIKAN INDIAN CORPORATION HOUSING AUTHORITY', HOUSING, '130'],
  ['141314', 'KODIAK ISLAND HOUSING AUTHORITY', HOUSING, '150'],
  ['122736', 'BERING STRAITS REGIONAL HOUSING AUTHORITY', HOUSING, '180'],
  ['137164', 'TAGIUGMIULLU NUNAMIULLU HOUSING AUTHORITY', HOUSING, '185'],
  ['141313', 'NORTHWEST INUPIAT HOUSING AUTHORITY', HOUSING, '188'],
  ['192357', 'METLAKATLA HOUSING AUTHORITY', HOUSING, '198'],
  ['141315', 'BARANOF ISLAND HOUSING AUTHORITY', HOUSING, '220'],
  ['249218', 'SOUTHEAST ALASKA REGIONAL SOLID WASTE AUTHORITY', WASTE, '275'],
];

function unit([pid6, name, functionName, county]: readonly [
  string,
  string,
  string,
  string,
]): ExpandUnit {
  const key = `census:${pid6}`;
  return {
    key,
    kind: 'special_district',
    name: titleCaseUnitName(name),
    population: null,
    censusActive: true,
    timezone: null,
    unitTypeCode: null,
    functionName,
    schoolLevel: null,
    countyGeoid: `02${county}`,
    placeGeoid: null,
    // A special district's own district is its county approximation (PIPE-base-load step 5).
    ownDistrictKey: `county_approx:${key}`,
    exactViaKeys: [],
  };
}

const UNITS = LISTING.map(unit);

async function fragment(): Promise<StateTemplate> {
  return (await fragmentTemplateForTest(FRAGMENT)).template;
}

/** What PIPE-expand gives a unit: no office for a board the template marks not elected, the
 * placeholder for a unit no block classifies. */
function outcome(template: StateTemplate, u: ExpandUnit): string {
  const match = matchUnit(u, template);
  if (match.kind !== 'special_district') {
    return 'placeholder';
  }
  const block = template.special_districts[match.index];
  if (block?.elected.value === false) {
    return `not elected: ${block.key}`;
  }
  return `block: ${String(block?.key)}`;
}

describe('Alaska special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'AK' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const template = await fragment();
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...akSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...akSpecialDistrictsPart.trackSets,
    ]);
    expect(
      template.special_districts.map((b) => [b.key, b.elected.value, b.offices.length]),
    ).toEqual([['regional-housing-authority', false, 0]]);
    // The fragment writes only special-district blocks: no government type, no statewide entry and
    // no calendar page of another family.
    expect(template.government_types.flatMap((t) => t.offices)).toEqual([]);
    expect(template.statewide).toEqual([]);
  });

  it('an appointed district gets no office: every regional housing authority', async () => {
    // AS 18.55.996(d): "The governing body of the association in question shall, after determining
    // that it wishes to have a regional Native housing authority, appoint five persons to serve as
    // the board of commissioners of the authority." Every authority of the listing, in every
    // region, is classified by the block and gets no office and no placeholder.
    const template = await fragment();
    const housing = UNITS.filter((u) => u.functionName === HOUSING);
    expect(housing).toHaveLength(15);
    for (const u of housing) {
      expect(outcome(template, u), u.name).toBe('not elected: regional-housing-authority');
    }
    expect(housing.find((u) => u.key === 'census:122734')?.name).toBe(
      'Avcp Regional Housing Authority',
    );
  });

  it('an unclassified special district gets a placeholder: the power agency and the solid waste authority', async () => {
    // A joint action agency's board is set by the agreement of the utilities that form it
    // (AS 42.45.310(d)); a regional solid waste management authority's board by its enabling
    // ordinance, "appointment or election" (AS 29.35.875(a)). Neither gets a block.
    const template = await fragment();
    for (const u of UNITS.filter((x) => x.functionName !== HOUSING)) {
      expect(outcome(template, u), u.name).toBe('placeholder');
    }
  });

  it("the family's share of the full-state check: every listed special district is classified or a placeholder", async () => {
    // 17 special districts, all active: 15 classified by the housing block (not elected) and 2 on
    // the placeholder office; no active unit of a kind not `elected: false` is left without one.
    const template = await fragment();
    const tally = new Map<string, number>();
    for (const u of UNITS) {
      const o = outcome(template, u);
      tally.set(o, (tally.get(o) ?? 0) + 1);
    }
    expect(Object.fromEntries(tally)).toEqual({
      'not elected: regional-housing-authority': 15,
      placeholder: 2,
    });
  });
});

/**
 * The ids the fixture template's sections name, which this part does not export, answered with
 * no contest and no track: no assertion reads them.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const own = new Set([...akSpecialDistrictsPart.schedules, ...akSpecialDistrictsPart.trackSets]);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(named.map((e) => e.schedule))].filter((id) => !own.has(id)),
    trackSets: [...new Set(named.map((e) => e.track_set))].filter((id) => !own.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'AK',
    holidays: akHolidays,
    parts: [akSpecialDistrictsPart, stub],
  });
}

let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  scratch = await mkdtemp(join(tmpdir(), 'ak-special-districts-'));
  const templatePath = join(scratch, 'ak.yaml');
  await writeFile(templatePath, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  run = await runPilotExpansion({
    templatePath,
    rules: rulesWithStubs(named),
    units: await loadPilotUnits(SAVED),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

type Row = readonly [string, string, number, boolean, string];

function offices(key: string): readonly Row[] {
  return officesOf(run, key).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

describe('Alaska special districts on saved units', () => {
  it('each saved unit expands to its offices: an appointed housing authority gets none', () => {
    expect(offices(COOK_INLET_RHA)).toEqual([]);
  });

  it('an unclassified special district gets a placeholder', () => {
    for (const [key, name] of [
      [SEAPA, 'Southeast Alaska Power Agency'],
      [SOLID_WASTE, 'Southeast Alaska Regional Solid Waste Authority'],
    ] as const) {
      expect(offices(key), name).toEqual([
        [name, 'special-district-other', 1, true, `county_approx:${key}`],
      ]);
      const placeholder = officesOf(run, key)[0];
      expect([placeholder?.term_years, placeholder?.partisan, placeholder?.seats_up_next]).toEqual([
        null,
        null,
        null,
      ]);
    }
  });

  it('elections follow the schedules: no special district has a contest', () => {
    for (const key of [COOK_INLET_RHA, SEAPA, SOLID_WASTE]) {
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
  });

  it('no office of this family sits on the state', () => {
    expect(
      officesOf(run, 'state:AK').filter((o) =>
        [
          'water-district-board',
          'soil-water-conservation-board',
          'hospital-district-board',
          'transit-board',
          'public-power-board',
          'fire-district-board',
          'special-district-other',
          'coop-board',
        ].includes(o.office_type_id),
      ),
    ).toEqual([]);
  });
});

describe('Alaska statute pass, special-district', () => {
  // The merged folder with the state's composed rules, over this family's saved units. Alaska has
  // no special district whose board the voters elect: the housing authorities' boards are appointed
  // (AS 18.55.996(d)) and the two other listed districts are placeholders (a joint action agency's
  // board is the forming utilities' agreement's, AS 42.45.310(d); a solid waste authority's is its
  // enabling ordinance's, AS 29.35.875(a)). So no entry of this family's types exists to carry a
  // statute power, a term start, statute pay or a maximum, and the pass's cases assert that.
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ak');
  const FAMILY_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES['special-districts']);

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: akRules,
      units: await loadPilotUnits(SAVED),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('no special-district board is elected, so no entry of the family awaits statute values', () => {
    const template = merged.template.template;
    expect(
      template.special_districts.map((b) => [b.key, b.elected.value, b.offices.length]),
    ).toEqual([['regional-housing-authority', false, 0]]);
    expect(template.special_districts[0]?.elected.citation).toBe('AS 18.55.996(d)');
    expect(
      templateOfficeEntries(template)
        .filter((e) => FAMILY_TYPES.has(e.entry.office_type))
        .map((e) => e.path),
    ).toEqual([]);
  });

  it('the appointed housing authority carries no office, powers, pay or maximum on the merged folder', () => {
    // AS 18.55.996(d): the association's governing body appoints the five commissioners.
    expect(officesOf(merged, COOK_INLET_RHA)).toEqual([]);
  });

  it('a placeholder district keeps no statute power, pay or maximum: its type has no defaults', async () => {
    // special-district-other has no row in data/relevance-defaults.yaml, and no template entry
    // gives the placeholder powers, so it has no office_powers rows (PIPE-data-relevance).
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect(defaults.has('special-district-other')).toBe(false);
    for (const key of [SEAPA, SOLID_WASTE]) {
      const offices = officesOf(merged, key);
      expect(
        offices.map((o) => [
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
      const slugs = new Set(offices.map((o) => o.slug));
      expect(
        merged.expand.officePowers.filter((p) => slugs.has(p.office_key)),
        key,
      ).toEqual([]);
    }
  });

  it('no office of a special-district type on the saved units carries statute powers or pay', () => {
    const familyOffices = merged.expand.offices.filter((o) => FAMILY_TYPES.has(o.office_type_id));
    expect(familyOffices.map((o) => [o.jurisdiction_key, o.placeholder])).toEqual([
      [SEAPA, true],
      [SOLID_WASTE, true],
    ]);
    const slugs = new Set(familyOffices.map((o) => o.slug));
    expect(merged.expand.officePowers.filter((p) => slugs.has(p.office_key))).toEqual([]);
  });
});
