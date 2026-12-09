// Nevada's municipal family (D-950): the fragment `data/templates/nv/municipal.yaml` checked alone
// and validated, through `fragmentTemplateForTest`, with the family's rules part, and expanded over
// the captured units of Las Vegas and Boulder City (Clark County), Reno (Washoe County), Carson City
// (the consolidated municipality) and Fallon (Churchill County, a general-law city of population
// category two). Every expected value below is written by hand from the fragment and its cited
// sections (NRS 266.055, 266.165, 293.195, 293C.140, 293C.175; the Las Vegas, Reno, Boulder City and
// Carson City Charters), never computed by the code under test. Only this family's offices are
// asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  CITED_KEYS,
  IN_PART_KEYS,
  NV_MUNI_CHARTER,
  NV_MUNI_GENERAL_LAW,
  NV_MUNI_NONPARTISAN,
  NV_MUNI_UNANCHORED,
  nvMunicipalPart,
} from '@citizenrun/rules/states/nv/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nv', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nv', 'municipal');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

const LAS_VEGAS = 'census:169988';
const BOULDER_CITY = 'census:130691';
const RENO = 'census:169993';
const CARSON_CITY = 'census:194943'; // the consolidated municipality, a city unit of the listing
const FALLON = 'census:130690'; // general law, population 9,647: category two (NRS 266.055)

const CHARTERED = [
  'Boulder City',
  'Caliente',
  'Carlin',
  'Elko',
  'Henderson',
  'Las Vegas',
  'Mesquite',
  'North Las Vegas',
  'Reno',
  'Sparks',
  'Wells',
  'Yerington',
];

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'NV',
  holidays: (year) => ({ state: 'NV', year, holidays: federalHolidays(year) }),
  parts: [nvMunicipalPart],
});

/**
 * The part with the ids of the sections fragmentTemplateForTest stubs from the fixture template,
 * which give no contest and no track, so the stubbed sections validate; every id of the fragment
 * itself is answered by the part.
 */
function withStubIds(rules: StateRules, template: StateTemplate): StateRules {
  const own = new Set([...rules.schedules, ...rules.trackSets]);
  const named = [
    ...template.statewide,
    ...template.legislature,
    ...template.government_types.flatMap((t) => t.offices),
    ...template.special_districts.flatMap((b) => b.offices),
    ...template.party_committee.offices,
    template.federal.us_house,
    template.federal.us_senate,
  ];
  const stubSchedules = new Set(named.map((e) => e.schedule).filter((id) => !own.has(id)));
  const stubTrackSets = new Set(named.map((e) => e.track_set).filter((id) => !own.has(id)));
  return {
    ...rules,
    schedules: [...rules.schedules, ...stubSchedules],
    trackSets: [...rules.trackSets, ...stubTrackSets],
    contests: (input) => (stubSchedules.has(input.office.schedule) ? [] : rules.contests(input)),
    filingTracks: (input) =>
      stubTrackSets.has(input.office.trackSet) ? [] : rules.filingTracks(input),
    certificationDate: (input) =>
      stubSchedules.has(input.office.schedule) ? null : rules.certificationDate(input),
  };
}

let fragment: FragmentTemplate;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'nv-municipal-'));
  const templatePath = join(tmp, 'nv.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubIds(PART_RULES, fragment.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function unitOffices(key: string) {
  return officesOf(run, key)
    .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  expect(found).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title} of ${key}`);
  }
  return only;
}

/** The office's elections before 2028, with their tracks; and how many it has from 2028 on. */
function electionRows(key: string, title: string) {
  const all = electionsOf(run, officeByTitle(key, title).slug);
  const rows = all
    .filter((e) => e.election_date < '2028-01-01')
    .map((e) => [
      e.election_date,
      e.kind,
      ...tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
    ]);
  return { rows, later: all.length - rows.length };
}

function municipalTypes() {
  return fragment.template.government_types.filter(
    (type) => type.kind === 'city' || type.kind === 'township',
  );
}

const PRIMARY_2026_WITH_DECLARATION = [
  '2026-06-09',
  'primary',
  ['nonpartisan', '2026-03-02', '2026-03-13', '17:00'],
];
const GENERAL_2026 = ['2026-11-03', 'general'];

describe('Nevada municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'NV' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'NV',
      officeTypeIds: reference.officeTypeIds,
      powerIds: reference.powerIds,
      rules: withStubIds(PART_RULES, fragment.template),
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's", () => {
    const named = new Set(
      municipalTypes().flatMap((type) =>
        type.offices.flatMap((entry) => [entry.schedule, entry.track_set]),
      ),
    );
    expect([...named].sort()).toEqual(
      [...nvMunicipalPart.schedules, ...nvMunicipalPart.trackSets].sort(),
    );
    for (const id of named) {
      expect(id.startsWith('nv_muni_'), id).toBe(true);
    }
  });

  it('every key the part dates is an entry of the fragment on the charter schedule', () => {
    const entries = new Map(municipalTypes().flatMap((t) => t.offices.map((o) => [o.key, o])));
    for (const key of [...CITED_KEYS, ...IN_PART_KEYS]) {
      expect(entries.get(key)?.schedule, key).toBe(NV_MUNI_CHARTER);
    }
    for (const key of IN_PART_KEYS) {
      expect(entries.get(key)?.elected_in_part?.value, key).toBe(true);
    }
  });

  it('writes the city type only: the general-law default, the chartered cities and the council placeholder', () => {
    // Nevada has no township government: every municipal unit is a city (UNIT_TYPE 2).
    const types = municipalTypes();
    expect(types.map((t) => [t.key, t.kind, t.unit_type_codes, t.elected.value])).toEqual([
      ['city', 'city', [2], true],
    ]);
    const offices = types[0]?.offices ?? [];
    expect(offices).toHaveLength(55);
    const [mayor, small] = offices;
    // Matched as PIPE-expand matches a name pattern: case-insensitive.
    const defaultPattern = new RegExp(mayor?.applies_to?.name_pattern ?? '^$', 'iu');
    // The general-law mayor: every city not chartered, by population category (NRS 266.055).
    expect([
      mayor?.key,
      mayor?.applies_to?.population_min,
      mayor?.seats.count?.value,
      mayor?.term_years,
      mayor?.schedule,
    ]).toEqual(['mayor', 5000, 1, null, NV_MUNI_UNANCHORED]);
    expect([
      small?.key,
      small?.applies_to?.population_max,
      small?.term_years?.value,
      small?.term_years?.citation,
    ]).toEqual(['mayor-population-category-three', 4999, 4, 'NRS 293C.145(2)']);
    for (const city of CHARTERED) {
      expect(defaultPattern.test(`${city} city`), city).toBe(false);
    }
    for (const city of ['Fallon', 'Fernley', 'Winnemucca', 'Ely', 'Lovelock', 'West Wendover']) {
      expect(defaultPattern.test(`${city} city`), city).toBe(true);
    }
    expect(defaultPattern.test('Carson City')).toBe(false);
    const placeholder = offices.at(-1);
    expect([
      placeholder?.key,
      placeholder?.office_type,
      placeholder?.applies_to,
      placeholder?.placeholder,
      placeholder?.seats,
      placeholder?.schedule,
      placeholder?.partisan?.citation,
    ]).toEqual([
      'city-council',
      'city-council',
      null,
      true,
      { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      NV_MUNI_GENERAL_LAW,
      'NRS 293.195(1)',
    ]);
    // Every entry is nonpartisan, on the one track set.
    for (const entry of offices) {
      expect([entry.partisan?.value, entry.track_set], entry.key).toEqual([
        false,
        NV_MUNI_NONPARTISAN,
      ]);
    }
  });

  it('the calendar page is the Reno City Clerk election page', () => {
    expect(fragment.template.calendar_pages.filter((page) => page.scope === 'city')).toEqual([
      expect.objectContaining({
        url: 'https://reno.gov/government/departments/city-clerk/elections/2026-election.php',
        scope: 'city',
      }),
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Fallon, a general-law city of category two: the default mayor and the council placeholder.
    expect(unitOffices(FALLON)).toEqual([
      ['Fallon city Council', 'city-council', 1, true, 'tiger:place:3224100'],
      ['Fallon city Mayor', 'mayor', 1, false, 'tiger:place:3224100'],
    ]);
    // Las Vegas: its charter only; one office per ward on districts drawn from the city (no ward
    // layer), and no default mayor or council placeholder.
    expect(unitOffices(LAS_VEGAS)).toEqual([
      ...[1, 2, 3, 4, 5, 6].map((n) => [
        `Las Vegas city Council Member, Ward ${String(n)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${LAS_VEGAS}:ward-${String(n)}`,
      ]),
      ['Las Vegas city Mayor', 'mayor', 1, false, 'tiger:place:3240000'],
    ]);
    expect(unitOffices(RENO)).toEqual([
      ['Reno city City Attorney', 'city-officer', 1, false, 'tiger:place:3260600'],
      ...[1, 2, 3, 4, 5, 6].map((n) => [
        `Reno city Council Member, Ward ${String(n)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${RENO}:ward-${String(n)}`,
      ]),
      ['Reno city Mayor', 'mayor', 1, false, 'tiger:place:3260600'],
    ]);
    expect(unitOffices(BOULDER_CITY)).toEqual([
      ['Boulder City city Council', 'city-council', 4, false, 'tiger:place:3206500'],
      ['Boulder City city Mayor', 'mayor', 1, false, 'tiger:place:3206500'],
    ]);
    // Carson City: its Mayor and four Supervisors elected at large (Charter 2.010).
    expect(unitOffices(CARSON_CITY)).toEqual([
      ['Carson City Board of Supervisors', 'city-council', 4, false, 'tiger:place:3209700'],
      ['Carson City Mayor', 'mayor', 1, false, 'tiger:place:3209700'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The general-law council: the general city election of each even November (293C.140(1)),
    // with the declaration from the first Monday in March to 5 p.m. on the second Friday after it.
    expect(electionRows(FALLON, 'Fallon city Council')).toEqual({
      rows: [['2026-11-03', 'general', ['nonpartisan', '2026-03-02', '2026-03-13', '17:00']]],
      later: 1,
    });
    // A default mayor's years are its own city's (D-923): none dated.
    expect(electionRows(FALLON, 'Fallon city Mayor')).toEqual({ rows: [], later: 0 });
    // Las Vegas: even wards in 2022 + 4k (Charter 5.020(2)); the Mayor and odd wards in 2024 + 4k.
    // The declaration is filed for the primary; the general takes none.
    expect(electionRows(LAS_VEGAS, 'Las Vegas city Council Member, Ward 2')).toEqual({
      rows: [PRIMARY_2026_WITH_DECLARATION, GENERAL_2026],
      later: 0,
    });
    expect(electionRows(LAS_VEGAS, 'Las Vegas city Council Member, Ward 1')).toEqual({
      rows: [],
      later: 2,
    });
    expect(electionRows(LAS_VEGAS, 'Las Vegas city Mayor')).toEqual({ rows: [], later: 2 });
    // Reno: the Mayor, Wards 2 and 4 and the City Attorney in 2002 + 4k (Charter 5.010(2)).
    for (const title of [
      'Reno city Mayor',
      'Reno city City Attorney',
      'Reno city Council Member, Ward 4',
    ]) {
      expect(electionRows(RENO, title), title).toEqual({
        rows: [PRIMARY_2026_WITH_DECLARATION, GENERAL_2026],
        later: 0,
      });
    }
    expect(electionRows(RENO, 'Reno city Council Member, Ward 6')).toEqual({ rows: [], later: 2 });
    // Boulder City: the Mayor in 2022 + 4k (Charter 96(2)); the Council, elected in part, each
    // even year.
    expect(electionRows(BOULDER_CITY, 'Boulder City city Mayor')).toEqual({
      rows: [PRIMARY_2026_WITH_DECLARATION, GENERAL_2026],
      later: 0,
    });
    expect(electionRows(BOULDER_CITY, 'Boulder City city Council')).toEqual({
      rows: [PRIMARY_2026_WITH_DECLARATION, GENERAL_2026],
      later: 2,
    });
    // Carson City: the Supervisors each even year; its candidates file under the state's election
    // laws, so no filing place is given. Its Mayor's years are not cited (D-923).
    expect(electionRows(CARSON_CITY, 'Carson City Board of Supervisors')).toEqual({
      rows: [PRIMARY_2026_WITH_DECLARATION, GENERAL_2026],
      later: 2,
    });
    expect(electionRows(CARSON_CITY, 'Carson City Mayor')).toEqual({ rows: [], later: 0 });
  });

  it('the full fragment covers every captured city', () => {
    for (const key of [LAS_VEGAS, BOULDER_CITY, RENO, CARSON_CITY, FALLON]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
  });
});
