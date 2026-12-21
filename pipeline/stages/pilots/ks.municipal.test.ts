// Kansas's municipal family (D-950): the fragment `data/templates/ks/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Douglas County (Lawrence, Eudora and Lecompton cities, Wakarusa township), Johnson County
// (Overland Park, Aubry township), the Unified Government of Wyandotte County and Kansas City, and
// the Unified Government of Greeley County. Every expected value below is written by hand from the
// fragment, the capture's listing rows and the rules, never computed by the code under test. Only
// this family's offices (the city and township government types) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { ksMunicipalPart } from '@citizenrun/rules/states/ks/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ks', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ks', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const LAWRENCE = 'census:184274';
const EUDORA = 'census:126890';
const LECOMPTON = 'census:164724';
const WAKARUSA = 'census:127036';
const OVERLAND_PARK = 'census:208111';
const AUBRY = 'census:127078';
const KANSAS_CITY = 'census:164911';
const GREELEY = 'census:164742';

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ks_state_general', 'ks_state_primary'],
  trackSets: ['ks_partisan', 'ks_nonpartisan', 'ks_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ks-municipal-'));
  const templatePath = join(dir, 'ks.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'KS',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'KS', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, ksMunicipalPart],
    }),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [title: string, type: string, seats: number, placeholder: boolean];

const byTitle = (a: Row, b: Row): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function datesOf(slug: string): [string, string, string | null][] {
  return electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

/** The odd-year municipal contests of the window (2025-10-27 to 2029-11-30), K.S.A. 25-21a01(a). */
const CITY_YEARS: [string, string, string | null][] = [
  ['2025-11-04', 'general', null],
  ['2027-08-03', 'primary', null],
  ['2027-11-02', 'general', null],
  ['2029-08-07', 'primary', null],
  ['2029-11-06', 'general', null],
];

describe('Kansas municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'KS' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    const schedules = new Set(named.map((o) => o.schedule));
    const trackSets = new Set(named.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...ksMunicipalPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...ksMunicipalPart.trackSets].sort());
  });

  it('a city of each class gets its governing body', () => {
    // Third class (592 in the listing; K.S.A. 15-101): a mayor and a council of five (15-105, 15-201).
    expect(rows(LECOMPTON)).toEqual([
      ['Lecompton city City Council', 'city-council', 5, false],
      ['Lecompton city Mayor', 'mayor', 1, false],
    ]);
    // Second class (6,564; 14-101): a mayor and a city treasurer (14-201), and the council, two
    // members a ward the city sets (14-103), as the body's placeholder.
    expect(rows(EUDORA)).toEqual([
      ['Eudora city City Council', 'city-council', 1, true],
      ['Eudora city City Treasurer', 'city-officer', 1, false],
      ['Eudora city Mayor', 'mayor', 1, false],
    ]);
    // First class (97,271; 13-101), whose charter was not read: its governing body's placeholder.
    expect(rows(LAWRENCE)).toEqual([['Lawrence city Governing Body', 'city-council', 1, true]]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    // Eudora's council: the placeholder entry's office, its elections from the schedule, no powers.
    const council = officeTitled(EUDORA, 'Eudora city City Council');
    expect([council.placeholder, council.seats, council.seats_up_next]).toEqual([true, 1, null]);
    expect(datesOf(council.slug)).toEqual(CITY_YEARS);
    expect(run.expand.officePowers.filter((p) => p.office_key === council.slug)).toEqual([]);
    // Lecompton's council keeps its own entry's sourced count and gets no placeholder.
    expect(officesOf(run, LECOMPTON).filter((o) => o.placeholder)).toEqual([]);
  });

  it('city offices are elected in odd years', () => {
    for (const [key, title] of [
      [LECOMPTON, 'Lecompton city Mayor'],
      [LECOMPTON, 'Lecompton city City Council'],
      [EUDORA, 'Eudora city Mayor'],
      [EUDORA, 'Eudora city City Treasurer'],
    ] as const) {
      expect(datesOf(officeTitled(key, title).slug), title).toEqual(CITY_YEARS);
    }
    // K.S.A. 25-21a03(b): the declaration by noon, June 1, 2027 (a Tuesday).
    const mayor = officeTitled(EUDORA, 'Eudora city Mayor');
    const primary = electionsOf(run, mayor.slug).find((e) => e.election_date === '2027-08-03');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['nonpartisan', null, '2027-06-01']]);
  });

  it('Overland Park elects a mayor and two council members from each of six wards', () => {
    const wards = Array.from({ length: 6 }, (_, i): Row => [
      `Overland Park city City Council, Ward ${String(i + 1)}`,
      'city-council',
      2,
      false,
    ]);
    expect(rows(OVERLAND_PARK)).toEqual(
      [...wards, ['Overland Park city Mayor', 'mayor', 1, false] as Row].sort(byTitle),
    );
    // The mayor's four-year term, elected in 2025 and 2029.
    expect(datesOf(officeTitled(OVERLAND_PARK, 'Overland Park city Mayor').slug)).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-08-07', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
    // Staggered ward seats with no year named for either seat: no election (D-923).
    for (const office of officesOf(run, OVERLAND_PARK).filter(
      (o) => o.office_type_id === 'city-council',
    )) {
      expect(datesOf(office.slug), office.title).toEqual([]);
    }
  });

  it('the unified government takes its commission', () => {
    const districts = Array.from({ length: 8 }, (_, i): Row => [
      `Kansas City city Commission, District ${String(i + 1)}`,
      'city-council',
      1,
      false,
    ]);
    expect(rows(KANSAS_CITY)).toEqual(
      [
        ...districts,
        ['Kansas City city Commission, At-Large', 'city-council', 2, false] as Row,
        ['Kansas City city Mayor/CEO', 'mayor', 1, false] as Row,
      ].sort(byTitle),
    );
    // The plan sets the terms and years (K.S.A. 12-344(c)), not read: no contest.
    for (const office of officesOf(run, KANSAS_CITY)) {
      expect(datesOf(office.slug), office.title).toEqual([]);
    }
    expect(rows(GREELEY)).toEqual([
      ['Greeley County unified government Board of Supervisors', 'city-council', 1, true],
    ]);
  });

  it('a township gets its officers and no fire board', () => {
    for (const [key, name] of [
      [WAKARUSA, 'Wakarusa township'],
      [AUBRY, 'Aubry township'],
    ] as const) {
      expect(rows(key)).toEqual([
        [`${name} Clerk`, 'township-officer', 1, false],
        [`${name} Treasurer`, 'township-officer', 1, false],
        [`${name} Trustee`, 'township-board', 1, false],
      ]);
    }
  });

  it('the board designates the depository and only the trustee participates in the levy', () => {
    for (const role of ['Clerk', 'Treasurer', 'Trustee']) {
      const { slug } = officeTitled(WAKARUSA, 'Wakarusa township ' + role);
      const powers = run.expand.officePowers.filter((p) => p.office_key === slug);
      expect(powers.map((p) => p.power_id).sort()).toEqual(
        role === 'Trustee'
          ? ['property-tax-levy', 'public-fund-investment']
          : ['public-fund-investment'],
      );
      expect(powers.find((p) => p.power_id === 'public-fund-investment')?.quote).toContain(
        'designated by the township board',
      );
      if (role === 'Trustee') {
        expect(powers.find((p) => p.power_id === 'property-tax-levy')?.quote).toContain(
          'with the advice and concurrence of the board of county commissioners',
        );
      }
    }
  });

  it('township officers are elected every fourth year by office', () => {
    // K.S.A. 25-1601: the trustee and treasurer in 1992 and every fourth year (2028), the clerk in
    // 1994 and every fourth year (2026); the primaries of the first Tuesday in August (25-203).
    for (const title of ['Wakarusa township Trustee', 'Wakarusa township Treasurer']) {
      expect(datesOf(officeTitled(WAKARUSA, title).slug), title).toEqual([
        ['2028-08-01', 'primary', 'democratic'],
        ['2028-08-01', 'primary', 'republican'],
        ['2028-11-07', 'general', null],
      ]);
    }
    const clerk = officeTitled(WAKARUSA, 'Wakarusa township Clerk');
    expect(datesOf(clerk.slug)).toEqual([
      ['2026-08-04', 'primary', 'democratic'],
      ['2026-08-04', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    // The party declaration by noon, June 1, 2026 (25-205(a)); the independent nomination petition
    // by noon on the Monday before the primary, August 3, 2026 (25-305(b)).
    const elections = electionsOf(run, clerk.slug);
    const primary = elections.find((e) => e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general');
    expect(tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['party_primary', '2026-06-01'],
    ]);
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.petition_due]),
    ).toEqual([['independent', '2026-08-03', '2026-08-03']]);
  });

  it('elections follow the schedules', () => {
    // A placeholder whose body's years are the city's own: no contest.
    const lawrence = officeTitled(LAWRENCE, 'Lawrence city Governing Body');
    expect(datesOf(lawrence.slug)).toEqual([]);
    const greeley = officeTitled(GREELEY, 'Greeley County unified government Board of Supervisors');
    expect(datesOf(greeley.slug)).toEqual([]);
  });
});
