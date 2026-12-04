// Minnesota's municipal family (D-950): the fragment `data/templates/mn/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Hennepin (27053) and Ramsey (27123) counties: Minneapolis, Saint Paul, New Hope, Falcon Heights,
// Maple Plain and White Bear township. Every expected value below is written by hand from the
// fragment, its cited sections and the saved listing rows, never computed by the code under test.
// Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { mnMunicipalPart } from '@citizenrun/rules/states/mn/municipal';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mn', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mn', 'municipal');

const MINNEAPOLIS = 'census:193551'; // population 428,579
const ST_PAUL = 'census:167605'; // population 307,465
const NEW_HOPE = 'census:204749'; // population 20,745
const FALCON_HEIGHTS = 'census:167602'; // population 5,002
const MAPLE_PLAIN = 'census:208475'; // population 1,648
const WHITE_BEAR_TOWNSHIP = 'census:168316';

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
    state: 'MN',
    holidays: (year) => ({ state: 'MN', year, holidays: federalHolidays(year) }),
    parts: [mnMunicipalPart, stubPart(fragment.template)],
  });
  dir = await mkdtemp(join(tmpdir(), 'mn-municipal-'));
  const templatePath = join(dir, 'mn.yaml');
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

function firstTracks(jurisdictionKey: string, title: string) {
  const first = electionsOf(run, office(jurisdictionKey, title).slug)[0];
  return tracksOf(run, first?.source_key ?? '').map((t) => [
    t.track,
    t.opens_on,
    t.closes_on,
    t.closes_time,
  ]);
}

const EVEN_YEARS: [string, string, string | null][] = [
  ['2026-11-03', 'general', null],
  ['2028-11-07', 'general', null],
];

describe('Minnesota municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'MN' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = new Set(
      fragment.template.government_types.flatMap((t) =>
        t.offices.flatMap((o) => [o.schedule, o.track_set]),
      ),
    );
    for (const id of [...mnMunicipalPart.schedules, ...mnMunicipalPart.trackSets]) {
      expect(named.has(id), id).toBe(true);
    }
  });

  it('each saved unit expands to its offices', () => {
    // A statutory city: its mayor (412.02) and the council each city sizes, as a placeholder.
    expect(rows(FALCON_HEIGHTS)).toEqual([
      ['Falcon Heights city Council', 'city-council', 1, true],
      ['Falcon Heights city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(MAPLE_PLAIN)).toEqual([
      ['Maple Plain city Council', 'city-council', 1, true],
      ['Maple Plain city Mayor', 'mayor', 1, false],
    ]);
    // New Hope: the mayor and four council members at large (its own City Council page).
    expect(rows(NEW_HOPE)).toEqual([
      ['New Hope city Council', 'city-council', 4, false],
      ['New Hope city Mayor', 'mayor', 1, false],
    ]);
    // Saint Paul: its mayor and its council, sized by its charter.
    expect(rows(ST_PAUL)).toEqual([
      ['St. Paul city Council', 'city-council', 1, true],
      ['St. Paul city Mayor', 'mayor', 1, false],
    ]);
    // A town: three supervisors (367.03, subd. 1), a clerk and a treasurer (subd. 5).
    expect(rows(WHITE_BEAR_TOWNSHIP)).toEqual([
      ['White Bear township Board of Supervisors', 'township-board', 3, false],
      ['White Bear township Clerk', 'township-officer', 1, false],
      ['White Bear township Treasurer', 'township-officer', 1, false],
    ]);
  });

  it('a ward city gets one seat per ward', () => {
    const wards: Row[] = [];
    for (let n = 1; n <= 13; n += 1) {
      wards.push([`Minneapolis city Council Member, Ward ${String(n)}`, 'city-council', 1, false]);
    }
    expect(rows(MINNEAPOLIS)).toEqual(
      [...wards, ['Minneapolis city Mayor', 'mayor', 1, false] as Row].sort((a, b) =>
        a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
      ),
    );
    // No ward layer is loaded, so each ward stands in through the city's own place.
    expect(office(MINNEAPOLIS, 'Minneapolis city Council Member, Ward 7').district_key).toBe(
      'parent_fallback:census:193551:ward-7',
    );
  });

  it('elections follow the schedules', () => {
    // 205.07: a city's general election in November of every even year.
    expect(dates(FALCON_HEIGHTS, 'Falcon Heights city Mayor')).toEqual(EVEN_YEARS);
    expect(dates(MAPLE_PLAIN, 'Maple Plain city Council')).toEqual(EVEN_YEARS);
    // New Hope holds a primary on the second Tuesday in August (205.065); two of its four members
    // are elected in 2026 and two in 2028.
    expect(dates(NEW_HOPE, 'New Hope city Council')).toEqual([
      ['2026-08-11', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-08-08', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // A four-year mayor of a city electing every two years: which years are the mayor's is not
    // given (D-923), so no election is guessed.
    expect(dates(NEW_HOPE, 'New Hope city Mayor')).toEqual([]);
    // The charter cities' years are their charters', not read here.
    expect(dates(MINNEAPOLIS, 'Minneapolis city Mayor')).toEqual([]);
    expect(dates(ST_PAUL, 'St. Paul city Council')).toEqual([]);
    // 205.075: every second Tuesday in March; one supervisor each year, the clerk in even years
    // and the treasurer in odd years (367.03).
    expect(dates(WHITE_BEAR_TOWNSHIP, 'White Bear township Board of Supervisors')).toEqual([
      ['2026-03-10', 'general', null],
      ['2027-03-09', 'general', null],
      ['2028-03-14', 'general', null],
      ['2029-03-13', 'general', null],
    ]);
    expect(dates(WHITE_BEAR_TOWNSHIP, 'White Bear township Clerk')).toEqual([
      ['2026-03-10', 'general', null],
      ['2028-03-14', 'general', null],
    ]);
    expect(dates(WHITE_BEAR_TOWNSHIP, 'White Bear township Treasurer')).toEqual([
      ['2027-03-09', 'general', null],
      ['2029-03-13', 'general', null],
    ]);
  });

  it('the affidavit periods reach the elections', () => {
    // 2026-calendar.fixtures.ts: a city with a primary files 19 May to 2 June 2026, by 5 p.m.
    expect(firstTracks(NEW_HOPE, 'New Hope city Council')).toEqual([
      ['nonpartisan', '2026-05-19', '2026-06-02', '17:00'],
    ]);
    // Without a primary: 14 to 28 July 2026.
    expect(firstTracks(FALCON_HEIGHTS, 'Falcon Heights city Mayor')).toEqual([
      ['nonpartisan', '2026-07-14', '2026-07-28', '17:00'],
    ]);
    // The March 2026 town election's period closed on 13 January 2026.
    expect(firstTracks(WHITE_BEAR_TOWNSHIP, 'White Bear township Clerk')).toEqual([
      ['nonpartisan', '2025-12-30', '2026-01-13', '17:00'],
    ]);
  });

  it('city and town offices are nonpartisan', () => {
    for (const [key, title] of [
      [FALCON_HEIGHTS, 'Falcon Heights city Mayor'],
      [NEW_HOPE, 'New Hope city Council'],
      [WHITE_BEAR_TOWNSHIP, 'White Bear township Board of Supervisors'],
    ] as const) {
      expect(office(key, title).partisan, title).toBe(false);
    }
    // Minneapolis and Saint Paul: their charters' ballot rules were not read.
    expect(office(MINNEAPOLIS, 'Minneapolis city Mayor').partisan).toBeNull();
  });

  it('no unit of the family is left without an office', () => {
    for (const key of [
      MINNEAPOLIS,
      ST_PAUL,
      NEW_HOPE,
      FALCON_HEIGHTS,
      MAPLE_PLAIN,
      WHITE_BEAR_TOWNSHIP,
    ]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    // Only the councils each city sizes stand as placeholders (Falcon Heights, Maple Plain, Saint
    // Paul); no unit takes the per-unit placeholder of a unit no entry places.
    expect(placeholderCount(run, 'city')).toBe(3);
    expect(placeholderCount(run, 'township')).toBe(0);
  });
});
