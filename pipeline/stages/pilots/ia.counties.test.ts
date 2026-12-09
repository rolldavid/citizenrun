// Iowa's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Polk County (19153, its own five supervisor districts), Johnson County (19103,
// five districts) and Story County (19169, three districts), each with years their own publications
// give, and Des Moines County (19057, a county whose board no read source sizes), with the counties part
// composed alone on the federal holiday list. Every expected value is written by hand from the
// fragment, the cited sections and the capture's listing rows; only this family's offices are
// asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  IA_COUNTY_PARTISAN,
  IA_COUNTY_SUPERVISOR_DISTRICT,
  iaCountiesPart,
} from '@citizenrun/rules/states/ia/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ia', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ia', 'counties');

const POLK_COUNTY = 'census:104326'; // population 516,185
const JOHNSON_COUNTY = 'census:185367'; // population 160,080
const STORY_COUNTY = 'census:126554'; // population 102,498
const DES_MOINES_COUNTY = 'census:126541'; // population 38,411
const CAPTURED = [POLK_COUNTY, JOHNSON_COUNTY, STORY_COUNTY, DES_MOINES_COUNTY];

const federal = (year: number) => ({ state: 'IA', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Iowa part exports yet. A test-only part declares those ids, and only those, with
 * no contests, so the merged template validates while every id of this fragment must be one the
 * counties part exports.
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
      (id) => !iaCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !iaCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'IA', holidays: federal, parts: [iaCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ia-counties-'));
  const templatePath = join(tmp, 'ia.yaml');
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

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): [string, string, number, boolean][] {
  return officesOf(run, key)
    .map((o): [string, string, number, boolean] => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
    ])
    .sort(byTitle);
}

function districts(prefix: string, count: number): [string, string, number, boolean][] {
  return Array.from({ length: count }, (_, i): [string, string, number, boolean] => [
    `${prefix}, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
  ]);
}

/** The uniform officers of 39.17 every county elects. */
function officers(county: string): [string, string, number, boolean][] {
  return [
    [`${county} Attorney`, 'district-attorney', 1, false],
    [`${county} Auditor`, 'county-clerk', 1, false],
    [`${county} Recorder`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Treasurer`, 'county-treasurer', 1, false],
  ];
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

// 43.7 and 39.1: the primaries of 2 June 2026 and 6 June 2028 (the parties of the last listed
// year, 2026) and the generals of 3 November 2026 and 7 November 2028; the window from 400 days
// before 16 November 2026 to 1,095 days after it holds 2026 and 2028.
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-06-02', 'primary', 'democratic'],
  ['2026-06-02', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
const ELECTED_2028: [string, string, string | null][] = [
  ['2028-06-06', 'primary', 'democratic'],
  ['2028-06-06', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

describe('Iowa counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'IA' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'IA',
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
    expect(offices).toHaveLength(20);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [IA_COUNTY_PARTISAN, IA_COUNTY_SUPERVISOR_DISTRICT].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([IA_COUNTY_PARTISAN]);
    expect([...iaCountiesPart.schedules].sort()).toEqual(
      [IA_COUNTY_PARTISAN, IA_COUNTY_SUPERVISOR_DISTRICT].sort(),
    );
    expect(iaCountiesPart.trackSets).toEqual([IA_COUNTY_PARTISAN]);
    // County officers' pay is set by each county (331.907), so the part gives no countyPay.
    expect(whole.template.county_pay).toBe('local');
    expect(iaCountiesPart.countyPay).toBeUndefined();
  });

  it('each saved unit expands to its offices', () => {
    // Polk County: five supervisor districts (its own board's page), and the officers of 39.17.
    expect(countyOffices(POLK_COUNTY)).toEqual(
      [...districts('Polk County Board of Supervisors', 5), ...officers('Polk County')].sort(
        byTitle,
      ),
    );
    // Johnson and Story counties: one entry per district, each with its own years.
    expect(countyOffices(JOHNSON_COUNTY)).toEqual(
      [...districts('Johnson County Board of Supervisors', 5), ...officers('Johnson County')].sort(
        byTitle,
      ),
    );
    expect(countyOffices(STORY_COUNTY)).toEqual(
      [...districts('Story County Board of Supervisors', 3), ...officers('Story County')].sort(
        byTitle,
      ),
    );
    // Des Moines County: three or five supervisors under one of three plans (331.201, 331.203,
    // 331.206), which no read source fixes for it: the board's placeholder office.
    expect(countyOffices(DES_MOINES_COUNTY)).toEqual(
      [
        ['Des Moines County Board of Supervisors', 'county-commission', 1, true],
        ...officers('Des Moines County'),
      ].sort(byTitle),
    );
    for (const key of [POLK_COUNTY, JOHNSON_COUNTY, STORY_COUNTY]) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });

  it('supervisor districts sit on their county until a district layer exists', () => {
    const district = (key: string, title: string) => officeByTitle(key, title).district_key;
    const body = (key: string, title: string) => officeByTitle(key, title).body_size;
    expect(district(POLK_COUNTY, 'Polk County Board of Supervisors, District 5')).toBe(
      `parent_fallback:${POLK_COUNTY}:district-5`,
    );
    expect(district(JOHNSON_COUNTY, 'Johnson County Board of Supervisors, District 3')).toBe(
      `parent_fallback:${JOHNSON_COUNTY}:district-3`,
    );
    expect(body(POLK_COUNTY, 'Polk County Board of Supervisors, District 1')).toBe(5);
    expect(body(STORY_COUNTY, 'Story County Board of Supervisors, District 2')).toBe(3);
    // The placeholder office sits on the county's own district, with no body size.
    const placeholder = officeByTitle(DES_MOINES_COUNTY, 'Des Moines County Board of Supervisors');
    expect(placeholder.district_key).toBe('tiger:county:19057');
    expect(placeholder.body_size).toBeNull();
  });

  it('county officers are elected in their dated years', () => {
    // 39.17(1): the auditor and the sheriff from 1976 every four years, so in 2028; 39.17(2): the
    // treasurer, the recorder and the county attorney from 1974, so in 2026.
    for (const [key, name] of [
      [POLK_COUNTY, 'Polk County'],
      [DES_MOINES_COUNTY, 'Des Moines County'],
    ] as const) {
      expect(electionDates(key, `${name} Auditor`)).toEqual(ELECTED_2028);
      expect(electionDates(key, `${name} Sheriff`)).toEqual(ELECTED_2028);
      expect(electionDates(key, `${name} Treasurer`)).toEqual(ELECTED_2026);
      expect(electionDates(key, `${name} Recorder`)).toEqual(ELECTED_2026);
      expect(electionDates(key, `${name} Attorney`)).toEqual(ELECTED_2026);
    }
  });

  it('supervisors are elected in the years a cited source gives', () => {
    const johnson = (n: number) =>
      electionDates(JOHNSON_COUNTY, `Johnson County Board of Supervisors, District ${String(n)}`);
    const story = (n: number) =>
      electionDates(STORY_COUNTY, `Story County Board of Supervisors, District ${String(n)}`);
    // Johnson County: every district in 2026; districts 2, 3 and 4 again in 2028.
    expect(johnson(1)).toEqual(ELECTED_2026);
    expect(johnson(2)).toEqual([...ELECTED_2026, ...ELECTED_2028]);
    expect(johnson(4)).toEqual([...ELECTED_2026, ...ELECTED_2028]);
    expect(johnson(5)).toEqual(ELECTED_2026);
    // Story County: every district in 2026; district 1 again in 2028 (the presidential cycle).
    expect(story(1)).toEqual([...ELECTED_2026, ...ELECTED_2028]);
    expect(story(2)).toEqual(ELECTED_2026);
    expect(story(3)).toEqual(ELECTED_2026);
    // Polk County's districts: no read source gives each district's years (D-923).
    for (let n = 1; n <= 5; n++) {
      expect(
        electionDates(POLK_COUNTY, `Polk County Board of Supervisors, District ${String(n)}`),
      ).toEqual([]);
    }
    // The placeholder board of a county elects at every general election (331.201(4)'s
    // staggered four-year terms), with the seats up not known.
    expect(electionDates(DES_MOINES_COUNTY, 'Des Moines County Board of Supervisors')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
  });

  it('county candidates file with the county auditor', () => {
    const sheriff = officeByTitle(DES_MOINES_COUNTY, 'Des Moines County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['party_primary', '2028-03-06', '2028-03-24']]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['independent', '2028-03-06', '2028-06-06']]);
  });

  it('county pay is left to the county', () => {
    for (const key of CAPTURED) {
      expect(
        officesOf(run, key).map((o) => o.pay_annual_cents),
        key,
      ).toEqual(officesOf(run, key).map(() => null));
    }
  });

  it('every county government of the listing has its offices', async () => {
    // The full-state check for this family's kind: the five officers of 39.17 apply to every
    // county (no applies_to), and the board's placeholder entry to every county no named entry
    // covers, so none of the 99 county units of the base load is left uncovered.
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const offices = whole.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    const everywhere = offices.filter((o) => o.applies_to === null).map((o) => o.key);
    expect(everywhere.sort()).toEqual(
      [
        'county-attorney',
        'county-auditor',
        'county-commission-placeholder',
        'county-recorder',
        'county-treasurer',
        'sheriff',
      ].sort(),
    );
    const named = offices
      .map((o) => o.applies_to?.name_pattern)
      .filter((p): p is string => p !== undefined && p !== null);
    expect([...new Set(named)].sort()).toEqual([
      '^Black Hawk County$',
      '^Johnson County$',
      '^Polk County$',
      '^Story County$',
    ]);
  });

  it('elections follow the schedules', () => {
    for (const key of CAPTURED) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(election.election_date >= '2025-10-12', office.title).toBe(true);
          expect(election.election_date <= '2029-11-15', office.title).toBe(true);
          expect(['primary', 'general']).toContain(election.kind);
        }
      }
    }
  });
});
