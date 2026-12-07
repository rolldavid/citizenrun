// Colorado's courts fragment (data/templates/co/courts.yaml) checked alone and with the family's own
// rules part (D-950). Every expected value below is written by hand from the fragment, the sections
// it cites and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { coCourtsPart } from '@citizenrun/rules/states/co/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'courts.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'co', 'courts');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

/** Colorado's 64 counties: GEOIDs 08001 to 08125 by odd numbers, and Broomfield's 08014. */
const CO_COUNTIES = [
  ...Array.from({ length: 63 }, (_, i) => `08${String(2 * i + 1).padStart(3, '0')}`),
  '08014',
].sort();

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature,
 * the federal block, the party committee and the stubbed government types), which the courts part
 * does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates with the real part.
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
      coCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      coCourtsPart.trackSets,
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
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'CO',
    // The statewide family owns Colorado's holidays; no date here is near a Colorado-only one.
    holidays: (year) => ({ state: 'CO', year, holidays: federalHolidays(year) }),
    parts: [coCourtsPart, stubPart(fragment)],
  });
  dir = await mkdtemp(join(tmpdir(), 'co-courts-'));
  const templatePath = join(dir, 'co.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function courtEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));
}

const seats = (prefix: string) =>
  courtEntries()
    .filter((e) => e.key.startsWith(prefix))
    .reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0);

describe('Colorado courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'CO' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'CO',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it('every schedule and track set of the fragment is the part’s', () => {
    const courts = courtEntries();
    // The Supreme Court, the Court of Appeals, the district courts of the 23 judicial districts,
    // Denver's probate and juvenile courts, and the county courts of the 63 counties other than
    // Denver, whose county judges the city's charter governs (Colo. Const. art. VI, sec. 26).
    expect(courts).toHaveLength(90);
    expect(new Set(courts.map((e) => `${e.schedule}/${e.track_set}`))).toEqual(
      new Set(['co_court_retention/co_court_retention']),
    );
    for (const entry of courts) {
      expect(coCourtsPart.schedules).toContain(entry.schedule);
      expect(coCourtsPart.trackSets).toContain(entry.track_set);
      // Retention is a yes-or-no question with no party (art. VI, sec. 25).
      expect(entry.partisan?.value, entry.key).toBe(false);
      expect(entry.stagger, entry.key).toEqual([]);
      // A majority of yes votes retains the judge (art. VI, sec. 25).
      expect(entry.retention?.threshold_pct.value, entry.key).toBe(50);
      expect(entry.retention?.comparison, entry.key).toBe('more_than');
    }
    expect(fragment.template.statewide.map((e) => e.key)).not.toContain(
      'county-court-judge-denver',
    );
  });

  it('the judicial districts divide every county once', () => {
    // 13-5-101: twenty-three judicial districts, each section 13-5-102 to 13-5-123.1 naming its counties.
    const districts = fragment.template.county_sets.filter((s) =>
      s.id.startsWith('court-judicial-district-'),
    );
    expect(districts.map((s) => s.id)).toEqual(
      Array.from({ length: 23 }, (_, i) => `court-judicial-district-${String(i + 1)}`),
    );
    expect(districts.flatMap((s) => s.counties).sort()).toEqual(CO_COUNTIES);
    const setOf = (geoid: string) => districts.find((s) => s.counties.includes(geoid))?.id;
    expect(setOf('08031')).toBe('court-judicial-district-2'); // Denver
    expect(setOf('08014')).toBe('court-judicial-district-17'); // Broomfield, with Adams
    expect(setOf('08035')).toBe('court-judicial-district-23'); // Douglas, since January 7, 2025
    expect(setOf('08005')).toBe('court-judicial-district-18'); // Arapahoe alone
    // The latest number each section gives: 203 district judges.
    expect(seats('district-court-judge-')).toBe(203);
    for (const [key, count] of [
      ['district-court-judge-1', 14],
      ['district-court-judge-2', 27],
      ['district-court-judge-4', 26],
      ['district-court-judge-18', 19],
      ['district-court-judge-23', 9],
    ] as const) {
      expect(courtEntries().find((e) => e.key === key)?.seats.count?.value).toBe(count);
    }
    expect(
      fragment.template.statewide
        .filter((e) => e.key.startsWith('district-court-judge-'))
        .map((e) => e.district?.county_union),
    ).toEqual(districts.map((s) => s.id));
  });

  it('each county court sits on its own county', () => {
    // Art. VI, sec. 25: the electors of the county vote on a county judge; 13-6-202(1) gives one
    // judge in each county but twelve, 116 in the 63 counties other than Denver.
    const counties = fragment.template.county_sets.filter((s) => s.id.startsWith('court-county-'));
    expect(counties.map((s) => s.counties)).toEqual(CO_COUNTIES.map((g) => [g]));
    expect(counties.map((s) => s.id)).toEqual(CO_COUNTIES.map((g) => `court-county-${g}`));
    const countyCourts = fragment.template.statewide.filter((e) =>
      e.key.startsWith('county-court-judge-'),
    );
    expect(countyCourts).toHaveLength(63);
    expect(seats('county-court-judge-')).toBe(116);
    const union = (key: string) =>
      countyCourts.find((e) => e.key === key)?.district?.county_union ?? null;
    expect(union('county-court-judge-el-paso')).toBe('court-county-08041');
    expect(union('county-court-judge-broomfield')).toBe('court-county-08014');
    const count = (key: string) =>
      countyCourts.find((e) => e.key === key)?.seats.count?.value ?? null;
    expect(count('county-court-judge-el-paso')).toBe(10);
    expect(count('county-court-judge-larimer')).toBe(6);
    expect(count('county-court-judge-hinsdale')).toBe(1);
    // Denver's probate and juvenile courts are retained by Denver's electors.
    for (const key of ['denver-probate-court-judge', 'denver-juvenile-court-judge']) {
      expect(courtEntries().find((e) => e.key === key)?.district?.county_union).toBe(
        'court-county-08031',
      );
    }
  });

  it('the rules give the retention general and the sitting judge’s declaration', () => {
    const office = {
      state: 'CO',
      templateKey: 'county-court-judge-el-paso',
      officeTypeId: 'trial-judge',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: false,
      schedule: 'co_court_retention',
      trackSet: 'co_court_retention',
      staggerGroup: null,
      termYears: 4,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(rules.contests({ office, year: 2026 }).map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-11-03', 'general', null],
    ]);
    expect(rules.contests({ office, year: 2027 })).toEqual([]);
    expect(
      rules
        .filingTracks({ office, contest: { date: '2026-11-03', kind: 'general', party: null } })
        .map((t) => [t.track, t.opensOn?.value, t.closesOn.value, t.fee]),
    ).toEqual([['incumbent', '2026-05-04', '2026-08-03', null]]);
  });

  it('each saved unit expands to its offices', () => {
    // The capture holds the state and the El Paso and Hinsdale county districts, so the county
    // sets narrow to those two counties: the appellate courts on the state's district, the Fourth
    // (El Paso) and Seventh (with Hinsdale) district courts and the two county courts on their
    // county unions. Every court is nonpartisan.
    const courts = run.expand.offices
      .filter((o) => COURT_TYPES.has(o.office_type_id))
      .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.district_key, o.partisan])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(courts).toEqual([
      [
        'Judge of the Colorado Court of Appeals',
        'state-appellate-judge',
        22,
        8,
        'tiger:state:08',
        false,
      ],
      [
        'Judge of the County Court, El Paso County',
        'trial-judge',
        10,
        4,
        'county_union:CO:court-county-08041',
        false,
      ],
      [
        'Judge of the County Court, Hinsdale County',
        'trial-judge',
        1,
        4,
        'county_union:CO:court-county-08053',
        false,
      ],
      [
        'Judge of the District Court, Fourth Judicial District',
        'trial-judge',
        26,
        6,
        'county_union:CO:court-judicial-district-4',
        false,
      ],
      [
        'Judge of the District Court, Seventh Judicial District',
        'trial-judge',
        6,
        6,
        'county_union:CO:court-judicial-district-7',
        false,
      ],
      [
        'Justice of the Colorado Supreme Court',
        'state-appellate-judge',
        7,
        10,
        'tiger:state:08',
        false,
      ],
    ]);
    // Each judge stands for retention in the year their own term ends, which no entry's stagger
    // names, so the window holds no retention election for these offices.
    for (const office of run.expand.offices.filter((o) => COURT_TYPES.has(o.office_type_id))) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
      expect(office.jurisdiction_key).toBe('state:CO');
    }
  });
});
