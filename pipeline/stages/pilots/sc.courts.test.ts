// South Carolina's courts family (D-950): its fragment checked alone, and its judges of probate
// expanded over the captured county rows of Greenville (45045) and McCormick (45065) with the
// family's part. Every expected value is written by hand from data/templates/sc/courts.yaml, the
// sections it cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { scRules } from '@citizenrun/rules/states/sc';
import { scCourtsPart } from '@citizenrun/rules/states/sc/courts';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sc', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sc', 'courts');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'sc');

const GREENVILLE = 'census:134413';
const MCCORMICK = 'census:174863';
const COUNTY_BOARD = 'the county board of voter registration and elections';

/** The federal holidays, as a family other than the statewide one is run (D-950). */
const holidays = (year: number) => ({ state: 'SC', year, holidays: federalHolidays(year) });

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
      scCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      scCourtsPart.trackSets,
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
    state: 'SC',
    holidays,
    parts: [scCourtsPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'sc-courts-'));
  const templatePath = join(scratch, 'sc.yaml');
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
    o.placeholder,
    o.district_key,
  ]);

const electionView = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);

function officeSlug(jurisdiction: string): string {
  return only(officesOf(run, jurisdiction)).slug;
}

describe('South Carolina courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'SC' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'SC',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Only the fixture's sections were stubbed, and the county type for the extension entry.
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
    expect(courts.map((e) => e.key)).toEqual(['judge-of-probate']);
    const named = new Set(courts.flatMap((e) => [e.schedule, e.track_set]));
    expect([...named]).toEqual(['sc_court_probate']);
    for (const id of [...scCourtsPart.schedules, ...scCourtsPart.trackSets]) {
      expect(named.has(id)).toBe(true);
    }
  });

  it('every county has one judge of probate on the statute cycle', () => {
    // S.C. Code § 14-23-1020: a judge for each probate court; § 14-23-30: four-year terms; § 7-13-30:
    // every alternate general election from 1958, which 2026 continues.
    const entry = only(courtEntries());
    expect(entry.applies_to).toBeNull();
    expect(entry.seats.count?.value).toBe(1);
    expect(entry.stagger).toEqual([{ group: 'A', seats: 1, every: 4, first: 2026 }]);
    expect((2026 - 1958) % 4).toBe(0);
    expect(entry.term_years?.value).toBe(4);
    expect(entry.partisan?.value).toBe(true);
    expect(entry.placeholder).toBeUndefined();
    expect(entry.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['other', 'S.C. Code § 14-23-1040'],
      ['min_age', 'S.C. Code § 14-23-1040'],
      ['registered_voter', 'S.C. Code § 14-23-1040'],
      ['other', 'S.C. Code § 14-23-1040'],
    ]);
  });

  it('no judge elected by the General Assembly is an office', () => {
    // The Supreme Court, the Court of Appeals and the circuit courts (S.C. Const. art. V, §§ 3, 8,
    // 13), the family courts and the Administrative Law Court are elected by the General Assembly;
    // magistrates are appointed by the Governor (art. V, § 26).
    expect(
      fragment.template.statewide.filter((e) => e.office_type === 'state-appellate-judge'),
    ).toEqual([]);
    expect(courtEntries().map((e) => e.office_type)).toEqual(['trial-judge']);
    expect(view('state:SC')).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    // The window runs from 2024 to 1 February 2029: both counties elect their judge in 2026.
    expect(view(GREENVILLE)).toEqual([
      [
        'Greenville County Probate Judge',
        'trial-judge',
        1,
        1,
        4,
        true,
        false,
        'tiger:county:45045',
      ],
    ]);
    expect(view(MCCORMICK)).toEqual([
      ['McCormick County Probate Judge', 'trial-judge', 1, 1, 4, true, false, 'tiger:county:45065'],
    ]);
  });

  it('elections follow the schedule', () => {
    // The second Tuesday of June 2026, the second primary two weeks later, and the general election.
    for (const county of [GREENVILLE, MCCORMICK]) {
      expect(electionView(officeSlug(county))).toEqual([
        ['2026-06-09', 'primary', 'democratic'],
        ['2026-06-09', 'primary', 'republican'],
        ['2026-06-23', 'primary_runoff', 'democratic'],
        ['2026-06-23', 'primary_runoff', 'republican'],
        ['2026-11-03', 'general', null],
      ]);
    }
  });

  it('a judge of probate files on the published 2026 dates', () => {
    const slug = officeSlug(GREENVILLE);
    const primary = only(
      electionsOf(run, slug).filter((e) => e.kind === 'primary' && e.party === 'republican'),
    );
    expect(
      tracksOf(run, primary.source_key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.where_to_file,
      ]),
    ).toEqual([['party_primary', '2026-03-16', '2026-03-30', COUNTY_BOARD]]);
    const general = only(electionsOf(run, slug).filter((e) => e.kind === 'general'));
    expect(
      tracksOf(run, general.source_key).map((t) => [t.track, t.closes_on, t.where_to_file]),
    ).toEqual([['independent', '2026-07-15', COUNTY_BOARD]]);
    // The second primary takes no filing.
    for (const runoff of electionsOf(run, slug).filter((e) => e.kind === 'primary_runoff')) {
      expect(tracksOf(run, runoff.source_key)).toEqual([]);
    }
  });
});

// The statute pass (D-942, D-950): the merged template expanded with the registered module over the
// family's saved county rows. The voters elect no judge but the judge of probate (S.C. Const.
// art. V, §§ 3, 8, 13 and 26; S.C. Code § 63-3-30), so no court sits on a union of counties and no
// judge stands for retention: those cases, and the rules cases, have no subject here.
describe('South Carolina statute pass, court', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: scRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** The merged template's court entries of the county type, as stage 3 normalised them. */
  function mergedCourts(): readonly OfficeEntry[] {
    return only(
      merged.template.template.government_types.filter((t) => t.key === 'county'),
    ).offices.filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
  }

  function mergedJudgeOf(jurisdiction: string) {
    return only(officesOf(merged, jurisdiction).filter((o) => o.office_type_id === 'trial-judge'));
  }

  it('courts of one county are county offices', () => {
    // S.C. Code § 14-23-30: the judges of probate are elected by the qualified electors of their
    // counties; § 14-23-1020: one judge for each probate court.
    const greenville = mergedJudgeOf(GREENVILLE);
    expect([
      greenville.title,
      greenville.jurisdiction_key,
      greenville.district_key,
      greenville.seats,
      greenville.term_years,
      greenville.partisan,
      greenville.placeholder,
    ]).toEqual([
      'Greenville County Probate Judge',
      GREENVILLE,
      'tiger:county:45045',
      1,
      4,
      true,
      false,
    ]);
    const mccormick = mergedJudgeOf(MCCORMICK);
    expect([mccormick.jurisdiction_key, mccormick.district_key]).toEqual([
      MCCORMICK,
      'tiger:county:45065',
    ]);
    // No judge sits on the state or on a county union, and the merged template holds no court
    // entry but the judge of probate.
    const judges = merged.expand.offices.filter(
      (o) => o.office_type_id === 'trial-judge' || o.office_type_id === 'state-appellate-judge',
    );
    expect(judges).toHaveLength(2);
    expect(judges.filter((o) => !o.district_key.startsWith('tiger:county:'))).toEqual([]);
    expect(mergedCourts().map((e) => [e.key, e.office_type, e.applies_to, e.district])).toEqual([
      ['judge-of-probate', 'trial-judge', null, null],
    ]);
    expect(
      merged.template.template.statewide.filter((e) =>
        FAMILY_OFFICE_TYPES.courts.includes(e.office_type),
      ),
    ).toEqual([]);
    expect(merged.template.template.county_sets.filter((s) => s.id.includes('court'))).toEqual([]);
  });

  it('judicial contests follow the statute cycle', () => {
    // S.C. Code § 7-13-30: every alternate general election reckoning from 1958; § 14-23-30: each
    // alternate general election reckoning from 1890. Both give 2026 and 2030, never 2028, inside
    // the window that runs to 1 February 2029; no contest is a retention.
    expect((2026 - 1958) % 4).toBe(0);
    expect((2026 - 1890) % 4).toBe(0);
    for (const county of [GREENVILLE, MCCORMICK]) {
      const slug = mergedJudgeOf(county).slug;
      expect(electionsOf(merged, slug).map((e) => [e.election_date, e.kind, e.party])).toEqual([
        ['2026-06-09', 'primary', 'democratic'],
        ['2026-06-09', 'primary', 'republican'],
        ['2026-06-23', 'primary_runoff', 'democratic'],
        ['2026-06-23', 'primary_runoff', 'republican'],
        ['2026-11-03', 'general', null],
      ]);
    }
  });

  it('a judge of probate starts on the first Tuesday in January under S.C. Code 4-11-10', () => {
    // S.C. Code 4-11-10 starts county officers, including judges of probate, on the first Tuesday
    // in January next after their election.
    expect(mergedCourts().map((e) => e.term_start?.value)).toEqual([
      { month: 1, day: null, nth_weekday: { n: 1, weekday: 'tue' }, year_offset: 1 },
    ]);
    expect(mergedCourts().map((e) => e.term_start?.citation)).toEqual(['S.C. Code 4-11-10']);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Probate judges carry their cited S.C. Code § 62-1-302(a)(1) estate-jurisdiction power in
    // place of the two unquoted trial-judge defaults.
    expect(mergedCourts().map((e) => e.powers)).toEqual([
      [
        {
          power: 'public-fund-investment',
          relevance: 1,
          citation: 'S.C. Code § 62-1-302(a)(1)',
          source_url: 'https://www.scstatehouse.gov/code/t62c001.php',
          quote:
            'To the full extent permitted by the Constitution, and except as otherwise specifically provided, the probate court has exclusive original jurisdiction over all subject matter related to: (1) estates of decedents, including the contest of wills, construction of wills, determination of property in which the estate of a decedent or a protected person has an interest, and determination of heirs and successors of decedents and estates of protected persons,',
        },
      ],
    ]);
    const slug = mergedJudgeOf(GREENVILLE).slug;
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url, p.confidence]),
    ).toEqual([
      [
        'public-fund-investment',
        1,
        'To the full extent permitted by the Constitution, and except as otherwise specifically provided, the probate court has exclusive original jurisdiction over all subject matter related to: (1) estates of decedents, including the contest of wills, construction of wills, determination of property in which the estate of a decedent or a protected person has an interest, and determination of heirs and successors of decedents and estates of protected persons,',
        'https://www.scstatehouse.gov/code/t62c001.php',
        'low',
      ],
    ]);
  });
});
