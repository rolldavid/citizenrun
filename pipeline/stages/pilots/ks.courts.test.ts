// Kansas's courts fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of the counties family's two captures, Sedgwick (20173, the 18th Judicial
// District, elected), Johnson (20091, the 10th, retained), Riley (20161) and Wallace (20199, the
// 15th, elected, with a district magistrate judge), and Douglas, Reno, Kansas City city (the
// Wyandotte unified government) and the Greeley County unified government (the 25th, retained,
// with a district magistrate judge), each with the state's own row, the courts part composed alone
// on the federal holiday list. The appellate courts and the 31 district courts are statewide
// entries, the district courts on their judicial districts' county unions; the district magistrate
// judges of K.S.A. 20-338 are extension entries of the county type, and of the city type for
// Greeley. Every expected value is written by hand from the fragment and the cited sections; only
// this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  KS_COURT_PARTISAN,
  KS_COURT_RETENTION,
  ksCourtsPart,
} from '@citizenrun/rules/states/ks/courts';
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

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ks', 'courts.yaml');
const FIXTURES = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ks', 'courts');

const STATE = 'state:KS';
const SEDGWICK = 'census:164658';
const JOHNSON = 'census:208083';
const RILEY = 'census:164655';
const WALLACE = 'census:104660';
const DOUGLAS = 'census:164630';
const RENO = 'census:104655';
const KANSAS_CITY = 'census:164911';
const GREELEY = 'census:164742';

const HOLIDAYS = (year: number) => ({ state: 'KS', year, holidays: federalHolidays(year) });
const COURT_TYPES: readonly string[] = FAMILY_OFFICE_TYPES.courts;

/** The 14 districts that elect their judges (the Secretary of State's official vote totals). */
const ELECTED: ReadonlySet<number> = new Set([
  13, 14, 15, 16, 17, 18, 19, 20, 22, 23, 24, 26, 27, 29,
]);
/** Each district's district judges, K.S.A. 4-202 to 4-232. */
const JUDGES: readonly number[] = [
  4, 2, 13, 3, 2, 3, 4, 4, 3, 16, 6, 1, 3, 3, 2, 2, 1, 24, 3, 3, 3, 2, 2, 1, 3, 2, 4, 4, 15, 4, 3,
];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the part
 * does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates and expands with the real part.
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
      ksCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      ksCourtsPart.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragmentText: string;
let fragment: FragmentTemplate;
let rules: StateRules;
let four: PilotRun;
let unified: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'KS',
    holidays: HOLIDAYS,
    parts: [ksCourtsPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ks-courts-'));
  const templatePath = join(scratch, 'ks.yaml');
  await writeFile(templatePath, fragment.text);
  four = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(join(FIXTURES, 'four')),
    today: TODAY,
    now: NOW,
  });
  unified = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(join(FIXTURES, 'unified')),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** The fragment's entries of this family's types. */
function familyEntries(): readonly OfficeEntry[] {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.includes(e.office_type));
}

type Row = [string, string, number, string];

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

/** The unit's court offices as [title, office type, seats, district key], by title. */
function courtOffices(run: PilotRun, unit: string): Row[] {
  return officesOf(run, unit)
    .filter((o) => COURT_TYPES.includes(o.office_type_id))
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.district_key])
    .sort(byTitle);
}

function officeByTitle(run: PilotRun, unit: string, title: string) {
  const found = officesOf(run, unit).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(
  run: PilotRun,
  unit: string,
  title: string,
): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(run, unit, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

function ordinal(n: number): string {
  const tens = n % 100;
  const suffix =
    tens >= 11 && tens <= 13
      ? 'th'
      : n % 10 === 1
        ? 'st'
        : n % 10 === 2
          ? 'nd'
          : n % 10 === 3
            ? 'rd'
            : 'th';
  return `${String(n)}${suffix}`;
}

/**
 * The state unit's court offices, worked by hand from the fragment: the appellate courts and the
 * district courts of `districts`. The harness keeps a county union only where the capture holds
 * one of its counties' rows, so a capture expands the districts of its counties alone.
 */
function stateRows(districts: readonly number[]): Row[] {
  const rows: Row[] = [
    ['Justice, Kansas Supreme Court', 'state-appellate-judge', 7, 'tiger:state:20'],
    ['Judge, Kansas Court of Appeals', 'state-appellate-judge', 14, 'tiger:state:20'],
  ];
  for (const n of districts) {
    rows.push([
      `District Judge, ${ordinal(n)} Judicial District`,
      'trial-judge',
      JUDGES[n - 1] ?? 0,
      `county_union:KS:court-district-${String(n)}`,
    ]);
  }
  return rows.sort(byTitle);
}

// The window from 400 days before 14 December 2026 to 1,095 days after it holds the 2026 and 2028
// primaries (the first Tuesday of August, 25-203) and generals (25-101(a)).
const ELECTED_YEARS: [string, string, string | null][] = [
  ['2026-08-04', 'primary', 'democratic'],
  ['2026-08-04', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
  ['2028-08-01', 'primary', 'democratic'],
  ['2028-08-01', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];
const RETAINED_YEARS: [string, string, string | null][] = [
  ['2026-11-03', 'retention', null],
  ['2028-11-07', 'retention', null],
];

describe('Kansas courts fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'courts', { officeTypeIds }, { state: 'KS' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(fragment.text, {
      state: 'KS',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const entries = familyEntries();
    // Two appellate courts, 31 district courts and 24 district magistrate judge entries.
    expect(entries).toHaveLength(57);
    expect(new Set(entries.map((e) => e.schedule))).toEqual(
      new Set([KS_COURT_PARTISAN, KS_COURT_RETENTION]),
    );
    expect(new Set(entries.map((e) => e.track_set))).toEqual(
      new Set([KS_COURT_PARTISAN, KS_COURT_RETENTION]),
    );
    for (const e of entries) {
      expect(e.track_set, e.key).toBe(e.schedule);
    }
    expect(entries.filter((e) => e.placeholder === true)).toEqual([]);
    // Thirty-one judicial district unions, each named court-, covering the 105 counties once.
    const sets = fragment.template.county_sets.filter((set) => set.id.startsWith('court-'));
    expect(sets).toHaveLength(31);
    const counties = sets.flatMap((set) => set.counties);
    expect(counties).toHaveLength(105);
    expect(new Set(counties).size).toBe(105);
    expect(sets.find((set) => set.id === 'court-district-15')?.counties).toEqual([
      '20023',
      '20109',
      '20153',
      '20179',
      '20181',
      '20193',
      '20199',
    ]);
    expect(sets.find((set) => set.id === 'court-district-28')?.counties).toEqual([
      '20143',
      '20169',
    ]);
  });

  it('district judges are elected or retained by district', () => {
    for (let n = 1; n <= 31; n += 1) {
      const entry = familyEntries().find((e) => e.key === `district-judge-district-${String(n)}`);
      const elected = ELECTED.has(n);
      expect(entry?.schedule, String(n)).toBe(elected ? KS_COURT_PARTISAN : KS_COURT_RETENTION);
      expect(entry?.partisan?.value, String(n)).toBe(elected);
      expect(entry?.retention === null, String(n)).toBe(elected);
      expect(entry?.term_years?.value, String(n)).toBe(4);
      expect(entry?.district?.county_union, String(n)).toBe(`court-district-${String(n)}`);
      // A district whose judges' terms end in different years is elected in part (D-993); a
      // one-judge district keeps its result-derived years (D-942).
      expect(entry?.elected_in_part !== undefined, String(n)).toBe(JUDGES[n - 1] !== 1);
    }
    for (const key of ['supreme-court-justice', 'court-of-appeals-judge']) {
      const entry = familyEntries().find((e) => e.key === key);
      expect([entry?.retention?.threshold_pct.value, entry?.retention?.comparison], key).toEqual([
        50,
        'at_least',
      ]);
      expect(entry?.term_start?.value, key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'mon' },
        year_offset: 1,
      });
      expect(entry?.wikidata_position, key).toBeNull();
      expect(entry?.roster_url?.startsWith('https://kscourts.gov/About-the-Courts/'), key).toBe(
        true,
      );
    }
  });

  it('each saved unit expands to its offices', () => {
    // Johnson (10th), Wallace (15th), Sedgwick (18th) and Riley (21st); Douglas (7th) and Reno
    // (27th). Wyandotte's and Greeley's counties are captured as city units, with no county row,
    // so the 29th and the 25th have no union in the capture.
    expect(courtOffices(four, STATE)).toEqual(stateRows([10, 15, 18, 21]));
    expect(courtOffices(unified, STATE)).toEqual(stateRows([7, 27]));
    expect(courtOffices(four, WALLACE)).toEqual([
      ['Wallace County District Magistrate Judge', 'trial-judge', 1, 'tiger:county:20199'],
    ]);
    expect(courtOffices(unified, GREELEY)).toEqual([
      ['Greeley County District Magistrate Judge', 'trial-judge', 1, 'tiger:concity:2028410'],
    ]);
    // K.S.A. 20-338 places no district magistrate judge position in these counties.
    for (const [run, unit] of [
      [four, SEDGWICK],
      [four, JOHNSON],
      [four, RILEY],
      [unified, DOUGLAS],
      [unified, RENO],
      [unified, KANSAS_CITY],
    ] as const) {
      expect(courtOffices(run, unit), unit).toEqual([]);
    }
    for (const run of [four, unified]) {
      for (const o of officesOf(run, STATE).filter((x) => COURT_TYPES.includes(x.office_type_id))) {
        expect(o.placeholder, o.title).toBe(false);
      }
    }
  });

  it('district judges sit on their county unions', () => {
    const judge = officeByTitle(four, STATE, 'District Judge, 18th Judicial District');
    expect(judge.district_key).toBe('county_union:KS:court-district-18');
    // The 15th's seven counties: Wallace alone is captured, and the union keeps it.
    expect(officeByTitle(four, STATE, 'District Judge, 15th Judicial District').district_key).toBe(
      'county_union:KS:court-district-15',
    );
    expect(
      officeByTitle(unified, STATE, 'District Judge, 27th Judicial District').district_key,
    ).toBe('county_union:KS:court-district-27');
  });

  it('elections follow the schedules', () => {
    // Elected in part at each general (D-993): the 18th's judges on the party ballot, the 10th's
    // and the appellate courts' on the retention ballot.
    expect(electionDates(four, STATE, 'District Judge, 18th Judicial District')).toEqual(
      ELECTED_YEARS,
    );
    expect(electionDates(four, STATE, 'District Judge, 10th Judicial District')).toEqual(
      RETAINED_YEARS,
    );
    expect(electionDates(four, STATE, 'Justice, Kansas Supreme Court')).toEqual(RETAINED_YEARS);
    expect(electionDates(four, STATE, 'Judge, Kansas Court of Appeals')).toEqual(RETAINED_YEARS);
    expect(electionDates(four, STATE, 'District Judge, 15th Judicial District')).toEqual(
      ELECTED_YEARS,
    );
    expect(electionDates(unified, STATE, 'District Judge, 7th Judicial District')).toEqual(
      RETAINED_YEARS,
    );
    // One seat on a four-year term and no result-derived cycle in the capture: no year is guessed
    // (D-923).
    expect(electionDates(four, WALLACE, 'Wallace County District Magistrate Judge')).toEqual([]);
    expect(electionDates(unified, GREELEY, 'Greeley County District Magistrate Judge')).toEqual([]);
  });

  it('elected judges file by noon on June 1, retained judges file no track', () => {
    const judge = officeByTitle(four, STATE, 'District Judge, 18th Judicial District');
    const primary = electionsOf(four, judge.slug).find(
      (e) => e.kind === 'primary' && e.election_date === '2026-08-04',
    );
    expect(
      tracksOf(four, primary?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([
      ['party_primary', '2026-06-01', '12:00', 'the office of the secretary of state'],
      ['write_in', '2026-07-13', '12:00', 'the appropriate county election office'],
    ]);
    const general = electionsOf(four, judge.slug).find(
      (e) => e.kind === 'general' && e.election_date === '2026-11-03',
    );
    expect(tracksOf(four, general?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['independent', '2026-08-03'],
      ['write_in', '2026-10-12'],
    ]);
    const retained = officeByTitle(four, STATE, 'District Judge, 10th Judicial District');
    for (const election of electionsOf(four, retained.slug)) {
      expect(tracksOf(four, election.source_key)).toEqual([]);
    }
  });

  it('the judges carry the qualifications of article 3 and chapter 20', () => {
    const judge = officeByTitle(four, STATE, 'District Judge, 15th Judicial District');
    const rows = judge.eligibility?.map((e) => [e.kind, e.value]) ?? [];
    expect(rows).toContainEqual(['min_age', '30']);
    expect(rows).toContainEqual(['other', 'admitted to practice law in Kansas']);
    const magistrate = officeByTitle(four, WALLACE, 'Wallace County District Magistrate Judge');
    const magistrateRows = magistrate.eligibility?.map((e) => [e.kind, e.value]) ?? [];
    expect(magistrateRows).toContainEqual([
      'residency',
      'a resident of the county when taking the oath of office, and while in office',
    ]);
    expect(magistrate.partisan).toBe(true);
    const greeley = officeByTitle(unified, GREELEY, 'Greeley County District Magistrate Judge');
    expect(greeley.partisan).toBe(false);
  });
});
