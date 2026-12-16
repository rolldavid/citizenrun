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
import { riHolidays } from '@citizenrun/rules/states/ri/holidays';
import { riMunicipalPart } from '@citizenrun/rules/states/ri/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
    expect(dates(ward1.slug)).toEqual(PARTISAN_2026);
    expect(dates(officeTitled(PROVIDENCE, 'Mayor, Providence city').slug)).toEqual(PARTISAN_2026);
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
    ).toEqual(PARTISAN_2026);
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
      ['Town Moderator, Barrington town', 'township-officer', 1, null, false],
    ]);
    const council = officeTitled(BARRINGTON, 'Town Council member, Barrington town');
    expect(dates(council.slug)).toEqual(PARTISAN);
    expect(council.seats_up_next).toBe(3);
  });

  it('a general-law town gets its officers, and a nonpartisan council its own schedule', () => {
    // Scituate, the one town with no charter (§ 45-4-1): seven council members, clerk, treasurer,
    // sergeant, moderator and director of public welfare, every even year.
    expect(rows(SCITUATE)).toEqual([
      ['Director of Public Welfare, Scituate town', 'township-officer', 1, null, false],
      ['Town Clerk, Scituate town', 'township-officer', 1, null, false],
      ['Town Council member, Scituate town', 'township-board', 7, null, false],
      ['Town Moderator, Scituate town', 'township-officer', 1, null, false],
      ['Town Sergeant, Scituate town', 'township-officer', 1, null, false],
      ['Town Treasurer, Scituate town', 'township-officer', 1, null, false],
    ]);
    expect(dates(officeTitled(SCITUATE, 'Town Clerk, Scituate town').slug)).toEqual(PARTISAN);
    expect(rows(MIDDLETOWN)).toEqual([
      ['Town Council member, Middletown town', 'township-board', 7, 2, false],
    ]);
    expect(dates(officeTitled(MIDDLETOWN, 'Town Council member, Middletown town').slug)).toEqual(
      NONPARTISAN,
    );
  });

  it('a unit no entry places gets the council placeholder', () => {
    // Portsmouth's council changed its terms between the elections read: the placeholder office
    // of the town-council entry (PIPE-expand step 2), one seat with no act-on value.
    expect(rows(PORTSMOUTH)).toEqual([
      ['Town Council, Portsmouth town', 'township-board', 1, null, true],
    ]);
    const council = officeTitled(PORTSMOUTH, 'Town Council, Portsmouth town');
    expect(council.filing_fee_cents).toBeNull();
    expect(council.signatures_required).toBeNull();
    expect(dates(council.slug)).toEqual([]);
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
    // Every other unit has its own cited entries.
    expect(onPlaceholderOnly.sort()).toEqual(['Portsmouth town', 'West Warwick town']);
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
