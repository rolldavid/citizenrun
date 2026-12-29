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
import { ndRules } from '@citizenrun/rules/states/nd';
import {
  ND_MUNI_CITY,
  ND_MUNI_MEETING,
  ND_MUNI_NONPARTISAN,
  ND_MUNI_TOWNSHIP_MEETING,
  ndMunicipalPart,
} from '@citizenrun/rules/states/nd/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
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
      'township-supervisors-5',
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
        .filter(
          (o) => o.office_type === type && o.placeholder !== true && o.seat_count_known !== false,
        )
        .map((o) => o.applies_to?.name_pattern ?? null);
    expect(patterns('mayor')).toEqual([
      '^Fargo city$',
      '^Minot city$',
      '^(?!(Fargo city|Minot city)$).*$',
    ]);
    // The placeholder entry is for every city; the named councils apply only to their cities, so
    // PIPE-expand step 2 gives the placeholder's office to every other city.
    expect(patterns('city-council')).toEqual(['^Fargo city$', '^Bismarck city$', '^Minot city$']);
    const placeholder = offices.filter((o) => o.seat_count_known === false);
    expect(placeholder.map((o) => [o.key, o.office_type, o.applies_to])).toEqual([
      ['city-governing-body', 'city-council', null],
    ]);
    expect(
      offices
        .filter((o) => o.schedule === ND_MUNI_TOWNSHIP_MEETING)
        .map((o) => [o.key, o.applies_to]),
    ).toEqual([
      [
        'township-supervisors',
        {
          name_pattern: null,
          population_min: null,
          population_max: null,
          exclude_unit_keys: [
            'census:110285',
            'census:110286',
            'census:110483',
            'census:132131',
            'census:132189',
            'census:139493',
            'census:172229',
            'census:172232',
          ],
        },
      ],
      [
        'township-supervisors-5',
        {
          name_pattern: null,
          population_min: null,
          population_max: null,
          unit_keys: [
            'census:110285',
            'census:110286',
            'census:110483',
            'census:132131',
            'census:132189',
            'census:139493',
            'census:172229',
            'census:172232',
          ],
        },
      ],
      ['township-clerk', null],
      ['township-treasurer', null],
      [
        'township-assessor',
        {
          name_pattern: null,
          population_min: null,
          population_max: null,
          unit_keys: [],
        },
      ],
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
      ['Mapleton city Governing Body', 'city-council', 1, false],
      ['Mapleton city Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(MENOKEN_TOWNSHIP)).toEqual([
      ['Menoken township Board of Supervisors', 'township-board', 3, false],
      ['Menoken township Clerk', 'township-officer', 1, false],
      ['Menoken township Treasurer', 'township-officer', 1, false],
    ]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    const body = officeByTitle(MAPLETON, 'Mapleton city Governing Body');
    expect(body.placeholder).toBe(false);
    expect(body.seat_count_known).toBe(false);
    expect(body.office_type_id).toBe('city-council');
    expect(body.seats).toBe(1);
    expect(body.seats_up_next).toBeNull();
    expect(body.partisan).toBe(false);
    expect(body.pay_annual_cents).toBeNull();
    expect(
      run.expand.officePowers.filter((p) => p.office_key === body.slug).length,
    ).toBeGreaterThan(0);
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
    expect(electionDates(FARGO, 'Fargo city Mayor')).toEqual([
      CITY_2026,
      ['2030-06-11', 'general', null],
    ]);
    expect(electionDates(MINOT, 'Minot city Mayor')).toEqual([
      CITY_2026,
      ['2030-06-11', 'general', null],
    ]);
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
    // Bismarck and Mapleton mayor cycles are resolved from saved citations.
    expect(electionDates(BISMARCK, 'Bismarck city Mayor')).toEqual([
      ['2026-06-09', 'general', null],
      ['2030-06-11', 'general', null],
    ]);
    expect(electionDates(MAPLETON, 'Mapleton city Mayor')).toEqual([
      ['2028-06-13', 'general', null],
    ]);
  });

  it('township officers are elected at the annual meeting in March with no papers filed', () => {
    // N.D.C.C. 58-04-01 & 58-05-04: supervisors annually in March; clerk & treasurer even-year March;
    // township-assessor is hidden by default until a county list names a township's own assessor.
    expect(
      electionDates(MENOKEN_TOWNSHIP, 'Menoken township Board of Supervisors').length,
    ).toBeGreaterThan(0);
    expect(electionDates(MENOKEN_TOWNSHIP, 'Menoken township Clerk').length).toBeGreaterThan(0);
    expect(electionDates(MENOKEN_TOWNSHIP, 'Menoken township Treasurer').length).toBeGreaterThan(0);
    expect(
      officesOf(run, MENOKEN_TOWNSHIP).filter((o) => o.title === 'Menoken township Assessor'),
    ).toEqual([]);
    const supervisors = officeByTitle(MENOKEN_TOWNSHIP, 'Menoken township Board of Supervisors');
    expect([supervisors.seats, supervisors.body_size, supervisors.partisan]).toEqual([3, 3, false]);
  });

  it('brings township-assessor back only for a township explicitly listed in applies_to.unit_keys', async () => {
    const withOwnAssessor = fragmentText.replace(
      '          unit_keys: []',
      `          unit_keys:\n            - ${MENOKEN_TOWNSHIP}`,
    );
    const customDir = await mkdtemp(join(tmpdir(), 'nd-assessor-optin-'));
    try {
      const customFragPath = join(customDir, 'municipal.yaml');
      await writeFile(customFragPath, withOwnAssessor);
      const customWhole = await fragmentTemplateForTest(customFragPath, { state: 'ND' });
      const customTemplatePath = join(customDir, 'nd.yaml');
      await writeFile(customTemplatePath, customWhole.text);
      const customRun = await runPilotExpansion({
        templatePath: customTemplatePath,
        rules: withStubbedIds(customWhole.template),
        units: await loadPilotUnits(FIXTURE),
        today: TODAY,
        now: NOW,
      });
      const titles = officesOf(customRun, MENOKEN_TOWNSHIP)
        .map((o) => o.title)
        .sort();
      expect(titles).toEqual([
        'Menoken township Assessor',
        'Menoken township Board of Supervisors',
        'Menoken township Clerk',
        'Menoken township Treasurer',
      ]);
    } finally {
      await rm(customDir, { recursive: true, force: true });
    }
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

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units. Each city and township entry carries the powers its section of the North Dakota
// Century Code grants, with the granting sentence, read on the Legislative Assembly's own code
// pages; township officer pay is set by the electors within the statute's cap (58-06-02, 58-07-01,
// 58-08-01). Every expected value is written by hand from the fragment and those sections.
type PowerRow = [power: string, relevance: number];

const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'nd');
const CENCODE = 'https://ndlegis.gov/cencode/';

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

// The governing body of every city: zoning (40-47-01), standard codes by reference (40-05-01(1);
// the state building code is the department of commerce's, 54-21.3-03), the levy within the
// state's limits (40-40-09), the new-business exemption (40-57.1-03(1)), the city board of
// equalization below the county's (57-11-03), streets (40-05-01(8)), the city's waterworks and
// power plants (40-05-01(36), (66)), polling places and election officials where the county does
// not run the election (40-21-03.1, 40-21-02(4)), and the depository (21-04-05).
const CITY_BODY: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['building-energy-codes', 2],
  ['property-tax-levy', 2],
  ['tax-abatements', 3],
  ['assessment-appeals', 2],
  ['local-transport-funding', 2],
  ['water-supply-rates', 3],
  ['public-power-governance', 3],
  ['election-administration', 2],
  ['poll-worker-appointments', 2],
  ['public-fund-investment', 2],
];
// A commission city's board also has 40-05-02's police and hospitals; a modern council city's
// council is cited to 40-05-01(41) for its jail.
const COMMISSION: readonly PowerRow[] = [
  ...CITY_BODY,
  ['police-jail-budget', 2],
  ['public-hospital-governance', 3],
];
const MODERN_COUNCIL: readonly PowerRow[] = [...CITY_BODY, ['police-jail-budget', 2]];

const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  // 40-09-01: the president is a member of the board of city commissioners.
  'fargo-mayor': COMMISSION,
  'fargo-city-commissioners': COMMISSION,
  'bismarck-city-commissioners': COMMISSION,
  'city-governing-body': COMMISSION,
  // 40-04.1-06: the mayor "continues to have all the rights and privileges as a member of the
  // council".
  'minot-mayor': MODERN_COUNCIL,
  'minot-aldermen': MODERN_COUNCIL,
  // The council city's mayor: the veto (40-08-24), the chief of police (40-08-27), the chair of
  // the city board of equalization (57-11-01(1)) and a seat on the city canvassing board
  // (40-21-16.1).
  mayor: [
    ['zoning-land-use', 2],
    ['property-tax-levy', 2],
    ['police-jail-budget', 2],
    ['assessment-appeals', 2],
    ['election-administration', 2],
  ],
  // The township board of equalization (57-09-01, 57-09-04), road equipment (24-06-02) and the
  // depository (21-04-01(1), 21-04-05).
  'township-supervisors': [
    ['assessment-appeals', 3],
    ['local-transport-funding', 2],
    ['public-fund-investment', 2],
  ],
  'township-supervisors-5': [
    ['assessment-appeals', 3],
    ['local-transport-funding', 2],
    ['public-fund-investment', 2],
  ],
  // The clerk keeps the poll list at a ballot election (58-04-05, 58-04-13).
  'township-clerk': [['election-administration', 2]],
  'township-treasurer': [['public-fund-investment', 2]],
  // The assessor's values go to the equalization boards (57-09-04, 57-09-06).
  'township-assessor': [['property-assessment', 3]],
};

describe('North Dakota statute pass, municipal', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: ndRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's city and township entries. */
  function municipalEntries(): OfficeEntry[] {
    return merged.template.template.government_types
      .filter((t) => MUNICIPAL_KINDS.has(t.kind))
      .flatMap((t) => t.offices);
  }

  /** The merged template's city or township entry with this key. */
  function entry(key: string): OfficeEntry {
    const found = municipalEntries().filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(key);
    return only;
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(title);
    return only;
  }

  /** An office's power rows, as the expansion writes them, by power id. */
  function powerRows(unit: string, title: string) {
    const slug = mergedOffice(unit, title).slug;
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const),
    );
  }

  /** The rows the entry's list gives, in the expansion's shape. */
  function entryRows(key: string) {
    return byPower(
      entry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const),
    );
  }

  it('statute powers carry their quotes', () => {
    const found: Record<string, PowerRow[]> = {};
    for (const o of municipalEntries()) {
      if (o.powers.length === 0) continue;
      found[o.key] = o.powers.map((p): PowerRow => [p.power, p.relevance]);
      for (const p of o.powers) {
        expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
        expect(p.citation.startsWith('N.D.C.C. '), `${o.key} ${p.power}`).toBe(true);
        expect(p.source_url.startsWith(CENCODE), p.source_url).toBe(true);
      }
      // One row a power id: the expand stage keeps only the first.
      expect(new Set(o.powers.map((p) => p.power)).size, o.key).toBe(o.powers.length);
    }
    expect(Object.keys(found).sort()).toEqual(Object.keys(STATUTE_POWERS).sort());
    for (const [key, rows] of Object.entries(STATUTE_POWERS)) {
      expect(byPower(found[key] ?? []), key).toEqual(byPower([...rows]));
    }

    // The expanded offices carry the entry's quoted rows in place of the national defaults.
    const cases: [string, string, string][] = [
      [FARGO, 'Fargo city Mayor', 'fargo-mayor'],
      [FARGO, 'Fargo city Board of City Commissioners', 'fargo-city-commissioners'],
      [BISMARCK, 'Bismarck city Board of City Commissioners', 'bismarck-city-commissioners'],
      [BISMARCK, 'Bismarck city Mayor', 'mayor'],
      [MINOT, 'Minot city Mayor', 'minot-mayor'],
      [MINOT, 'Minot city Council', 'minot-aldermen'],
      [MAPLETON, 'Mapleton city Mayor', 'mayor'],
      [MENOKEN_TOWNSHIP, 'Menoken township Board of Supervisors', 'township-supervisors'],
      [MENOKEN_TOWNSHIP, 'Menoken township Clerk', 'township-clerk'],
      [MENOKEN_TOWNSHIP, 'Menoken township Treasurer', 'township-treasurer'],
    ];
    for (const [unit, title, key] of cases) {
      expect(powerRows(unit, title), title).toEqual(entryRows(key));
      expect(
        powerRows(unit, title).map(([power, relevance]) => [power, relevance]),
        title,
      ).toEqual(byPower([...(STATUTE_POWERS[key] ?? [])]));
    }

    // The quotes the expansion carries are the Century Code's own words.
    expect(
      powerRows(MENOKEN_TOWNSHIP, 'Menoken township Board of Supervisors').find(
        ([power]) => power === 'assessment-appeals',
      ),
    ).toEqual([
      'assessment-appeals',
      3,
      'All complaints and grievances of residents of the township must be heard and decided by the board',
      `${CENCODE}t57c09.pdf`,
    ]);
    expect(
      powerRows(BISMARCK, 'Bismarck city Mayor').find(([power]) => power === 'police-jail-budget'),
    ).toEqual([
      'police-jail-budget',
      2,
      'The mayor may appoint any number of police officers the mayor and the city council deem necessary to preserve the peace of the city and the mayor shall appoint one of the number as chief of police. Such appointment shall be subject to the approval of the council.',
      `${CENCODE}t40c08.pdf`,
    ]);
    expect(
      powerRows(MINOT, 'Minot city Council').find(([power]) => power === 'tax-abatements'),
    ).toEqual([
      'tax-abatements',
      3,
      'After negotiation with a potential project operator, a municipality may grant a partial or complete exemption from ad valorem taxation on all buildings, structures, fixtures, and improvements used in or necessary to the operation of a project for a period not exceeding five years from the date of commencement of project operations.',
      `${CENCODE}t40c57-1.pdf`,
    ]);
    expect(entryRows('township-assessor')).toEqual([
      [
        'property-assessment',
        3,
        'has been properly placed upon the assessment list and duly valued by the assessor.',
        `${CENCODE}t57c09.pdf`,
      ],
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // A township officer has no national default, so an office whose entry has no list has no
    // rows; the township clerk's one row is its own, quoted.
    expect(defaults.get('township-officer')).toBeUndefined();
    expect(powerRows(MENOKEN_TOWNSHIP, 'Menoken township Clerk')).toEqual(
      entryRows('township-clerk'),
    );
    // The governing body of a city no source sizes carries the statutory city governing-body
    // powers in the template, while its expanded placeholder office takes no power rows
    // (PIPE-expand step 2).
    expect(
      byPower(entry('city-governing-body').powers.map((p): PowerRow => [p.power, p.relevance])),
    ).toEqual(byPower([...COMMISSION]));
    expect(powerRows(MAPLETON, 'Mapleton city Governing Body')).toEqual(
      entryRows('city-governing-body'),
    );
  });

  it('terms start as the law says', () => {
    const cases: [string, unknown, string, string][] = [
      [
        'mayor',
        { month: 7, day: 1, nth_weekday: null, year_offset: 0 },
        't40c14.pdf',
        'N.D.C.C. § 40-14-03',
      ],
      [
        'township-assessor',
        { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
        't58c05.pdf',
        'N.D.C.C. § 58-05-03.1',
      ],
    ];
    for (const [key, rule, page, citation] of cases) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        rule,
        `${CENCODE}${page}`,
        citation,
      ]);
    }
    // A mayor elected on 9 June 2026 takes office on 1 July 2026; an assessor elected at the
    // March 2026 meeting on Monday 4 January 2027.
    const mayor = entry('mayor').term_start?.value;
    expect(mayor === undefined ? null : termStartDate(mayor, 2026)).toBe('2026-07-01');
    const assessor = entry('township-assessor').term_start?.value;
    expect(assessor === undefined ? null : termStartDate(assessor, 2026)).toBe('2027-01-04');
    // Township officers qualify by oath within ten days after clerk notice following the March
    // annual meeting (N.D.C.C. 58-04-18, 58-05-07, 58-05-08: 0-to-15-day window).
    const townshipWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'days_after_election', days: 15 },
    };
    for (const key of ['township-supervisors', 'township-clerk', 'township-treasurer']) {
      expect(entry(key).term_start?.value, key).toEqual(townshipWindow);
    }
  });

  it('elected superintendents, regents and township officers: the township officers', () => {
    for (const key of ['township-clerk', 'township-treasurer']) {
      const e = entry(key);
      expect([e.office_type, e.schedule, e.track_set, e.applies_to], key).toEqual([
        'township-officer',
        ND_MUNI_TOWNSHIP_MEETING,
        ND_MUNI_MEETING,
        null,
      ]);
    }
    const assessorEntry = entry('township-assessor');
    expect([
      assessorEntry.office_type,
      assessorEntry.schedule,
      assessorEntry.track_set,
      assessorEntry.applies_to,
    ]).toEqual([
      'township-officer',
      ND_MUNI_TOWNSHIP_MEETING,
      ND_MUNI_MEETING,
      { name_pattern: null, population_min: null, population_max: null, unit_keys: [] },
    ]);
    // 58-05-02: one clerk and one treasurer by default; township-assessor is hidden by default
    // because most townships appoint or contract assessment to the county.
    expect(
      officesOf(merged, MENOKEN_TOWNSHIP)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => [o.title, o.seats, o.placeholder])
        .sort(byTitle),
    ).toEqual([
      ['Menoken township Clerk', 1, false],
      ['Menoken township Treasurer', 1, false],
    ]);
    // 58-06-02, 58-07-01, 58-08-01 and assessor pay: compensation is set locally, so no amount
    // is stored.
    for (const key of ['township-supervisors', 'township-clerk', 'township-treasurer']) {
      expect([entry(key).pay, entry(key).pay_range], key).toEqual([{ local: true }, null]);
    }
    expect(entry('township-assessor').pay).toMatchObject({
      local: true,
      set_by: 'township_board',
      citation: 'N.D.C.C. § 58-09-02',
    });
    expect(entry('township-assessor').pay_range).toBeNull();
    for (const title of ['Clerk', 'Treasurer', 'Board of Supervisors']) {
      const o = mergedOffice(MENOKEN_TOWNSHIP, `Menoken township ${title}`);
      expect([o.pay_kind, o.pay_amount_cents, o.pay_max_cents], title).toEqual([null, null, null]);
    }
  });
});
