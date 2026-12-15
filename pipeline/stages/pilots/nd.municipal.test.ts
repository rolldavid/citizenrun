// North Dakota's municipal fragment, alone (D-950): checked as a fragment and expanded over the
// captured rows of Fargo (a commission city with its own mayor's cycle), Bismarck (a commission
// city on the default mayor), Minot (a modern council city), Mapleton (a small city no entry sizes)
// and Menoken township, with the municipal part composed alone on the federal holiday list. Every
// expected value is written by hand from the fragment, the cited sections and the capture's listing
// rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  ND_MUNI_CITY,
  ND_MUNI_MEETING,
  ND_MUNI_NONPARTISAN,
  ND_MUNI_TOWNSHIP_MEETING,
  ndMunicipalPart,
} from '@citizenrun/rules/states/nd/municipal';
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

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nd', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nd', 'municipal');

const FARGO = 'census:171371'; // population 136,285
const BISMARCK = 'census:131872'; // population 77,772
const MINOT = 'census:184081'; // population 47,440
const MAPLETON = 'census:110214'; // population 1,476
const MENOKEN_TOWNSHIP = 'census:110297'; // population 177

const MUNICIPAL_KINDS: ReadonlySet<string> = new Set(['city', 'township']);

const federal = (year: number) => ({ state: 'ND', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no North Dakota part exports yet. A test-only part declares those ids, and only
 * those, with no contests, so the merged template validates while every id of this fragment must
 * be one the municipal part exports.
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
      (id) => !ndMunicipalPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !ndMunicipalPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'ND', holidays: federal, parts: [ndMunicipalPart, stubs] });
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
  tmp = await mkdtemp(join(tmpdir(), 'nd-municipal-'));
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

// 40-21-02: the city elections of 9 June 2026 and 13 June 2028. The window from 400 days before
// 14 December 2026 to 1,095 days after it holds those two.
const CITY_2026: [string, string, string | null] = ['2026-06-09', 'general', null];
const CITY_2028: [string, string, string | null] = ['2028-06-13', 'general', null];

describe('North Dakota municipal fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'municipal', { officeTypeIds }, { state: 'ND' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(whole.text, {
      state: 'ND',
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
      'fargo-mayor',
      'fargo-city-commissioners',
      'bismarck-city-commissioners',
      'minot-mayor',
      'minot-aldermen',
      'mayor',
      'city-governing-body',
      'township-supervisors',
      'township-clerk',
      'township-treasurer',
      'township-assessor',
    ]);
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([
      ND_MUNI_CITY,
      ND_MUNI_TOWNSHIP_MEETING,
    ]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([
      ND_MUNI_NONPARTISAN,
      ND_MUNI_MEETING,
    ]);
    // No city office is on a party ballot (40-21-06), and none says registered voter: North
    // Dakota has no voter registration.
    for (const o of offices.filter((entry) => entry.schedule === ND_MUNI_CITY)) {
      expect(o.partisan?.value, o.key).toBe(false);
    }
    expect(fragmentText).not.toContain('registered_voter');
  });

  it('every city and township of the listing gets its offices', () => {
    // The family's share of the full-state check: the default mayor applies to every city but
    // the two with their own mayor's entry, the governing body's placeholder entry to every city,
    // and the four township offices to every township, so no city or township unit is left to
    // step 3's placeholder.
    const offices = municipalOffices();
    const patterns = (type: string) =>
      offices
        .filter((o) => o.office_type === type && o.placeholder !== true)
        .map((o) => o.applies_to?.name_pattern ?? null);
    expect(patterns('mayor')).toEqual([
      '^Fargo city$',
      '^Minot city$',
      '^(?!(Fargo city|Minot city)$).*$',
    ]);
    // The placeholder entry is for every city; the named councils apply only to their cities, so
    // PIPE-expand step 2 gives the placeholder's office to every other city.
    expect(patterns('city-council')).toEqual(['^Fargo city$', '^Bismarck city$', '^Minot city$']);
    const placeholder = offices.filter((o) => o.placeholder === true);
    expect(placeholder.map((o) => [o.key, o.office_type, o.applies_to])).toEqual([
      ['city-governing-body', 'city-council', null],
    ]);
    expect(
      offices
        .filter((o) => o.schedule === ND_MUNI_TOWNSHIP_MEETING)
        .map((o) => [o.key, o.applies_to]),
    ).toEqual([
      ['township-supervisors', null],
      ['township-clerk', null],
      ['township-treasurer', null],
      ['township-assessor', null],
    ]);
    for (const key of [FARGO, BISMARCK, MINOT, MAPLETON, MENOKEN_TOWNSHIP]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(FARGO)).toEqual([
      ['Fargo city Board of City Commissioners', 'city-council', 4, false],
      ['Fargo city Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(BISMARCK)).toEqual([
      ['Bismarck city Board of City Commissioners', 'city-council', 4, false],
      ['Bismarck city Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(MINOT)).toEqual([
      ['Minot city Council', 'city-council', 6, false],
      ['Minot city Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(MAPLETON)).toEqual([
      ['Mapleton city Governing Body', 'city-council', 1, true],
      ['Mapleton city Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(MENOKEN_TOWNSHIP)).toEqual([
      ['Menoken township Assessor', 'township-officer', 1, false],
      ['Menoken township Board of Supervisors', 'township-board', 3, false],
      ['Menoken township Clerk', 'township-officer', 1, false],
      ['Menoken township Treasurer', 'township-officer', 1, false],
    ]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    const body = officeByTitle(MAPLETON, 'Mapleton city Governing Body');
    expect(body.placeholder).toBe(true);
    expect(body.office_type_id).toBe('city-council');
    expect(body.seats).toBe(1);
    expect(body.seats_up_next).toBeNull();
    expect(body.partisan).toBe(false);
    expect(body.pay_annual_cents).toBeNull();
    expect(run.expand.officePowers.filter((p) => p.office_key === body.slug)).toEqual([]);
    // Its elections come from the schedule: half of every governing body is elected at each
    // biennial city election (40-08-06, 40-09-04, 40-04.1-01).
    expect(electionDates(MAPLETON, 'Mapleton city Governing Body')).toEqual([CITY_2026, CITY_2028]);
    // No step 3 placeholder beside the mayor.
    expect(officesOf(run, MAPLETON).filter((o) => o.title === 'Mapleton city')).toEqual([]);
    // The cited cities keep their sourced counts and get no placeholder office for the body.
    for (const key of [FARGO, BISMARCK, MINOT]) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
    const fargo = officeByTitle(FARGO, 'Fargo city Board of City Commissioners');
    expect([fargo.seats, fargo.body_size]).toEqual([4, 4]);
  });

  it('elections follow the schedules', () => {
    // Fargo's mayor was elected in June 2026 for a term to June 2030; Minot's mayor likewise.
    expect(electionDates(FARGO, 'Fargo city Mayor')).toEqual([CITY_2026]);
    expect(electionDates(MINOT, 'Minot city Mayor')).toEqual([CITY_2026]);
    // Half of each commission at each city election (40-09-04), with its seats up not known.
    for (const [key, title] of [
      [FARGO, 'Fargo city Board of City Commissioners'],
      [BISMARCK, 'Bismarck city Board of City Commissioners'],
    ] as const) {
      expect(electionDates(key, title), title).toEqual([CITY_2026, CITY_2028]);
    }
    // Minot's council: three seats in 2026 and three in 2028, from its roster's terms.
    expect(electionDates(MINOT, 'Minot city Council')).toEqual([CITY_2026, CITY_2028]);
    expect(officeByTitle(MINOT, 'Minot city Council').seats_up_next).toBe(3);
    // A commission elected in part states no split: its seats up are not known.
    expect(officeByTitle(FARGO, 'Fargo city Board of City Commissioners').seats_up_next).toBeNull();
    // A mayor on the default entry is elected every fourth year, but no source gives which: its
    // years are not known (D-923), so it has no election.
    expect(electionDates(BISMARCK, 'Bismarck city Mayor')).toEqual([]);
    expect(electionDates(MAPLETON, 'Mapleton city Mayor')).toEqual([]);
  });

  it('township officers are elected at the annual meeting with no papers filed', () => {
    // 58-04-01 leaves the March day to the township board: no election date and no track.
    for (const title of ['Board of Supervisors', 'Clerk', 'Treasurer', 'Assessor']) {
      expect(electionDates(MENOKEN_TOWNSHIP, `Menoken township ${title}`), title).toEqual([]);
    }
    const supervisors = officeByTitle(MENOKEN_TOWNSHIP, 'Menoken township Board of Supervisors');
    expect([supervisors.seats, supervisors.body_size, supervisors.partisan]).toEqual([3, 3, null]);
  });

  it('a city filer petitions by four p.m. of the sixty-fourth day before the election', () => {
    const mayor = officeByTitle(FARGO, 'Fargo city Mayor');
    const [election] = electionsOf(run, mayor.slug);
    expect(
      tracksOf(run, election?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['nonpartisan', '2026-01-02', '2026-04-06']]);
  });

  it('city pay is set by ordinance', () => {
    for (const key of [FARGO, BISMARCK, MINOT, MAPLETON, MENOKEN_TOWNSHIP]) {
      expect(
        officesOf(run, key).map((o) => o.pay_annual_cents),
        key,
      ).toEqual(officesOf(run, key).map(() => null));
    }
  });

  it('terms start as the law says', () => {
    const start = (key: string) => {
      const rule = municipalOffices().find((o) => o.key === key)?.term_start;
      if (rule === undefined || rule === null) {
        throw new Error(`no term start on ${key}`);
      }
      return [termStartDate(rule.value, 2026), rule.citation];
    };
    // A holder elected at the 9 June 2026 city election begins on this day.
    expect(start('mayor')).toEqual(['2026-07-01', 'N.D.C.C. § 40-14-03']);
    expect(start('fargo-city-commissioners')).toEqual(['2026-07-01', 'N.D.C.C. § 40-15-03']);
    expect(start('minot-aldermen')).toEqual(['2026-07-01', 'N.D.C.C. § 40-04.1-01']);
    expect(start('minot-mayor')).toEqual([
      '2026-06-23',
      'Minot Code of Ordinances, ch. 2, arts. II and III',
    ]);
    // An assessor elected at the March 2026 meeting begins on the first Monday of January 2027.
    expect(start('township-assessor')).toEqual(['2027-01-04', 'N.D.C.C. § 58-05-03.1']);
  });
});
