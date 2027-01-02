// Missouri's municipal family (D-950): the fragment `data/templates/mo/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's part over saved units of Texas County
// (29215: Houston city, Raymondville town, Plato village, Cass township) and the City of St. Louis
// (29510). Every expected value below is written by hand from the fragment, its cited sources, the
// saved listing rows and the published calendars, never computed by the code under test. Only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { moRules } from '@citizenrun/rules/states/mo';
import { moMunicipalPart } from '@citizenrun/rules/states/mo/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { citedNodes } from '../../templates/cited.ts';
import type { GroundedMark } from '../../templates/ground.ts';
import { TemplateOutputSchema } from '../../templates/output.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { unitOffices } from '../expand/offices.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mo', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mo', 'municipal');

const ST_LOUIS = 'census:169159'; // St. Louis city, population 279,695
const HOUSTON = 'census:208658'; // Houston city (Texas County), population 2,191
const RAYMONDVILLE = 'census:107736'; // Raymondville town (Texas County), population 372
const PLATO = 'census:213284'; // Plato village (Texas County), population 89
const CASS = 'census:186274'; // Cass township (Texas County)

/**
 * The sections `fragmentTemplateForTest` stubs from the fixture template name ids this part does
 * not export; a test-only part answers exactly those with no contest and no track, so the
 * composition validates and only this family's offices carry dates.
 */
function stubbedSectionsPart(template: StateTemplate): StateRulesPart {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const { entry } of templateOfficeEntries(template)) {
    schedules.add(entry.schedule);
    trackSets.add(entry.track_set);
  }
  for (const chamber of template.legislature) {
    schedules.add(chamber.schedule);
    trackSets.add(chamber.track_set);
  }
  for (const federal of [template.federal.us_house, template.federal.us_senate]) {
    schedules.add(federal.schedule);
    trackSets.add(federal.track_set);
  }
  return {
    family: 'stub',
    schedules: [...schedules].filter((id) => !moMunicipalPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !moMunicipalPart.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  // The family runs on the federal holiday list (D-950); the state's list is the statewide
  // family's.
  const rules = composeStateRules({
    state: 'MO',
    holidays: (year) => ({ state: 'MO', year, holidays: federalHolidays(year) }),
    parts: [stubbedSectionsPart(fragment.template), moMunicipalPart],
  });
  dir = await mkdtemp(join(tmpdir(), 'mo-municipal-'));
  const templatePath = join(dir, 'mo.yaml');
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

/** The City of St. Louis's fourteen wards. */
const WARDS = Array.from({ length: 14 }, (_, i) => i + 1);
const wardTitle = (n: number) => `St. Louis Alderperson, Ward ${String(n)}`;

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

// The expansion keeps a unit's elections from the year before today to two years after (2025 to
// 2028).
const EVERY_APRIL: [string, string, string | null][] = [
  ['2025-04-08', 'general', null],
  ['2026-04-07', 'general', null],
  ['2027-04-06', 'general', null],
  ['2028-04-04', 'general', null],
];
const ODD_APRILS: [string, string, string | null][] = [
  ['2025-04-08', 'general', null],
  ['2027-04-06', 'general', null],
];

describe('Missouri municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'MO' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's", () => {
    const named = new Set(
      fragment.template.government_types.flatMap((type) =>
        type.offices.flatMap((entry) => [entry.schedule, entry.track_set]),
      ),
    );
    expect([...named].sort()).toEqual(
      [...moMunicipalPart.schedules, ...moMunicipalPart.trackSets].sort(),
    );
  });

  it('writes the municipality and township types', () => {
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'city' || type.kind === 'township')
        .map((type) => [type.key, type.kind, type.unit_type_codes, type.offices.map((o) => o.key)]),
    ).toEqual([
      [
        'municipality',
        'city',
        [2],
        [
          'st-louis-mayor',
          'st-louis-comptroller',
          'st-louis-board-president',
          ...WARDS.map((n) => `st-louis-alderperson-ward-${String(n)}`),
          'village-board-of-trustees-1',
          'village-board-of-trustees-2',
          'village-board-of-trustees-3',
          'village-board-of-trustees-4',
          'village-board-of-trustees-unmarked',
          'city-mayor-1',
          'city-mayor-2',
          'city-mayor-3',
          'city-mayor-4',
          'city-mayor-third-class',
          'city-mayor-april-file',
          'city-mayor-sedalia',
          'city-mayor-jefferson-city',
          'city-mayor-independence',
          'city-mayor-unmarked',
          'city-council-1',
          'city-council-2',
          'city-council-3',
          'city-council-4',
          'city-council-third-class',
          'city-council-april-file',
          'city-council-sedalia',
          'city-council-jefferson-city',
          'city-council-independence',
          'city-council-unmarked',
          'city-elected-officers-1',
          'city-elected-officers-2',
          'city-elected-officers-3',
          'city-elected-officers-4',
          'city-elected-officers-third-class',
          'city-elected-officers-april-file',
          'city-elected-officers-sedalia',
          'city-elected-officers-jefferson-city',
          'city-elected-officers-independence',
          'city-elected-officers-unmarked',
        ],
      ],
      ['township', 'township', [3], ['township-trustee', 'township-clerk', 'township-board']],
    ]);
  });

  it('the City of St. Louis takes its city offices', () => {
    // The mayor, comptroller and president of the board of aldermen (charter, art. II, §§ 2 and 3),
    // and an alderperson for each of the fourteen wards (the Board of Aldermen's page): no
    // placeholder beside them.
    expect(rows(ST_LOUIS)).toEqual(
      [
        ['St. Louis Comptroller', 'city-officer', 1, false] as Row,
        ['St. Louis Mayor', 'mayor', 1, false] as Row,
        ['St. Louis President of the Board of Aldermen', 'city-officer', 1, false] as Row,
        ...WARDS.map((n): Row => [wardTitle(n), 'city-council', 1, false]),
      ].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    );
    // The odd-numbered wards are elected with the mayor, the even-numbered with the president
    // (the Board of Election Commissioners' election years).
    for (const n of WARDS) {
      expect(dates(ST_LOUIS, wardTitle(n)), wardTitle(n)).toEqual(
        dates(
          ST_LOUIS,
          n % 2 === 1 ? 'St. Louis Mayor' : 'St. Louis President of the Board of Aldermen',
        ),
      );
      expect(office(ST_LOUIS, wardTitle(n)).term_years).toBe(4);
    }
    // The March 2, 2027 primary's filing window, as the Board's page shows it.
    const primary = electionsOf(run, office(ST_LOUIS, wardTitle(2)).slug).find(
      (e) => e.kind === 'primary',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2026-11-23', '2027-01-04', '17:00']]);
    // The mayor and comptroller were elected in 2025 after the March primary; next in 2029.
    expect(dates(ST_LOUIS, 'St. Louis Mayor')).toEqual([
      ['2025-03-04', 'primary', null],
      ['2025-04-08', 'general', null],
      ['2029-03-06', 'primary', null],
      ['2029-04-03', 'general', null],
    ]);
    expect(dates(ST_LOUIS, 'St. Louis Comptroller')).toEqual(dates(ST_LOUIS, 'St. Louis Mayor'));
    expect(dates(ST_LOUIS, 'St. Louis President of the Board of Aldermen')).toEqual([
      ['2027-03-02', 'primary', null],
      ['2027-04-06', 'general', null],
    ]);
    expect(office(ST_LOUIS, 'St. Louis Mayor').term_years).toBe(4);
  });

  it('a body each unit sets gets its placeholder office', () => {
    // Houston city has no sourced entry: one placeholder office each for its mayor, its council
    // or board of aldermen and its other elected officers, and no step 3 placeholder.
    expect(rows(HOUSTON)).toEqual([
      ['Houston city Council or Board of Aldermen', 'city-council', 1, true],
      ['Houston city Elected Officers', 'city-officer', 1, true],
      ['Houston city Mayor', 'mayor', 1, true],
    ]);
    for (const title of [
      'Houston city Mayor',
      'Houston city Council or Board of Aldermen',
      'Houston city Elected Officers',
    ]) {
      const placeholder = office(HOUSTON, title);
      expect(placeholder.placeholder, title).toBe(true);
      expect(placeholder.seats, title).toBe(1);
      expect(placeholder.body_size, title).toBeNull();
      expect(placeholder.term_years, title).toBeNull();
      expect(placeholder.pay_annual_cents, title).toBeNull();
      expect(placeholder.seats_up_next, title).toBeNull();
      expect(placeholder.district_key, title).toBe('tiger:place:2933238');
      expect(run.expand.officePowers.filter((p) => p.office_key === placeholder.slug)).toEqual([]);
      // Unanchored single-seat mayors emit no fabricated annual April race; multi-seat councils
      // and other elected officers keep annual April elections.
      expect(dates(HOUSTON, title), title).toEqual(
        title === 'Houston city Mayor' ? [] : EVERY_APRIL,
      );
    }
    // Cities without a verified local fee or signature source leave both fields null and direct
    // candidates to ask the city clerk.
    const houstonApril2027 = electionsOf(
      run,
      office(HOUSTON, 'Houston city Council or Board of Aldermen').slug,
    ).find((e) => e.election_date === '2027-04-06');
    const houstonTrack = tracksOf(run, houstonApril2027?.source_key ?? '').find(
      (t) => t.track === 'nonpartisan',
    );
    expect(houstonTrack?.fee_cents).toBeNull();
    expect(houstonTrack?.signatures).toBeNull();
    expect(houstonTrack?.where_to_file).toContain('ask the city clerk');
  });

  it('a town the listing calls a city takes the placeholders, not the trustees', () => {
    // The listing names Raymondville town "CITY OF RAYMONDVILLE": its class is not settled.
    expect(rows(RAYMONDVILLE)).toEqual([
      ['Raymondville town Council or Board of Aldermen', 'city-council', 1, true],
      ['Raymondville town Elected Officers', 'city-officer', 1, true],
      ['Raymondville town Mayor', 'mayor', 1, true],
    ]);
    expect(office(RAYMONDVILLE, 'Raymondville town Mayor').district_key).toBe(
      'tiger:place:2960734',
    );
    expect(dates(RAYMONDVILLE, 'Raymondville town Mayor')).toEqual([]);
    expect(dates(RAYMONDVILLE, 'Raymondville town Council or Board of Aldermen')).toEqual(
      EVERY_APRIL,
    );
  });

  it('a village takes its five trustees', () => {
    for (const [key, name, place] of [[PLATO, 'Plato village', 'tiger:place:2958088']] as const) {
      expect(rows(key)).toEqual([[`${name} Board of Trustees`, 'city-council', 5, false]]);
      const board = office(key, `${name} Board of Trustees`);
      expect([board.body_size, board.term_years, board.district_key]).toEqual([5, 2, place]);
      // Elected in part every April (RSMo 80.040), its seats up not known.
      expect(board.seats_up_next).toBeNull();
      expect(dates(key, `${name} Board of Trustees`)).toEqual(EVERY_APRIL);
    }
    // The 2026 declaration: 8:00 a.m. December 9 to 5:00 p.m. December 30, 2025 (the 2026
    // calendar); the write-in declaration closes on Friday, March 27, 2026.
    const [, april] = electionsOf(run, office(PLATO, 'Plato village Board of Trustees').slug);
    expect(
      tracksOf(run, april?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['nonpartisan', '2025-12-09', '2025-12-30', '17:00'],
      ['write_in', null, '2026-03-27', '17:00'],
    ]);
  });

  it('a township takes its trustee, clerk and two board members', () => {
    expect(rows(CASS)).toEqual([
      ['Cass township Board Members', 'township-board', 2, false],
      ['Cass township Clerk', 'township-officer', 1, false],
      ['Cass township Trustee and Treasurer', 'township-officer', 1, false],
    ]);
    // Elected in the odd-numbered years: April 8, 2025 and April 6, 2027.
    for (const title of [
      'Cass township Board Members',
      'Cass township Clerk',
      'Cass township Trustee and Treasurer',
    ]) {
      expect(dates(CASS, title), title).toEqual(ODD_APRILS);
      expect(office(CASS, title).district_key, title).toBe('tiger:cousub:2921511854');
    }
    // The 2027 declaration: December 15, 2026 to January 5, 2027 (the 2027 calendar).
    const [, april] = electionsOf(run, office(CASS, 'Cass township Clerk').slug);
    expect(
      tracksOf(run, april?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['nonpartisan', '2026-12-15', '2027-01-05'],
      ['write_in', null, '2027-03-26'],
    ]);
  });

  it('every saved unit gets an office', () => {
    for (const key of [ST_LOUIS, HOUSTON, RAYMONDVILLE, PLATO, CASS]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});

// The statute pass (D-942): the City of St. Louis's offices carry the powers its charter gives them
// (the mayor's veto, the Board of Estimate and Apportionment's budget and tax-rate ordinances, the
// aldermen's cuts to them) and the zoning and abatement powers the statutes give a city's
// legislative body; the village trustees carry chapter 80's powers; the township directors (the
// trustee and the two board members) levy the township's taxes and road money. Run on the merged
// template with the registered module, over this family's saved units. Expected values are written
// by hand from the fragment and its cited sections.
type PowerRow = [power: string, relevance: number];

const REVISOR = 'https://revisor.mo.gov/main/OneSection.aspx?section=';
const CHARTER =
  'https://www.stlouis-mo.gov/government/city-laws/charter/upload/city-charter-stlouis-print.pdf';
const MERGED = join(repoRoot(), 'data', 'templates', 'mo');

// The mayor, comptroller and president sit on the Board of Estimate and Apportionment (art. XVI).
const ESTIMATE_BOARD: readonly PowerRow[] = [
  ['police-jail-budget', 2],
  ['property-tax-levy', 2],
];
const ALDERPERSON: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['tax-abatements', 3],
  ['police-jail-budget', 2],
  ['property-tax-levy', 2],
];
const VILLAGE_TRUSTEES: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['property-tax-levy', 3],
  ['police-jail-budget', 3],
  ['local-transport-funding', 3],
  ['public-employee-bargaining', 3],
  ['public-health-programs', 2],
  ['public-power-governance', 2],
];
// General-law city council powers that apply across city classes (fourth-class Chapter 79 and
// RSMo 94.200 powers sit in unquoted_powers on mixed, third-class, and charter city entries).
const CITY_COUNCIL_GENERAL: readonly PowerRow[] = [['zoning-land-use', 3]];
const CITY_EXTRA_SUFFIXES = [
  'third-class',
  'april-file',
  'sedalia',
  'jefferson-city',
  'independence',
  'unmarked',
] as const;
const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  ...Object.fromEntries([2, 3, 4].map((n) => [`city-council-${String(n)}`, CITY_COUNCIL_GENERAL])),
  'city-council-1': [...CITY_COUNCIL_GENERAL, ['tax-abatements', 3]],
  ...Object.fromEntries(
    CITY_EXTRA_SUFFIXES.map((s) => [
      `city-council-${s}`,
      [...CITY_COUNCIL_GENERAL, ['tax-abatements', 3]],
    ]),
  ),
  'st-louis-mayor': [['zoning-land-use', 2], ...ESTIMATE_BOARD],
  'st-louis-comptroller': ESTIMATE_BOARD,
  'st-louis-board-president': [['zoning-land-use', 3], ['tax-abatements', 3], ...ESTIMATE_BOARD],
  ...Object.fromEntries(WARDS.map((n) => [`st-louis-alderperson-ward-${String(n)}`, ALDERPERSON])),
  ...Object.fromEntries(
    [1, 2, 3, 4].map((n) => [`village-board-of-trustees-${String(n)}`, VILLAGE_TRUSTEES]),
  ),
  'village-board-of-trustees-unmarked': VILLAGE_TRUSTEES,
  'township-clerk': [['election-administration', 1]],
  // 65.290: the board of directors is the trustee and the two members of the township board.
  'township-trustee': [
    ['property-tax-levy', 3],
    ['local-transport-funding', 3],
    ['public-fund-investment', 2],
  ],
  'township-board': [
    ['property-tax-levy', 3],
    ['local-transport-funding', 3],
    ['zoning-land-use', 2],
  ],
};

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('Missouri statute pass, municipal', () => {
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: moRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    template = merged.template.template;
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = template.government_types.flatMap((t) => t.offices).filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(key);
    return only;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(title);
    return only;
  }

  /** An office's power rows by power id, as the expansion writes them. */
  function powerRows(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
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
    const own = new Set(
      fragment.template.government_types.flatMap((t) => t.offices.map((o) => o.key)),
    );
    const found: Record<string, PowerRow[]> = {};
    for (const type of template.government_types) {
      for (const o of type.offices) {
        if (!own.has(o.key) || o.powers.length === 0) continue;
        found[o.key] = o.powers.map((p): PowerRow => [p.power, p.relevance]);
        for (const p of o.powers) {
          expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(p.citation.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(p.source_url.startsWith(REVISOR) || p.source_url === CHARTER, p.source_url).toBe(
            true,
          );
        }
      }
    }
    expect(found).toEqual(STATUTE_POWERS);
    // Placeholder entries keep general-law quoted powers in `powers` and class-dependent powers in
    // `unquoted_powers`, while expanded placeholder offices get no power rows.
    expect(entry('city-council-1').powers.map((p): PowerRow => [p.power, p.relevance])).toEqual(
      STATUTE_POWERS['city-council-1'],
    );
    expect(
      entry('city-council-1').unquoted_powers?.map((p): PowerRow => [p.power, p.relevance]),
    ).toEqual([
      ['property-tax-levy', 3],
      ['public-health-programs', 2],
      ['local-transport-funding', 2],
    ]);
    expect(
      entry('city-mayor-1').unquoted_powers?.map((p): PowerRow => [p.power, p.relevance]),
    ).toEqual([
      ['zoning-land-use', 2],
      ['police-jail-budget', 2],
      ['public-employee-bargaining', 2],
    ]);
    expect(
      entry('city-elected-officers-1').unquoted_powers?.map((p): PowerRow => [
        p.power,
        p.relevance,
      ]),
    ).toEqual([
      ['public-fund-investment', 2],
      ['jail-and-patrol', 2],
    ]);

    // The expanded offices carry the entry's quoted rows in place of the national defaults.
    const cases: [string, string, string][] = [
      [ST_LOUIS, 'St. Louis Mayor', 'st-louis-mayor'],
      [ST_LOUIS, 'St. Louis Comptroller', 'st-louis-comptroller'],
      [ST_LOUIS, 'St. Louis President of the Board of Aldermen', 'st-louis-board-president'],
      ...WARDS.map((n): [string, string, string] => [
        ST_LOUIS,
        wardTitle(n),
        `st-louis-alderperson-ward-${String(n)}`,
      ]),
      [PLATO, 'Plato village Board of Trustees', 'village-board-of-trustees-3'],
      [CASS, 'Cass township Trustee and Treasurer', 'township-trustee'],
      [CASS, 'Cass township Clerk', 'township-clerk'],
      [CASS, 'Cass township Board Members', 'township-board'],
    ];
    for (const [jurisdiction, title, key] of cases) {
      expect(powerRows(jurisdiction, title), title).toEqual(entryRows(key));
      expect(
        powerRows(jurisdiction, title).map(([power, relevance]) => [power, relevance]),
        title,
      ).toEqual(byPower([...(STATUTE_POWERS[key] ?? [])]));
    }
    // The quotes the expansion carries are the law's own words.
    expect(
      powerRows(PLATO, 'Plato village Board of Trustees').find(
        ([power]) => power === 'property-tax-levy',
      ),
    ).toEqual([
      'property-tax-levy',
      3,
      'To levy and collect taxes upon property and the licenses herein provided for;',
      `${REVISOR}80.090`,
    ]);
    expect(
      powerRows(CASS, 'Cass township Trustee and Treasurer').find(
        ([power]) => power === 'public-fund-investment',
      ),
    ).toEqual([
      'public-fund-investment',
      2,
      'The township trustee and ex officio treasurer of each township shall receive and pay over all moneys raised therein for defraying township expenses;',
      `${REVISOR}65.470`,
    ]);
    expect(
      powerRows(ST_LOUIS, 'St. Louis Mayor').find(([power]) => power === 'zoning-land-use'),
    ).toEqual([
      'zoning-land-use',
      2,
      'If he returns it to said board, with his disapproval endorsed thereon, within said twenty days and before said board shall have finally adjourned, said board shall reconsider it.',
      CHARTER,
    ]);
    // A placeholder office has no rows.
    for (const title of [
      'Houston city Mayor',
      'Houston city Council or Board of Aldermen',
      'Houston city Elected Officers',
    ]) {
      expect(powerRows(HOUSTON, title), title).toEqual([]);
    }
  });

  it('limits the township clerk to reporting election outcomes under chapter 65', () => {
    expect(powerRows(CASS, 'Cass township Clerk')).toEqual([
      [
        'election-administration',
        1,
        'The township clerks shall transmit to the county clerk, to be filed in his office, a list of the names of the township officers so elected, within five days after such election shall have been held.',
        `${REVISOR}65.130`,
      ],
    ]);
  });

  it('elected superintendents, regents and township officers: the township officers', () => {
    for (const key of ['township-trustee', 'township-clerk']) {
      const e = entry(key);
      expect([e.office_type, e.schedule, e.track_set, e.applies_to], key).toEqual([
        'township-officer',
        'mo_muni_township',
        'mo_muni_nonpartisan',
        null,
      ]);
    }
    expect(
      officesOf(merged, CASS)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => [o.title, o.seats, o.placeholder])
        .sort(),
    ).toEqual([
      ['Cass township Clerk', 1, false],
      ['Cass township Trustee and Treasurer', 1, false],
    ]);
    // Township trustees, clerks and board members have locally set compensation.
    for (const key of ['township-trustee', 'township-clerk', 'township-board']) {
      expect([entry(key).pay, entry(key).pay_range], key).toEqual([{ local: true }, null]);
    }
    for (const title of ['Cass township Clerk', 'Cass township Trustee and Treasurer']) {
      const o = mergedOffice(CASS, title);
      expect([o.pay_kind, o.pay_amount_cents], title).toEqual([null, null]);
    }
  });

  it('marks verified Missouri municipal and township offices nonpartisan while holding charter cities and mismatched places', () => {
    // St. Louis (17 offices), Plato village, and Cass township (3 offices) are marked nonpartisan
    // with direct or derived statutory/official citations (not defaults).
    for (const title of [
      'St. Louis Mayor',
      'St. Louis Comptroller',
      'St. Louis President of the Board of Aldermen',
      ...WARDS.map(wardTitle),
    ]) {
      const o = mergedOffice(ST_LOUIS, title);
      expect(o.partisan, title).toBe(false);
      expect(o.field_meta['partisan']?.quote, title).toBe(
        '03/02/27 Non-Partisan Municipal Primary Election',
      );
    }
    const plato = mergedOffice(PLATO, 'Plato village Board of Trustees');
    expect(plato.partisan).toBe(false);
    expect(plato.field_meta['partisan']?.rule_citation).toBe('RSMo 115.341; RSMo 115.121.3');
    for (const title of [
      'Cass township Trustee and Treasurer',
      'Cass township Clerk',
      'Cass township Board Members',
    ]) {
      const o = mergedOffice(CASS, title);
      expect(o.partisan, title).toBe(false);
      expect(o.field_meta['partisan']?.rule_citation, title).toBe('RSMo 115.341; RSMo 115.121.3');
    }

    // Houston city (fourth class) carries the statutory default mark under RSMo 79.035.
    for (const title of [
      'Houston city Mayor',
      'Houston city Council or Board of Aldermen',
      'Houston city Elected Officers',
    ]) {
      const o = mergedOffice(HOUSTON, title);
      expect(o.partisan, title).toBe(false);
      expect(o.field_meta['partisan']?.confidence, title).toBe('low');
      expect(o.field_meta['partisan']?.rule_citation, title).toContain('statutory default');
    }

    // Raymondville (one of the 10 villages modeled as cities) stays held without a partisan mark
    // even though its filing track set is named mo_muni_nonpartisan.
    for (const title of [
      'Raymondville town Mayor',
      'Raymondville town Council or Board of Aldermen',
      'Raymondville town Elected Officers',
    ]) {
      const o = mergedOffice(RAYMONDVILLE, title);
      expect(o.partisan, title).toBeNull();
      expect(o.field_meta['partisan'], title).toBeUndefined();
    }

    // Template partition sizes match the checked Missouri municipal class table:
    // 15 cities modeled as villages held; 40 charter cities + 10 villages modeled as cities = 50
    // held (Kansas City removed from elected-officers placeholder); 45 third-class defaults;
    // 57 county April-file cities (Springfield removed from elected-officers placeholder);
    // Sedalia, Jefferson City, Independence.
    expect(entry('village-board-of-trustees-unmarked').applies_to?.unit_keys).toHaveLength(15);
    expect(entry('village-board-of-trustees-unmarked').partisan).toBeNull();
    for (const role of ['mayor', 'council', 'elected-officers'] as const) {
      expect(entry(`city-${role}-unmarked`).applies_to?.unit_keys, role).toHaveLength(
        role === 'elected-officers' ? 49 : 50,
      );
      expect(entry(`city-${role}-unmarked`).partisan, role).toBeNull();
      expect(entry(`city-${role}-third-class`).applies_to?.unit_keys, role).toHaveLength(45);
      expect(entry(`city-${role}-third-class`).partisan?.default, role).toBe(true);
      expect(entry(`city-${role}-april-file`).applies_to?.unit_keys, role).toHaveLength(
        role === 'elected-officers' ? 56 : 57,
      );
      expect(entry(`city-${role}-april-file`).partisan?.default, role).toBeUndefined();
      for (const n of [1, 2, 3, 4] as const) {
        expect(entry(`city-${role}-${String(n)}`).partisan?.value, `${role}-${String(n)}`).toBe(
          false,
        );
        expect(entry(`city-${role}-${String(n)}`).partisan?.default, `${role}-${String(n)}`).toBe(
          true,
        );
      }
      for (const named of ['sedalia', 'jefferson-city', 'independence'] as const) {
        expect(entry(`city-${role}-${named}`).partisan?.value, `${role}-${named}`).toBe(false);
        expect(
          entry(`city-${role}-${named}`).partisan?.default,
          `${role}-${named}`,
        ).toBeUndefined();
      }
    }

    // With grounded citations, statutory-default city marks stay low confidence while direct/derived
    // marks reach medium confidence and held places stay null.
    const groundedMarks: Record<string, GroundedMark> = {};
    for (const { path } of citedNodes(template)) {
      groundedMarks[path] = {
        grounded: true,
        checked_at: NOW.toISOString(),
        text_sha256: '0'.repeat(64),
        reason: 'grounded',
      };
    }
    const groundedOut = TemplateOutputSchema.parse({
      schema_version: 1,
      state: 'MO',
      template,
      grounded: groundedMarks,
      checked_at: NOW.toISOString(),
    });
    const ctx = {
      out: groundedOut,
      rules: moRules,
      state: 'MO',
      today: TODAY,
      now: NOW,
      relevanceDefaults: new Map(),
      newestRetrievedOn: null,
      districtKeys: new Set<string>(),
      unionPopulations: new Map<string, number | null>(),
    };
    const mkUnit = (key: string, name: string): ExpandUnit => ({
      key,
      name,
      kind: 'city',
      unitTypeCode: 2,
      schoolLevel: null,
      functionName: null,
      censusActive: true,
      ownDistrictKey: `county_approx:${key}`,
      exactViaKeys: [],
      placeGeoid: null,
      countyGeoid: '29189',
      population: 1000,
      timezone: null,
    });

    // Fourth-class default (-1 and -2 suffixes) and third-class default (-2 suffix and regular);
    // Amazonia village has no elected city-officers entry (mayor + council = 2).
    for (const [key, name, expectedCitation, expectedCount] of [
      ['census:208658', 'Houston city', 'RSMo 79.035', 3],
      ['census:168780', 'Amazonia village', 'RSMo 79.035', 2],
      ['census:190678', 'Aurora city', 'RSMo 77.040', 3],
      ['census:107676', 'Conception Junction town', 'RSMo 77.040', 3],
    ] as const) {
      const drafts = unitOffices(mkUnit(key, name), template, ctx).drafts;
      expect(drafts, name).toHaveLength(expectedCount);
      for (const draft of drafts) {
        expect(draft.office.partisan, name).toBe(false);
        expect(draft.office.field_meta['partisan']?.confidence, name).toBe('low');
        expect(draft.office.field_meta['partisan']?.rule_citation, name).toContain(
          expectedCitation,
        );
        expect(draft.office.field_meta['partisan']?.rule_citation, name).toContain(
          'statutory default',
        );
      }
    }

    // Grounded non-default cities (April-file, Sedalia, Jefferson City, Independence) reach medium.
    // Springfield omits the placeholder Elected Officers office (mayor + council only).
    for (const [key, name, expectedCount] of [
      ['census:169171', 'Blodgett city', 3],
      ['census:168802', 'Hume town', 3],
      ['census:168896', 'Springfield city', 2],
      ['census:129566', 'Sedalia city', 3],
      ['census:168861', 'Jefferson City city', 3],
      ['census:129515', 'Independence city', 3],
    ] as const) {
      const drafts = unitOffices(mkUnit(key, name), template, ctx).drafts;
      expect(drafts, name).toHaveLength(expectedCount);
      if (key === 'census:168896') {
        expect(drafts.map((d) => d.office.office_type_id).sort()).toEqual([
          'city-council',
          'mayor',
        ]);
      }
      for (const draft of drafts) {
        expect(draft.office.partisan, name).toBe(false);
        expect(draft.office.field_meta['partisan']?.confidence, name).toBe('medium');
      }
    }

    // Held charter cities, villages modeled as cities, and cities modeled as villages stay null.
    // Kansas City omits the placeholder Elected Officers office (mayor + council only).
    for (const [key, name, expectedCount] of [
      ['census:186236', 'Kansas City city', 2],
      ['census:168838', 'Raymore city', 3],
      ['census:168809', 'Columbia city', 3],
      ['census:107736', 'Raymondville town', 3],
      ['census:129507', 'Brownington village', 3],
      ['census:169218', 'Allendale village', 1],
      ['census:107696', 'Augusta town', 1],
      ['census:208647', 'Twin Oaks village', 1],
    ] as const) {
      const drafts = unitOffices(mkUnit(key, name), template, ctx).drafts;
      expect(drafts, name).toHaveLength(expectedCount);
      if (key === 'census:186236') {
        expect(drafts.map((d) => d.office.office_type_id).sort()).toEqual([
          'city-council',
          'mayor',
        ]);
      }
      for (const draft of drafts) {
        expect(draft.office.partisan, name).toBeNull();
        expect(draft.ref.partisan, name).toBeNull();
        expect(draft.office.field_meta['partisan'], name).toBeUndefined();
      }
    }
  });
});
