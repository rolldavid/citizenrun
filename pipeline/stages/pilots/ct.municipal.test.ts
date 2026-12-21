// Connecticut's municipal family (D-950): the fragment `data/templates/ct/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part on Connecticut's
// legal holidays, over saved units: Hartford and Waterbury (charters cited), New Britain (a city on
// the placeholder), Litchfield borough (a borough inside a town), Andover and Glastonbury (towns on
// the defaults, under and over 10,000) and Union (the May town). Every expected value below is
// written by hand from the fragment, its cited sections and the saved listing rows, never computed
// by the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ctHolidays } from '@citizenrun/rules/states/ct/holidays';
import { ctMunicipalPart } from '@citizenrun/rules/states/ct/municipal';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ct', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ct', 'municipal');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'ct',
  'municipal',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');

const HARTFORD = 'census:161441'; // population 122,129
const WATERBURY = 'census:101696'; // population 115,908
const NEW_BRITAIN = 'census:161442'; // population 75,871; its charter is not read
const LITCHFIELD_BOROUGH = 'census:101692'; // population 1,211; inside Litchfield town
const ANDOVER = 'census:161508'; // population 3,177
const GLASTONBURY = 'census:161468'; // population 35,553
const UNION = 'census:161512'; // population 805; elects on the first Monday of May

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
    schedules: [...schedules].filter((id) => !ctMunicipalPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !ctMunicipalPart.trackSets.includes(id)),
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'CT',
    holidays: ctHolidays,
    parts: [ctMunicipalPart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'ct-municipal-'));
  const templatePath = join(dir, 'ct.yaml');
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

// The November municipal elections in the window (400 days before 2026-12-15 to 1,095 after):
// 2027-11-02 with its primary moved to 2027-09-14 (§ 9-376(a)(2)), and 2029-11-06 with its primary
// on the fifty-sixth day before, 2029-09-11.
const NOVEMBER = [
  '2027-09-14 primary democratic',
  '2027-09-14 primary republican',
  '2027-11-02 general',
  '2029-09-11 primary democratic',
  '2029-09-11 primary republican',
  '2029-11-06 general',
];
// The quadrennial charter offices of Hartford and Waterbury: 2027 only.
const NOVEMBER_2027 = NOVEMBER.slice(0, 3);
// The May elections: 2027-05-03 and 2029-05-07, each with its primary 56 days before.
const MAY = [
  '2027-03-08 primary democratic',
  '2027-03-08 primary republican',
  '2027-05-03 general',
  '2029-03-12 primary democratic',
  '2029-03-12 primary republican',
  '2029-05-07 general',
];
// The registrars at the state election: 2026-11-03 (with the 2026-08-11 primary) and 2028-11-07
// (with the 2028-08-08 primary).
const REGISTRARS = [
  '2026-08-11 primary democratic',
  '2026-08-11 primary republican',
  '2026-11-03 general',
  '2028-08-08 primary democratic',
  '2028-08-08 primary republican',
  '2028-11-07 general',
];

describe('Connecticut municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'CT' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'CT',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'municipal.yaml') as {
      government_types: { key: string; kind: string }[];
    };
    // No county type: Connecticut has no county government (Conn. Gen. Stat. § 6-2a).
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
      [...ctMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...ctMunicipalPart.trackSets].sort(),
    );
  });

  it('a town gets its defaults', () => {
    // §§ 9-188 (a first selectman and two other selectmen under 10,000), 9-189(a) (clerk,
    // treasurer for two years, collector), 9-199(a) (three assessment appeals members for four
    // years), 9-190 and 9-190a (two registrars for two years); § 9-187(a)'s two-year default term.
    expect(rows(ANDOVER)).toEqual([
      ['Board of assessment appeals member, Andover town', 'township-officer', 3, 4, false],
      ['Collector of taxes, Andover town', 'township-officer', 1, null, false],
      ['First selectman, Andover town', 'township-board', 1, 2, false],
      ['Registrar of voters, Andover town', 'township-officer', 2, 2, false],
      ['Selectman, Andover town', 'township-board', 2, 2, false],
      ['Town clerk, Andover town', 'township-officer', 1, null, false],
      ['Town treasurer, Andover town', 'township-officer', 1, 2, false],
    ]);
  });

  it('a town of 10,000 or more has no default count of other selectmen', () => {
    // § 9-188: "not more than six other selectmen", a number each town sets.
    expect(rows(GLASTONBURY).map((r) => r[0])).toEqual([
      'Board of assessment appeals member, Glastonbury town',
      'Collector of taxes, Glastonbury town',
      'First selectman, Glastonbury town',
      'Registrar of voters, Glastonbury town',
      'Town clerk, Glastonbury town',
      'Town treasurer, Glastonbury town',
    ]);
  });

  it('a cited charter town takes its own entries, and none of the default', () => {
    // Hartford Charter ch. III, §§ 2, 4 and 5: the mayor, nine council members at large, the
    // treasurer and seven constables for four years; the registrars of § 9-190. No placeholder.
    expect(rows(HARTFORD)).toEqual([
      ['City treasurer, Hartford city', 'city-officer', 1, 4, false],
      ['Constable, Hartford city', 'city-officer', 7, 4, false],
      ['Court of Common Council member, Hartford city', 'city-council', 9, 4, false],
      ['Mayor, Hartford city', 'mayor', 1, 4, false],
      ['Registrar of voters, Hartford city', 'city-officer', 2, 2, false],
    ]);
  });

  it("Waterbury's aldermen sit three to a district", () => {
    // Waterbury Charter § 3A-1(b): fifteen aldermen, three from each of five districts; § 2B-2:
    // the mayor and town clerk for four years, the city clerk and sheriff for two, the registrars
    // for four years from 2016.
    const aldermen = officesOf(run, WATERBURY).filter((o) => o.office_type_id === 'city-council');
    expect(aldermen.map((o) => [o.title, o.seats]).sort()).toEqual([
      ['Board of Aldermen member, Waterbury city District 1', 3],
      ['Board of Aldermen member, Waterbury city District 2', 3],
      ['Board of Aldermen member, Waterbury city District 3', 3],
      ['Board of Aldermen member, Waterbury city District 4', 3],
      ['Board of Aldermen member, Waterbury city District 5', 3],
    ]);
    expect(
      rows(WATERBURY)
        .filter((r) => r[1] !== 'city-council')
        .map((r) => [r[0], r[2], r[3]]),
    ).toEqual([
      ['City clerk, Waterbury city', 1, 2],
      ['City sheriff, Waterbury city', 1, 2],
      ['Mayor, Waterbury city', 1, 4],
      ['Registrar of voters, Waterbury city', 2, 4],
      ['Town clerk, Waterbury city', 1, 4],
    ]);
  });

  it('a city whose charter is not read gets the legislative body placeholder', () => {
    // New Britain: the registrars of § 9-190 and the placeholder office of the
    // city-legislative-body entry (PIPE-expand step 2): one seat, no act-on value.
    expect(rows(NEW_BRITAIN)).toEqual([
      ['Legislative body, New Britain city', 'city-council', 1, null, true],
      ['Registrar of voters, New Britain city', 'city-officer', 2, 2, false],
    ]);
    const body = officeTitled(NEW_BRITAIN, 'Legislative body, New Britain city');
    expect(body.filing_fee_cents).toBeNull();
    expect(body.signatures_required).toBeNull();
  });

  it('a borough inside a town gets its own body only', () => {
    // Litchfield borough lies inside Litchfield town, whose registrars serve it.
    expect(rows(LITCHFIELD_BOROUGH)).toEqual([
      ['Legislative body, Litchfield borough', 'city-council', 1, null, true],
    ]);
  });

  it('a May town is on the May schedule', () => {
    // Union's town clerk warned the May 5, 2025 election of its first selectman, selectmen, town
    // clerk, treasurer, tax collector and assessment appeals board; its registrars stay on the
    // state election (§ 9-164f).
    expect(rows(UNION).map((r) => r[0])).toEqual([
      'Board of assessment appeals member, Union town',
      'Collector of taxes, Union town',
      'First selectman, Union town',
      'Registrar of voters, Union town',
      'Selectman, Union town',
      'Town clerk, Union town',
      'Town treasurer, Union town',
    ]);
    expect(dates(officeTitled(UNION, 'First selectman, Union town').slug)).toEqual(MAY);
    expect(dates(officeTitled(UNION, 'Registrar of voters, Union town').slug)).toEqual(REGISTRARS);
  });

  it('keeps each town duty on the cited office in November and May towns', () => {
    for (const key of [ANDOVER, UNION]) {
      const rows = officesOf(run, key)
        .filter((office) => office.office_type_id === 'township-officer')
        .map((office) => {
          const powers = run.expand.officePowers.filter((p) => p.office_key === office.slug);
          for (const p of powers) {
            expect(p.quote).toBeTruthy();
            if (p.power_id === 'public-fund-investment') {
              expect(p.quote).toContain('upon approval by the budget-making authority');
            }
          }
          return [
            office.title.split(',')[0],
            powers.map((p) => [p.power_id, p.relevance, p.source_url?.split('/').at(-1)]).sort(),
          ];
        });
      expect(Object.fromEntries(rows)).toEqual({
        'Board of assessment appeals member': [['assessment-appeals', 3, 'chap_203.htm']],
        'Collector of taxes': [],
        'Registrar of voters': [
          ['election-administration', 3, 'chap_146.htm'],
          ['poll-worker-appointments', 3, 'chap_146.htm'],
        ],
        'Town clerk': [['election-administration', 1, 'chap_146.htm']],
        'Town treasurer': [['public-fund-investment', 2, 'chap_112.htm']],
      });
    }
  });

  it('elections follow the schedules', () => {
    expect(dates(officeTitled(ANDOVER, 'First selectman, Andover town').slug)).toEqual(NOVEMBER);
    expect(dates(officeTitled(ANDOVER, 'Registrar of voters, Andover town').slug)).toEqual(
      REGISTRARS,
    );
    // Four-year terms with each town's own rotation: no year is written.
    expect(
      dates(officeTitled(ANDOVER, 'Board of assessment appeals member, Andover town').slug),
    ).toEqual([]);
    expect(dates(officeTitled(HARTFORD, 'Mayor, Hartford city').slug)).toEqual(NOVEMBER_2027);
    expect(dates(officeTitled(WATERBURY, 'City clerk, Waterbury city').slug)).toEqual(NOVEMBER);
    // Waterbury's registrars every four years from 2016: 2028 only in the window.
    expect(dates(officeTitled(WATERBURY, 'Registrar of voters, Waterbury city').slug)).toEqual(
      REGISTRARS.slice(3),
    );
  });

  it('a primary carries the primary petition, a general the nominating petition and write-in', () => {
    // 2027: the primary petition by 4 p.m. on the thirty-fourth day before the September 14
    // primary, Wednesday, August 11 (§ 9-405(a)(1)); the nominating petition by 4 p.m. on the
    // ninetieth day before November 2, Wednesday, August 4 (§ 9-453i(a)); the write-in from
    // August 4 to 4 p.m. on Monday, October 4, the fourteenth day before early voting starts on
    // October 18 (§§ 9-373a, 9-163aa).
    const slug = officeTitled(ANDOVER, 'First selectman, Andover town').slug;
    const primary = electionsOf(run, slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2027-09-14',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.petition_due,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2027-08-11', '2027-08-11', '16:00']]);
    const general = electionsOf(run, slug).find(
      (e) => e.kind === 'general' && e.election_date === '2027-11-02',
    );
    const [nominating] = tracksOf(run, general?.source_key ?? '');
    expect(nominating?.petition_opens).toBe('2027-01-04');
    expect(nominating?.field_meta.petition_opens?.source_url).toBe(
      'https://www.cga.ct.gov/current/pub/chap_153.htm',
    );
    expect(nominating?.where_to_file).toContain('97th day');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.petition_due,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['independent', null, '2027-08-04', '2027-08-04', '16:00'],
      ['write_in', '2027-08-04', null, '2027-10-04', '16:00'],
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
    for (const unit of units) {
      const kind = unit.kind as 'city' | 'township';
      counts[kind] += 1;
      const type = fragment.template.government_types.find((t) => t.kind === kind);
      const offices = type?.offices ?? [];
      if (
        !offices.some((entry, j) =>
          appliesTo(entry, `offices.${String(j)}`, unit.name, unit.POPULATION),
        )
      ) {
        uncovered.push(unit.key);
      }
    }
    expect(counts).toEqual({ city: 30, township: 149 });
    expect(uncovered).toEqual([]);
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from statute.
    for (const name of [
      '2021-may.fixtures.ts',
      '2021-municipal.fixtures.ts',
      '2022-registrars.fixtures.ts',
      '2023-may.fixtures.ts',
      '2023-municipal.fixtures.ts',
      '2024-registrars.fixtures.ts',
      '2025-may.fixtures.ts',
      '2025-municipal.fixtures.ts',
      '2026-registrars.fixtures.ts',
      '2027-may.fixtures.ts',
    ]) {
      const fixtureText = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(fixtureText, name).not.toContain('2028-01-03');
      expect(fixtureText, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
