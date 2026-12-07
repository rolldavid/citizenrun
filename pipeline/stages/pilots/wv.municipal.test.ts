// West Virginia's municipal family (D-950): the fragment `data/templates/wv/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part over saved units:
// Charleston city and Cedar Grove town (Kanawha County, 54039) and Barboursville village (Cabell
// County, 54011). Every expected value below is written by hand from the fragment, the capture's
// listing rows and the rules, never computed by the code under test. Only this family's offices
// (the city government type) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { wvMunicipalPart } from '@citizenrun/rules/states/wv/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wv', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wv', 'municipal');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

// The listing's political description: CITY, TOWN and VILLAGE.
const CHARLESTON = 'census:176983'; // population 46,482
const CEDAR_GROVE = 'census:114909'; // population 685
const BARBOURSVILLE = 'census:114899'; // population 4,326
const UNITS = [
  [CHARLESTON, 'Charleston city', 'tiger:place:5414600'],
  [CEDAR_GROVE, 'Cedar Grove town', 'tiger:place:5413924'],
  [BARBOURSVILLE, 'Barboursville village', 'tiger:place:5404276'],
] as const;

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['wv_state_general', 'wv_state_primary'],
  trackSets: ['wv_partisan', 'wv_nonpartisan', 'wv_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'wv-municipal-'));
  const templatePath = join(dir, 'wv.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'WV',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'WV', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, wvMunicipalPart],
    }),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [
  title: string,
  type: string,
  seats: number,
  placeholder: boolean,
  district: string,
];

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('West Virginia municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'WV' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect(named.map((o) => [o.key, o.office_type, o.placeholder === true])).toEqual([
      ['municipal-mayor', 'mayor', false],
      ['municipal-recorder', 'city-officer', false],
      ['municipal-council', 'city-council', true],
    ]);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...wvMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...wvMunicipalPart.trackSets].sort(),
    );
  });

  it('each saved unit expands to its offices', () => {
    // § 8-5-7(a): unless its charter provides otherwise, every municipality elects a mayor, a
    // recorder and council members; the council's size is each municipality's (§ 8-5-7(b)), so it
    // comes from the body's `placeholder: true` entry.
    for (const [key, name, district] of UNITS) {
      expect(rows(key), name).toEqual([
        [`${name} Council`, 'city-council', 1, true, district],
        [`${name} Mayor`, 'mayor', 1, false, district],
        [`${name} Recorder`, 'city-officer', 1, false, district],
      ]);
    }
  });

  it('a body each unit sets gets its placeholder entry', () => {
    // No saved municipality has a sourced council count, so each gets exactly one council office
    // from the `municipal-council` entry beside the mayor and recorder, and no PIPE-expand step 3
    // placeholder beside it (08 section 5.6 rule 2, PIPE-expand step 2).
    for (const [key, name, district] of UNITS) {
      const councils = officesOf(run, key).filter((o) => o.office_type_id === 'city-council');
      expect(councils, name).toHaveLength(1);
      const council = councils[0];
      expect(council?.title).toBe(`${name} Council`);
      expect(council?.placeholder).toBe(true);
      expect(council?.seats).toBe(1);
      expect(council?.district_key).toBe(district);
      expect(council?.field_meta['seats']).toBeUndefined();
      expect([
        council?.body_size,
        council?.seats_up_next,
        council?.term_years,
        council?.partisan,
        council?.pay_annual_cents,
        council?.pay_amount_cents,
        council?.filing_fee_cents,
        council?.signatures_required,
        council?.where_to_file,
      ]).toEqual([null, null, null, null, null, null, null, null, null]);
      const powers = run.expand.officePowers.filter((p) => p.office_key === council?.slug);
      expect(powers).toEqual([]);
    }
    expect(
      run.expand.offices.filter((o) => o.placeholder && o.title.endsWith(' Council')),
    ).toHaveLength(3);
  });

  it('elections follow the schedules', () => {
    // Each municipality holds its election with a statewide primary or general it agrees with its
    // county commission, or on its charter day until 2032 (§§ 8-5-5, 3-1-31(a)): no state default,
    // so `wv_muni_local_date` gives no contest and no election is made (D-330).
    const offices = UNITS.flatMap(([key]) => officesOf(run, key));
    expect(offices).toHaveLength(9);
    for (const office of offices) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });
});
