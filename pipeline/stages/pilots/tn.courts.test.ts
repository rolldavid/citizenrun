// Tennessee's courts family (D-950): its fragment checked alone, its judicial districts, and its
// court offices expanded over the captured county rows of Shelby (47157) and Pickett (47137) with the
// family's part. Every expected value is written by hand from data/templates/tn/courts.yaml, the
// Shelby County Election Commission calendars the part cites and the Comptroller of the Treasury's
// judicial district map.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { tnCourtsPart } from '@citizenrun/rules/states/tn/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

// A day before the 2022 county general election, so its contest is in the window.
const TODAY = '2022-01-15';
const NOW = new Date('2022-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tn', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tn', 'courts');

const SHELBY = 'census:175697';
const PICKETT = 'census:175693';

const HOLIDAYS = (year: number) => ({ state: 'TN', year, holidays: federalHolidays(year) });

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the part
 * does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates and expands with the real part.
 */
function stubPart(fragment: FragmentTemplate, module: StateRules): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [
    ...legislature,
    federal.us_house,
    federal.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      module.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      module.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

const MODULE: StateRules = composeStateRules({
  state: 'TN',
  holidays: HOLIDAYS,
  parts: [tnCourtsPart],
});

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'TN',
    holidays: HOLIDAYS,
    parts: [tnCourtsPart, stubPart(fragment, MODULE)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'tn-courts-'));
  const templatePath = join(scratch, 'tn.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

function courtEntries(): readonly OfficeEntry[] {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
}

const courtOffices = (unit: string) =>
  officesOf(run, unit)
    .filter((o) => FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

function officeSlug(jurisdiction: string, title: string): string {
  return only(officesOf(run, jurisdiction).filter((o) => o.title === title)).slug;
}

describe('Tennessee courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'TN' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'TN',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:county',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
        'statewide',
      ].sort(),
    );
  });

  it('ids carry the family prefix and each is named by the fragment', () => {
    const courts = courtEntries();
    expect(courts.map((e) => e.key)).toEqual([
      'shelby-circuit-court-judge',
      'shelby-chancellor',
      'shelby-probate-court-judge',
      'shelby-criminal-court-judge',
      'shelby-general-sessions-civil-judge',
      'shelby-general-sessions-criminal-judge',
      'shelby-environmental-court-judge',
      'shelby-juvenile-court-judge',
    ]);
    for (const entry of courts) {
      expect(tnCourtsPart.schedules).toContain(entry.schedule);
      expect(tnCourtsPart.trackSets).toContain(entry.track_set);
    }
    for (const id of [...tnCourtsPart.schedules, ...tnCourtsPart.trackSets]) {
      expect(id.startsWith('tn_court_')).toBe(true);
      expect(courts.some((e) => e.schedule === id || e.track_set === id)).toBe(true);
    }
    // The 2022 ballot lists 40 judgeships of Shelby County's courts (9 + 3 + 2 + 10 + 6 + 8 + 1 + 1);
    // 2024 Pub. Ch. 977 eliminated one circuit and one criminal division: 8 + 3 + 2 + 9 + 6 + 8 + 1 + 1.
    expect(courts.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(38);
  });

  it('each saved unit expands to its offices', () => {
    expect(courtOffices(SHELBY)).toEqual([
      ['Shelby County Chancery Court Chancellor', 'trial-judge', 3, 8, null, 'tiger:county:47157'],
      ['Shelby County Circuit Court Judge', 'trial-judge', 8, 8, null, 'tiger:county:47157'],
      ['Shelby County Criminal Court Judge', 'trial-judge', 9, 8, null, 'tiger:county:47157'],
      ['Shelby County Environmental Court Judge', 'trial-judge', 1, 8, null, 'tiger:county:47157'],
      [
        'Shelby County General Sessions Civil Court Judge',
        'trial-judge',
        6,
        8,
        null,
        'tiger:county:47157',
      ],
      [
        'Shelby County General Sessions Criminal Court Judge',
        'trial-judge',
        8,
        8,
        null,
        'tiger:county:47157',
      ],
      ['Shelby County Juvenile Court Judge', 'trial-judge', 1, 8, null, 'tiger:county:47157'],
      ['Shelby County Probate Court Judge', 'trial-judge', 2, 8, null, 'tiger:county:47157'],
    ]);
    // Pickett County: no court of this fragment names it.
    expect(courtOffices(PICKETT)).toEqual([]);
    // No statewide court yet, so no office stands on a judicial district's county union.
    expect(courtOffices('state:TN')).toEqual([]);
    expect(run.expand.districts.filter((d) => d.source_key.startsWith('county_union:'))).toEqual(
      [],
    );
  });

  it('judicial districts are the county unions of the Comptroller map', () => {
    const sets = fragment.template.county_sets;
    expect(sets.map((s) => s.id)).toEqual(
      Array.from({ length: 32 }, (_, i) => `court-judicial-district-${String(i + 1)}`),
    );
    const byId = new Map(sets.map((s) => [s.id, s]));
    // Hand-copied from the map: District 1 (Carter, Johnson, Unicoi, and Washington), District 13
    // (Clay, Cumberland, DeKalb, Overton, Pickett, Putnam, and White), District 21 (Williamson),
    // District 30 (Shelby), District 32 (Hickman, Lewis, and Perry).
    expect(byId.get('court-judicial-district-1')?.counties).toEqual([
      '47019',
      '47091',
      '47171',
      '47179',
    ]);
    expect(byId.get('court-judicial-district-13')?.counties).toEqual([
      '47027',
      '47035',
      '47041',
      '47133',
      '47137',
      '47141',
      '47185',
    ]);
    expect(byId.get('court-judicial-district-21')?.counties).toEqual(['47187']);
    expect(byId.get('court-judicial-district-30')?.counties).toEqual(['47157']);
    expect(byId.get('court-judicial-district-32')?.counties).toEqual(['47081', '47101', '47135']);
    expect(byId.get('court-judicial-district-32')?.quote).toBe(
      'District 32 (Hickman, Lewis, and Perry)',
    );
    // Each of Tennessee's 95 counties (GEOIDs 47001 to 47189, odd) lies in exactly one district.
    const members = sets.flatMap((s) => s.counties).sort();
    expect(members).toEqual(
      Array.from({ length: 95 }, (_, i) => `47${String(2 * i + 1).padStart(3, '0')}`),
    );
    // No entry of the fragment stands on a district yet, so expansion makes no union district.
    expect(run.expand.districts.filter((d) => d.source_key.startsWith('county_union:'))).toEqual(
      [],
    );
  });

  it('elections follow the schedules', () => {
    // The 2022 county general election on Thursday 4 August, the only contest a read calendar gives.
    for (const title of [
      'Shelby County Circuit Court Judge',
      'Shelby County General Sessions Criminal Court Judge',
      'Shelby County Juvenile Court Judge',
    ]) {
      const slug = officeSlug(SHELBY, title);
      expect(
        electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]),
        title,
      ).toEqual([['2022-08-04', 'general', null]]);
    }
  });

  it('a Shelby County judge qualifies on the published 2022 dates', () => {
    const slug = officeSlug(SHELBY, 'Shelby County Circuit Court Judge');
    const general = only(electionsOf(run, slug));
    expect(
      tracksOf(run, general.source_key).map((t) => [
        t.track,
        t.petition_opens,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([['independent', '2022-02-07', '2022-04-07', '12:00', null]]);
  });
});
