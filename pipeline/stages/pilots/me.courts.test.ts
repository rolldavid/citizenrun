// Maine's courts family (D-950): its fragment checked alone, and its judges of probate expanded over
// the captured county rows of Cumberland (23005), Somerset (23025) and York (23031) with the family's
// part. Every expected value is written by hand from data/templates/me/courts.yaml, the sections it
// cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { meCourtsPart } from '@citizenrun/rules/states/me/courts';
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

const TODAY = '2026-02-02';
const NOW = new Date('2026-02-02T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'me', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'me', 'courts');

const CUMBERLAND = 'census:166151';
const SOMERSET = 'census:105827';
const YORK = 'census:127884';

/** Maine's sixteen counties, each with the year its judge of probate is next elected after 2025. */
const COUNTIES: readonly (readonly [string, number])[] = [
  ['Androscoggin', 2026],
  ['Aroostook', 2028],
  ['Cumberland', 2026],
  ['Franklin', 2026],
  ['Hancock', 2026],
  ['Kennebec', 2028],
  ['Knox', 2026],
  ['Lincoln', 2028],
  ['Oxford', 2028],
  ['Penobscot', 2026],
  ['Piscataquis', 2028],
  ['Sagadahoc', 2028],
  ['Somerset', 2028],
  ['Waldo', 2028],
  ['Washington', 2026],
  ['York', 2028],
];

/** The federal holidays, as a family other than the statewide one is run (D-950). */
const holidays = (year: number) => ({ state: 'ME', year, holidays: federalHolidays(year) });

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature,
 * the federal block and the stubbed county type), which the part does not export: a stand-in part
 * gives them no contest and no track, so the merged fragment validates and expands with the part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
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
      meCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      meCourtsPart.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'ME',
    holidays,
    parts: [meCourtsPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'me-courts-'));
  const templatePath = join(scratch, 'me.yaml');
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

/** The fragment's court entries of the county type. */
function courtEntries(): readonly OfficeEntry[] {
  return only(fragment.template.government_types.filter((t) => t.key === 'county')).offices.filter(
    (e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type),
  );
}

const view = (key: string) =>
  officesOf(run, key).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.seats_up_next,
    o.term_years,
    o.partisan,
    o.district_key,
  ]);

const electionView = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);

function officeSlug(jurisdiction: string): string {
  return only(officesOf(run, jurisdiction)).slug;
}

describe('Maine courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'ME' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'ME',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Only the fixture's sections were stubbed, and the county type for the extension entries.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'county_sets',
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
    // Every id the fragment's court entries name is the part's, and each of the part's is named.
    const courts = courtEntries();
    expect(courts).toHaveLength(16);
    const named = new Set(courts.flatMap((e) => [e.schedule, e.track_set]));
    expect([...named]).toEqual(['me_court_probate']);
    for (const id of [...meCourtsPart.schedules, ...meCourtsPart.trackSets]) {
      expect(named.has(id)).toBe(true);
    }
  });

  it('every county has one judge of probate on its cycle', () => {
    // Me. Const. art. VI, §6: a judge in each county, four-year terms; the Secretary of State's
    // county cycle list gives each county's year, and Somerset's charter makes it non-partisan.
    const entries = courtEntries();
    for (const [name, first] of COUNTIES) {
      const matching = entries.filter(
        (e) =>
          e.applies_to?.name_pattern != null &&
          new RegExp(e.applies_to.name_pattern).test(`${name} County`),
      );
      const entry = only(matching);
      expect(entry.key).toBe(`${name.toLowerCase()}-judge-of-probate`);
      expect(entry.stagger).toEqual([{ group: 'A', seats: 1, every: 4, first }]);
      expect(entry.term_years?.value).toBe(4);
      expect(entry.partisan?.value).toBe(name !== 'Somerset');
    }
    expect(COUNTIES.filter(([, first]) => first === 2026)).toHaveLength(7);
  });

  it('each saved unit expands to its offices', () => {
    // The window runs from 29 December 2024 to 1 February 2029: Cumberland elects in 2026, Somerset
    // and York in 2028.
    expect(view(CUMBERLAND)).toEqual([
      ['Cumberland County Judge of Probate', 'trial-judge', 1, 1, 4, true, 'tiger:county:23005'],
    ]);
    expect(view(SOMERSET)).toEqual([
      ['Somerset County Judge of Probate', 'trial-judge', 1, 1, 4, false, 'tiger:county:23025'],
    ]);
    expect(view(YORK)).toEqual([
      ['York County Judge of Probate', 'trial-judge', 1, 1, 4, true, 'tiger:county:23031'],
    ]);
    expect(view('state:ME')).toEqual([]);
  });

  it('elections follow the schedule', () => {
    // Cumberland: the 2026 primaries of the four parties the 2026 guide lists, and the general.
    expect(electionView(officeSlug(CUMBERLAND))).toEqual([
      ['2026-06-09', 'primary', 'democratic'],
      ['2026-06-09', 'primary', 'green_independent'],
      ['2026-06-09', 'primary', 'libertarian'],
      ['2026-06-09', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    // York: 2028, on the 2nd Tuesday of June and the Tuesday after the first Monday of November.
    expect(electionView(officeSlug(YORK))).toEqual([
      ['2028-06-13', 'primary', 'democratic'],
      ['2028-06-13', 'primary', 'green_independent'],
      ['2028-06-13', 'primary', 'libertarian'],
      ['2028-06-13', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    // Somerset: the November ballot only.
    expect(electionView(officeSlug(SOMERSET))).toEqual([['2028-11-07', 'general', null]]);
  });

  it('a judge of probate files on the published 2026 dates', () => {
    const slug = officeSlug(CUMBERLAND);
    const primary = only(
      electionsOf(run, slug).filter((e) => e.kind === 'primary' && e.party === 'democratic'),
    );
    expect(
      tracksOf(run, primary.source_key).map((t) => [t.track, t.closes_on, t.where_to_file]),
    ).toEqual([
      ['party_primary', '2026-03-16', 'the Secretary of State'],
      ['write_in', '2026-03-31', 'the Secretary of State'],
    ]);
    const general = only(electionsOf(run, slug).filter((e) => e.kind === 'general'));
    expect(tracksOf(run, general.source_key).map((t) => [t.track, t.closes_on])).toEqual([
      ['independent', '2026-06-01'],
      ['write_in', '2026-08-25'],
    ]);
    // Somerset County's 2028 non-partisan petition: 1 June 2028 is a Thursday.
    const somerset = only(electionsOf(run, officeSlug(SOMERSET)));
    expect(tracksOf(run, somerset.source_key).map((t) => [t.track, t.closes_on])).toEqual([
      ['nonpartisan', '2028-06-01'],
      ['write_in', '2028-08-29'],
    ]);
  });
});
