// Oklahoma's courts fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Oklahoma County (40109, Judicial District No. 7), Tulsa County (40143, District
// No. 14 with Pawnee County), Cleveland County (40027, District No. 21 with Garvin and McClain) and
// Cimarron County (40025, District No. 1 with Beaver, Texas and Harper) and the state's own row,
// with the courts part composed alone on the federal holiday list. The appellate seats and the
// district judges elected by more than one county are statewide entries, the second on their
// judicial districts' county unions; the district judges of a one-county district and every
// county's associate district judge are extension entries of the county type. Every expected value
// is written by hand from the fragment, the cited sections and the 2026 filing packets; only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  OK_COURT_DISTRICT,
  OK_COURT_RETENTION,
  okCourtsPart,
} from '@citizenrun/rules/states/ok/courts';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ok', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ok', 'courts');

const OKLAHOMA_COUNTY = 'census:193931';
const TULSA_COUNTY = 'census:193932';
const CLEVELAND_COUNTY = 'census:225362';
const CIMARRON_COUNTY = 'census:173324';
const STATE = 'state:OK';
const COUNTIES: readonly [string, string, string][] = [
  [OKLAHOMA_COUNTY, 'Oklahoma County', '40109'],
  [TULSA_COUNTY, 'Tulsa County', '40143'],
  [CLEVELAND_COUNTY, 'Cleveland County', '40027'],
  [CIMARRON_COUNTY, 'Cimarron County', '40025'],
];

const HOLIDAYS = (year: number) => ({ state: 'OK', year, holidays: federalHolidays(year) });
const COURT_TYPES: readonly string[] = FAMILY_OFFICE_TYPES.courts;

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
      okCourtsPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      okCourtsPart.trackSets,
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
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'OK',
    holidays: HOLIDAYS,
    parts: [okCourtsPart, stubPart(fragment)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'ok-courts-'));
  const templatePath = join(scratch, 'ok.yaml');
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
function courtOffices(unit: string): Row[] {
  return officesOf(run, unit)
    .filter((o) => COURT_TYPES.includes(o.office_type_id))
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.district_key])
    .sort(byTitle);
}

function officeByTitle(unit: string, title: string) {
  const found = officesOf(run, unit).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(unit: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(unit, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

// Const. art. VII, § 8(f) and the 2024 Terms of Office: the district courts' judgeships elected in
// 2026 and every four years. The window from 400 days before 14 December 2026 to 1,095 days after
// it holds the 2026 primary (26 O.S. § 1-102) and general, and no 2030 election.
const DISTRICT_2026: [string, string, string | null][] = [
  ['2026-06-16', 'primary', null],
  ['2026-11-03', 'general', null],
];

const STATE_DISTRICT = 'tiger:state:40';

/** The appellate seats, each on the state's own district, worked by hand from the fragment. */
function appellateRows(): Row[] {
  const rows: Row[] = [];
  for (let n = 1; n <= 9; n += 1) {
    rows.push([
      `Justice of the Supreme Court, District ${String(n)}`,
      'state-appellate-judge',
      1,
      STATE_DISTRICT,
    ]);
  }
  for (let n = 1; n <= 5; n += 1) {
    rows.push([
      `Judge of the Court of Criminal Appeals, District ${String(n)}`,
      'state-appellate-judge',
      1,
      STATE_DISTRICT,
    ]);
  }
  for (let d = 1; d <= 6; d += 1) {
    for (const o of [1, 2]) {
      rows.push([
        `Judge of the Court of Civil Appeals, District ${String(d)}, Office ${String(o)}`,
        'state-appellate-judge',
        1,
        STATE_DISTRICT,
      ]);
    }
  }
  return rows;
}

/** The district judges of the captured counties' multi-county districts, on their unions. */
function unionRows(): Row[] {
  const rows: Row[] = [
    ['District Judge, District 1, Office 1', 'trial-judge', 1, 'county_union:OK:court-district-1'],
  ];
  for (const o of [1, 3, 5, 7, 9, 10, 12, 13, 14]) {
    rows.push([
      `District Judge, District 14, Office ${String(o)}`,
      'trial-judge',
      1,
      'county_union:OK:court-district-14',
    ]);
  }
  for (const o of [1, 2, 3, 4, 5]) {
    rows.push([
      `District Judge, District 21, Office ${String(o)}`,
      'trial-judge',
      1,
      'county_union:OK:court-district-21',
    ]);
  }
  return rows;
}

describe('Oklahoma courts fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'courts', { officeTypeIds }, { state: 'OK' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(fragment.text, {
      state: 'OK',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const entries = familyEntries();
    // 26 retention seats, 50 district judges on unions, 12 on one county and the associate judges.
    expect(entries).toHaveLength(89);
    expect(new Set(entries.map((e) => e.schedule))).toEqual(
      new Set([OK_COURT_RETENTION, OK_COURT_DISTRICT]),
    );
    expect(new Set(entries.map((e) => e.track_set))).toEqual(
      new Set([OK_COURT_RETENTION, OK_COURT_DISTRICT]),
    );
    for (const e of entries) {
      expect([e.schedule, e.track_set], e.key).toEqual(
        e.office_type === 'state-appellate-judge'
          ? [OK_COURT_RETENTION, OK_COURT_RETENTION]
          : [OK_COURT_DISTRICT, OK_COURT_DISTRICT],
      );
    }
    expect(okCourtsPart.schedules).toEqual([OK_COURT_RETENTION, OK_COURT_DISTRICT]);
    expect(okCourtsPart.trackSets).toEqual([OK_COURT_RETENTION, OK_COURT_DISTRICT]);
    expect(entries.filter((e) => e.placeholder === true)).toEqual([]);
    // Twenty-four judicial district unions, each named court-.
    const sets = fragment.template.county_sets.filter((set) => set.id.startsWith('court-'));
    expect(sets).toHaveLength(24);
    expect(sets.find((set) => set.id === 'court-district-14')?.counties).toEqual([
      '40117',
      '40143',
    ]);
    expect(sets.find((set) => set.id === 'court-district-21')?.counties).toEqual([
      '40027',
      '40049',
      '40087',
    ]);
  });

  it('every judge is elected without party designation and every justice is retained by majority', () => {
    for (const e of familyEntries()) {
      expect(e.partisan?.value, e.key).toBe(false);
      expect(e.wikidata_position, e.key).toBeNull();
      if (e.office_type === 'state-appellate-judge') {
        expect([e.retention?.threshold_pct.value, e.retention?.comparison], e.key).toEqual([
          50,
          'more_than',
        ]);
        expect(e.term_years?.value, e.key).toBe(6);
        expect(e.district, e.key).toBeNull();
        expect(e.roster_url, e.key).toBe(
          'https://oklahoma.gov/content/dam/ok/en/elections/rosters/officer-roster-2024.pdf',
        );
      } else {
        expect(e.retention, e.key).toBeNull();
        expect(e.term_years?.value, e.key).toBe(4);
        expect(e.pay, e.key).toBeNull();
      }
      expect(e.term_start?.value, e.key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'mon' },
        year_offset: 1,
      });
    }
  });

  it('each saved unit expands to its offices', () => {
    expect(courtOffices(STATE)).toEqual([...appellateRows(), ...unionRows()].sort(byTitle));
    const oklahoma: Row[] = [
      ...[5, 6, 7, 8, 13, 14, 15].map((o): Row => [
        `District Judge, District 7, Office ${String(o)}`,
        'trial-judge',
        1,
        'tiger:county:40109',
      ]),
      ['Oklahoma County Associate District Judge', 'trial-judge', 1, 'tiger:county:40109'],
    ];
    expect(courtOffices(OKLAHOMA_COUNTY)).toEqual(oklahoma.sort(byTitle));
    for (const [key, county, geoid] of COUNTIES.slice(1)) {
      expect(courtOffices(key), county).toEqual([
        [`${county} Associate District Judge`, 'trial-judge', 1, `tiger:county:${geoid}`],
      ]);
    }
    for (const [key, county] of COUNTIES) {
      expect(
        officesOf(run, key).filter((o) => COURT_TYPES.includes(o.office_type_id) && o.placeholder),
        county,
      ).toEqual([]);
    }
  });

  it('the appellate seats stand for retention in the years their terms end', () => {
    // The 2024 Terms of Office: Supreme Court District 1 next on the ballot in 2026, District 2 in
    // 2028 and District 3 in 2024 (and so 2030, after the window); Court of Civil Appeals District
    // 1, Office 1 in 2026.
    expect(electionDates(STATE, 'Justice of the Supreme Court, District 1')).toEqual([
      ['2026-11-03', 'retention', null],
    ]);
    expect(electionDates(STATE, 'Justice of the Supreme Court, District 2')).toEqual([
      ['2028-11-07', 'retention', null],
    ]);
    expect(electionDates(STATE, 'Justice of the Supreme Court, District 3')).toEqual([]);
    expect(
      electionDates(STATE, 'Judge of the Court of Civil Appeals, District 1, Office 1'),
    ).toEqual([['2026-11-03', 'retention', null]]);
    // A retention question takes no filing track.
    const justice = officeByTitle(STATE, 'Justice of the Supreme Court, District 1');
    for (const election of electionsOf(run, justice.slug)) {
      expect(tracksOf(run, election.source_key)).toEqual([]);
    }
  });

  it('district judges sit on their county unions', () => {
    // 20 O.S. § 92.15a: District No. 14's at-large offices on the Pawnee and Tulsa union, its
    // electoral-division offices held; § 92.22: District No. 21's five on its three counties.
    const office14 = officeByTitle(STATE, 'District Judge, District 14, Office 1');
    expect(office14.district_key).toBe('county_union:OK:court-district-14');
    expect(electionDates(STATE, 'District Judge, District 14, Office 1')).toEqual(DISTRICT_2026);
    for (const o of [2, 4, 6, 8, 11]) {
      expect(
        officesOf(run, STATE).filter(
          (x) => x.title === `District Judge, District 14, Office ${String(o)}`,
        ),
      ).toEqual([]);
    }
    expect(electionDates(STATE, 'District Judge, District 21, Office 2')).toEqual(DISTRICT_2026);
    expect(electionDates(STATE, 'District Judge, District 1, Office 1')).toEqual(DISTRICT_2026);
  });

  it('elections follow the schedules', () => {
    for (const title of [
      'District Judge, District 7, Office 5',
      'Oklahoma County Associate District Judge',
    ]) {
      expect(electionDates(OKLAHOMA_COUNTY, title), title).toEqual(DISTRICT_2026);
    }
    // District No. 7's electoral-division offices (20 O.S. § 92.8a) are held, not expanded.
    for (const o of [1, 2, 3, 4, 9, 10, 11, 12]) {
      expect(
        officesOf(run, OKLAHOMA_COUNTY).filter(
          (x) => x.title === `District Judge, District 7, Office ${String(o)}`,
        ),
      ).toEqual([]);
    }
    const judge = officeByTitle(OKLAHOMA_COUNTY, 'District Judge, District 7, Office 5');
    const primary = electionsOf(run, judge.slug).find((e) => e.kind === 'primary');
    // 26 O.S. § 5-110: 8 a.m. the first Wednesday of April to 5 p.m. the Friday after it, with the
    // State Election Board (§ 5-102), $500 (§ 5-112(A)(2)(g)).
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        'nonpartisan',
        '2026-04-01',
        '2026-04-03',
        '17:00',
        50_000,
        'The Secretary of the State Election Board',
      ],
    ]);
    const general = electionsOf(run, judge.slug).find((e) => e.kind === 'general');
    expect(tracksOf(run, general?.source_key ?? '')).toEqual([]);
  });

  it('the judges carry the qualifications of article VII', () => {
    const judge = officeByTitle(CLEVELAND_COUNTY, 'Cleveland County Associate District Judge');
    const rows = judge.eligibility?.map((e) => [e.kind, e.value]) ?? [];
    expect(rows).toContainEqual(['residency', 'an elector of the county when filing']);
    expect(rows).toContainEqual([
      'other',
      'at least two years as a licensed practicing attorney or judge of a court of record in Oklahoma',
    ]);
    const justice = officeByTitle(STATE, 'Justice of the Supreme Court, District 4');
    const justiceRows = justice.eligibility?.map((e) => [e.kind, e.value]) ?? [];
    expect(justiceRows).toContainEqual(['min_age', '30']);
    expect(justiceRows).toContainEqual([
      'residency',
      'resides in Supreme Court Judicial District No. 4 (Congressional District No. 3 as constituted on January 8, 2019)',
    ]);
    // 20 O.S. § 3.1(A)(2): an associate justice's salary.
    expect(justice.pay_annual_cents).toBe(18_561_200);
  });
});
