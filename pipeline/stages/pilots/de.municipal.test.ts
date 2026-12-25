// Delaware's municipal family (D-950): the fragment `data/templates/de/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part, over saved units:
// Wilmington (on the state calendar), Dover, Middletown and Milford (charters cited), Newark (the
// most populous municipality whose charter is not read) and Arden village (governed by its town
// assembly). Every expected value below is written by hand from the fragment, its cited sections and
// the saved listing rows, never computed by the code under test. Only this family's offices are
// asserted.
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { deRules } from '@citizenrun/rules/states/de';
import { deMunicipalPart } from '@citizenrun/rules/states/de/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'de', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'de', 'municipal');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'de',
  'municipal',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');

const WILMINGTON = 'census:161529'; // population 73,176
const DOVER = 'census:207645'; // population 40,191
const NEWARK = 'census:101815'; // population 30,506; its charter is not on the state's charter site
const MIDDLETOWN = 'census:194930'; // population 25,686
const MILFORD = 'census:161538'; // population 14,079
const ARDEN = 'census:124149'; // population 437; a town assembly (15 Del. C. § 7501)

/** The ids the stubbed sections name, answered with no contest and no track. */
function stubSections(ids: { schedules: string[]; trackSets: string[] }): StateRulesPart {
  return {
    family: 'stubbed-sections',
    schedules: ids.schedules,
    trackSets: ids.trackSets,
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

/** Every schedule and track-set id the merged template names that this family's part does not. */
function stubbedIds(fragment: FragmentTemplate): { schedules: string[]; trackSets: string[] } {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const match of fragment.text.matchAll(/^\s*schedule: '?([a-z0-9_]+)'?$/gm)) {
    schedules.add(match[1] ?? '');
  }
  for (const match of fragment.text.matchAll(/^\s*track_set: '?([a-z0-9_]+)'?$/gm)) {
    trackSets.add(match[1] ?? '');
  }
  return {
    schedules: [...schedules].filter((id) => !deMunicipalPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !deMunicipalPart.trackSets.includes(id)),
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'DE',
    holidays: (year) => ({ state: 'DE', year, holidays: [] }),
    parts: [deMunicipalPart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'de-municipal-'));
  const templatePath = join(dir, 'de.yaml');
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
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [
  title: string,
  type: string,
  seats: number,
  termYears: number | null,
  placeholder: boolean,
];

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.term_years, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${title}`);
  }
  return only;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

// Wilmington's elections in the window (400 days before 2026-12-15 to 1,095 after): 2028 only, the
// primary on the second Tuesday after the first Monday in September (September 12) and the general
// election on November 7 (Charter § 2-101; 15 Del. C. § 3101(3)).
const WILMINGTON_2028 = [
  '2028-09-12 primary democratic',
  '2028-09-12 primary republican',
  '2028-11-07 general',
];

describe('Delaware municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'DE' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'DE',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'municipal.yaml') as {
      government_types: { key: string; kind: string }[];
    };
    // One type: the listing holds no township in Delaware.
    expect(own.government_types.map((t) => [t.key, t.kind])).toEqual([['municipality', 'city']]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...deMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...deMunicipalPart.trackSets].sort(),
    );
  });

  it('Wilmington on the state calendar', () => {
    // Charter § 2-100: a president and four members at large and one member from each of eight
    // councilmanic districts, for four years; the mayor (four years) and the treasurer.
    expect(rows(WILMINGTON)).toEqual([
      ['City Council member at large, Wilmington city', 'city-council', 4, 4, false],
      ['City Council member, Wilmington city District 1', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 2', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 3', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 4', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 5', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 6', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 7', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 8', 'city-council', 1, 4, false],
      ['City Treasurer, Wilmington city', 'city-officer', 1, null, false],
      ['Mayor, Wilmington city', 'mayor', 1, 4, false],
      ['President of City Council, Wilmington city', 'city-council', 1, 4, false],
    ]);
    for (const title of [
      'Mayor, Wilmington city',
      'City Treasurer, Wilmington city',
      'City Council member, Wilmington city District 3',
    ]) {
      expect(dates(officeTitled(WILMINGTON, title).slug), title).toEqual(WILMINGTON_2028);
    }
  });

  it('a Wilmington primary carries the party filing, a general the unaffiliated and write-in', () => {
    // 2028: notice by noon on the second Tuesday in July, July 11 (§ 3101(1)); the unaffiliated
    // declaration by September 1, a Friday (§ 3002(b)); the write-in by 4:30 p.m. on September 20,
    // a Wednesday (§ 3402(c)).
    const slug = officeTitled(WILMINGTON, 'Mayor, Wilmington city').slug;
    const primary = electionsOf(run, slug).find(
      (e) => e.kind === 'primary' && e.party === 'democratic',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['party_primary', '2028-07-11', '12:00']]);
    const general = electionsOf(run, slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.petition_due,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['independent', '2028-09-01', '2028-09-01', null],
      ['write_in', null, '2028-09-20', '16:30'],
    ]);
  });

  it('a cited charter city takes its own entries', () => {
    // Dover Charter §§ 5 and 6: nine members, two from each of four election districts and one at
    // large, and the mayor, each for four years.
    expect(rows(DOVER)).toEqual([
      ['City Council member at large, Dover city', 'city-council', 1, 4, false],
      ['City Council member, Dover city District 1', 'city-council', 2, 4, false],
      ['City Council member, Dover city District 2', 'city-council', 2, 4, false],
      ['City Council member, Dover city District 3', 'city-council', 2, 4, false],
      ['City Council member, Dover city District 4', 'city-council', 2, 4, false],
      ['Mayor, Dover city', 'mayor', 1, 4, false],
    ]);
    // Milford Charter §§ 2.07(a) and 4.01: four wards of two members each, and the mayor, for three
    // years.
    expect(rows(MILFORD)).toEqual([
      ['City Council member, Milford city Ward 1', 'city-council', 2, 3, false],
      ['City Council member, Milford city Ward 2', 'city-council', 2, 3, false],
      ['City Council member, Milford city Ward 3', 'city-council', 2, 3, false],
      ['City Council member, Milford city Ward 4', 'city-council', 2, 3, false],
      ['Mayor, Milford city', 'mayor', 1, 3, false],
    ]);
    // Middletown Charter § 2: a mayor and six members, for two years.
    expect(rows(MIDDLETOWN).map((r) => [r[0], r[1], r[3], r[4]])).toEqual([
      ['Mayor, Middletown town', 'mayor', 2, false],
      ['Town Council member, Middletown town', 'city-council', 2, false],
    ]);
  });

  it('a charter city has no computed election', () => {
    // 15 Del. C. § 7550(h): each charter's date, left to the municipality's notices (D-330).
    expect(dates(officeTitled(DOVER, 'Mayor, Dover city').slug)).toEqual([]);
    expect(dates(officeTitled(MIDDLETOWN, 'Mayor, Middletown town').slug)).toEqual([]);
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // Newark's and Arden's charters are not written: PIPE-expand step 3 gives each one placeholder
    // office, every act-on value null, with no election.
    for (const key of [NEWARK, ARDEN]) {
      const offices = officesOf(run, key);
      expect(offices, key).toHaveLength(1);
      const [only] = offices;
      expect(only?.placeholder, key).toBe(true);
      expect(only?.filing_fee_cents, key).toBeNull();
      expect(only?.signatures_required, key).toBeNull();
      expect(dates(only?.slug ?? ''), key).toEqual([]);
    }
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check: every city unit of stage 1 either matches an
    // entry of the type or gets PIPE-expand step 3's placeholder, decided per unit; the type is
    // elected, so no unit is left without an office.
    const text = await readFile(join(FIXTURE, 'units.ndjson'), 'utf8');
    const units = text
      .split('\n')
      .filter((line) => line !== '')
      .map(
        (line) =>
          JSON.parse(line) as {
            key: string;
            kind: string;
            name: string;
            POPULATION: number | null;
          },
      );
    const type = fragment.template.government_types.find((t) => t.kind === 'city');
    expect(type?.elected.value).toBe(true);
    const offices = type?.offices ?? [];
    let cited = 0;
    let placeholder = 0;
    for (const unit of units) {
      expect(unit.kind, unit.key).toBe('city');
      if (
        offices.some((entry, j) =>
          appliesTo(entry, `offices.${String(j)}`, unit.name, unit.POPULATION),
        )
      ) {
        cited += 1;
      } else {
        placeholder += 1;
      }
    }
    expect({ units: units.length, cited, placeholder }).toEqual({
      units: 57,
      cited: 4,
      placeholder: 53,
    });
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from statute.
    for (const name of [
      '2016-wilmington.fixtures.ts',
      '2020-wilmington.fixtures.ts',
      '2024-wilmington.fixtures.ts',
    ]) {
      const fixtureText = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(fixtureText, name).not.toContain('2028-01-01');
      expect(fixtureText, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

// D-942: the statute pass on the merged folder with the registered module, over the same saved
// units. Every expected row is written by hand from the fragment's quotes and their pages.
const MERGED = join(repoRoot(), 'data', 'templates', 'de');
const DOVER_CHARTER = 'https://charters.delaware.gov/dover.html';
const MIDDLETOWN_CHARTER = 'https://charters.delaware.gov/middletown.html';
const MILFORD_CHARTER = 'https://charters.delaware.gov/milford.html';
const WILMINGTON_ACFR =
  'https://www.wilmingtoncitycouncil.com/wp-content/uploads/2021/11/FY-2021-ACFR-City-of-Wilmington-Delaware.pdf';
const ZONING = 'https://delcode.delaware.gov/title22/c003/sc01/index.html';

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string | null];

/** Rows sorted by their first item, the power id (the expansion's order). */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** 22 Del. C. § 301: zoning is the legislative body's in every city and incorporated town. */
const STATE_ZONING: PowerRow = ['zoning-land-use', 3, ZONING];

/**
 * Dover's council: zoning (§ 21), building construction (§ 22), the light, power and water plant
 * and what its users pay (§ 25), paving streets (§ 28), employees' pay (§ 32), the tax levy (§ 48),
 * rental properties (§ 18) and the police force's size and pay, shared with the mayor who appoints
 * it (§ 53).
 */
const DOVER_COUNCIL: readonly PowerRow[] = byPower([
  ['building-energy-codes', 3, DOVER_CHARTER],
  ['local-transport-funding', 3, DOVER_CHARTER],
  ['police-jail-budget', 2, DOVER_CHARTER],
  ['property-tax-levy', 3, DOVER_CHARTER],
  ['public-employee-bargaining', 3, DOVER_CHARTER],
  ['public-power-governance', 3, DOVER_CHARTER],
  ['rent-tenant-rules', 3, DOVER_CHARTER],
  ['water-supply-rates', 3, DOVER_CHARTER],
  ['zoning-land-use', 3, DOVER_CHARTER],
]);

/**
 * Middletown's council: building permits (§ 3), the streets' road tax (§ 13), the tax levy (§ 14),
 * appointed officers' pay (§ 5), the light and power system (§ 10), the manufacturing-plant tax
 * remission (§ 11), the water price (§ 3) and zoning (22 Del. C. § 301).
 */
const MIDDLETOWN_COUNCIL: readonly PowerRow[] = byPower([
  ['building-energy-codes', 3, MIDDLETOWN_CHARTER],
  ['local-transport-funding', 3, MIDDLETOWN_CHARTER],
  ['property-tax-levy', 3, MIDDLETOWN_CHARTER],
  ['public-employee-bargaining', 3, MIDDLETOWN_CHARTER],
  ['public-power-governance', 3, MIDDLETOWN_CHARTER],
  ['tax-abatements', 3, MIDDLETOWN_CHARTER],
  ['water-supply-rates', 3, MIDDLETOWN_CHARTER],
  STATE_ZONING,
]);

/**
 * Milford's council: the police department (§ 5.08(a)), the tax rate (§ 7.09), utility rates
 * (§ 4.09(e)) and zoning (22 Del. C. § 301).
 */
const MILFORD_COUNCIL: readonly PowerRow[] = byPower([
  ['police-jail-budget', 3, MILFORD_CHARTER],
  ['property-tax-levy', 3, MILFORD_CHARTER],
  ['public-power-governance', 3, MILFORD_CHARTER],
  STATE_ZONING,
]);

/** Each fragment entry the pass gave powers, with its rows. */
const STATUTE_POWERS: Record<string, readonly PowerRow[]> = {
  'wilmington-mayor': byPower([
    ['pension-investment', 1, WILMINGTON_ACFR],
    ['police-jail-budget', 2, WILMINGTON_ACFR],
    ['property-tax-levy', 2, WILMINGTON_ACFR],
    ['zoning-land-use', 2, WILMINGTON_ACFR],
  ]),
  'wilmington-council-president': [STATE_ZONING],
  'wilmington-council-at-large': [STATE_ZONING],
  'wilmington-council-district': [STATE_ZONING],
  // § 10: no ordinance is valid without the mayor's written approval, unless two-thirds override;
  // § 53: the mayor appoints the chief of police.
  'dover-mayor': byPower([
    ['police-jail-budget', 2, DOVER_CHARTER],
    ['zoning-land-use', 2, DOVER_CHARTER],
  ]),
  'dover-council-at-large': DOVER_COUNCIL,
  'dover-council-district': DOVER_COUNCIL,
  // § 7: the mayor approves or vetoes every ordinance.
  'middletown-mayor': [['zoning-land-use', 2, MIDDLETOWN_CHARTER]],
  'middletown-council': MIDDLETOWN_COUNCIL,
  // § 5.12: the mayor recommends the planning commission's members; the council appoints them.
  'milford-mayor': [['zoning-land-use', 1, MILFORD_CHARTER]],
  'milford-council': MILFORD_COUNCIL,
};

describe('Delaware statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: deRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [one] = found;
    if (one === undefined) throw new Error(key);
    return one;
  }

  /** An office's power rows as the expansion writes them, with their quotes. */
  function powerRows(unit: string, title: string) {
    const office = officesOf(merged, unit).find((o) => o.title === title);
    expect(office, `${unit} ${title}`).toBeDefined();
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === office?.slug)
        .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const),
    );
  }

  /** The rows an entry's list gives, in the expansion's shape. */
  function entryRows(key: string) {
    return byPower(
      entry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.quote] as const),
    );
  }

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(MERGED);
    expect(text).toContain('22 Del. C. § 301');
    expect(text).toContain('Dover Charter § 9');
  });

  it('statute powers carry their quotes', () => {
    const own = fragment.template.government_types.flatMap((t) => t.offices.map((o) => o.key));
    const found: Record<string, readonly PowerRow[]> = {};
    for (const key of own) {
      const e = entry(key);
      if (e.powers.length === 0) continue;
      found[key] = byPower(e.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]));
      for (const p of e.powers) {
        expect(p.quote.trim(), `${key} ${p.power}`).not.toBe('');
        expect(p.citation.trim(), `${key} ${p.power}`).not.toBe('');
      }
    }
    expect(found).toEqual(STATUTE_POWERS);

    // The expansion writes each entry's rows, quote and source, in place of the type's defaults.
    for (const [unit, title, key] of [
      [WILMINGTON, 'Mayor, Wilmington city', 'wilmington-mayor'],
      [
        WILMINGTON,
        'City Council member, Wilmington city District 3',
        'wilmington-council-district',
      ],
      [WILMINGTON, 'President of City Council, Wilmington city', 'wilmington-council-president'],
      [DOVER, 'Mayor, Dover city', 'dover-mayor'],
      [DOVER, 'City Council member, Dover city District 2', 'dover-council-district'],
      [DOVER, 'City Council member at large, Dover city', 'dover-council-at-large'],
      [MIDDLETOWN, 'Mayor, Middletown town', 'middletown-mayor'],
      [MIDDLETOWN, 'Town Council member, Middletown town', 'middletown-council'],
      [MILFORD, 'Mayor, Milford city', 'milford-mayor'],
      [MILFORD, 'City Council member, Milford city Ward 4', 'milford-council'],
    ] as const) {
      expect(powerRows(unit, title), title).toEqual(entryRows(key));
    }

    // The quotes the expansion carries are the charters' and the Code's own words.
    const doverCouncil = powerRows(DOVER, 'City Council member, Dover city District 2');
    expect(doverCouncil.find(([power]) => power === 'public-power-governance')).toEqual([
      'public-power-governance',
      3,
      DOVER_CHARTER,
      'The council shall have power to operate a light, power and water plant for the city, and to do all things necessary for its maintenance and operation.',
    ]);
    const middletown = powerRows(MIDDLETOWN, 'Town Council member, Middletown town');
    expect(middletown.find(([power]) => power === 'tax-abatements')?.[3]).toBe(
      'If any person or persons or corporation shall hereafter set up a plant for manufacturing purposes within the limits of said Town, the Council shall have power to remit the levying of taxes imposed thereon for Town purposes for a period not exceeding ten years; but such remission of taxes shall remain in the discretion of Council.',
    );
    expect(middletown.find(([power]) => power === 'zoning-land-use')?.[3]).toMatch(
      /^For the purpose of promoting health, safety, morals or the general welfare of the community, the legislative body of cities and incorporated towns may regulate and restrict/,
    );
    // A council's defaults no section read grants are not carried (A3): Milford's council has no
    // rent, wage, campaign-finance or health row.
    const milford = powerRows(MILFORD, 'City Council member, Milford city Ward 4');
    expect(milford.map(([power]) => power)).toEqual([
      'police-jail-budget',
      'property-tax-levy',
      'public-power-governance',
      'zoning-land-use',
    ]);
    // A placeholder office has no power rows (PIPE-expand step 3).
    const [newark] = officesOf(merged, NEWARK);
    expect(newark?.placeholder).toBe(true);
    expect(merged.expand.officePowers.filter((p) => p.office_key === newark?.slug)).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Wilmington's mayor carries its quoted powers from the FY 2021 ACFR, replacing the national
    // defaults; Wilmington's treasurer keeps an empty list and retains its type's national default.
    expect(entry('wilmington-treasurer').powers).toEqual([]);
    expect(powerRows(WILMINGTON, 'Mayor, Wilmington city').map(([power]) => power)).toEqual([
      'pension-investment',
      'police-jail-budget',
      'property-tax-levy',
      'zoning-land-use',
    ]);
    expect(powerRows(WILMINGTON, 'City Treasurer, Wilmington city')).toEqual([
      ['public-fund-investment', 2, null, null],
    ]);
  });

  it('terms start as the law says', () => {
    // Dover Charter § 9: the newly elected officers assume office on the second Monday in May, after
    // the third Tuesday in April's election (§ 6); 2027's officers on Monday 10 May 2027.
    const rule = { month: 5, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 0 };
    for (const key of ['dover-mayor', 'dover-council-at-large', 'dover-council-district']) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        rule,
        DOVER_CHARTER,
        'Dover Charter § 9',
      ]);
    }
    const mayor = entry('dover-mayor').term_start;
    expect(mayor === null ? null : termStartDate(mayor.value, 2027)).toBe('2027-05-10');
    // Milford Charter § 4.02 starts elected officers on the second Monday following the annual
    // election; Wilmington and Middletown stay null.
    for (const key of ['milford-mayor', 'milford-council']) {
      expect(entry(key).term_start?.value, key).toEqual({
        kind: 'days_after_election',
        days: null,
        nth_weekday: { n: 2, weekday: 'mon' },
      });
      expect(entry(key).term_start?.citation, key).toBe('Milford charter 4.02');
    }
    for (const key of [
      'wilmington-mayor',
      'wilmington-council-district',
      'middletown-mayor',
      'middletown-council',
    ]) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });
});
