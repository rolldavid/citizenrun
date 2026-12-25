// North Dakota's courts fragment, alone (D-950): checked as a fragment and expanded over the
// captured rows of Burleigh County (38015, the South Central Judicial District) and Cass County
// (38017, the East Central), with the courts part composed alone on the federal holiday list.
// Every expected value is written by hand from the fragment, the cited sections and the Secretary
// of State's calendars; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ndRules } from '@citizenrun/rules/states/nd';
import {
  ND_COURT_DISTRICT,
  ND_COURT_JUDICIAL,
  ND_COURT_SUPREME,
  ndCourtsPart,
} from '@citizenrun/rules/states/nd/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nd', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nd', 'courts');

const STATE = 'state:ND';
const BURLEIGH_COUNTY = 'census:131854';
const CASS_COUNTY = 'census:184080';

/** North Dakota's 53 counties by GEOID, as stage 1 names them. */
const COUNTY_GEOIDS = Array.from(
  { length: 53 },
  (_, i) => `38${String(2 * i + 1).padStart(3, '0')}`,
);

/** N.D. Sup. Ct. Admin. R. 7(a): the judgeships of each judicial district. */
const JUDGESHIPS: Readonly<Record<string, number>> = {
  'northwest': 6, 'north-central': 5, 'northeast': 6, 'northeast-central': 6,
  'east-central': 11, 'southeast': 7, 'south-central': 10, 'southwest': 4,
}; // prettier-ignore

const federal = (year: number) => ({ state: 'ND', year, holidays: federalHolidays(year) });

/** The part alone, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'ND',
  holidays: federal,
  parts: [ndCourtsPart],
});

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the courts
 * part does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates while every id of this fragment must be one the courts part exports.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const { legislature, federal: congress } = fragment.template;
  const entries = [
    ...legislature,
    congress.us_house,
    congress.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      PART_RULES.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      PART_RULES.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

let fragmentText: string;
let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'ND',
    holidays: federal,
    parts: [ndCourtsPart, stubPart(fragment)],
  });
  tmp = await mkdtemp(join(tmpdir(), 'nd-courts-'));
  const templatePath = join(tmp, 'nd.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function courtOffice(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(title: string): [string, string, string | null][] {
  return electionsOf(run, courtOffice(title).slug).map((e) => [e.election_date, e.kind, e.party]);
}

const judge = (district: string, n: number) =>
  `District Judge, ${district} Judicial District, Judgeship No. ${String(n)}`;
const JUSTICE = 'Justice of the North Dakota Supreme Court';

// 16.1-11-01 and 16.1-13-01: the primary of 9 June 2026 and the general of 3 November 2026; those
// of 13 June and 7 November 2028. The window from 400 days before 16 November 2026 to 1,095 days
// after it holds 2026 and 2028.
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-06-09', 'primary', null],
  ['2026-11-03', 'general', null],
];
const ELECTED_2028: [string, string, string | null][] = [
  ['2028-06-13', 'primary', null],
  ['2028-11-07', 'general', null],
];

describe('North Dakota courts fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'courts', { officeTypeIds }, { state: 'ND' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(fragment.text, {
      state: 'ND',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const entries = fragment.template.statewide.filter((e) => COURT_TYPES.has(e.office_type));
    // One Supreme Court entry and the 55 judgeships of Rule 7(a); no government type, no other key.
    expect(entries).toHaveLength(56);
    expect(Object.keys(JUDGESHIPS).reduce((sum, d) => sum + (JUDGESHIPS[d] ?? 0), 0)).toBe(55);
    expect([...new Set(entries.map((e) => e.schedule))]).toEqual([
      ND_COURT_SUPREME,
      ND_COURT_DISTRICT,
    ]);
    expect([...new Set(entries.map((e) => e.track_set))]).toEqual([ND_COURT_JUDICIAL]);
    expect([...ndCourtsPart.schedules].sort()).toEqual([ND_COURT_DISTRICT, ND_COURT_SUPREME]);
    expect(fragment.stubbed).not.toContain('statewide');
    // Every judge is on the no-party ballot (16.1-11-08), none says registered voter, and North
    // Dakota has no retention election.
    expect(entries.map((e) => e.partisan?.value)).toEqual(entries.map(() => false));
    expect(entries.map((e) => e.retention)).toEqual(entries.map(() => null));
    expect(fragmentText).not.toContain('registered_voter');
  });

  it('the judicial districts partition the 53 counties', () => {
    // N.D. Sup. Ct. Admin. R. 6, § 1: eight districts; every county in exactly one.
    const sets = fragment.template.county_sets;
    expect(sets.map((s) => [s.id, s.counties.length])).toEqual([
      ['court-northwest', 3],
      ['court-north-central', 3],
      ['court-northeast', 11],
      ['court-northeast-central', 2],
      ['court-east-central', 3],
      ['court-southeast', 14],
      ['court-south-central', 9],
      ['court-southwest', 8],
    ]);
    const members = sets.flatMap((s) => s.counties);
    expect([...members].sort()).toEqual(COUNTY_GEOIDS);
    // Each district's judgeships sit on its union, one office per judgeship.
    for (const [district, count] of Object.entries(JUDGESHIPS)) {
      const onUnion = fragment.template.statewide.filter(
        (e) => e.district?.county_union === `court-${district}`,
      );
      expect(onUnion.map((e) => e.key)).toEqual(
        Array.from({ length: count }, (_, i) => `district-judge-${district}-${String(i + 1)}`),
      );
    }
  });

  it('each saved unit expands to its offices', () => {
    // The capture holds Burleigh and Cass, so the template is narrowed to the South Central and
    // East Central unions: the justice and their 10 and 11 judgeships, all on the state's row.
    const offices = officesOf(run, STATE)
      .filter((o) => COURT_TYPES.has(o.office_type_id))
      .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.placeholder]);
    expect(offices).toHaveLength(22);
    expect(offices).toContainEqual([JUSTICE, 'state-appellate-judge', 5, 10, false, false]);
    for (let n = 1; n <= 11; n += 1) {
      expect(offices).toContainEqual([judge('East Central', n), 'trial-judge', 1, 6, false, false]);
    }
    for (let n = 1; n <= 10; n += 1) {
      expect(offices).toContainEqual([
        judge('South Central', n),
        'trial-judge',
        1,
        6,
        false,
        false,
      ]);
    }
    // 27-02-02 and 27-05-03: the annual salaries.
    expect(courtOffice(JUSTICE).pay_annual_cents).toBe(20724900);
    expect(courtOffice(judge('East Central', 1)).pay_annual_cents).toBe(18436600);
    // No court office sits on a county.
    for (const county of [BURLEIGH_COUNTY, CASS_COUNTY]) {
      expect(officesOf(run, county).filter((o) => COURT_TYPES.has(o.office_type_id))).toEqual([]);
    }
  });

  it('district judges sit on their county unions', () => {
    expect(courtOffice(judge('East Central', 7)).district_key).toBe(
      'county_union:ND:court-east-central',
    );
    expect(courtOffice(judge('South Central', 3)).district_key).toBe(
      'county_union:ND:court-south-central',
    );
    expect(
      officesOf(run, STATE).filter((o) => o.district_key === 'county_union:ND:court-east-central'),
    ).toHaveLength(11);
    expect(courtOffice(JUSTICE).district_key).toBe('tiger:state:38');
  });

  it('elections follow the schedules', () => {
    // Art. VI, § 7 and the stagger groups: one seat in 2026 (group E, 2036 class) and one in 2028
    // (group A, the seat elected in 2018).
    expect(electionDates(JUSTICE)).toEqual([...ELECTED_2026, ...ELECTED_2028]);
    // The 2026 calendar lists East Central 1, 5, 6, 7, 9, 10 and 11 (No. 10 is an unexpired term
    // next up in 2030); 2022's 2, 3 and 4 come back in 2028; 2024's 8 is next elected in 2030.
    const elected2030 = [
      ['2030-06-11', 'primary', null],
      ['2030-11-05', 'general', null],
    ];
    const elected2032 = [
      ['2032-06-08', 'primary', null],
      ['2032-11-02', 'general', null],
    ];
    for (const n of [1, 5, 6, 7, 9]) {
      expect(electionDates(judge('East Central', n)), String(n)).toEqual([
        ...ELECTED_2026,
        ...elected2032,
      ]);
    }
    for (const n of [10, 11]) {
      expect(electionDates(judge('East Central', n)), String(n)).toEqual([
        ...ELECTED_2026,
        ...elected2030,
      ]);
    }
    for (const n of [2, 3, 4]) {
      expect(electionDates(judge('East Central', n)), String(n)).toEqual(ELECTED_2028);
    }
    expect(electionDates(judge('East Central', 8))).toEqual(elected2030);
    // South Central: 2026's 2 (unexpired 4-year term, next 2030) and 6, 7, 8, 10 (next 2032);
    // 2022's 5 and 2024's 9 ("term ends 12/31/28") in 2028; 3 and 4 in 2030; No. 1 has none.
    expect(electionDates(judge('South Central', 2)), '2').toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    for (const n of [6, 7, 8, 10]) {
      expect(electionDates(judge('South Central', n)), String(n)).toEqual([
        ...ELECTED_2026,
        ...elected2032,
      ]);
    }
    for (const n of [5, 9]) {
      expect(electionDates(judge('South Central', n)), String(n)).toEqual(ELECTED_2028);
    }
    expect(electionDates(judge('South Central', 1)), '1').toEqual([]);
    for (const n of [3, 4]) {
      expect(electionDates(judge('South Central', n)), String(n)).toEqual(elected2030);
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder (data/templates/nd, every family's
// fragment) with the registered module, over the same saved units. Each expected value is written
// by hand from the fragment, N.D. Const. art. VI, § 8 and N.D.C.C. §§ 29-08-03.1 and 47-32-01 (the
// powers), § 44-01-03 (the term start) and N.D. Sup. Ct. Admin. R. 6 and 7 (the districts).
describe('North Dakota statute pass, court', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'nd');
  let statute: PilotRun;

  beforeAll(async () => {
    statute = await runPilotExpansion({
      templatePath: FOLDER,
      rules: ndRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string) {
    const found = statute.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function officeOf(title: string) {
    const found = officesOf(statute, STATE).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function powersOf(key: string) {
    const slug = officeOf(entry(key).title).slug;
    return statute.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // Every court entry of the state: the fragment's, which the merged folder carries unchanged (the
  // run keeps only the courts of the captured counties).
  const courtEntries = () =>
    fragment.template.statewide.filter((e) => COURT_TYPES.has(e.office_type));

  type PowerRow = readonly [power: string, relevance: number, url: string, citation: string];

  // The district court has original jurisdiction of all causes (art. VI, § 8) and an eviction is
  // brought in it alone (47-32-01); the Supreme Court sets the uniform bail schedule the district
  // court applies before a first appearance (29-08-03.1(1)).
  const DISTRICT: PowerRow[] = [
    ['bail-and-sentencing', 3, 'https://ndlegis.gov/constit/a06.pdf', 'N.D. Const. art. VI, § 8'],
    ['housing-court', 3, 'https://ndlegis.gov/cencode/t47c32.pdf', 'N.D.C.C. § 47-32-01'],
  ];
  const SUPREME: PowerRow[] = [
    [
      'bail-and-sentencing',
      2,
      'https://ndlegis.gov/cencode/t29c08.pdf',
      'N.D.C.C. § 29-08-03.1(1)',
    ],
  ];

  // Orders rows by their first column.
  const byPower = (a: readonly unknown[], b: readonly unknown[]) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

  it('statute powers carry their quotes', () => {
    const cases: [string, PowerRow[]][] = [
      ['supreme-court-justice', SUPREME],
      ['district-judge-east-central-7', DISTRICT],
      ['district-judge-south-central-3', DISTRICT],
    ];
    for (const [key, list] of cases) {
      expect(
        powersOf(key).map((p) => [p.power_id, p.relevance, p.source_url]),
        key,
      ).toEqual(list.map(([power, relevance, url]) => [power, relevance, url]).sort(byPower));
      // Each office row carries the entry's own quote, word for word.
      const own = entry(key)
        .powers.map((p) => [p.power, p.quote, p.source_url])
        .sort(byPower);
      expect(
        powersOf(key).map((p) => [p.power_id, p.quote, p.source_url]),
        key,
      ).toEqual(own);
    }
    expect(
      powersOf('district-judge-east-central-7').find((p) => p.power_id === 'housing-court')?.quote,
    ).toBe(
      'An action of eviction to recover the possession of real estate is maintainable in the proper district court when:',
    );
    expect(powersOf('supreme-court-justice').map((p) => p.quote)).toEqual([
      'The supreme court shall establish a uniform bail schedule to apply when an individual has been taken into custody and has not yet appeared before the district court for a violation of a state offense to achieve substantial uniformity of bail in district court.',
    ]);
    // Every court entry of the state carries its court's list.
    const lists = courtEntries().map(
      (e) =>
        [e.key, e.powers.map((p) => [p.power, p.relevance, p.source_url, p.citation])] as const,
    );
    expect(lists).toHaveLength(56);
    for (const [key, powers] of lists) {
      expect(powers, key).toEqual(key === 'supreme-court-justice' ? SUPREME : DISTRICT);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect([...(defaults.get('trial-judge') ?? new Map<string, number>())]).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    expect(defaults.get('state-appellate-judge')).toBeUndefined();
    // The district judge carries both defaults, each now quoted; housing-court is 3, not the
    // default's 2, because no other court hears an eviction (47-32-01).
    const rows = powersOf('district-judge-south-central-3');
    expect(rows.map((p) => [p.power_id, p.relevance])).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 3],
    ]);
    for (const row of rows) {
      expect(row.quote, row.power_id).not.toBeNull();
    }
    // The Supreme Court's type has no default: its one row is the statute's.
    expect(powersOf('supreme-court-justice').map((p) => [p.power_id, p.relevance])).toEqual([
      ['bail-and-sentencing', 2],
    ]);
  });

  it('trial courts sit on their county unions', () => {
    // Burleigh (38015) is in the South Central Judicial District and Cass (38017) in the East
    // Central (Rule 6, § 1(g), (e)); each judgeship is one office of one seat on its union (Rule
    // 7(a)), with art. VI, § 9's six-year term on the no-party ballot.
    const setOf = (geoid: string) =>
      statute.template.template.county_sets
        .filter((set) => set.counties.includes(geoid))
        .map((set) => set.id);
    expect([setOf('38015'), setOf('38017')]).toEqual([
      ['court-south-central'],
      ['court-east-central'],
    ]);
    for (const [district, label, count] of [
      ['south-central', 'South Central', 10],
      ['east-central', 'East Central', 11],
    ] as const) {
      const union = `county_union:ND:court-${district}`;
      expect(
        officesOf(statute, STATE)
          .filter((o) => o.district_key === union)
          .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.partisan])
          .sort(byPower),
        district,
      ).toEqual(
        Array.from({ length: count }, (_, i) => [
          judge(label, i + 1),
          'trial-judge',
          1,
          6,
          false,
        ]).sort(byPower),
      );
    }
    expect(
      statute.expand.districts
        .filter((d) => d.source_key.startsWith('county_union:ND:court-'))
        .map((d) => d.source_key)
        .sort(),
    ).toEqual(['county_union:ND:court-east-central', 'county_union:ND:court-south-central']);
  });

  it('no county elects a court of its own', () => {
    // County courts were abolished (27-05-00.1(1)), so no county government type carries a court
    // office and no county's unit holds one; every judge sits on the state or a district union.
    const typeCourts = statute.template.template.government_types.flatMap((g) =>
      g.offices.filter((o) => COURT_TYPES.has(o.office_type)).map((o) => `${g.key}:${o.key}`),
    );
    expect(typeCourts).toEqual([]);
    for (const county of [BURLEIGH_COUNTY, CASS_COUNTY]) {
      expect(
        officesOf(statute, county).filter((o) => COURT_TYPES.has(o.office_type_id)),
        county,
      ).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // 44-01-03: state and district officers take office on January 1 next after their election.
    for (const key of [
      'supreme-court-justice',
      'district-judge-east-central-7',
      'district-judge-south-central-3',
    ]) {
      const rule = entry(key).term_start;
      expect(rule?.value, key).toEqual({ month: 1, day: 1, nth_weekday: null, year_offset: 1 });
      expect(rule?.citation, key).toBe('N.D.C.C. § 44-01-03');
      expect(rule === null ? null : termStartDate(rule.value, 2026), key).toBe('2027-01-01');
    }
    for (const e of courtEntries()) {
      expect(e.term_start?.citation, e.key).toBe('N.D.C.C. § 44-01-03');
    }
  });

  it('no court has a retention election', () => {
    // Art. VI, §§ 7 and 9: justices and district judges are chosen at contested no-party
    // elections; no section puts a judge to a yes-or-no vote.
    for (const e of courtEntries()) {
      expect(e.retention, e.key).toBeNull();
    }
    expect(statute.expand.elections.filter((e) => e.kind === 'retention')).toEqual([]);
    expect(electionsOf(statute, officeOf(JUSTICE).slug).map((e) => e.kind)).toEqual([
      'primary',
      'general',
      'primary',
      'general',
    ]);
  });
});
