// Connecticut's counties fragment, alone (D-950, D-951). The state has no county government (Conn.
// Gen. Stat. § 6-2a) and elects no county office, so the fragment writes no government type, county
// set or calendar page and carries only `county_pay`; no unit of the state is the family's, so no
// unit is expanded here. The test checks the fragment alone, the whole test template it makes with
// the counties part, and that the fragment and the part name no id between them. Over the saved
// compact rows of stage 1 (every unit of the state, and its nine TIGER county-equivalents, the
// planning regions), it checks the family's share of the full-state check: the state holds no unit
// of the kind this family writes, and the county-equivalents are districts of the state, never units.
// The statute pass block (D-942) checks, on the merged template and its expansion over the party
// family's saved units (two planning regions) and the municipal family's (towns and cities), that
// the family still has no entry for a statute power, a default or a term start to attach to, and that
// the only county sets are the probate districts, whose members are towns and never a county.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ctRules } from '@citizenrun/rules/states/ct';
import { ctCountiesPart } from '@citizenrun/rules/states/ct/counties';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { loadPilotUnits, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ct');
const FIXTURES = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ct');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ct', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ct', 'counties');

/** The office types of the counties family: the county bodies and the county row offices. */
const COUNTY_TYPES = new Set([
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'board-of-review',
  'county-row-other',
]);

type SavedUnit = {
  readonly key: string;
  readonly kind: string;
  readonly name: string;
  readonly UNIT_TYPE: string | null;
  readonly FUNCTION_NAME: string | null;
  readonly POPULATION: number | null;
};
type SavedDistrict = {
  readonly source_key: string;
  readonly jurisdiction_key: string;
  readonly name: string;
  readonly level: string;
};

async function readNdjson<T>(name: string): Promise<readonly T[]> {
  const text = await readFile(join(FIXTURE, name), 'utf8');
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as T); // the saved rows, written by hand from stage 1's output
}

/**
 * The counties part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government type, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates while the part itself declares none.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const named: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.flatMap((type) => type.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(named.map((o) => o.schedule))],
    trackSets: [...new Set(named.map((o) => o.track_set))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'CT',
    holidays: (year) => ({ state: 'CT', year, holidays: federalHolidays(year) }),
    parts: [ctCountiesPart, stubs],
  });
}

let fragmentText: string;
let whole: FragmentTemplate;
let units: readonly SavedUnit[];
let regions: readonly SavedDistrict[];

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  whole = await fragmentTemplateForTest(FRAGMENT);
  units = await readNdjson<SavedUnit>('units.ndjson');
  regions = await readNdjson<SavedDistrict>('planning-regions.ndjson');
});

describe('Connecticut counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'CT' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(whole.text, {
      state: 'CT',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('the fragment carries county_pay and nothing else of the family', () => {
    // No county government, so no `government_types`, `county_sets` or county-scope
    // `calendar_pages`; `county_pay` is local because no statute fixes the pay of a county office
    // (D-317).
    expect(parseYaml(fragmentText, 'counties.yaml')).toEqual({
      schema_version: 1,
      state: 'CT',
      county_pay: 'local',
    });
    expect(whole.template.county_pay).toBe('local');
    expect(whole.stubbed).toContain('government_types');
    expect(whole.stubbed).not.toContain('county_pay');
  });

  it('each saved unit expands to its offices', () => {
    // The family writes no county government type, so no unit of the state matches an entry of
    // this fragment and no office of the family's types is made: the test template's only
    // government type is the fixture template's stubbed one, with no office of a counties-family
    // type, and no statewide entry or county set of the family exists.
    expect(whole.template.government_types.filter((type) => type.kind === 'county')).toEqual([]);
    const offices = [
      ...whole.template.government_types.flatMap((type) => type.offices),
      ...whole.template.statewide,
    ];
    expect(offices.filter((office) => COUNTY_TYPES.has(office.office_type))).toEqual([]);
    expect(whole.template.county_sets).toEqual([]);
    expect(whole.template.calendar_pages.filter((page) => page.scope === 'county')).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    // Neither names one: the fragment has no office, and the part declares no schedule or track set.
    expect(fragmentText).not.toMatch(/\bschedule:|\btrack_set:/);
    expect(ctCountiesPart.schedules).toEqual([]);
    expect(ctCountiesPart.trackSets).toEqual([]);
    expect(ctCountiesPart.runPlanOfficeTypes).toEqual([]);
    expect(ctCountiesPart.countyPay).toBeUndefined();
  });
});

describe('Connecticut counties, the family share of the full-state check', () => {
  it('the state holds no county unit, so every unit of the family is covered', () => {
    // Stage 1 holds 762 rows for the state: the state itself, 149 towns, 30 cities and boroughs,
    // 166 school districts and 416 special districts. None is of kind county, so the family's
    // share of `every unit gets an office or a placeholder` is 0 units, 0 uncovered.
    expect(units).toHaveLength(762);
    const byKind = new Map<string, number>();
    for (const unit of units) {
      byKind.set(unit.kind, (byKind.get(unit.kind) ?? 0) + 1);
    }
    expect(Object.fromEntries([...byKind].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      city: 30,
      school_district: 166,
      special_district: 416,
      state: 1,
      township: 149,
    });
    expect(units.filter((unit) => unit.kind === 'county')).toEqual([]);
    expect(units.filter((unit) => unit.UNIT_TYPE === '1 - COUNTY')).toEqual([]);
  });

  it('the planning regions are districts of the state, not units', () => {
    // The TIGER county-equivalents are the nine planning regions (codes 110 to 190); each is a
    // county-level district attached to the state, and none is a unit of the listing.
    expect(regions.map((r) => [r.source_key, r.name, r.level, r.jurisdiction_key])).toEqual([
      ['tiger:county:09110', 'Capitol Planning Region', 'county', 'state:CT'],
      ['tiger:county:09120', 'Greater Bridgeport Planning Region', 'county', 'state:CT'],
      [
        'tiger:county:09130',
        'Lower Connecticut River Valley Planning Region',
        'county',
        'state:CT',
      ],
      ['tiger:county:09140', 'Naugatuck Valley Planning Region', 'county', 'state:CT'],
      ['tiger:county:09150', 'Northeastern Connecticut Planning Region', 'county', 'state:CT'],
      ['tiger:county:09160', 'Northwest Hills Planning Region', 'county', 'state:CT'],
      ['tiger:county:09170', 'South Central Connecticut Planning Region', 'county', 'state:CT'],
      ['tiger:county:09180', 'Southeastern Connecticut Planning Region', 'county', 'state:CT'],
      ['tiger:county:09190', 'Western Connecticut Planning Region', 'county', 'state:CT'],
    ]);
    const unitNames = new Set(units.map((unit) => unit.name));
    expect(regions.filter((r) => unitNames.has(r.name))).toEqual([]);
  });
});

describe('Connecticut statute pass, county', () => {
  /** The two planning regions of the party family's capture: TIGER county-equivalents of the state. */
  const REGIONS = ['tiger:county:09110', 'tiger:county:09170'];

  let merged: StateTemplate;
  let partyUnits: PilotUnits;
  let party: PilotRun;
  let municipal: PilotRun;

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
      state: 'CT',
      officeTypeIds,
      powerIds,
      rules: ctRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    merged = result.template;
    partyUnits = await loadPilotUnits(join(FIXTURES, 'party'));
    const expand = async (units: PilotUnits) =>
      runPilotExpansion({ templatePath: TEMPLATE, rules: ctRules, units, today: TODAY, now: NOW });
    party = await expand(partyUnits);
    municipal = await expand(await loadPilotUnits(join(FIXTURES, 'municipal')));
  }, 180_000);

  it('the merged template has no county entry for a statute power, default or term start', () => {
    // No county government since 1960 (Conn. Gen. Stat. § 6-2a) and no elected county office, so
    // statute powers, the national defaults they replace and a term start have no county entry.
    expect(merged.government_types.filter((type) => type.kind === 'county')).toEqual([]);
    const entries = [
      ...merged.government_types.flatMap((type) => type.offices),
      ...merged.statewide,
      ...merged.legislature,
      ...merged.special_districts.flatMap((block) => block.offices),
      ...merged.party_committee.offices,
    ];
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.filter((entry) => COUNTY_TYPES.has(entry.office_type))).toEqual([]);
    expect(merged.county_pay).toBe('local');
  });

  it('the only county sets are probate districts of towns, never a county', () => {
    // The courts family's probate districts are the state's only county sets: each member is a
    // ten-digit county subdivision GEOID (a town), never a five-digit county GEOID, and every entry
    // on a set is a judge of probate, never an office of this family.
    expect(merged.county_sets.length).toBeGreaterThan(0);
    for (const set of merged.county_sets) {
      expect(set.id).toMatch(/^court-probate-/);
      for (const member of set.counties) {
        expect(member).toMatch(/^09\d{8}$/);
      }
    }
    const onSets = [
      ...merged.government_types.flatMap((type) => type.offices),
      ...merged.statewide,
      ...merged.special_districts.flatMap((block) => block.offices),
    ].filter((entry) => entry.district?.county_union !== undefined);
    expect(onSets.map((entry) => entry.district?.county_union).sort()).toEqual(
      merged.county_sets.map((set) => set.id).sort(),
    );
    expect([...new Set(onSets.map((entry) => entry.office_type))]).toEqual(['trial-judge']);
  });

  it('the planning regions and the towns expand to no county office', () => {
    // The saved party units hold two planning regions as county-level districts of the state.
    expect(
      partyUnits.districts
        .filter((d) => d.source_key.startsWith('tiger:county:'))
        .map((d) => [d.source_key, d.level, d.jurisdiction_key]),
    ).toEqual(REGIONS.map((key) => [key, 'county', 'state:CT']));
    for (const run of [party, municipal]) {
      expect(run.expand.offices.length).toBeGreaterThan(0);
      expect(run.expand.offices.filter((o) => COUNTY_TYPES.has(o.office_type_id))).toEqual([]);
      // Nothing sits on a planning region itself: the party family's town committees stand on
      // their own approximate districts, one per region and party (PIPE-expand step 6).
      expect(run.expand.offices.filter((o) => REGIONS.includes(o.district_key))).toEqual([]);
      // Every power row belongs to an office of another family; none to a county office.
      const typeOf = new Map(run.expand.offices.map((o) => [o.slug, o.office_type_id]));
      expect(run.expand.officePowers.length).toBeGreaterThan(0);
      expect(
        run.expand.officePowers.filter((p) => {
          const type = typeOf.get(p.office_key);
          return type === undefined || COUNTY_TYPES.has(type);
        }),
      ).toEqual([]);
    }
    const approx = party.expand.offices.filter((o) => o.district_key.startsWith('county_approx:'));
    expect([...new Set(approx.map((o) => o.office_type_id))]).toEqual(['party-precinct-committee']);
    expect([...new Set(approx.map((o) => o.district_key))].sort()).toEqual([
      'county_approx:party:CT:09110:democratic',
      'county_approx:party:CT:09110:republican',
      'county_approx:party:CT:09170:democratic',
      'county_approx:party:CT:09170:republican',
    ]);
  });
});
