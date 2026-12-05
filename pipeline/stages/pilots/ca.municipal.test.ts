// California's municipal family (D-950): the fragment `data/templates/ca/municipal.yaml` checked
// alone, compared with the single file it was copied from, and expanded with `fragmentTemplateForTest`
// over saved units of Los Angeles, Long Beach, Oakland, Sacramento, San Diego, South Gate and
// Isleton. Every expected
// value below is written by hand from the fragment and its cited sources, never computed by the
// code under test. Only this family's offices (the city government type) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { caRules } from '@citizenrun/rules/states/ca';
import { caBaseRules } from '@citizenrun/rules/states/ca/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ca', 'municipal.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ca',
  'single-file',
  'zz-ca.yaml',
);
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ca', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const LOS_ANGELES = 'census:161174';
const LONG_BEACH = 'census:161173';
const OAKLAND = 'census:123093';
const SACRAMENTO = 'census:161241';
const SAN_DIEGO = 'census:207598';
const SOUTH_GATE = 'census:161182';
const ISLETON = 'census:123143';

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's schedule and track-set ids under the
 * state's prefix. They are other families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ca_state_general', 'ca_state_primary'],
  trackSets: ['ca_partisan', 'ca_nonpartisan', 'ca_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ca-municipal-'));
  const templatePath = join(dir, 'ca.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'CA',
      holidays: (year) => caRules.holidays(year),
      parts: [STUBBED_SECTIONS],
      base: caBaseRules,
    }),
    units,
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [string, string, number, boolean];

function summary(key: string): readonly Row[] {
  return officesOf(run, key)
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function council(title: string, districts: number): Row[] {
  return Array.from({ length: districts }, (_, i): Row => [
    'city-council',
    `${title}, District ${String(i + 1)}`,
    1,
    false,
  ]);
}

/** Sorts summary rows by title, as `summary` does. */
function byTitle(rows: readonly Row[]): Row[] {
  return [...rows].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

describe('CA municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'municipal', { officeTypeIds }, { state: 'CA' });
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the moved entries are unchanged', async () => {
    const single = StateTemplateSchema.parse(
      parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'ca.yaml'),
    );
    const moved = single.government_types.filter((t) => t.kind === 'city' || t.kind === 'township');
    // The single file holds one city type, elected, with no office entry of its own.
    expect(moved.map((t) => [t.key, t.offices.length])).toEqual([['city', 0]]);
    for (const type of moved) {
      const own = fragment.template.government_types.find((t) => t.key === type.key);
      expect(own, type.key).toBeDefined();
      const { offices: movedOffices, ...movedHead } = type;
      const { offices: ownOffices, ...ownHead } = own ?? type;
      expect(ownHead).toEqual(movedHead);
      for (const office of movedOffices) {
        expect(ownOffices.find((o) => o.key === office.key)).toEqual(office);
      }
    }
    // The fragment writes only the city type: California's listing has no township (UNIT_TYPE 3).
    expect(fragment.template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['city', 'city'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Los Angeles: a mayor, a city attorney and a controller citywide, fifteen council districts.
    expect(summary(LOS_ANGELES)).toEqual(
      byTitle([
        ['mayor', 'Mayor of Los Angeles', 1, false],
        ['city-officer', 'Los Angeles City Attorney', 1, false],
        ['city-officer', 'Los Angeles City Controller', 1, false],
        ...council('Los Angeles City Council Member', 15),
      ] as const),
    );
    // Long Beach: a mayor, a city attorney, a city prosecutor and a city auditor, nine districts.
    expect(summary(LONG_BEACH)).toEqual(
      byTitle([
        ['mayor', 'Mayor of Long Beach', 1, false],
        ['city-officer', 'Long Beach City Attorney', 1, false],
        ['city-officer', 'Long Beach City Auditor', 1, false],
        ['city-officer', 'Long Beach City Prosecutor', 1, false],
        ...council('Long Beach City Council Member', 9),
      ] as const),
    );
    // Oakland: seven council districts and one member at large; no mayor entry (no page read).
    expect(summary(OAKLAND)).toEqual(
      byTitle([
        ['city-council', 'Oakland City Council Member, At Large', 1, false],
        ...council('Oakland City Council Member', 7),
      ]),
    );
    // Sacramento: a mayor citywide and eight council districts.
    expect(summary(SACRAMENTO)).toEqual(
      byTitle([
        ['mayor', 'Mayor of Sacramento', 1, false],
        ...council('Sacramento City Council Member', 8),
      ] as const),
    );
    // San Diego: a mayor and a city attorney citywide (Charter art. II, § 10), nine districts (§ 4).
    expect(summary(SAN_DIEGO)).toEqual(
      byTitle([
        ['mayor', 'Mayor of San Diego', 1, false],
        ['city-officer', 'San Diego City Attorney', 1, false],
        ...council('San Diego City Council Member', 9),
      ] as const),
    );
    // South Gate: an elected city clerk and city treasurer; no source read gives its council's
    // size, so its council is the placeholder entry's office.
    expect(summary(SOUTH_GATE)).toEqual(
      byTitle([
        ['city-council', 'South Gate city Council Member', 1, true],
        ['city-officer', 'South Gate City Clerk', 1, false],
        ['city-officer', 'South Gate City Treasurer', 1, false],
      ]),
    );
    // Isleton: no source gives its council's size (Gov. Code § 36501: "at least five"), so the
    // council placeholder entry gives it one placeholder office.
    expect(summary(ISLETON)).toEqual([['city-council', 'Isleton city Council Member', 1, true]]);
  });

  it('a by-district city gets one seat per district', () => {
    // No ward layer is loaded, so each district stands in through the city's own district.
    const districtsOf = (key: string) =>
      officesOf(run, key)
        .filter((o) => o.office_type_id === 'city-council' && !o.title.endsWith('At Large'))
        .map((o) => [o.seats, o.district_key])
        .sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1));
    for (const [key, count] of [
      [LOS_ANGELES, 15],
      [LONG_BEACH, 9],
      [OAKLAND, 7],
      [SACRAMENTO, 8],
      [SAN_DIEGO, 9],
    ] as const) {
      expect(districtsOf(key), key).toEqual(
        Array.from({ length: count }, (_, i) => [
          1,
          `parent_fallback:${key}:district-${String(i + 1)}`,
        ]).sort((a, b) => (String(a[1]) < String(b[1]) ? -1 : 1)),
      );
    }
    // Oakland's member at large stands on the city's place.
    expect(
      officesOf(run, OAKLAND)
        .filter((o) => o.title.endsWith('At Large'))
        .map((o) => [o.seats, o.district_key, o.body_size]),
    ).toEqual([[1, 'tiger:place:0653000', 8]]);
    // The placeholder council stands on the city's own TIGER place, not on a ward.
    expect(officesOf(run, ISLETON).map((o) => o.district_key)).toEqual(['tiger:place:0636882']);
    // A citywide office of a by-district city stands on the city's place too.
    expect(
      officesOf(run, SAN_DIEGO)
        .filter((o) => o.office_type_id !== 'city-council')
        .map((o) => o.district_key),
    ).toEqual(['tiger:place:0666000', 'tiger:place:0666000']);
  });

  it('cited terms, limits and pay reach the offices', () => {
    const office = (title: string) => {
      const found = run.expand.offices.find((o) => o.title === title);
      if (found === undefined) {
        throw new Error(`no office ${title}`);
      }
      return found;
    };
    // Los Angeles: four-year terms (Charter § 205), three council terms and two citywide ones;
    // salaries as of 1 July 2024 from the City Clerk's 2026 candidate information.
    expect(
      [
        'Mayor of Los Angeles',
        'Los Angeles City Council Member, District 1',
        'Los Angeles City Attorney',
        'Los Angeles City Controller',
      ].map((title) => {
        const o = office(title);
        return [o.term_years, o.term_limit_terms, o.pay_annual_cents];
      }),
    ).toEqual([
      [4, 2, 31_814_500],
      [4, 3, 24_472_700],
      [4, 2, 29_367_200],
      [4, 2, 26_920_000],
    ]);
    // San Diego's council: four years (Charter art. III, § 12(b)), two terms (§ 12(c)).
    expect(
      [office('San Diego City Council Member, District 9')].map((o) => [
        o.term_years,
        o.term_limit_terms,
        o.body_size,
      ]),
    ).toEqual([[4, 2, 9]]);
    // Long Beach: four-year terms for every elected official; Sacramento states none.
    expect(office('Long Beach City Prosecutor').term_years).toBe(4);
    // South Gate's treasurer is elected "every 4 years"; no page read states the clerk's term.
    expect(office('South Gate City Treasurer').term_years).toBe(4);
    expect(office('South Gate City Clerk').term_years).toBeNull();
    expect(office('Sacramento City Council Member, District 1').term_years).toBeNull();
    expect(office('Isleton city Council Member').term_years).toBeNull();
  });

  it('city offices have no election the state sets', () => {
    // Elections Code § 1301 leaves each city its own election date (schedule ca_local_general), so
    // no city office gets a generated election (D-330).
    for (const key of [
      LOS_ANGELES,
      LONG_BEACH,
      OAKLAND,
      SACRAMENTO,
      SAN_DIEGO,
      SOUTH_GATE,
      ISLETON,
    ]) {
      for (const o of officesOf(run, key)) {
        expect(electionsOf(run, o.slug), o.title).toEqual([]);
      }
    }
  });
});
