// Wisconsin's municipal family (D-950): the fragment `data/templates/wi/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Milwaukee (55079) and Sauk (55111) counties: West Allis city, Shorewood village, La Valle
// village, Rock Springs village and Baraboo town. Every expected value below is written by hand
// from the fragment, its cited sections and the saved listing rows, never computed by the code
// under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { wiMunicipalPart } from '@citizenrun/rules/states/wi/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
  tracksOf,
} from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wi', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wi', 'municipal');

const WEST_ALLIS = 'census:177192'; // a city in Milwaukee County, population 59,784
const SHOREWOOD = 'census:177190'; // a village in Milwaukee County, population 13,521
const LA_VALLE = 'census:115106'; // a village in Sauk County, population 348
const ROCK_SPRINGS = 'census:177235'; // a village in Sauk County, population 351
const BARABOO_TOWN = 'census:194261'; // a town in Sauk County

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

/**
 * The stubbed legislature, federal block and party committee name the fixture template's ids,
 * which another family of the state exports: a stub part answers them with nothing, so the
 * template validates and only this family's offices are asserted.
 */
function stubPart(template: FragmentTemplate['template']): StateRulesPart {
  const entries = [
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  return {
    family: 'stub',
    schedules: [...new Set(entries.map((e) => e.schedule))],
    trackSets: [...new Set(entries.map((e) => e.track_set))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  const rules = composeStateRules({
    state: 'WI',
    holidays: (year) => ({ state: 'WI', year, holidays: federalHolidays(year) }),
    parts: [wiMunicipalPart, stubPart(fragment.template)],
  });
  dir = await mkdtemp(join(tmpdir(), 'wi-municipal-'));
  const templatePath = join(dir, 'wi.yaml');
  await writeFile(templatePath, serializeTemplate(fragment.template));
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [title: string, type: string, seats: number, placeholder: boolean];

function rows(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function office(jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(jurisdictionKey: string, title: string): [string, string, string | null][] {
  return electionsOf(run, office(jurisdictionKey, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

// 5.02(21): the first Tuesday in April.
const SPRING_2026: [string, string, string | null] = ['2026-04-07', 'general', null];
const SPRING_2027: [string, string, string | null] = ['2027-04-06', 'general', null];
const SPRING_2028: [string, string, string | null] = ['2028-04-04', 'general', null];
const SPRING_2029: [string, string, string | null] = ['2029-04-03', 'general', null];
const ODD_YEARS = [SPRING_2027, SPRING_2029];
const EVEN_YEARS = [SPRING_2026, SPRING_2028];
const EVERY_YEAR = [SPRING_2026, SPRING_2027, SPRING_2028, SPRING_2029];

describe('Wisconsin municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'WI' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = new Set(
      fragment.template.government_types.flatMap((t) =>
        t.offices.flatMap((o) => [o.schedule, o.track_set]),
      ),
    );
    for (const id of [...wiMunicipalPart.schedules, ...wiMunicipalPart.trackSets]) {
      expect(named.has(id), id).toBe(true);
    }
  });

  it('each saved unit expands to its offices', () => {
    // A city: its mayor (62.09(3)(a)) and the common council each city districts, as a placeholder.
    expect(rows(WEST_ALLIS)).toEqual([
      ['West Allis city Common Council', 'city-council', 1, true],
      ['West Allis city Mayor', 'mayor', 1, false],
    ]);
    // A town: three supervisors, a clerk and a treasurer (60.30(1)(a)).
    expect(rows(BARABOO_TOWN)).toEqual([
      ['Baraboo town Board Supervisor', 'township-board', 3, false],
      ['Baraboo town Clerk', 'township-officer', 1, false],
      ['Baraboo town Treasurer', 'township-officer', 1, false],
    ]);
  });

  it('a town gets its board', () => {
    // 60.30(1)(a): in odd-numbered years only; every elected town officer serves 2 years.
    expect(dates(BARABOO_TOWN, 'Baraboo town Board Supervisor')).toEqual(ODD_YEARS);
    expect(dates(BARABOO_TOWN, 'Baraboo town Clerk')).toEqual(ODD_YEARS);
    expect(dates(BARABOO_TOWN, 'Baraboo town Treasurer')).toEqual(ODD_YEARS);
    // Nomination by caucus on a day the town board sets (8.05(1)(a)): no dated track.
    const first = electionsOf(run, office(BARABOO_TOWN, 'Baraboo town Board Supervisor').slug)[0];
    expect(first).toBeDefined();
    expect(tracksOf(run, first?.source_key ?? '')).toEqual([]);
  });

  it('a village gets its president and trustees', () => {
    // 61.19: a president, a clerk, a treasurer and a constable; 61.20(1): six trustees, three a year.
    expect(rows(ROCK_SPRINGS)).toEqual([
      ['Rock Springs village Board of Trustees', 'city-council', 6, false],
      ['Rock Springs village Clerk', 'city-officer', 1, false],
      ['Rock Springs village Constable', 'city-officer', 1, false],
      ['Rock Springs village President', 'mayor', 1, false],
      ['Rock Springs village Treasurer', 'city-officer', 1, false],
    ]);
    // 61.20(3): a village of 350 or fewer has two trustees, one a year.
    expect(rows(LA_VALLE)).toEqual([
      ['La Valle village Board of Trustees', 'city-council', 2, false],
      ['La Valle village Clerk', 'city-officer', 1, false],
      ['La Valle village Constable', 'city-officer', 1, false],
      ['La Valle village President', 'mayor', 1, false],
      ['La Valle village Treasurer', 'city-officer', 1, false],
    ]);
    expect(rows(SHOREWOOD)).toEqual([
      ['Shorewood village Board of Trustees', 'city-council', 6, false],
      ['Shorewood village Clerk', 'city-officer', 1, false],
      ['Shorewood village Constable', 'city-officer', 1, false],
      ['Shorewood village President', 'mayor', 1, false],
      ['Shorewood village Treasurer', 'city-officer', 1, false],
    ]);
    // The officers in odd-numbered years, but in a county of 750,000 or more (Milwaukee) in
    // even-numbered years (61.19); trustees each year (61.20(1), (3)).
    expect(dates(ROCK_SPRINGS, 'Rock Springs village President')).toEqual(ODD_YEARS);
    expect(dates(LA_VALLE, 'La Valle village Treasurer')).toEqual(ODD_YEARS);
    expect(dates(SHOREWOOD, 'Shorewood village President')).toEqual(EVEN_YEARS);
    expect(dates(SHOREWOOD, 'Shorewood village Constable')).toEqual(EVEN_YEARS);
    expect(dates(ROCK_SPRINGS, 'Rock Springs village Board of Trustees')).toEqual(EVERY_YEAR);
    expect(dates(LA_VALLE, 'La Valle village Board of Trustees')).toEqual(EVERY_YEAR);
    expect(dates(SHOREWOOD, 'Shorewood village Board of Trustees')).toEqual(EVERY_YEAR);
  });

  it("a city's years are not guessed", () => {
    // A city holds the spring election every year, but which years are its mayor's is each
    // city's (a two-year term, 62.09(5)(b); D-923), so no election is guessed.
    expect(dates(WEST_ALLIS, 'West Allis city Mayor')).toEqual([]);
    // The council placeholder carries no term (PIPE-expand step 2), so each spring election
    // stands for it, with the seats up not known.
    expect(dates(WEST_ALLIS, 'West Allis city Common Council')).toEqual(EVERY_YEAR);
    // 2026-spring.fixtures.ts: papers from 1 December 2025, due by 5 p.m. on 6 January 2026.
    const first = electionsOf(run, office(WEST_ALLIS, 'West Allis city Common Council').slug)[0];
    expect(
      tracksOf(run, first?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', null, '2026-01-06', '17:00']]);
  });

  it('city offices are nonpartisan; village and town ballots are not stated', () => {
    // 5.60(3)(am): no party designation on the ballot for city offices.
    expect(office(WEST_ALLIS, 'West Allis city Mayor').partisan).toBe(false);
    expect(office(BARABOO_TOWN, 'Baraboo town Clerk').partisan).toBeNull();
    expect(office(SHOREWOOD, 'Shorewood village President').partisan).toBeNull();
  });

  it('no unit of the family is left without an office', () => {
    for (const key of [WEST_ALLIS, SHOREWOOD, LA_VALLE, ROCK_SPRINGS, BARABOO_TOWN]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    // Only the common council each city districts stands as a placeholder.
    expect(placeholderCount(run, 'city')).toBe(1);
    expect(placeholderCount(run, 'township')).toBe(0);
  });
});
