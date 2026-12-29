// Rhode Island's municipal family (D-950): the fragment `data/templates/ri/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part on Rhode Island's
// legal holidays, over saved units: Providence (charter, fifteen wards), Cranston (a mayor every
// four years, members at large and by ward), Woonsocket (nonpartisan), North Providence (two
// members per district), Barrington (a staggered council), Middletown (a nonpartisan council),
// Scituate (the general law's officers) and Portsmouth (the council's placeholder). Every expected
// value below is written by hand from the fragment, its cited sources and the saved listing rows,
// never computed by the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { riRules } from '@citizenrun/rules/states/ri';
import { riHolidays } from '@citizenrun/rules/states/ri/holidays';
import { riMunicipalPart } from '@citizenrun/rules/states/ri/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ri', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ri', 'municipal');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'ri',
  'municipal',
);
const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');

const PROVIDENCE = 'census:112811'; // population 194,706
const CRANSTON = 'census:209434'; // population 84,448
const WOONSOCKET = 'census:134386'; // population 44,508
const NORTH_PROVIDENCE = 'census:134389'; // population 34,791
const BARRINGTON = 'census:174834'; // population 17,027
const MIDDLETOWN = 'census:174838'; // population 16,610
const SCITUATE = 'census:183884'; // population 10,741
const PORTSMOUTH = 'census:209435'; // population 17,391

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
    schedules: [...schedules].filter((id) => !riMunicipalPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !riMunicipalPart.trackSets.includes(id)),
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'RI',
    holidays: riHolidays,
    parts: [riMunicipalPart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'ri-municipal-'));
  const templatePath = join(dir, 'ri.yaml');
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

// The even-year elections in the window (400 days before 2026-12-16 to 1,095 after): 2026, with
// its primary on Wednesday 9 September (the eighth Tuesday is the day after Labor Day), and 2028,
// with its primary on the eighth Tuesday, 12 September.
const PARTISAN_2026 = [
  '2026-09-09 primary democratic',
  '2026-09-09 primary republican',
  '2026-11-03 general',
];
const PARTISAN_2028 = [
  '2028-09-12 primary democratic',
  '2028-09-12 primary republican',
  '2028-11-07 general',
];
const PARTISAN = [...PARTISAN_2026, ...PARTISAN_2028];
const NONPARTISAN = ['2026-11-03 general', '2028-11-07 general'];

const ward = (city: string, n: number, termYears: number): Row => [
  `City Council member, ${city}, Ward ${String(n)}`,
  'city-council',
  1,
  termYears,
  false,
];

describe('Rhode Island municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'RI' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'RI',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'municipal.yaml') as {
      government_types: { key: string; kind: string }[];
    };
    // No county type: Rhode Island has no county government.
    expect(own.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['city', 'city'],
      ['town', 'township'],
    ]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...riMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...riMunicipalPart.trackSets].sort(),
    );
  });

  it("Providence's wards fall back to the city", () => {
    // Charter §§ 201, 202: a mayor at large and fifteen ward members, four-year terms from 1982 and
    // each fourth year (2026 in the window); stage 1 holds no ward layer, so each ward seat stands
    // on the city.
    expect(rows(PROVIDENCE)).toEqual([
      ...[1, 10, 11, 12, 13, 14, 15, 2, 3, 4, 5, 6, 7, 8, 9].map((n) =>
        ward('Providence city', n, 4),
      ),
      ['Mayor, Providence city', 'mayor', 1, 4, false],
    ]);
    const ward1 = officeTitled(PROVIDENCE, 'City Council member, Providence city, Ward 1');
    expect(ward1.district_key).toBe('parent_fallback:census:112811:ward-1');
    const partisan2030 = [
      '2030-09-10 primary democratic',
      '2030-09-10 primary republican',
      '2030-11-05 general',
    ];
    expect(dates(ward1.slug)).toEqual([...PARTISAN_2026, ...partisan2030]);
    expect(dates(officeTitled(PROVIDENCE, 'Mayor, Providence city').slug)).toEqual([
      ...PARTISAN_2026,
      ...partisan2030,
    ]);
  });

  it('a cited city takes its own entries, and none of the placeholder', () => {
    // Cranston: the mayor in 2020 and 2024 (four years), three members at large and six by ward
    // every even year (two-year terms).
    expect(rows(CRANSTON)).toEqual([
      ['City Council member at large, Cranston city', 'city-council', 3, 2, false],
      ...[1, 2, 3, 4, 5, 6].map((n) => ward('Cranston city', n, 2)),
      ['Mayor, Cranston city', 'mayor', 1, 4, false],
    ]);
    expect(dates(officeTitled(CRANSTON, 'Mayor, Cranston city').slug)).toEqual(PARTISAN_2028);
    expect(
      dates(officeTitled(CRANSTON, 'City Council member at large, Cranston city').slug),
    ).toEqual(PARTISAN);
    expect(
      dates(officeTitled(CRANSTON, 'City Council member, Cranston city, Ward 6').slug),
    ).toEqual(PARTISAN);
  });

  it('a nonpartisan city elects on the November election only', () => {
    expect(rows(WOONSOCKET)).toEqual([
      ['City Council member, Woonsocket city', 'city-council', 7, 2, false],
      ['Mayor, Woonsocket city', 'mayor', 1, 2, false],
    ]);
    const mayor = officeTitled(WOONSOCKET, 'Mayor, Woonsocket city');
    expect(dates(mayor.slug)).toEqual(NONPARTISAN);
    const general = electionsOf(run, mayor.slug).find((e) => e.election_date === '2026-11-03');
    // § 17-14-7(f): 100 signers for a citywide nonpartisan office in Woonsocket.
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_opens,
        t.petition_due,
        t.signatures,
      ]),
    ).toEqual([
      ['nonpartisan', '2026-06-22', '2026-06-24', '16:00', '2026-06-30', '2026-07-10', 100],
    ]);
  });

  it('a town elects its mayor, a member at large and two members per district', () => {
    // North Providence: the mayor in 2020 and 2024, one member at large in 2022, and two members
    // per district, one elected each even year on four-year terms: no year is written for them.
    expect(rows(NORTH_PROVIDENCE)).toEqual([
      ['Mayor, North Providence town', 'mayor', 1, 4, false],
      ['Town Council member at large, North Providence town', 'township-board', 1, 4, false],
      ['Town Council member, North Providence town, District 1', 'township-board', 2, 4, false],
      ['Town Council member, North Providence town, District 2', 'township-board', 2, 4, false],
      ['Town Council member, North Providence town, District 3', 'township-board', 2, 4, false],
    ]);
    expect(dates(officeTitled(NORTH_PROVIDENCE, 'Mayor, North Providence town').slug)).toEqual(
      PARTISAN_2028,
    );
    expect(
      dates(
        officeTitled(NORTH_PROVIDENCE, 'Town Council member at large, North Providence town').slug,
      ),
    ).toEqual([
      ...PARTISAN_2026,
      '2030-09-10 primary democratic',
      '2030-09-10 primary republican',
      '2030-11-05 general',
    ]);
    expect(
      dates(
        officeTitled(NORTH_PROVIDENCE, 'Town Council member, North Providence town, District 1')
          .slug,
      ),
    ).toEqual([]);
  });

  it('a staggered council elects part of its seats every even year', () => {
    // Barrington: five members on four-year terms, three elected in 2020 and 2024, two in 2022; the
    // next election after 2026-12-16 is 2028, with three seats up.
    expect(rows(BARRINGTON)).toEqual([
      ['Town Council member, Barrington town', 'township-board', 5, 4, false],
      ['Town Moderator, Barrington town', 'township-officer', 1, 2, false],
    ]);
    const council = officeTitled(BARRINGTON, 'Town Council member, Barrington town');
    expect(dates(council.slug)).toEqual(PARTISAN);
    expect(council.seats_up_next).toBe(3);
  });

  it('a general-law town gets its officers, and a nonpartisan council its own schedule', () => {
    // Scituate, the one town with no charter (§ 45-4-1): seven council members, clerk, treasurer,
    // sergeant, moderator, director of public welfare, and board of assessment review.
    expect(rows(SCITUATE)).toEqual([
      ['Board of Assessment Review, Scituate town', 'township-officer', 3, 6, false],
      ['Director of Public Welfare, Scituate town', 'township-officer', 1, 2, false],
      ['Town Clerk, Scituate town', 'township-officer', 1, 2, false],
      ['Town Council member, Scituate town', 'township-board', 7, 2, false],
      ['Town Moderator, Scituate town', 'township-officer', 1, 2, false],
      ['Town Sergeant, Scituate town', 'township-officer', 1, 2, false],
      ['Town Treasurer, Scituate town', 'township-officer', 1, 2, false],
    ]);
    expect(dates(officeTitled(SCITUATE, 'Town Clerk, Scituate town').slug)).toEqual(PARTISAN);
    expect(rows(MIDDLETOWN)).toEqual([
      ['Town Council member, Middletown town', 'township-board', 7, 2, false],
    ]);
    expect(dates(officeTitled(MIDDLETOWN, 'Town Council member, Middletown town').slug)).toEqual(
      NONPARTISAN,
    );
  });

  it('Portsmouth elects a seven-member council at large every two years', () => {
    expect(rows(PORTSMOUTH)).toEqual([
      ['Town Council member, Portsmouth town', 'township-board', 7, 2, false],
    ]);
    const council = officeTitled(PORTSMOUTH, 'Town Council member, Portsmouth town');
    expect(council.placeholder).toBe(false);
    expect(dates(council.slug)).toEqual(PARTISAN);
  });

  it('a party primary and an independent candidacy carry the June declaration and the papers', () => {
    // 2026: the declaration on 22 to 24 June by 4 p.m. (§ 17-14-1), papers due on Friday 10 July
    // (§ 17-14-11(a)); 500 signers for Providence's mayor (§ 17-14-7(f)), 50 for a party
    // nomination to a ward seat (§ 17-14-7(h)) and none stated for an independent.
    const tracks = (key: string) =>
      tracksOf(run, key).map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_due,
        t.signatures,
      ]);
    const mayor = officeTitled(PROVIDENCE, 'Mayor, Providence city');
    const primary = electionsOf(run, mayor.slug).find(
      (e) => e.kind === 'primary' && e.party === 'democratic',
    );
    expect(tracks(primary?.source_key ?? '')).toEqual([
      ['party_primary', '2026-06-22', '2026-06-24', '16:00', '2026-07-10', 500],
    ]);
    const ward1 = officeTitled(PROVIDENCE, 'City Council member, Providence city, Ward 1');
    const wardPrimary = electionsOf(run, ward1.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    const wardGeneral = electionsOf(run, ward1.slug).find((e) => e.kind === 'general');
    expect(tracks(wardPrimary?.source_key ?? '')).toEqual([
      ['party_primary', '2026-06-22', '2026-06-24', '16:00', '2026-07-10', 50],
    ]);
    expect(tracks(wardGeneral?.source_key ?? '')).toEqual([
      ['independent', '2026-06-22', '2026-06-24', '16:00', '2026-07-10', null],
    ]);
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check: every city and town unit of stage 1 matches an
    // entry of its government type (the placeholder entry included).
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
    const counts = { city: 0, township: 0 };
    const uncovered: string[] = [];
    const onPlaceholderOnly: string[] = [];
    for (const unit of units) {
      const kind = unit.kind as 'city' | 'township';
      counts[kind] += 1;
      const type = fragment.template.government_types.find((t) => t.kind === kind);
      const applying = (type?.offices ?? []).filter((entry, j) =>
        appliesTo(entry, `offices.${String(j)}`, unit.name, unit.POPULATION),
      );
      if (applying.length === 0) {
        uncovered.push(unit.key);
      } else if (applying.every((entry) => entry.placeholder === true)) {
        expect(applying).toMatchObject([
          { schedule: 'ri_muni_unresolved', track_set: 'ri_muni_unresolved' },
        ]);
        onPlaceholderOnly.push(unit.name);
      }
    }
    expect(counts).toEqual({ city: 8, township: 31 });
    expect(uncovered).toEqual([]);
    // Every city and town now has its own cited council entries (no unit falls on the placeholder).
    expect(onPlaceholderOnly.sort()).toEqual([]);
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from statute.
    for (const name of [
      '2022-declarations.fixtures.ts',
      '2022-nomination-papers.fixtures.ts',
      '2024-general.fixtures.ts',
      '2024-primary.fixtures.ts',
      '2026-general.fixtures.ts',
      '2026-primary.fixtures.ts',
      'calendars.ts',
      'offices.ts',
    ]) {
      const fixtureText = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(fixtureText, name).not.toContain('2028-06-26');
      expect(fixtureText, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

const statute = (path: string) => `https://webserver.rilegislature.gov/Statutes/${path}`;
const PROVIDENCE_CHARTER =
  'https://council.providenceri.gov/wp-content/uploads/2022/03/Home-Rule-Charter-Editable-Version.pdf';
const COURTS_FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ri',
  'courts',
);
const TIVERTON = 'census:134388';
const LITTLE_COMPTON = 'census:183882';
const NEWPORT = 'census:174832';

/** A power row as [power id, relevance, source_url, citation]. */
type PowerRow = [string, number, string, string];

const ZONING: PowerRow = [
  'zoning-land-use',
  2,
  statute('TITLE45/45-24/45-24-50.htm'),
  'R.I. Gen. Laws § 45-24-50(a)',
];
const CITY_ABATEMENTS: PowerRow = [
  'tax-abatements',
  3,
  statute('TITLE44/44-3/44-3-9.htm'),
  'R.I. Gen. Laws § 44-3-9(b)',
];
const TOWN_ABATEMENTS: PowerRow = [
  'tax-abatements',
  2,
  statute('TITLE44/44-3/44-3-9.htm'),
  'R.I. Gen. Laws § 44-3-9(a)(1)',
];
const BARGAINING: PowerRow = [
  'public-employee-bargaining',
  2,
  statute('TITLE45/45-5/45-5-22.htm'),
  'R.I. Gen. Laws § 45-5-22(a)',
];
const CANVASSERS: PowerRow = [
  'poll-worker-appointments',
  2,
  statute('TITLE17/17-8/17-8-1.htm'),
  'R.I. Gen. Laws § 17-8-1(a)',
];
const CITY_COUNCIL: PowerRow[] = [ZONING, CITY_ABATEMENTS, BARGAINING, CANVASSERS];
const TOWN_COUNCIL: PowerRow[] = [ZONING, TOWN_ABATEMENTS, BARGAINING, CANVASSERS];
const PROVIDENCE_COUNCIL: PowerRow[] = [
  ZONING,
  CITY_ABATEMENTS,
  ['property-tax-levy', 2, PROVIDENCE_CHARTER, 'Providence Home Rule Charter § 401(c)'],
  BARGAINING,
  CANVASSERS,
];
const MAYOR: PowerRow[] = [CANVASSERS];
const PROVIDENCE_MAYOR: PowerRow[] = [
  CANVASSERS,
  ['public-employee-bargaining', 2, PROVIDENCE_CHARTER, 'Providence Home Rule Charter § 903(o)'],
  ['public-fund-investment', 2, PROVIDENCE_CHARTER, 'Providence Home Rule Charter § 815'],
];
const CLERK: PowerRow[] = [
  [
    'election-administration',
    2,
    statute('TITLE17/17-8/17-8-5.htm'),
    'R.I. Gen. Laws § 17-8-5(a)(1)',
  ],
];

// The entries whose offices hold no power that an id of data/powers.yaml names (sergeants, a
// treasurer, welfare directors, a fire committee, a land trust, a zoning inspector whose ordinance
// was not read), and the elected town administrators, whom § 17-8-1 does not reach and whose
// charters were not read. Moderators carry § 45-3-18 (election-administration, relevance 1), and
// the placeholder council entries carry their statutory powers in the template (while their
// expanded placeholder offices take none).
const NO_POWERS = [
  'bristol-administrator',
  'charlestown-planning-commission',
  'cumberland-fire-committee-at-large',
  'cumberland-fire-committee-district',
  'exeter-sergeant',
  'exeter-treasurer',
  'exeter-zoning-inspector',
  'foster-sergeant',
  'foster-tax-review-board',
  'glocester-human-services',
  'glocester-sergeant',
  'hopkinton-public-welfare',
  'hopkinton-sergeant',
  'lincoln-administrator',
  'lincoln-water-commission',
  'new-shoreham-housing-board',
  'new-shoreham-land-trust',
  'new-shoreham-sergeant',
  'new-shoreham-tax-assessor',
  'north-smithfield-administrator',
  'scituate-assessment-review-board',
  'scituate-public-welfare',
  'scituate-sergeant',
  'scituate-treasurer',
  'tiverton-budget-committee',
  'tiverton-sergeant',
  'tiverton-treasurer',
  'west-greenwich-sergeant',
];

describe('Rhode Island statute pass, municipal', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'ri');
  let mergedTemplate: StateTemplate;
  let merged: PilotRun;
  let mergedCourts: PilotRun;

  beforeAll(async () => {
    mergedTemplate = StateTemplateSchema.parse(
      parseYaml(await readTemplateFile(MERGED), 'data/templates/ri'),
    );
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: riRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    // The courts family's saved units hold Tiverton, Little Compton and Newport.
    mergedCourts = await runPilotExpansion({
      templatePath: MERGED,
      rules: riRules,
      units: await loadPilotUnits(COURTS_FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 180_000);

  // This fragment's entries of the merged city and town types (the courts family adds Tiverton's
  // judge of probate to the town type).
  function municipalEntries(): OfficeEntry[] {
    const own = new Set(
      fragment.template.government_types
        .filter((t) => t.kind === 'city' || t.kind === 'township')
        .flatMap((t) => t.offices.map((o) => o.key)),
    );
    return mergedTemplate.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices)
      .filter((o) => own.has(o.key));
  }

  function mergedEntry(key: string): OfficeEntry {
    const found = municipalEntries().filter((o) => o.key === key);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
    }
    return found[0];
  }

  const runOf = (unit: string): PilotRun =>
    [TIVERTON, LITTLE_COMPTON, NEWPORT].includes(unit) ? mergedCourts : merged;

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(runOf(unit), unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  /** The merged template's entry behind one office of the run. */
  function entryOf(unit: string, title: string): OfficeEntry {
    const slug = mergedOffice(unit, title).slug;
    const ref = runOf(unit).expand.officeRefs.find((r) => r.slug === slug);
    return mergedEntry(ref?.template_key ?? '');
  }

  function powerRows(unit: string, title: string) {
    const slug = mergedOffice(unit, title).slug;
    return runOf(unit).expand.officePowers.filter((p) => p.office_key === slug);
  }

  const rowsOf = (entry: OfficeEntry) =>
    entry.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.citation]);

  // The expansion orders an office's rows by power id, not by the entry's order.
  const byPower = <T extends readonly unknown[]>(a: T, b: T) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

  it('statute powers carry their quotes', () => {
    const expected: [string, string, readonly PowerRow[]][] = [
      [PROVIDENCE, 'Mayor, Providence city', PROVIDENCE_MAYOR],
      [PROVIDENCE, 'City Council member, Providence city, Ward 3', PROVIDENCE_COUNCIL],
      [CRANSTON, 'Mayor, Cranston city', MAYOR],
      [CRANSTON, 'City Council member at large, Cranston city', CITY_COUNCIL],
      [CRANSTON, 'City Council member, Cranston city, Ward 2', CITY_COUNCIL],
      [WOONSOCKET, 'Mayor, Woonsocket city', MAYOR],
      [WOONSOCKET, 'City Council member, Woonsocket city', CITY_COUNCIL],
      [NEWPORT, 'City Council member at large, Newport city', CITY_COUNCIL],
      [NEWPORT, 'City Council member, Newport city, Ward 1', CITY_COUNCIL],
      [NORTH_PROVIDENCE, 'Mayor, North Providence town', MAYOR],
      [NORTH_PROVIDENCE, 'Town Council member at large, North Providence town', TOWN_COUNCIL],
      [NORTH_PROVIDENCE, 'Town Council member, North Providence town, District 2', TOWN_COUNCIL],
      [BARRINGTON, 'Town Council member, Barrington town', TOWN_COUNCIL],
      [MIDDLETOWN, 'Town Council member, Middletown town', TOWN_COUNCIL],
      [SCITUATE, 'Town Council member, Scituate town', TOWN_COUNCIL],
      [TIVERTON, 'Town Council member, Tiverton town', TOWN_COUNCIL],
      [SCITUATE, 'Town Clerk, Scituate town', CLERK],
      [TIVERTON, 'Town Clerk, Tiverton town', CLERK],
      [LITTLE_COMPTON, 'Town Clerk, Little Compton town', CLERK],
    ];
    for (const [unit, title, powers] of expected) {
      const entry = entryOf(unit, title);
      expect(rowsOf(entry), title).toEqual(powers);
      const rows = powerRows(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.source_url]),
        title,
      ).toEqual(powers.map(([id, relevance, url]) => [id, relevance, url]).sort(byPower));
      // Each row carries its entry's own quote and page.
      expect(
        rows.map((r) => [r.power_id, r.quote, r.source_url]),
        title,
      ).toEqual(entry.powers.map((p) => [p.power, p.quote, p.source_url]).sort(byPower));
    }
    expect(
      powerRows(CRANSTON, 'City Council member at large, Cranston city').find(
        (r) => r.power_id === 'zoning-land-use',
      )?.quote,
    ).toBe(
      'For the purpose of promoting the public health, safety, morals, and general welfare, a city or town council has the power, in accordance with the provisions of this chapter, to adopt, amend, or repeal, and to provide for the administration, interpretation, and enforcement of, a zoning ordinance.',
    );
    expect(
      powerRows(PROVIDENCE, 'City Council member, Providence city, Ward 3').find(
        (r) => r.power_id === 'property-tax-levy',
      )?.quote,
    ).toBe('To adopt the annual city budget appropriation ordinance and levy taxes');
    // A city council grants a stabilization itself (§ 44-3-9(b)); a town council once its
    // electors authorize it (§ 44-3-9(a)(1)).
    expect(
      powerRows(SCITUATE, 'Town Council member, Scituate town').find(
        (r) => r.power_id === 'tax-abatements',
      )?.quote,
    ).toMatch(
      /^the electors of any city or town .* may vote to authorize the city or town council/,
    );
    const bare = municipalEntries()
      .filter((o) => o.powers.length === 0)
      .map((o) => o.key)
      .sort();
    expect(bare).toEqual(NO_POWERS);
    expect(municipalEntries()).toHaveLength(108);
    // Every non-placeholder municipal entry now carries a cited term length.
    expect(
      municipalEntries()
        .filter((o) => o.placeholder !== true && o.term_years === null)
        .map((o) => o.key),
    ).toEqual([]);
    // Updated charter terms: Warwick mayor (4 yr, 2024 cycle), Westerly council (4 yr staggered),
    // Coventry council (2 yr), Johnston council (4 yr, 2022/2026 cycle).
    expect([
      mergedEntry('warwick-mayor').term_years?.value,
      mergedEntry('warwick-mayor').schedule,
    ]).toEqual([4, 'ri_muni_partisan_2024']);
    expect(mergedEntry('westerly-council').term_years?.value).toBe(4);
    expect(mergedEntry('westerly-council').stagger).toHaveLength(2);
    expect(mergedEntry('coventry-council-district').term_years?.value).toBe(2);
    expect(mergedEntry('coventry-council-at-large').term_years?.value).toBe(2);
    expect([
      mergedEntry('johnston-council').term_years?.value,
      mergedEntry('johnston-council').schedule,
    ]).toEqual([4, 'ri_muni_partisan_2022']);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The defaults no section read grants a Rhode Island city council or mayor are not carried:
    // local building codes are barred (§ 23-27.3-100.1.7), and no section read gives a council
    // rent, utility, wage, police, health, transport or campaign-finance powers, or (but
    // Providence's, by its charter) the levy.
    for (const [unit, title, type, dropped] of [
      [
        CRANSTON,
        'City Council member, Cranston city, Ward 4',
        'city-council',
        [
          'rent-tenant-rules',
          'building-energy-codes',
          'utility-rates',
          'local-wage-labor-standards',
          'police-jail-budget',
          'public-health-programs',
          'local-transport-funding',
          'local-campaign-finance',
          'property-tax-levy',
        ],
      ],
      [CRANSTON, 'Mayor, Cranston city', 'mayor', ['zoning-land-use', 'rent-tenant-rules']],
      [PROVIDENCE, 'Mayor, Providence city', 'mayor', ['zoning-land-use', 'rent-tenant-rules']],
    ] as const) {
      const ids = powerRows(unit, title).map((r) => r.power_id);
      for (const id of dropped) {
        expect(defaults.get(type)?.has(id), `${type} ${id}`).toBe(true);
        expect(ids, `${title} ${id}`).not.toContain(id);
      }
      expect(
        powerRows(unit, title).every((r) => r.quote !== null),
        title,
      ).toBe(true);
    }
    // Cranston's Mayor keeps no bargaining row: no section read gives a mayor outside Providence a
    // part in bargaining.
    expect(powerRows(CRANSTON, 'Mayor, Cranston city').map((r) => r.power_id)).toEqual([
      'poll-worker-appointments',
    ]);
    // A township officer with no statute power: the type has no default, so no rows.
    // Town moderators carry R.I. Gen. Laws § 45-3-18 (election-administration, relevance 1).
    expect(defaults.get('township-officer')).toBeUndefined();
    for (const [unit, title] of [
      [SCITUATE, 'Town Treasurer, Scituate town'],
      [TIVERTON, 'Town Sergeant, Tiverton town'],
    ] as const) {
      expect(entryOf(unit, title).powers, title).toEqual([]);
      expect(powerRows(unit, title), title).toEqual([]);
    }
    const moderatorPower = {
      power: 'election-administration',
      relevance: 1,
      citation: 'R.I. Gen. Laws § 45-3-18',
      source_url: statute('TITLE45/45-3/45-3-18.htm'),
      quote:
        'Every moderator has the power to manage and regulate the business of each meeting, conforming to law, and to maintain peace and good order at the meeting.',
    };
    for (const [unit, title] of [
      [SCITUATE, 'Town Moderator, Scituate town'],
      [BARRINGTON, 'Town Moderator, Barrington town'],
    ] as const) {
      expect(entryOf(unit, title).powers, title).toEqual([moderatorPower]);
      expect(
        powerRows(unit, title).map((r) => [r.power_id, r.relevance, r.source_url, r.quote]),
        title,
      ).toEqual([
        [
          moderatorPower.power,
          moderatorPower.relevance,
          moderatorPower.source_url,
          moderatorPower.quote,
        ],
      ]);
    }
    // Portsmouth's council now carries its statutory town-council powers.
    const portsmouth = mergedOffice(PORTSMOUTH, 'Town Council member, Portsmouth town');
    expect(portsmouth.placeholder).toBe(false);
    expect(powerRows(PORTSMOUTH, 'Town Council member, Portsmouth town')).toHaveLength(4);
  });

  it('terms start as the law says', () => {
    // Providence Home Rule Charter § 202: "The term of office of the mayor and the terms of office
    // of the members of the city council shall begin on the first Monday in January next following
    // their election".
    for (const key of ['providence-mayor', 'providence-council']) {
      const start = mergedEntry(key).term_start;
      expect([start?.value, start?.citation, start?.source_url], key).toEqual([
        { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
        'Providence Home Rule Charter § 202',
        PROVIDENCE_CHARTER,
      ]);
    }
    const providence = mergedEntry('providence-mayor').term_start?.value;
    // Elected on 3 November 2026, the Mayor takes office on Monday 4 January 2027.
    expect(providence === undefined ? null : termStartDate(providence, 2026)).toBe('2027-01-04');
    // Town officers "hold their offices until the next election of town officers, and thereafter
    // until their successors are lawfully qualified to act" (§ 45-4-15), and the other charters
    // were not read: no fixed day, so no rule.
    const unruled = municipalEntries()
      .filter((o) => o.term_start === null)
      .map((o) => o.key);
    expect(unruled).toHaveLength(106);
    for (const key of ['cranston-mayor', 'scituate-council', 'scituate-clerk', 'town-council']) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // The town officers § 45-4-1 and the charters keep elective are township officers of the town;
    // the town clerk is ex officio clerk of the canvassing authority (§ 17-8-5(a)(1)). No
    // superintendent or regent reaches a city or town.
    const officers = (unit: string) =>
      officesOf(runOf(unit), unit)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => [
          o.title,
          powerRows(unit, o.title)
            .map((r) => `${r.power_id} ${String(r.relevance)}`)
            .join(', '),
        ])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(officers(SCITUATE)).toEqual([
      ['Board of Assessment Review, Scituate town', ''],
      ['Director of Public Welfare, Scituate town', ''],
      ['Town Clerk, Scituate town', 'election-administration 2'],
      ['Town Moderator, Scituate town', 'election-administration 1'],
      ['Town Sergeant, Scituate town', ''],
      ['Town Treasurer, Scituate town', ''],
    ]);
    expect(officers(TIVERTON)).toEqual([
      ['Budget Committee, Tiverton town', ''],
      ['Town Clerk, Tiverton town', 'election-administration 2'],
      ['Town Sergeant, Tiverton town', ''],
      ['Town Treasurer, Tiverton town', ''],
    ]);
    for (const unit of [PROVIDENCE, CRANSTON, NORTH_PROVIDENCE, SCITUATE, TIVERTON, NEWPORT]) {
      expect(
        officesOf(runOf(unit), unit).filter(
          (o) =>
            o.office_type_id === 'school-superintendent' ||
            o.office_type_id === 'university-regent',
        ),
        unit,
      ).toEqual([]);
    }
  });
});
