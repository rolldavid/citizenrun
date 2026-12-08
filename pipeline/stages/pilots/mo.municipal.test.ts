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
import { moMunicipalPart } from '@citizenrun/rules/states/mo/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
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
          'city-mayor-1',
          'city-mayor-2',
          'city-mayor-3',
          'city-mayor-4',
          'city-council-1',
          'city-council-2',
          'city-council-3',
          'city-council-4',
          'city-elected-officers-1',
          'city-elected-officers-2',
          'city-elected-officers-3',
          'city-elected-officers-4',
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
      expect(dates(HOUSTON, title), title).toEqual(EVERY_APRIL);
    }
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
    expect(dates(RAYMONDVILLE, 'Raymondville town Mayor')).toEqual(EVERY_APRIL);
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
