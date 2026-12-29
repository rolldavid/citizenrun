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
import { ksRules } from '@citizenrun/rules/states/ks';
import {
  KS_COURT_PARTISAN,
  KS_COURT_RETENTION,
  ksCourtsPart,
} from '@citizenrun/rules/states/ks/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, PowerEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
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
/** District judge division numbers standing on 2024 and 2026 official Kansas ballots, by judicial district. */
const DISTRICT_DIVISIONS: Readonly<Record<number, readonly number[]>> = {
  1: [1, 2, 4, 5, 6, 7],
  2: [1, 2, 3],
  3: [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15],
  4: [1, 2, 3],
  5: [1, 2, 3],
  6: [1, 2, 3, 4, 5, 6],
  7: [1, 3, 4, 5, 6, 7],
  8: [1, 2, 3, 4, 5],
  9: [1, 2, 4],
  10: [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22],
  11: [1, 2, 3, 5, 6],
  12: [1, 2],
  13: [1, 2, 3, 4],
  14: [1, 2, 3, 4],
  15: [1, 2],
  16: [1, 2, 3],
  17: [1, 2],
  18: Array.from({ length: 30 }, (_, i) => i + 1),
  19: [1, 2, 3],
  20: [1, 2, 3],
  21: [1, 2, 3],
  22: [1, 2],
  23: [1, 2],
  24: [1],
  25: [1, 2, 3, 4],
  26: [1, 2, 3],
  27: [1, 2, 3, 4],
  28: [1, 2, 3, 4, 5, 6],
  29: Array.from({ length: 16 }, (_, i) => i + 1),
  30: [1, 2, 3, 4],
  31: [1, 3, 4],
};
/** Union-level district magistrate judge positions by judicial district (0 = unnumbered sole seat). */
const UNION_MAGISTRATE_POSITIONS: Readonly<Record<number, readonly number[]>> = {
  3: [1, 2],
  4: [2, 3],
  8: [3],
  9: [1, 2],
  10: [1, 2, 3, 4],
  11: [2],
  18: [1],
  19: [1],
  21: [2],
  25: [7],
  27: [0],
  28: [2],
  31: [3],
};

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
    const unionKey = `county_union:KS:court-district-${String(n)}`;
    for (const div of DISTRICT_DIVISIONS[n] ?? []) {
      const title =
        n === 24
          ? 'District Judge, 24th Judicial District'
          : `District Judge, ${ordinal(n)} Judicial District, Division ${String(div)}`;
      rows.push([title, 'trial-judge', 1, unionKey]);
    }
    for (const pos of UNION_MAGISTRATE_POSITIONS[n] ?? []) {
      const title =
        pos === 0
          ? `District Magistrate Judge, ${ordinal(n)} Judicial District`
          : `District Magistrate Judge, ${ordinal(n)} Judicial District, Position ${String(pos)}`;
      rows.push([title, 'trial-judge', 1, unionKey]);
    }
  }
  return rows.sort(byTitle);
}

// The window from 400 days before 14 December 2026 to 1,095 days after it holds each four-year
// seat's 2026 & 2030 cycle or 2028 cycle (primary on first Tuesday of August, K.S.A. 25-203;
// general on November election day, K.S.A. 25-101(a)).
const ELECTED_2026_CYCLE: [string, string, string | null][] = [
  ['2026-08-04', 'primary', 'democratic'],
  ['2026-08-04', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
  ['2030-08-06', 'primary', 'democratic'],
  ['2030-08-06', 'primary', 'republican'],
  ['2030-11-05', 'general', null],
];
const ELECTED_2024_CYCLE: [string, string, string | null][] = [
  ['2028-08-01', 'primary', 'democratic'],
  ['2028-08-01', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];
const RETAINED_YEARS: [string, string, string | null][] = [
  ['2026-11-03', 'retention', null],
  ['2028-11-07', 'retention', null],
];
const RETAINED_2026_CYCLE: [string, string, string | null][] = [
  ['2026-11-03', 'retention', null],
  ['2030-11-05', 'retention', null],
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
    // Two appellate courts, 175 district judge seats and 84 district magistrate judge seats
    // (64 county-type, 1 Greeley unified government, 19 judicial-district union).
    expect(entries).toHaveLength(261);
    const districtJudges = entries.filter((e) => e.key.startsWith('district-judge-district-'));
    const magistrates = entries.filter((e) => e.key.startsWith('district-magistrate-judge-'));
    expect(districtJudges).toHaveLength(175);
    expect(magistrates).toHaveLength(84);
    expect(districtJudges.every((e) => e.seats.count?.value === 1)).toBe(true);
    expect(magistrates.every((e) => e.seats.count?.value === 1)).toBe(true);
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

  it('district judges are elected or retained by district with exact division seat numbers', () => {
    for (let n = 1; n <= 31; n += 1) {
      const expectedDivs = DISTRICT_DIVISIONS[n] ?? [];
      const prefix =
        n === 24 ? 'district-judge-district-24' : `district-judge-district-${String(n)}-division-`;
      const entries = familyEntries().filter((e) =>
        n === 24 ? e.key === prefix : e.key.startsWith(prefix),
      );
      expect(entries, `district ${String(n)}`).toHaveLength(expectedDivs.length);
      const elected = ELECTED.has(n);
      for (const entry of entries) {
        expect(entry.schedule, entry.key).toBe(elected ? KS_COURT_PARTISAN : KS_COURT_RETENTION);
        expect(entry.partisan?.value, entry.key).toBe(elected);
        expect(entry.retention === null, entry.key).toBe(elected);
        expect(entry.term_years?.value, entry.key).toBe(4);
        expect(entry.district?.county_union, entry.key).toBe(`court-district-${String(n)}`);
        expect(entry.seats.count?.value, entry.key).toBe(1);
        expect(entry.stagger, entry.key).toHaveLength(1);
        expect([2024, 2026], entry.key).toContain(entry.stagger[0]?.first);
      }
    }
    // Non-contiguous gaps are preserved (e.g. 10-7, 10-12, 11-4).
    const keys = new Set(familyEntries().map((e) => e.key));
    expect(keys.has('district-judge-district-10-division-7')).toBe(false);
    expect(keys.has('district-judge-district-10-division-12')).toBe(false);
    expect(keys.has('district-judge-district-11-division-4')).toBe(false);
    expect(keys.has('district-judge-district-10-division-22')).toBe(true);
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
    const judge = officeByTitle(four, STATE, 'District Judge, 18th Judicial District, Division 4');
    expect(judge.district_key).toBe('county_union:KS:court-district-18');
    // The 15th's seven counties: Wallace alone is captured, and the union keeps it.
    expect(
      officeByTitle(four, STATE, 'District Judge, 15th Judicial District, Division 1').district_key,
    ).toBe('county_union:KS:court-district-15');
    expect(
      officeByTitle(unified, STATE, 'District Judge, 27th Judicial District, Division 1')
        .district_key,
    ).toBe('county_union:KS:court-district-27');
  });

  it('elections follow the schedules', () => {
    // Each numbered judicial seat follows its four-year cycle from the 2024 or 2026 ballot.
    expect(
      electionDates(four, STATE, 'District Judge, 18th Judicial District, Division 4'),
    ).toEqual(ELECTED_2026_CYCLE);
    expect(
      electionDates(four, STATE, 'District Judge, 10th Judicial District, Division 1'),
    ).toEqual(RETAINED_2026_CYCLE);
    expect(electionDates(four, STATE, 'Justice, Kansas Supreme Court')).toEqual(RETAINED_YEARS);
    expect(electionDates(four, STATE, 'Judge, Kansas Court of Appeals')).toEqual(RETAINED_YEARS);
    expect(
      electionDates(four, STATE, 'District Judge, 15th Judicial District, Division 1'),
    ).toEqual(ELECTED_2024_CYCLE);
    expect(
      electionDates(unified, STATE, 'District Judge, 7th Judicial District, Division 1'),
    ).toEqual(RETAINED_2026_CYCLE);
    expect(electionDates(four, WALLACE, 'Wallace County District Magistrate Judge')).toEqual(
      ELECTED_2024_CYCLE,
    );
    expect(electionDates(unified, GREELEY, 'Greeley County District Magistrate Judge')).toEqual(
      RETAINED_2026_CYCLE,
    );
  });

  it('elected judges file by noon on June 1, retained judges file no track', () => {
    const judge = officeByTitle(four, STATE, 'District Judge, 18th Judicial District, Division 4');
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
    const retained = officeByTitle(
      four,
      STATE,
      'District Judge, 10th Judicial District, Division 1',
    );
    for (const election of electionsOf(four, retained.slug)) {
      expect(tracksOf(four, election.source_key)).toEqual([]);
    }
  });

  it('the judges carry the qualifications of article 3 and chapter 20', () => {
    const judge = officeByTitle(four, STATE, 'District Judge, 15th Judicial District, Division 1');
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

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: every power is quoted from the Kansas Statutes Annotated on the Revisor of
// Statutes' site, and every expected value is written by hand from those sections.
describe('Kansas statute pass, court', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ks');
  const KSA = (page: string) => `https://www.ksrevisor.gov/statutes/chapters/${page}.html`;
  const DISTRICT_COURT = KSA('ch20/020_003_0001');
  const LANDLORD_TENANT = KSA('ch58/058_025_0042');
  const TAX_APPEALS = KSA('ch74/074_024_0026');
  const MAGISTRATE = KSA('ch20/020_003_0002b');
  const SENTENCE_REVIEW = KSA('ch21/021_068_0020');
  const RATE_REVIEW = KSA('ch66/066_001_0018a');
  const TERMS = KSA('ch25/025_003_0013');
  const RETAINED_TERMS = KSA('ch20/020_029_0008');
  const SECOND_MONDAY = {
    month: 1,
    day: null,
    nth_weekday: { n: 2, weekday: 'mon' },
    year_offset: 1,
  };

  type PowerRow = readonly [string, number, string | null, string | null];

  let merged: PilotRun;
  let mergedUnified: PilotRun;
  let mergedTemplate: StateTemplate;

  beforeAll(async () => {
    // The whole merged folder, validated with the registered module: each run's template keeps
    // only the county unions its capture holds.
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(FOLDER), {
      state: 'KS',
      officeTypeIds,
      powerIds,
      rules: ksRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    mergedTemplate = result.template;
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: ksRules,
      units: await loadPilotUnits(join(FIXTURES, 'four')),
      today: TODAY,
      now: NOW,
    });
    mergedUnified = await runPilotExpansion({
      templatePath: FOLDER,
      rules: ksRules,
      units: await loadPilotUnits(join(FIXTURES, 'unified')),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's court entry with this key: statewide, or on the county or city type. */
  function mergedEntry(key: string): OfficeEntry {
    const found = templateOfficeEntries(mergedTemplate)
      .map(({ entry }) => entry)
      .filter((e) => e.key === key && COURT_TYPES.includes(e.office_type));
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one court entry ${key}, got ${String(found.length)}`);
    }
    return only;
  }

  /** The office's power rows as [power, relevance, source_url, quote], by power id. */
  function powerRows(run: PilotRun, unit: string, title: string): PowerRow[] {
    const office = officeByTitle(run, unit, title);
    return run.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  const summary = (run: PilotRun, unit: string, title: string) =>
    powerRows(run, unit, title).map((r) => [r[0], r[1], r[2]]);

  /** An entry's powers as rows, sorted by power id. */
  const asRows = (powers: readonly PowerEntry[]): PowerRow[] =>
    powers
      .map((p): PowerRow => [p.power, p.relevance, p.source_url, p.quote])
      .sort((a, b) => a[0].localeCompare(b[0]));

  it('the merged folder carries this fragment', () => {
    for (const entry of familyEntries()) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
    // Every court entry now quotes its powers: 2 appellate, 175 district and 84 magistrate seats.
    expect(familyEntries().filter((e) => e.powers.length > 0)).toHaveLength(261);
  });

  it('statute powers carry their quotes', () => {
    // The district court's general original jurisdiction of criminal matters (20-301), the
    // landlord-tenant act's suits (58-2542, shared with the district magistrate judges, 20-302b(a))
    // and the taxpayer's district court review of a board of tax appeals order (74-2426(c)(4)(B),
    // shared with the court of appeals).
    const district = [
      ['assessment-appeals', 2, TAX_APPEALS],
      ['bail-and-sentencing', 3, DISTRICT_COURT],
      ['housing-court', 2, LANDLORD_TENANT],
    ];
    expect(summary(merged, STATE, 'District Judge, 18th Judicial District, Division 4')).toEqual(
      district,
    );
    expect(summary(merged, STATE, 'District Judge, 10th Judicial District, Division 1')).toEqual(
      district,
    );
    expect(
      summary(mergedUnified, STATE, 'District Judge, 27th Judicial District, Division 1'),
    ).toEqual(district);
    // A district magistrate judge tries misdemeanors and holds first appearances (bail), and hears
    // limited actions and other civil cases concurrently with a district judge (20-302b(a)).
    const magistrate = [
      ['bail-and-sentencing', 2, MAGISTRATE],
      ['housing-court', 2, MAGISTRATE],
    ];
    expect(summary(merged, WALLACE, 'Wallace County District Magistrate Judge')).toEqual(
      magistrate,
    );
    expect(summary(mergedUnified, GREELEY, 'Greeley County District Magistrate Judge')).toEqual(
      magistrate,
    );
    // The appellate courts may reverse or affirm a sentence (21-6820(f)); the court of appeals
    // alone reviews a rate order of the corporation commission (66-118a(b)) and takes the appeal
    // of a board of tax appeals order unless the taxpayer chooses the district court
    // (74-2426(c)(4)(A)).
    expect(summary(merged, STATE, 'Justice, Kansas Supreme Court')).toEqual([
      ['bail-and-sentencing', 2, SENTENCE_REVIEW],
    ]);
    expect(summary(merged, STATE, 'Judge, Kansas Court of Appeals')).toEqual([
      ['assessment-appeals', 2, TAX_APPEALS],
      ['bail-and-sentencing', 2, SENTENCE_REVIEW],
      ['utility-rates', 2, RATE_REVIEW],
    ]);
    // Each office's rows carry its entry's quotes and pages.
    const offices: readonly (readonly [PilotRun, string, string, string])[] = [
      [merged, STATE, 'Justice, Kansas Supreme Court', 'supreme-court-justice'],
      [merged, STATE, 'Judge, Kansas Court of Appeals', 'court-of-appeals-judge'],
      [
        merged,
        STATE,
        'District Judge, 18th Judicial District, Division 4',
        'district-judge-district-18-division-4',
      ],
      [
        merged,
        STATE,
        'District Judge, 10th Judicial District, Division 1',
        'district-judge-district-10-division-1',
      ],
      [
        merged,
        WALLACE,
        'Wallace County District Magistrate Judge',
        'district-magistrate-judge-district-15-position-4',
      ],
      [
        mergedUnified,
        GREELEY,
        'Greeley County District Magistrate Judge',
        'district-magistrate-judge-greeley',
      ],
    ];
    for (const [run, unit, title, key] of offices) {
      expect(powerRows(run, unit, title), key).toEqual(asRows(mergedEntry(key).powers));
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // Both trial-judge defaults are carried, each now quoted: a district judge keeps bail and
    // sentencing at 3 and eviction cases at 2; a district magistrate judge's bail and sentencing
    // is 2, since a felony is tried and sentenced by a district judge (20-302b(a)).
    expect([...(defaults.get('trial-judge') ?? [])]).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    // The appellate type has no default: its rows are the statutes' alone.
    expect(defaults.get('state-appellate-judge')).toBeUndefined();
    for (const [run, unit, title] of [
      [merged, STATE, 'District Judge, 18th Judicial District, Division 4'],
      [merged, WALLACE, 'Wallace County District Magistrate Judge'],
    ] as const) {
      const rows = powerRows(run, unit, title);
      expect(rows.map((r) => r[0]).filter((id) => id !== 'assessment-appeals')).toEqual([
        'bail-and-sentencing',
        'housing-court',
      ]);
      for (const row of rows) {
        expect(row[3], `${title} ${row[0]}`).not.toBeNull();
      }
    }
  });

  it('trial courts sit on their county unions', () => {
    // Sedgwick County is the 18th Judicial District: 30 numbered single-seat divisions on the party ballot.
    const elected = officeByTitle(
      merged,
      STATE,
      'District Judge, 18th Judicial District, Division 30',
    );
    expect([elected.office_type_id, elected.seats, elected.district_key]).toEqual([
      'trial-judge',
      1,
      'county_union:KS:court-district-18',
    ]);
    expect(mergedEntry('district-judge-district-18-division-30').term_years?.value).toBe(4);
    // Johnson County is the 10th: 20 numbered single-seat divisions (with gaps at 7 and 12), retained.
    const retained = officeByTitle(
      merged,
      STATE,
      'District Judge, 10th Judicial District, Division 22',
    );
    expect([retained.office_type_id, retained.seats, retained.district_key]).toEqual([
      'trial-judge',
      1,
      'county_union:KS:court-district-10',
    ]);
  });

  it('courts of one county are county offices', () => {
    // K.S.A. 20-338 places a district magistrate judge position in Wallace County; the Greeley
    // County position sits on the unified government's city unit.
    const wallace = officeByTitle(merged, WALLACE, 'Wallace County District Magistrate Judge');
    expect([wallace.office_type_id, wallace.seats, wallace.district_key]).toEqual([
      'trial-judge',
      1,
      'tiger:county:20199',
    ]);
    const greeley = officeByTitle(
      mergedUnified,
      GREELEY,
      'Greeley County District Magistrate Judge',
    );
    expect([greeley.office_type_id, greeley.seats, greeley.district_key]).toEqual([
      'trial-judge',
      1,
      'tiger:concity:2028410',
    ]);
  });

  it('terms start as the law says', () => {
    // An elected district judge or district magistrate judge: K.S.A. 25-313(a), "the second
    // Monday in January next after the election" for every state, district and county officer.
    for (const key of [
      'district-judge-district-18-division-4',
      'district-magistrate-judge-district-15-position-4',
    ]) {
      const start = mergedEntry(key).term_start;
      expect([start?.value, start?.citation, start?.source_url], key).toEqual([
        SECOND_MONDAY,
        'K.S.A. 25-313(a)',
        TERMS,
      ]);
      // Elected on 3 November 2026, the judge takes office on Monday 11 January 2027.
      expect(start === null ? null : termStartDate(start.value, 2026), key).toBe('2027-01-11');
    }
    // A retained judge keeps the wave's start, the second Monday of January (20-2908).
    const retained = mergedEntry('district-judge-district-10-division-1').term_start;
    expect([retained?.value, retained?.citation, retained?.source_url]).toEqual([
      SECOND_MONDAY,
      'K.S.A. 20-2908',
      RETAINED_TERMS,
    ]);
    // Every court entry has its start now.
    expect(familyEntries().filter((e) => e.term_start === null)).toEqual([]);
  });
});
