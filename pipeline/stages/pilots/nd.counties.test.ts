// North Dakota's counties fragment, alone (D-950): checked as a fragment and expanded over the
// captured rows of Burleigh County (38015, whose home rule charter fixes five commissioners and
// keeps a combined auditor/treasurer), Cass County (38017, the most populous) and Slope County
// (38087, the least populous), with the counties part composed alone on the federal holiday list.
// Every expected value is written by hand from the fragment, the cited sections and the capture's
// listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ND_COUNTY_NONPARTISAN, ndCountiesPart } from '@citizenrun/rules/states/nd/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nd', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nd', 'counties');

const BURLEIGH_COUNTY = 'census:131854'; // population 103,107
const CASS_COUNTY = 'census:184080'; // population 200,945
const SLOPE_COUNTY = 'census:209001'; // population 660

const federal = (year: number) => ({ state: 'ND', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no North Dakota part exports yet. A test-only part declares those ids, and only
 * those, with no contests, so the merged template validates while every id of this fragment must
 * be one the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !ndCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !ndCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'ND', holidays: federal, parts: [ndCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'nd-counties-'));
  const templatePath = join(tmp, 'nd.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

type Row = [string, string, number, boolean];

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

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

/** A county on 11-10-02's default officers and the commission's placeholder entry. */
function onDefaults(county: string): Row[] {
  return (
    [
      [`${county} Auditor`, 'county-clerk', 1, false],
      [`${county} Board of Commissioners`, 'county-commission', 1, true],
      [`${county} Recorder`, 'county-row-other', 1, false],
      [`${county} Sheriff`, 'sheriff', 1, false],
      [`${county} State's Attorney`, 'district-attorney', 1, false],
      [`${county} Treasurer`, 'county-treasurer', 1, false],
    ] satisfies Row[]
  ).sort(byTitle);
}

describe('North Dakota counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'ND' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'ND',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    const offices = county.flatMap((t) => t.offices);
    expect(offices.map((o) => o.key)).toEqual([
      'burleigh-county-commissioners',
      'county-commissioners',
      'county-auditor',
      'recorder',
      'county-treasurer',
      'sheriff',
      'states-attorney',
    ]);
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([ND_COUNTY_NONPARTISAN]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([ND_COUNTY_NONPARTISAN]);
    // 11-10-10 sets only floors under the salaries the county boards fix (11-10-10.1), so the
    // part gives no countyPay.
    expect(whole.template.county_pay).toBe('local');
    expect(ndCountiesPart.countyPay).toBeUndefined();
    // 11-11-01 allows three to five commissioners and names no default, so the body is the
    // placeholder entry of PIPE-expand step 2 for every county no cited entry sizes.
    expect(offices[1]?.placeholder).toBe(true);
    expect(offices[1]?.applies_to).toBeNull();
    // No other entry with the commission's office type applies beyond its named county.
    expect(
      offices
        .filter((o) => o.office_type === 'county-commission' && o.placeholder !== true)
        .map((o) => o.applies_to?.name_pattern),
    ).toEqual(['^Burleigh County$']);
    // No county office is on a party ballot (16.1-11-08), and none says registered voter.
    expect(offices.map((o) => o.partisan?.value)).toEqual(offices.map(() => false));
    expect(fragmentText).not.toContain('registered_voter');
  });

  it('each saved unit expands to its offices', () => {
    expect(countyOffices(CASS_COUNTY)).toEqual(onDefaults('Cass County'));
    expect(countyOffices(SLOPE_COUNTY)).toEqual(onDefaults('Slope County'));
    // Burleigh: the charter's five commissioners (art. III, § 1) and one auditor/treasurer, so no
    // separate treasurer.
    expect(countyOffices(BURLEIGH_COUNTY)).toEqual(
      (
        [
          ['Burleigh County Auditor', 'county-clerk', 1, false],
          ['Burleigh County Board of Commissioners', 'county-commission', 5, false],
          ['Burleigh County Recorder', 'county-row-other', 1, false],
          ['Burleigh County Sheriff', 'sheriff', 1, false],
          ["Burleigh County State's Attorney", 'district-attorney', 1, false],
        ] satisfies Row[]
      ).sort(byTitle),
    );
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    for (const [key, county] of [
      [CASS_COUNTY, 'Cass County'],
      [SLOPE_COUNTY, 'Slope County'],
    ] as const) {
      const board = officeByTitle(key, `${county} Board of Commissioners`);
      expect(board.placeholder, county).toBe(true);
      expect(board.office_type_id).toBe('county-commission');
      expect(board.seats).toBe(1);
      expect(board.seats_up_next).toBeNull();
      expect(board.partisan).toBe(false);
      expect(board.pay_annual_cents).toBeNull();
      expect(run.expand.officePowers.filter((p) => p.office_key === board.slug)).toEqual([]);
      // Its elections come from the schedule: every even year (11-07-04(2)).
      expect(electionDates(key, `${county} Board of Commissioners`)).toEqual([
        ...ELECTED_2026,
        ...ELECTED_2028,
      ]);
      // No step 3 placeholder beside the fixed officers.
      expect(officesOf(run, key).filter((o) => o.title === county)).toEqual([]);
    }
    // The cited county keeps its sourced count and gets no placeholder office for the board.
    const burleigh = officeByTitle(BURLEIGH_COUNTY, 'Burleigh County Board of Commissioners');
    expect([burleigh.placeholder, burleigh.seats, burleigh.body_size]).toEqual([false, 5, 5]);
    expect(officesOf(run, BURLEIGH_COUNTY).filter((o) => o.placeholder)).toEqual([]);
    expect(electionDates(BURLEIGH_COUNTY, 'Burleigh County Board of Commissioners')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
  });

  it('county officers are elected every fourth year from 1966', () => {
    // 11-10-02: the recorder, auditor, treasurer, sheriff and state's attorney "must be chosen in
    // 1966 and every four years thereafter": 2026, then 2030, after the window.
    for (const office of ['Auditor', 'Recorder', 'Treasurer', 'Sheriff', "State's Attorney"]) {
      const title = `Cass County ${office}`;
      expect(electionDates(CASS_COUNTY, title), title).toEqual(ELECTED_2026);
    }
  });

  it('a county filer petitions by four p.m. of the sixty-fourth day before the primary', () => {
    const sheriff = officeByTitle(SLOPE_COUNTY, 'Slope County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find((e) => e.kind === 'primary');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['nonpartisan', '2026-01-02', '2026-04-06']]);
    // No independent nomination for a no-party office (16.1-12-02), and a county write-in files
    // nothing (16.1-12-02.2): the general has no track.
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(tracksOf(run, general?.source_key ?? '')).toEqual([]);
  });

  it('county pay is left to the county board', () => {
    for (const key of [BURLEIGH_COUNTY, CASS_COUNTY, SLOPE_COUNTY]) {
      expect(
        officesOf(run, key).map((o) => o.pay_annual_cents),
        key,
      ).toEqual(officesOf(run, key).map(() => null));
    }
  });

  it('elections follow the schedules', () => {
    for (const key of [BURLEIGH_COUNTY, CASS_COUNTY, SLOPE_COUNTY]) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(['2026-06-09', '2026-11-03', '2028-06-13', '2028-11-07'], office.title).toContain(
            election.election_date,
          );
          expect(['primary', 'general']).toContain(election.kind);
          expect(election.party, office.title).toBeNull();
        }
      }
    }
  });

  it('every county government of the listing has its offices', async () => {
    // The full-state check for this family's kind: the auditor, recorder, sheriff and state's
    // attorney of 11-10-02 apply to every county (no applies_to), and the board's placeholder entry
    // to every county no named entry sizes, so none of the 53 county units of the base load is
    // left uncovered; the treasurer leaves out only Burleigh, whose auditor/treasurer is one office.
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const offices = whole.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    expect(
      offices
        .filter((o) => o.applies_to === null)
        .map((o) => o.key)
        .sort(),
    ).toEqual(['county-auditor', 'county-commissioners', 'recorder', 'sheriff', 'states-attorney']);
    expect(
      offices.map((o) => o.applies_to?.name_pattern).filter((p) => p !== undefined && p !== null),
    ).toEqual(['^Burleigh County$', '^(?!Burleigh County$).*$']);
  });

  it('terms start as the law says', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const entries = whole.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    const start = (key: string) => {
      const rule = entries.find((o) => o.key === key)?.term_start;
      if (rule === undefined || rule === null) {
        throw new Error(`no term start on ${key}`);
      }
      return [termStartDate(rule.value, 2026), rule.citation];
    };
    // A holder elected at the 3 November 2026 general election begins on this day.
    expect(start('county-commissioners')).toEqual(['2026-12-07', 'N.D.C.C. § 11-10-05.1']);
    expect(start('burleigh-county-commissioners')).toEqual(['2026-12-07', 'N.D.C.C. § 11-10-05.1']);
    expect(start('county-auditor')).toEqual(['2027-04-01', 'N.D.C.C. § 11-13-01']);
    expect(start('county-treasurer')).toEqual(['2027-05-01', 'N.D.C.C. § 11-14-02']);
    for (const key of ['recorder', 'sheriff', 'states-attorney']) {
      expect(start(key), key).toEqual(['2027-01-01', 'N.D.C.C. § 11-10-05']);
    }
  });
});
