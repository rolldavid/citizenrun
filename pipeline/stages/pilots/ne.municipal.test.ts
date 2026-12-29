// Nebraska's municipal family (D-950): the fragment `data/templates/ne/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of Gage
// County (31067: Beatrice, Wymore and Blue Springs cities, Cortland village, Adams township) and of
// the cities of Omaha and Lincoln. Every expected value below is written by hand from the fragment,
// the capture's listing rows and the rules, never computed by the code under test. Only this
// family's offices (the city and township government types) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { neRules } from '@citizenrun/rules/states/ne';
import { neMunicipalPart } from '@citizenrun/rules/states/ne/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ne', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ne', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const OMAHA = 'census:208698';
const LINCOLN = 'census:169646';
const BEATRICE = 'census:169606';
const WYMORE = 'census:208705';
const BLUE_SPRINGS = 'census:108416';
const CORTLAND = 'census:169607';
const ADAMS_TOWNSHIP = 'census:130339';

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ne_state_general', 'ne_state_primary'],
  trackSets: ['ne_partisan', 'ne_nonpartisan', 'ne_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'ne-municipal-'));
  const templatePath = join(dir, 'ne.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'NE',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'NE', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, neMunicipalPart],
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

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function datesOf(slug: string): [string, string, string | null][] {
  return electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  expect(found, title).toBeDefined();
  return found;
}

describe('Nebraska municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'NE' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    const schedules = new Set(named.map((o) => o.schedule));
    const trackSets = new Set(named.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...neMunicipalPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...neMunicipalPart.trackSets].sort());
  });

  it('each saved unit expands to its offices', () => {
    // A city of the first class (12,290 in the listing; 16-101): its mayor (32-534), and its
    // council, whose wards the city sets (32-534(1)), as the body's placeholder.
    expect(rows(BEATRICE)).toEqual([
      ['Beatrice city City Council', 'city-council', 1, false],
      ['Beatrice city Mayor', 'mayor', 1, false],
    ]);
    // Cities of the second class (17-101), one of them below 800 in the listing.
    expect(rows(WYMORE)).toEqual([
      ['Wymore city City Council', 'city-council', 1, false],
      ['Wymore city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(BLUE_SPRINGS)).toEqual([
      ['Blue Springs city City Council', 'city-council', 1, false],
      ['Blue Springs city Mayor', 'mayor', 1, false],
    ]);
    // A village: a board of five trustees (17-202, legal sizes 3 or 5), four-year terms (32-532).
    expect(rows(CORTLAND)).toEqual([
      ['Cortland village Board of Trustees', 'city-council', 5, false],
    ]);
    // A township: the three officers of the township board (32-530).
    expect(rows(ADAMS_TOWNSHIP)).toEqual([
      ['Adams township Township Board', 'township-board', 3, false],
    ]);
    // Lincoln: the mayor (15-310) and seven-member council (four by district and three at large).
    expect(rows(LINCOLN)).toEqual([
      ['Lincoln city City Council, At Large', 'city-council', 3, false],
      ['Lincoln city City Council, District 1', 'city-council', 1, false],
      ['Lincoln city City Council, District 2', 'city-council', 1, false],
      ['Lincoln city City Council, District 3', 'city-council', 1, false],
      ['Lincoln city City Council, District 4', 'city-council', 1, false],
      ['Lincoln city Mayor', 'mayor', 1, false],
    ]);
  });

  it('Omaha elects a mayor and a council member from each of seven districts', () => {
    const council = Array.from({ length: 7 }, (_, i): Row => [
      `Omaha city City Council, District ${String(i + 1)}`,
      'city-council',
      1,
      false,
    ]);
    expect(rows(OMAHA)).toEqual(
      [...council, ['Omaha city Mayor', 'mayor', 1, false] as Row].sort((a, b) =>
        a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
      ),
    );
    const districts = officesOf(run, OMAHA)
      .filter((o) => o.office_type_id === 'city-council')
      .map((o) => o.district_key)
      .sort();
    expect(districts).toEqual(
      Array.from(
        { length: 7 },
        (_, i) => `parent_fallback:${OMAHA}:district-${String(i + 1)}`,
      ).sort(),
    );
  });

  it("Omaha's offices are elected in April and May 2029", () => {
    // 14-201(1): 1993 and every four years; the first Tuesday of April and the first Tuesday after
    // the second Monday in May.
    for (const office of officesOf(run, OMAHA)) {
      expect(datesOf(office.slug), office.title).toEqual([
        ['2029-04-03', 'primary', null],
        ['2029-05-15', 'general', null],
      ]);
    }
  });

  it('city councils are elected at each statewide primary and general', () => {
    const council = officeTitled(BEATRICE, 'Beatrice city City Council');
    expect(datesOf(council?.slug ?? '')).toEqual([
      ['2026-05-12', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-05-09', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // A mayor's four-year term falls in a year no source names for the city: no contest (D-923).
    for (const key of [BEATRICE, WYMORE, BLUE_SPRINGS]) {
      const mayor = officesOf(run, key).find((o) => o.office_type_id === 'mayor');
      expect(datesOf(mayor?.slug ?? ''), key).toEqual([]);
    }
  });

  it('a village board files for the general election only', () => {
    const board = officeTitled(CORTLAND, 'Cortland village Board of Trustees');
    expect(datesOf(board?.slug ?? '')).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    const general2026 = electionsOf(run, board?.slug ?? '').find(
      (e) => e.election_date === '2026-11-03',
    );
    // 32-606(2): incumbents by July 15, others by August 1 (a Saturday in 2026, so August 3);
    // 32-615(1): the write-in affidavit by the second Friday before the election.
    expect(
      tracksOf(run, general2026?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['incumbent', '2026-01-05', '2026-07-15'],
      ['nonpartisan', '2026-01-05', '2026-08-03'],
      ['write_in', '2026-01-05', '2026-10-23'],
    ]);
  });

  it('a township board is elected every fourth year from 1994', () => {
    const board = officeTitled(ADAMS_TOWNSHIP, 'Adams township Township Board');
    expect(datesOf(board?.slug ?? '')).toEqual([
      ['2026-11-03', 'general', null],
      ['2030-11-05', 'general', null],
    ]);
  });

  it("Lincoln's elections are its charter's", () => {
    for (const office of officesOf(run, LINCOLN)) {
      expect(datesOf(office.slug), office.title).toEqual([]);
    }
  });
});

// The statute pass (D-942): the merged template, the folder data/templates/ne/, expanded with the
// registered module over the same saved units. Each power below is written by hand from the
// section the fragment cites; the quote of each row is the fragment entry's own.
const MERGED = join(repoRoot(), 'data', 'templates', 'ne');
const law = (section: string): string =>
  `https://nebraskalegislature.gov/laws/statutes.php?statute=${section}`;

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string];

describe('Nebraska statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: neRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string) {
    const found = merged.template.template.government_types
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return office;
  }

  function powersOf(slug: string) {
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  const byPower = (a: PowerRow, b: PowerRow): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

  /**
   * The office's rows as [power, relevance, source] in power order, and each row's quote equal to
   * its entry's.
   */
  function expectPowers(
    jurisdictionKey: string,
    title: string,
    entryKey: string,
    expected: readonly PowerRow[],
  ): void {
    const rowsOf = powersOf(mergedOffice(jurisdictionKey, title).slug);
    expect(
      rowsOf.map((p): PowerRow => [p.power_id, p.relevance, p.source_url ?? '']).sort(byPower),
      title,
    ).toEqual([...expected].sort(byPower));
    const quotes = new Map(entry(entryKey).powers.map((p) => [p.power, p.quote]));
    for (const row of rowsOf) {
      expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
      expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
    }
  }

  it('statute powers carry their quotes', () => {
    // Omaha's mayor shares by the veto each measure of the council (14-216).
    expectPowers(OMAHA, 'Omaha city Mayor', 'omaha-mayor', [
      ['zoning-land-use', 2, law('14-216')],
      ['property-tax-levy', 2, law('14-216')],
      ['public-employee-bargaining', 2, law('14-216')],
    ]);
    expect(powersOf(mergedOffice(OMAHA, 'Omaha city Mayor').slug)[0]?.quote).toBe(
      'The vote of five members of the city council shall be required to override any veto by the mayor.',
    );
    // Each of Omaha's seven council offices carries the council's powers.
    for (let n = 1; n <= 7; n += 1) {
      expectPowers(OMAHA, `Omaha city City Council, District ${String(n)}`, 'omaha-city-council', [
        ['zoning-land-use', 3, law('14-402')],
        ['building-energy-codes', 3, law('18-132')],
        ['utility-rates', 2, law('14-106')],
        ['tax-abatements', 2, law('18-2116')],
        ['public-health-programs', 2, law('14-103')],
        ['police-jail-budget', 2, law('14-601')],
        ['local-transport-funding', 2, law('14-385')],
        ['property-tax-levy', 2, law('14-102')],
        ['public-employee-bargaining', 3, law('14-215')],
      ]);
    }
    // Lincoln's levy is set in the judgment of the mayor and council (15-202).
    expectPowers(LINCOLN, 'Lincoln city Mayor', 'lincoln-mayor', [
      ['property-tax-levy', 2, law('15-202')],
    ]);
    // A first-class mayor: the veto (16-313), the board of health (16-238), the pay ordinance (16-310).
    expectPowers(BEATRICE, 'Beatrice city Mayor', 'first-class-mayor', [
      ['zoning-land-use', 2, law('16-313')],
      ['public-health-programs', 2, law('16-238')],
      ['property-tax-levy', 2, law('16-313')],
      ['public-employee-bargaining', 2, law('16-310')],
    ]);
    // A second-class mayor: the veto (17-111), the police (17-107), the board of health (17-121),
    // the pay ordinance (17-108).
    for (const [key, title] of [
      [WYMORE, 'Wymore city Mayor'],
      [BLUE_SPRINGS, 'Blue Springs city Mayor'],
    ] as const) {
      expectPowers(key, title, 'second-class-mayor', [
        ['zoning-land-use', 2, law('17-111')],
        ['police-jail-budget', 2, law('17-107')],
        ['public-health-programs', 2, law('17-121')],
        ['property-tax-levy', 2, law('17-111')],
        ['public-employee-bargaining', 2, law('17-108')],
      ]);
    }
    // The township board lets the township's road contracts (39-1523); its type has no default.
    expectPowers(ADAMS_TOWNSHIP, 'Adams township Township Board', 'township-board', [
      ['local-transport-funding', 2, law('39-1523')],
    ]);
  });

  it('statutory councils and village boards carry their cited powers', () => {
    for (const [key, title, entryKey] of [
      [BEATRICE, 'Beatrice city City Council', 'first-class-city-council'],
      [WYMORE, 'Wymore city City Council', 'second-class-city-council'],
      [CORTLAND, 'Cortland village Board of Trustees', 'village-board-of-trustees'],
      [LINCOLN, 'Lincoln city City Council, At Large', 'lincoln-city-council'],
      [LINCOLN, 'Lincoln city City Council, District 1', 'lincoln-city-council-districts'],
    ] as const) {
      expect(entry(entryKey).powers.length, entryKey).toBeGreaterThan(0);
      expect(powersOf(mergedOffice(key, title).slug).length, title).toBe(
        entry(entryKey).powers.length,
      );
    }
    expect(
      entry('village-board-of-trustees').powers.map((p) => [p.power, p.relevance, p.citation]),
    ).toEqual([
      ['zoning-land-use', 3, 'Neb. Rev. Stat. 19-901(1)'],
      ['building-energy-codes', 3, 'Neb. Rev. Stat. 18-132(1)'],
      ['water-supply-rates', 3, 'Neb. Rev. Stat. 17-542'],
      ['tax-abatements', 2, 'Neb. Rev. Stat. 18-2116(1)'],
      ['police-jail-budget', 2, 'Neb. Rev. Stat. 17-208(2)(b)'],
      ['public-health-programs', 1, 'Neb. Rev. Stat. 17-208(3)'],
      ['local-transport-funding', 2, 'Neb. Rev. Stat. 17-508'],
      ['property-tax-levy', 2, 'Neb. Rev. Stat. 17-506'],
      ['public-employee-bargaining', 3, 'Neb. Rev. Stat. 17-209'],
    ]);
  });

  it('terms start as the law says for Omaha, statutory mayors, and township boards', () => {
    // Omaha's terms commence on the fourth Monday after the election (14-201); first- and
    // second-class mayors begin at the first regular council meeting in December (17-107,
    // 16-302.01: window Dec 1 to Dec 31); township boards follow Neb. Const. art. XVII, sec. 5
    // (first Thursday on or after Jan 3). Lincoln and council/village placeholders stay null.
    for (const key of ['omaha-mayor', 'omaha-city-council']) {
      expect(entry(key).term_start?.value, key).toEqual({
        kind: 'days_after_election',
        days: null,
        nth_weekday: { n: 4, weekday: 'mon' },
      });
    }
    for (const key of [
      'first-class-mayor',
      'second-class-mayor',
      'first-class-city-council',
      'second-class-city-council',
      'village-board-of-trustees',
    ]) {
      expect(entry(key).term_start?.value, key).toEqual({
        kind: 'window',
        not_before: { kind: 'fixed', month: 12, day: 1, year_offset: 0 },
        not_after: { kind: 'fixed', month: 12, day: 31, year_offset: 0 },
      });
    }
    for (const key of ['lincoln-mayor', 'lincoln-city-council']) {
      expect(entry(key).term_start, key).toBeNull();
    }
    expect(entry('township-board').term_start?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 3,
      weekday: 'thu',
      year_offset: 1,
    });
  });

  it('no township officer is elected apart from the township board', () => {
    // 32-530: the three elected officers choose among themselves the clerk, the treasurer and the
    // chairperson, so the township elects its board and no separate officer.
    expect(
      officesOf(merged, ADAMS_TOWNSHIP).map((o) => [o.title, o.office_type_id, o.seats]),
    ).toEqual([['Adams township Township Board', 'township-board', 3]]);
    const township = merged.template.template.government_types.find((t) => t.kind === 'township');
    expect(township?.offices.map((o) => o.office_type)).toEqual(['township-board']);
  });
});
