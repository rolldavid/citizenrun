// Alaska's municipal fragment, alone (D-950): checked as a fragment and expanded over the captured
// rows of Fairbanks and Ketchikan (home rule cities their own pages size), the City and Borough of
// Sitka (a unified home rule municipality the listing holds as a city), North Pole (a home rule
// city no entry sizes), Nome (a first class city) and Savoonga, Saxman and Brevig Mission (second
// class cities, on both initial-letter entries), with the municipal part composed alone on the
// federal holiday list. Every expected value is written by hand from the fragment, the cited
// sections and the capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  AK_MUNI_CHARTER,
  AK_MUNI_KETCHIKAN,
  AK_MUNI_LOCAL,
  AK_MUNI_REGULAR,
  akMunicipalPart,
} from '@citizenrun/rules/states/ak/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ak', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ak', 'municipal');

const FAIRBANKS = 'census:100216'; // population 31,732
const SITKA = 'census:160787'; // population 8,355
const KETCHIKAN = 'census:160765'; // population 8,033
const NOME = 'census:122719'; // population 3,668
const NORTH_POLE = 'census:122711'; // population 2,505
const SAVOONGA = 'census:160779'; // population 809
const BREVIG_MISSION = 'census:100221'; // population 419
const SAXMAN = 'census:100218'; // population 377
const UNITS = [FAIRBANKS, SITKA, KETCHIKAN, NOME, NORTH_POLE, SAVOONGA, BREVIG_MISSION, SAXMAN];

const MUNICIPAL_KINDS: ReadonlySet<string> = new Set(['city', 'township']);

const federal = (year: number) => ({ state: 'AK', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Alaska part exports here. A test-only part declares those ids, and only those, with
 * no contests, so the merged template validates while every id of this fragment must be one the
 * municipal part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types
      .filter((t) => !MUNICIPAL_KINDS.has(t.kind))
      .flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !akMunicipalPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !akMunicipalPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'AK', holidays: federal, parts: [akMunicipalPart, stubs] });
}

let fragmentText: string;
let whole: Awaited<ReturnType<typeof fragmentTemplateForTest>>;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ak-municipal-'));
  const templatePath = join(tmp, 'ak.yaml');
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

/** The unit's offices as [title, office type, seats, placeholder], by title. */
function unitOffices(key: string): Row[] {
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

function municipalOffices() {
  return whole.template.government_types
    .filter((t) => MUNICIPAL_KINDS.has(t.kind))
    .flatMap((t) => t.offices);
}

describe('Alaska municipal fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'municipal', { officeTypeIds }, { state: 'AK' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(whole.text, {
      state: 'AK',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = municipalOffices();
    expect(offices.map((o) => o.key)).toEqual([
      'fairbanks-mayor',
      'fairbanks-city-council',
      'sitka-mayor',
      'sitka-assembly',
      'ketchikan-mayor',
      'ketchikan-city-council',
      'home-rule-mayor',
      'first-class-mayor',
      'first-class-city-council',
      'second-class-city-council-a-k',
      'second-class-city-council-l-z',
      'city-governing-body',
    ]);
    const ids = [AK_MUNI_CHARTER, AK_MUNI_KETCHIKAN, AK_MUNI_REGULAR].sort();
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(ids);
    expect([...akMunicipalPart.schedules].sort()).toEqual(ids);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([AK_MUNI_LOCAL]);
    // Alaska has no township government: the fragment writes the city type alone.
    expect(
      whole.template.government_types.filter((t) => MUNICIPAL_KINDS.has(t.kind)).map((t) => t.key),
    ).toEqual(['city']);
  });

  it('every city of the listing gets its offices', () => {
    // The family's share of the full-state check: the entries split the listing's cities by the
    // DCCED community types (11 home rule, 17 first class, 117 second class, and the unified Sitka
    // and Wrangell; Anchorage and Juneau take the counties family's extension entries), and the
    // placeholder entry, narrowed as the home rule mayor is, covers the home rule cities no entry
    // sizes, so no city is left to step 3's placeholder. The split over every listing name is in
    // the family record.
    const placeholder = municipalOffices().filter((o) => o.placeholder === true);
    expect(placeholder.map((o) => o.key)).toEqual(['city-governing-body']);
    const homeRuleMayor = municipalOffices().find((o) => o.key === 'home-rule-mayor');
    expect(placeholder[0]?.applies_to).toEqual(homeRuleMayor?.applies_to);
    for (const key of UNITS) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
      // No step 3 placeholder, which is titled with the unit's name alone.
      expect(
        officesOf(run, key).filter((o) => o.title.endsWith(' city') || o.title.endsWith('borough')),
        key,
      ).toEqual([]);
    }
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(FAIRBANKS)).toEqual([
      ['Fairbanks city City Council', 'city-council', 6, false],
      ['Fairbanks city Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(SITKA)).toEqual([
      ['Sitka city and borough Assembly', 'city-council', 6, false],
      ['Sitka city and borough Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(KETCHIKAN)).toEqual([
      ['Ketchikan city City Council', 'city-council', 7, false],
      ['Ketchikan city Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(NORTH_POLE)).toEqual([
      ['North Pole city Governing Body', 'city-council', 1, true],
      ['North Pole city Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(NOME)).toEqual([
      ['Nome city City Council', 'city-council', 6, false],
      ['Nome city Mayor', 'mayor', 1, false],
    ]);
    // A second class city's mayor is elected by and from the council (AS 29.20.230(b)).
    for (const [key, name] of [
      [SAVOONGA, 'Savoonga city'],
      [BREVIG_MISSION, 'Brevig Mission city'],
      [SAXMAN, 'Saxman city'],
    ] as const) {
      expect(unitOffices(key), name).toEqual([[`${name} City Council`, 'city-council', 7, false]]);
    }
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    const body = officeByTitle(NORTH_POLE, 'North Pole city Governing Body');
    expect(body.placeholder).toBe(true);
    expect(body.office_type_id).toBe('city-council');
    expect(body.seats).toBe(1);
    expect(body.seats_up_next).toBeNull();
    expect(body.partisan).toBeNull();
    expect(body.pay_annual_cents).toBeNull();
    expect(run.expand.officePowers.filter((p) => p.office_key === body.slug)).toEqual([]);
    // Its charter sets the day of its election, which no entry reads: no election (D-330).
    expect(electionDates(NORTH_POLE, 'North Pole city Governing Body')).toEqual([]);
    // The cited cities keep their sourced counts and get no placeholder office.
    for (const key of UNITS.filter((k) => k !== NORTH_POLE)) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
    const fairbanks = officeByTitle(FAIRBANKS, 'Fairbanks city City Council');
    expect([fairbanks.seats, fairbanks.body_size]).toEqual([6, 6]);
  });

  it('elections follow the schedules', () => {
    // Ketchikan (Charter §§ 10-1, 10-2): the first Tuesday in October; three councilmen in 2026 and
    // every third year, two in 2027 (with the mayor) and two in 2028. The window runs from 400
    // days before 15 December 2026 to 1,095 days after it.
    expect(electionDates(KETCHIKAN, 'Ketchikan city City Council')).toEqual([
      ['2026-10-06', 'general', null],
      ['2027-10-05', 'general', null],
      ['2028-10-03', 'general', null],
      ['2029-10-02', 'general', null],
    ]);
    const council = officeByTitle(KETCHIKAN, 'Ketchikan city City Council');
    expect([council.seats_up_next, council.partisan]).toEqual([2, false]);
    expect(electionDates(KETCHIKAN, 'Ketchikan city Mayor')).toEqual([
      ['2027-10-05', 'general', null],
    ]);
    // A general law city's regular election is annual (AS 29.26.040) and its three-year terms
    // name no year of their own: not known (D-923). A home rule charter's day is not read.
    for (const [key, title] of [
      [NOME, 'Nome city Mayor'],
      [NOME, 'Nome city City Council'],
      [SAVOONGA, 'Savoonga city City Council'],
      [BREVIG_MISSION, 'Brevig Mission city City Council'],
      [SAXMAN, 'Saxman city City Council'],
      [FAIRBANKS, 'Fairbanks city Mayor'],
      [FAIRBANKS, 'Fairbanks city City Council'],
      [SITKA, 'Sitka city and borough Mayor'],
      [SITKA, 'Sitka city and borough Assembly'],
      [NORTH_POLE, 'North Pole city Mayor'],
    ] as const) {
      expect(electionDates(key, title), title).toEqual([]);
    }
  });

  it('a city filer has no deadline the code fixes', () => {
    // AS 29.26.020: nominations as each municipality's ordinance provides.
    for (const office of officesOf(run, KETCHIKAN)) {
      for (const election of electionsOf(run, office.slug)) {
        expect(tracksOf(run, election.source_key), office.title).toEqual([]);
      }
    }
  });

  it('city pay is set by ordinance', () => {
    for (const key of UNITS) {
      expect(
        officesOf(run, key).map((o) => o.pay_annual_cents),
        key,
      ).toEqual(officesOf(run, key).map(() => null));
    }
  });
});
